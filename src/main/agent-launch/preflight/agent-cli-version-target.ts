import { lstat, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve, win32 } from 'node:path'
import {
  assertStructuredAgentResolutionCurrent,
  bareCommandAbsentFromSpawnPath,
  type StructuredAgentResolutionOperation
} from '../../native-chat/agent-launch/structured-agent-command-resolution'
import { agentExecutableStamp } from '../../native-chat/agent-model-catalog/agent-model-catalog-input-stamp'
import {
  openLocalRegularFile,
  readLocalFilePrefix
} from '../../filesystem/local-file-io/local-regular-file-read'
import {
  boundWindowsPathEnv,
  firstWindowsPathKey
} from '../../../shared/shell/launch/windows-path-budget'
import { isRunnableCommandAsync } from '../../../shared/shell/command-resolution/cli-fs-reads'
import {
  resolveCliCommandAsync,
  withCliRuntimeOnPathAsync
} from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import {
  pathEnvRelativeTo,
  stripWindowsPathQuotes
} from '../../../shared/shell/command-resolution/node-cli-command-resolution'
import { readWindowsDiscoveryPath } from '../../pty/environment/windows-app-path'
import type { AgentCliVersionInput } from './agent-cli-version-probe'

const EXPLICIT_WINDOWS_EXEC_EXT = /\.(com|exe|cmd|bat)$/i
const NATIVE_HEADER_BYTES = 16
const MACHO_MAGICS = new Set([
  0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe, 0xbebafeca, 0xcafebabf, 0xbfbafeca
])
const CWD_SENSITIVE_SHIM_PATH =
  /[\\/](?:shims|(?:\.?volta|\.proto|aquaproj-aqua|\.hermit)[\\/]bin)[\\/]/i
const SHIM_MANAGER_BINARY =
  /(?:^|[\\/])(?:mise|rtx|asdf|volta-shim|proto-shim|aqua|aqua-proxy|anyenv|nodenv|pyenv|rbenv|fnm|hermit|vfox|devbox|flox|direnv|pkgx|pixi|shim)(?:\.exe)?$/i

export type ReadyVersionProbeSpawn = {
  kind: 'ready'
  windows: boolean
  spawnEnv: NodeJS.ProcessEnv
  spawnProgram: string
  resolvedProgram: string | null
}

export type ResolvedVersionProbeSpawn = { kind: 'absent' } | ReadyVersionProbeSpawn

export type VersionCacheDescriptor =
  | { kind: 'resolved'; key: string; dynamicShim: boolean; resolved: ReadyVersionProbeSpawn }
  | { kind: 'absent' }
  | { kind: 'unreadable'; resolved: ReadyVersionProbeSpawn }

export async function resolveBareWindowsDiscoveryProgram(
  program: string,
  pathEnv: string | undefined,
  signal?: AbortSignal
): Promise<string | null> {
  if (!pathEnv) {
    return null
  }
  const names = EXPLICIT_WINDOWS_EXEC_EXT.test(program)
    ? [program]
    : [`${program}.com`, `${program}.exe`]
  for (const rawEntry of pathEnv.split(';')) {
    const dir = stripWindowsPathQuotes(rawEntry.trim()).trim()
    if (!dir || !win32.isAbsolute(dir)) {
      continue
    }
    const usesWinSeparators = dir.includes('\\') || /^[a-z]:/i.test(dir)
    for (const name of names) {
      const candidate = usesWinSeparators ? win32.join(dir, name) : join(dir, name)
      if (await isRunnableCommandAsync('win32', candidate, { signal })) {
        return candidate
      }
    }
  }
  return null
}

export async function resolveVersionProbeSpawn(
  input: Pick<AgentCliVersionInput, 'program' | 'cwd' | 'env'>,
  operation?: StructuredAgentResolutionOperation
): Promise<ResolvedVersionProbeSpawn> {
  const windows = process.platform === 'win32'
  const sourceEnv = input.env ?? process.env
  let spawnEnv = windows ? { ...sourceEnv } : sourceEnv
  boundWindowsPathEnv(spawnEnv)
  const baseCwd = input.cwd ?? process.cwd()
  if (/[\\/]/.test(input.program) || (windows && input.program.includes(':'))) {
    return {
      kind: 'ready',
      windows,
      spawnEnv,
      spawnProgram: input.program,
      resolvedProgram: resolve(baseCwd, input.program)
    }
  }
  const pathKey = windows ? firstWindowsPathKey(spawnEnv) : undefined
  const spawnPath = pathKey ? spawnEnv[pathKey] : (spawnEnv.PATH ?? spawnEnv.Path)
  if (windows) {
    const rawPathKey = firstWindowsPathKey(sourceEnv)
    const discoveryPath =
      readWindowsDiscoveryPath(sourceEnv, 'win32', rawPathKey) ??
      (rawPathKey ? sourceEnv[rawPathKey] : undefined)
    const found = await resolveBareWindowsDiscoveryProgram(
      input.program,
      discoveryPath ?? spawnPath,
      operation?.signal
    )
    assertStructuredAgentResolutionCurrent(operation)
    if (!found || !win32.isAbsolute(found)) {
      return { kind: 'absent' }
    }
    if (discoveryPath !== undefined && discoveryPath !== spawnPath) {
      spawnEnv = await withCliRuntimeOnPathAsync(found, spawnEnv, {
        platform: 'win32',
        signal: operation?.signal
      })
      assertStructuredAgentResolutionCurrent(operation)
      boundWindowsPathEnv(spawnEnv)
    }
    return { kind: 'ready', windows, spawnEnv, spawnProgram: found, resolvedProgram: found }
  }
  if (await bareCommandAbsentFromSpawnPath(input.program, spawnPath, baseCwd, operation?.signal)) {
    assertStructuredAgentResolutionCurrent(operation)
    return { kind: 'absent' }
  }
  assertStructuredAgentResolutionCurrent(operation)
  const found = await resolveCliCommandAsync(input.program, {
    pathEnv: pathEnvRelativeTo(spawnPath, baseCwd),
    installDirAllowed: () => false,
    ...(operation?.signal ? { signal: operation.signal } : {})
  })
  assertStructuredAgentResolutionCurrent(operation)
  return {
    kind: 'ready',
    windows,
    spawnEnv,
    spawnProgram: input.program,
    resolvedProgram: isAbsolute(found) ? found : null
  }
}

