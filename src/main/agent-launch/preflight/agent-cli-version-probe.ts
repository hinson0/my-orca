import { access, constants } from 'node:fs/promises'
import {
  assertStructuredAgentResolutionCurrent,
  type StructuredAgentResolutionOperation
} from '../../native-chat/agent-launch/structured-agent-command-resolution'
import { compareAppVersions, parseCliVersion } from '#shared/app-lifecycle/identity/app-version'
import { runProcess } from '@orca/process-host'
import { parseAntigravityCliVersion } from '../../antigravity/antigravity-cli-version'
import {
  agentCliMinimumVersion,
  type AgentCliMinimumVersionPolicy
} from './agent-cli-minimum-version'
import { isPermissionError } from '../../filesystem/permission-errors'
import type { ProcessSpec } from '@orca/process-host/process-spec'
import { windowsDiscovery } from '../../worker-thread-child-process/windows-discovery'
import {
  isWindowsNoMemoryExitCode,
  windowsPathLength
} from '#shared/shell/launch/windows-path-budget'
import {
  invalidateAgentCliVersionCache,
  readCachedVersionWithProbe,
  resolveVersionProbeSpawn,
  type ReadyVersionProbeSpawn
} from './agent-cli-version-cache'

export { invalidateAgentCliVersionCache }

function warnRefused(program: string, why: string, output = ''): void {
  const said = output.trim().replace(/\s+/g, ' ').slice(0, 200)
  console.warn(`[agent-cli-version] ${program} --version: ${why}${said ? `: ${said}` : ''}`)
}

/** Unknown versions permit launch; missing means the program never started; cwdAccessDenied, that it could not enter its cwd. */
export type AgentCliVersionCheck =
  | { status: 'ready'; version: string }
  | { status: 'tooOld'; version: string; minimumVersion: string }
  | { status: 'unknown' | 'missing' | 'cwdAccessDenied'; version: null }

export type AgentCliVersionInput = Pick<ProcessSpec, 'program' | 'cwd' | 'env'> & {
  agent?: string
  operation?: StructuredAgentResolutionOperation
  timeoutMs?: number | null
  prefixArgs?: readonly string[]
}

/** `refused`: the program ran and exited non-zero; not a timeout, an output cap, or a shell that could not run it. */
export type AgentCliVersionProbeOutcome = {
  version: string | null
  started?: false
  cwdAccessDenied?: true
  refused?: true
}

export type AgentCliVersionReader = (
  input: AgentCliVersionInput
) => Promise<AgentCliVersionProbeOutcome>

export function readCachedAgentCliVersion(
  input: AgentCliVersionInput,
  parseVersion: typeof parseCliVersion = versionParser(input.agent),
  shouldCache?: (version: string) => boolean
): Promise<AgentCliVersionProbeOutcome> {
  return readCachedVersionWithProbe(
    input,
    parseVersion,
    readAgentCliVersion,
    (program, error) =>
      warnRefused(program, `cannot enter its working directory (${String(error)})`),
    shouldCache
  )
}

export async function checkAgentCliVersion(
  input: AgentCliVersionInput,
  minimumVersions: AgentCliMinimumVersionPolicy,
  read?: AgentCliVersionReader
): Promise<AgentCliVersionCheck> {
  const isSupported = (version: string): boolean => {
    const minimum = agentCliMinimumVersion(version, minimumVersions)
    return minimum === null || compareAppVersions(version, minimum) >= 0
  }
  const { version, started, cwdAccessDenied } = await (read
    ? read(input)
    : readCachedAgentCliVersion(input, undefined, isSupported))
  if (version === null) {
    if (cwdAccessDenied) {
      return { status: 'cwdAccessDenied', version: null }
    }
    return { status: started === false ? 'missing' : 'unknown', version: null }
  }
  const minimumVersion = agentCliMinimumVersion(version, minimumVersions)
  if (minimumVersion !== null && compareAppVersions(version, minimumVersion) < 0) {
    warnRefused(input.program, `${version} is older than ${minimumVersion}`)
    return { status: 'tooOld', version, minimumVersion }
  }
  console.info(`[agent-cli-version] ${input.program} --version: ${version} is supported`)
  return { status: 'ready', version }
}

