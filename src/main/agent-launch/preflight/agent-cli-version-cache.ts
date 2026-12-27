import { access, constants, lstat, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, resolve, win32 } from 'node:path'
import { assertStructuredAgentResolutionCurrent } from '../../native-chat/agent-launch/structured-agent-command-resolution'
import type { parseCliVersion } from '../../../shared/app-lifecycle/identity/app-version'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { onAgentCliUpdateFinished } from '../../agent-cli-update/agent-cli-update-events'
import { onAgentsRefreshedOnHost } from '../../preflight/agents-refreshed-on-host'
import { agentExecutableStamp } from '../../native-chat/agent-model-catalog/agent-model-catalog-input-stamp'
import { isPermissionError } from '../../filesystem/permission-errors'
import {
  boundWindowsPathEnv,
  firstWindowsPathKey
} from '../../../shared/shell/launch/windows-path-budget'
import { isRunnableCommandAsync } from '../../../shared/shell/command-resolution/cli-fs-reads'
import { resolveCliCommandAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import {
  pathEnvRelativeTo,
  stripWindowsPathQuotes
} from '../../../shared/shell/command-resolution/node-cli-command-resolution'
import { readWindowsDiscoveryPath } from '../../pty/environment/windows-app-path'
import type { AgentCliVersionInput } from './agent-cli-version-probe'

const EXPLICIT_WINDOWS_EXEC_EXT = /\.(com|exe|cmd|bat)$/i
const DYNAMIC_SHIM_TTL_MS = 2_000
const CWD_SENSITIVE_SHIM_PATH =
  /[\\/](?:shims|(?:\.?volta|\.proto|aquaproj-aqua|\.hermit)[\\/]bin)[\\/]/i
const SHIM_MANAGER_BINARY =
  /(?:^|[\\/])(?:mise|rtx|asdf|volta-shim|proto-shim|aqua|aqua-proxy|anyenv|nodenv|pyenv|rbenv|fnm|hermit|vfox|devbox|flox|direnv|pkgx|pixi|shim)(?:\.exe)?$/i

type VersionProbeOutcome = { version: string | null; started?: false; cwdAccessDenied?: true }
type CachedCliVersionEntry = {
  descriptorKey: string
  version: string
  generation: number
  expiresAt: number
}

const versionCache = new BoundedMap<string, CachedCliVersionEntry>({ maxEntries: 256 })
const inFlightVersionReads = new Map<string, Promise<VersionProbeOutcome>>()
const parserIds = new WeakMap<typeof parseCliVersion, number>()
let nextParserId = 1
let versionCacheGeneration = 0
let invalidationListenersBound = false

function parserCacheId(parseVersion: typeof parseCliVersion): number {
  let id = parserIds.get(parseVersion)
  if (id === undefined) {
    id = nextParserId++
    parserIds.set(parseVersion, id)
  }
  return id
}

function bindVersionCacheInvalidation(): void {
  if (invalidationListenersBound) {
    return
  }
  invalidationListenersBound = true
  onAgentCliUpdateFinished(() => clearAgentCliVersionCache())
  onAgentsRefreshedOnHost(() => clearAgentCliVersionCache())
}

export function clearAgentCliVersionCache(): void {
  versionCacheGeneration += 1
  versionCache.clear()
  inFlightVersionReads.clear()
}

export async function evictCachedAgentCliVersion(input: AgentCliVersionInput): Promise<void> {
  const descriptor = await resolveVersionCacheDescriptor(input)
  if (!descriptor || descriptor === 'absent') {
    return
  }
  for (const [key, entry] of versionCache.entries()) {
    if (entry.descriptorKey === descriptor.key) {
      versionCache.delete(key)
    }
  }
}

export async function resolveBareWindowsDiscoveryProgram(
  program: string,
  pathEnv: string | undefined,
  signal?: AbortSignal
): Promise<string | null> {
  // Match Process Host (windows-path-executable.ts): absolute PATH entries only,
  // native .com/.exe for extensionless bare names, and literal names for explicit extensions.
  const names = EXPLICIT_WINDOWS_EXEC_EXT.test(program)
    ? [program]
    : [`${program}.com`, `${program}.exe`]
  if (!pathEnv) {
    return null
  }
  for (const rawEntry of pathEnv.split(';')) {
    const dir = stripWindowsPathQuotes(rawEntry.trim()).trim()
    if (!dir || !win32.isAbsolute(dir)) {
      continue
    }
    for (const name of names) {
      const candidate = join(dir, name)
      if (await isRunnableCommandAsync('win32', candidate, { signal })) {
        return candidate
      }
    }
  }
  return null
}

async function resolveVersionCacheDescriptor(
  input: AgentCliVersionInput
): Promise<{ key: string; dynamicShim: boolean } | 'absent' | null> {
  const { prefixArgs = [], operation, ...launch } = input
  const windows = process.platform === 'win32'
  const sourceEnv = launch.env ?? process.env
  const spawnEnv = windows ? { ...sourceEnv } : sourceEnv
  const rawPathKey = windows ? firstWindowsPathKey(sourceEnv) : undefined
  const discoveryPath = windows
    ? (readWindowsDiscoveryPath(sourceEnv, 'win32', rawPathKey) ??
      (rawPathKey ? sourceEnv[rawPathKey] : undefined))
    : undefined
  if (windows) {
    boundWindowsPathEnv(spawnEnv)
  }
  const pathKey = windows ? firstWindowsPathKey(spawnEnv) : undefined
  const spawnPath = pathKey ? spawnEnv[pathKey] : (spawnEnv.PATH ?? spawnEnv.Path)
  const baseCwd = launch.cwd ?? process.cwd()
  let resolvedProgram: string
  if (/[\\/]/.test(launch.program)) {
    resolvedProgram = resolve(baseCwd, launch.program)
  } else if (windows && discoveryPath !== spawnPath) {
    const found = await resolveBareWindowsDiscoveryProgram(
      launch.program,
      discoveryPath,
      operation?.signal
    )
    if (!found || !win32.isAbsolute(found)) {
      return 'absent'
    }
    resolvedProgram = found
  } else {
    const found = await resolveCliCommandAsync(launch.program, {
      pathEnv: pathEnvRelativeTo(spawnPath, baseCwd),
      installDirAllowed: () => false,
      ...(operation?.signal ? { signal: operation.signal } : {})
    })
    if (!isAbsolute(found)) {
      return 'absent'
    }
    resolvedProgram = found
  }
  try {
    const [entryStat, targetPath, executableStamp] = await Promise.all([
      lstat(resolvedProgram),
      realpath(resolvedProgram),
      agentExecutableStamp({ command: resolvedProgram, prefixArgs, cwd: baseCwd, env: spawnEnv })
    ])
    if (!executableStamp) {
      return null
    }
    const targetStat = targetPath === resolvedProgram ? entryStat : await stat(targetPath)
    const dynamicShim =
      CWD_SENSITIVE_SHIM_PATH.test(resolvedProgram) ||
      SHIM_MANAGER_BINARY.test(resolvedProgram) ||
      CWD_SENSITIVE_SHIM_PATH.test(targetPath) ||
      SHIM_MANAGER_BINARY.test(targetPath)
    const norm = (value: string): string => (windows ? value.toLowerCase() : value)
    const key = JSON.stringify([
      norm(resolvedProgram),
      [
        entryStat.dev,
        entryStat.ino,
        entryStat.size,
        entryStat.mtimeMs,
        windows ? 0 : entryStat.mode
      ],
      norm(targetPath),
      [
        targetStat.dev,
        targetStat.ino,
        targetStat.size,
        targetStat.mtimeMs,
        windows ? 0 : targetStat.mode
      ],
      executableStamp,
      prefixArgs,
      dynamicShim ? norm(baseCwd) : ''
    ])
    return { key, dynamicShim }
  } catch {
    return null
  }
}

export async function readCachedVersionWithProbe(
  input: AgentCliVersionInput,
  parseVersion: typeof parseCliVersion,
  rawProbe: (
    input: AgentCliVersionInput,
    parseVersion: typeof parseCliVersion
  ) => Promise<VersionProbeOutcome>,
  warnCwdDenied: (program: string, error: unknown) => void
): Promise<VersionProbeOutcome> {
  bindVersionCacheInvalidation()
  assertStructuredAgentResolutionCurrent(input.operation)
  const descriptor = await resolveVersionCacheDescriptor(input)
  assertStructuredAgentResolutionCurrent(input.operation)
  if (descriptor === 'absent') {
    return { version: null, started: false }
  }
  if (!descriptor) {
    return rawProbe(input, parseVersion)
  }
  const verifyCwd = async (version: string): Promise<VersionProbeOutcome> => {
    if (!input.cwd) {
      return { version }
    }
    const cwdError = await access(input.cwd, constants.X_OK).then(
      () => null,
      (error: unknown) => error
    )
    assertStructuredAgentResolutionCurrent(input.operation)
    if (!cwdError) {
      return { version }
    }
    if (isPermissionError(cwdError)) {
      warnCwdDenied(input.program, cwdError)
      return { version: null, started: false, cwdAccessDenied: true }
    }
    return rawProbe(input, parseVersion)
  }
  const cacheKey = JSON.stringify([parserCacheId(parseVersion), descriptor.key])
  const cached = versionCache.get(cacheKey)
  if (cached && cached.generation === versionCacheGeneration && Date.now() < cached.expiresAt) {
    return verifyCwd(cached.version)
  }
  const inFlightKey = !input.operation ? JSON.stringify([cacheKey, input.timeoutMs ?? 5_000]) : null
  const existing = inFlightKey ? inFlightVersionReads.get(inFlightKey) : undefined
  if (existing) {
    const shared = await existing
    return shared.version !== null ? verifyCwd(shared.version) : shared
  }
  const generationAtStart = versionCacheGeneration
  const run = (async () => {
    const probed = await rawProbe(input, parseVersion)
    if (probed.version !== null && versionCacheGeneration === generationAtStart) {
      const after = await resolveVersionCacheDescriptor(input)
      if (after && after !== 'absent' && after.key === descriptor.key) {
        versionCache.set(cacheKey, {
          descriptorKey: descriptor.key,
          version: probed.version,
          generation: generationAtStart,
          expiresAt: descriptor.dynamicShim
            ? Date.now() + DYNAMIC_SHIM_TTL_MS
            : Number.POSITIVE_INFINITY
        })
      }
    }
    return probed
  })()
  if (inFlightKey) {
    inFlightVersionReads.set(inFlightKey, run)
  }
  try {
    return await run
  } finally {
    if (inFlightKey && inFlightVersionReads.get(inFlightKey) === run) {
      inFlightVersionReads.delete(inFlightKey)
    }
  }
}