async function isNativeBinaryTarget(filePath: string): Promise<boolean> {
  const opened = await openLocalRegularFile(filePath).catch(() => null)
  if (!opened) {
    return false
  }
  try {
    const prefix = await readLocalFilePrefix(opened.handle, NATIVE_HEADER_BYTES)
    if (prefix.length >= 4) {
      if (prefix[0] === 0x7f && prefix[1] === 0x45 && prefix[2] === 0x4c && prefix[3] === 0x46) {
        return true
      }
      const magic = prefix.readUInt32BE(0)
      if (MACHO_MAGICS.has(magic)) {
        return true
      }
      if (magic === 0xcafebabe && prefix.length >= 8) {
        // Disambiguate fat Mach-O (nfat_arch <= 16) from Java .class bytecode sharing 0xCAFEBABE.
        const nfatArch = prefix.readUInt32BE(4)
        return nfatArch > 0 && nfatArch <= 16
      }
    }
    return (
      prefix.length >= 2 && prefix[0] === 0x4d && prefix[1] === 0x5a && /\.exe$/i.test(filePath)
    )
  } catch {
    return false
  } finally {
    await opened.handle.close().catch(() => undefined)
  }
}

async function hasPnpmShimSidecar(filePath: string): Promise<boolean> {
  const dir = dirname(filePath)
  const base = basename(filePath)
  const stem = base.replace(/\.exe$/i, '')
  const names =
    stem === base
      ? [`.pnpm-shim-v1-${base}-target`]
      : [`.pnpm-shim-v1-${stem}-target`, `.pnpm-shim-v1-${base}-target`]
  for (const name of names) {
    const exists = await stat(join(dir, name)).then(
      () => true,
      () => false
    )
    if (exists) {
      return true
    }
  }
  return false
}

// Matches agentExecutableStamp tuple [execStamp, scriptStamp, packageExtras].
function stampHasStaticWrapperTarget(executableStamp: string): boolean {
  try {
    const parsed: unknown = JSON.parse(executableStamp)
    return (
      Array.isArray(parsed) &&
      (parsed[1] !== null || (Array.isArray(parsed[2]) && parsed[2].length > 0))
    )
  } catch {
    return false
  }
}

function isKnownShimPath(filePath: string): boolean {
  return CWD_SENSITIVE_SHIM_PATH.test(filePath) || SHIM_MANAGER_BINARY.test(filePath)
}

export async function statVersionCacheTarget(
  resolved: ReadyVersionProbeSpawn,
  prefixArgs: readonly string[],
  baseCwd: string
): Promise<{ kind: 'resolved'; key: string; dynamicShim: boolean } | { kind: 'unreadable' }> {
  const { windows, spawnEnv, resolvedProgram } = resolved
  if (!resolvedProgram) {
    return { kind: 'unreadable' }
  }
  try {
    const [entryStat, targetPath, executableStamp] = await Promise.all([
      lstat(resolvedProgram),
      realpath(resolvedProgram),
      agentExecutableStamp({ command: resolvedProgram, prefixArgs, cwd: baseCwd, env: spawnEnv })
    ])
    if (!executableStamp) {
      return { kind: 'unreadable' }
    }
    const targetStat = targetPath === resolvedProgram ? entryStat : await stat(targetPath)
    const knownShimPath = isKnownShimPath(resolvedProgram) || isKnownShimPath(targetPath)
    const staticExecutable =
      !knownShimPath &&
      !(await hasPnpmShimSidecar(resolvedProgram)) &&
      (stampHasStaticWrapperTarget(executableStamp) || (await isNativeBinaryTarget(targetPath)))
    const dynamicShim = !staticExecutable
    const norm = (value: string): string => (windows ? value.toLowerCase() : value)
    const statStamp = (fileStat: typeof entryStat) => [
      fileStat.dev,
      fileStat.ino,
      fileStat.size,
      fileStat.mtimeMs,
      windows ? 0 : fileStat.mode
    ]
    const key = JSON.stringify([
      norm(resolvedProgram),
      statStamp(entryStat),
      norm(targetPath),
      statStamp(targetStat),
      executableStamp,
      prefixArgs,
      dynamicShim ? norm(baseCwd) : ''
    ])
    return { kind: 'resolved', key, dynamicShim }
  } catch {
    return { kind: 'unreadable' }
  }
}

export async function resolveVersionCacheDescriptor(
  input: AgentCliVersionInput
): Promise<VersionCacheDescriptor> {
  const { prefixArgs = [], operation } = input
  const baseCwd = input.cwd ?? process.cwd()
  const resolved = await resolveVersionProbeSpawn(input, operation)
  if (resolved.kind === 'absent') {
    return { kind: 'absent' }
  }
  const target = await statVersionCacheTarget(resolved, prefixArgs, baseCwd)
  return target.kind === 'resolved' ? { ...target, resolved } : { kind: 'unreadable', resolved }
}