export function launchableRelease(check: AgentCliVersionCheck): boolean {
  return check.status === 'ready' || check.status === 'unknown'
}

/** A spawn's chdir runs before exec, so a denied spawn in an unsearchable cwd is the folder's fault. */
async function cwdDenied(cwd: string | undefined, spawnError: unknown): Promise<boolean> {
  if (!cwd || !isPermissionError(spawnError)) {
    return false
  }
  return access(cwd, constants.X_OK).then(() => false, isPermissionError)
}

function versionParser(agent: string | undefined): typeof parseCliVersion {
  return agent === 'antigravity' ? parseAntigravityCliVersion : parseCliVersion
}

export async function readAgentCliVersion(
  input: AgentCliVersionInput,
  parseVersion?: typeof parseCliVersion,
  preResolved?: ReadyVersionProbeSpawn
): ReturnType<AgentCliVersionReader> {
  const { agent, prefixArgs = [], operation, timeoutMs = 5_000, ...launch } = input
  assertStructuredAgentResolutionCurrent(operation)
  const resolved = preResolved ?? (await resolveVersionProbeSpawn(launch, operation))
  if (resolved.kind === 'absent') {
    return { version: null, started: false }
  }
  const { windows, spawnEnv, spawnProgram } = resolved
  const effectivePathLength = windows ? windowsPathLength(spawnEnv) : null
  const warn = (why: string, output = ''): void =>
    warnRefused(
      input.program,
      windows ? `${why} (effective PATH length=${effectivePathLength ?? 'unknown'} chars)` : why,
      output
    )
  let result
  try {
    result = await (windowsDiscovery?.runVersion ?? runProcess)({
      ...launch,
      program: spawnProgram,
      ...(windows ? { env: spawnEnv } : {}),
      args: [...prefixArgs, '--version'],
      terminationBarrier: true,
      signal: operation?.signal,
      timeoutMs:
        timeoutMs === null
          ? null
          : Math.max(
              1,
              Math.min(
                timeoutMs,
                operation?.deadline === undefined ? Infinity : operation.deadline - Date.now()
              )
            ),
      maxOutputBytes: 4_096,
      killOnOutputLimit: true
    })
  } catch (error) {
    if (
      windowsDiscovery &&
      !(error instanceof Error && 'syscall' in error && String(error.syscall).startsWith('spawn'))
    ) {
      assertStructuredAgentResolutionCurrent(operation)
      warn('version probe unavailable')
      return { version: null }
    }
    const cwdAccessDenied = await cwdDenied(launch.cwd, error)
    assertStructuredAgentResolutionCurrent(operation)
    if (cwdAccessDenied) {
      warn(`cannot enter its working directory (${String(error)})`)
      return { version: null, started: false, cwdAccessDenied }
    }
    warn(`did not start (${String(error)})`)
    return { version: null, started: false }
  }
  assertStructuredAgentResolutionCurrent(operation)
  const output = `${result.stdout}\n${result.stderr}`
  if (result.timedOut || result.outputTruncated || result.code !== 0) {
    const why = result.timedOut
      ? 'timed out'
      : result.outputTruncated
        ? 'printed too much'
        : windows && isWindowsNoMemoryExitCode(result.code)
          ? `exited ${result.code} (0xC0000017 STATUS_NO_MEMORY; check PATH length against the Windows 32,767-character limit)`
          : `exited ${result.code ?? result.signal}`
    warn(why, output)
    // 126 and 127 (cmd.exe: 9009) are env's or the shell's own, e.g. a script whose interpreter PATH lacks.
    const ranToFailure =
      !result.timedOut &&
      !result.outputTruncated &&
      ![null, 126, 127, 9009].includes(result.code) &&
      !isWindowsNoMemoryExitCode(result.code)
    return ranToFailure ? { version: null, refused: true } : { version: null }
  }
  const parse = parseVersion ?? versionParser(agent)
  const version = parse(output)
  if (version === null) {
    warn('printed no version', output)
    return { version: null }
  }
  return { version }
}
