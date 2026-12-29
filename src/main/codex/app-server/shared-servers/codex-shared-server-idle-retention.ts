import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import { getSystemCodexHomePath } from '../../configuration/homes/codex-home-paths'
import type { CodexAppServerLaunch } from '../codex-app-server-connection'
import {
  codexSharedServerSpec,
  type CodexSharedServerFreshStartCheck,
  type CodexSharedServerOpenOptions
} from './codex-shared-server-key'
import type { CodexSharedServer } from './codex-shared-server'

/** Fast idle stop for unconfigured pools, draining relayed servers, and unused prewarms. */
const IDLE_SERVER_STOP_MS = 60_000
/** Cap empty-pool retention even when `nativeChatIdleStopMinutes` is set to Never (`0`). */
const MAX_IDLE_SERVER_STOP_MS = 30 * 60_000

export type CodexSharedServerPrewarmOptions = Pick<
  CodexSharedServerOpenOptions,
  'skillRoots' | 'launchAccount' | 'keepable' | 'freshStart'
> & {
  codexVersion: string
  signal?: AbortSignal
}

export class CodexSharedServerIdleTimers {
  private readonly timers = new Map<
    CodexSharedServer,
    { timer: ReturnType<typeof setTimeout>; delayMs: number }
  >()

  get size(): number {
    return this.timers.size
  }

  schedule(
    server: CodexSharedServer,
    idleStopMs: (() => number | null) | undefined,
    onExpire: (server: CodexSharedServer) => void
  ): void {
    const delayMs = resolveCodexPoolIdleDelayMs(server, idleStopMs)
    const existing = this.timers.get(server)
    if (existing) {
      // A draining deadline must never be pushed back; all other transitions (e.g. a new warm hold
      // extending a 60s unleased countdown back to 30m) replace the prior timer.
      if (server.draining && existing.delayMs <= delayMs) {
        return
      }
      clearTimeout(existing.timer)
      this.timers.delete(server)
    }
    const timer = setTimeout(() => {
      this.timers.delete(server)
      onExpire(server)
    }, delayMs)
    timer.unref?.()
    this.timers.set(server, { timer, delayMs })
  }

  cancel(server: CodexSharedServer): void {
    const existing = this.timers.get(server)
    if (existing) {
      clearTimeout(existing.timer)
      this.timers.delete(server)
    }
  }
}

function resolveCodexPoolIdleDelayMs(
  server: CodexSharedServer,
  idleStopMs: (() => number | null) | undefined
): number {
  if (server.draining || (!server.everLeased && server.warmHolds.size === 0)) {
    return IDLE_SERVER_STOP_MS
  }
  if (!idleStopMs) {
    return IDLE_SERVER_STOP_MS
  }
  let configured: number | null
  try {
    configured = idleStopMs()
  } catch {
    return IDLE_SERVER_STOP_MS
  }
  if (configured === null) {
    return MAX_IDLE_SERVER_STOP_MS
  }
  if (!Number.isFinite(configured) || configured <= 0) {
    return IDLE_SERVER_STOP_MS
  }
  return Math.min(Math.max(IDLE_SERVER_STOP_MS, configured), MAX_IDLE_SERVER_STOP_MS)
}

export function retireAuthMatchingCodexServers(
  servers: Iterable<CodexSharedServer[]>,
  codexHome: string,
  accountId: string | undefined,
  onServerFreed: (server: CodexSharedServer) => void
): void {
  const normalizedHome = normalizeRuntimePathForComparison(codexHome)
  for (const group of servers) {
    for (const server of group) {
      if (server.relayed?.attach) {
        continue
      }
      const matchesAccount = Boolean(
        accountId && server.spec.launchAccount?.accountId === accountId
      )
      const home =
        server.spec.launchAccount?.codexHome ??
        server.spec.launch.env?.CODEX_HOME ??
        (!server.spec.launch.envToDelete?.includes('CODEX_HOME') ? getSystemCodexHomePath() : null)
      if (
        !matchesAccount &&
        (home === null || normalizeRuntimePathForComparison(home) !== normalizedHome)
      ) {
        continue
      }
      server.draining = true
      server.authRetired = true
      if (!server.exited && server.leases.size === 0) {
        onServerFreed(server)
      }
    }
  }
}

async function selectOrStartFreshCodexServer(
  launch: CodexAppServerLaunch,
  spec: CodexSharedServer['spec'],
  freshStart: CodexSharedServerFreshStartCheck | undefined,
  liveServer: (spec: CodexSharedServer['spec']) => CodexSharedServer | undefined,
  startServer: (spec: CodexSharedServer['spec']) => CodexSharedServer,
  isAborted?: () => boolean
): Promise<CodexSharedServer | null> {
  const existing = liveServer(spec)
  if (existing) {
    return existing
  }
  if (freshStart) {
    const refusal = await freshStart(launch, spec.launch)
    if (isAborted?.()) {
      return null
    }
    const raced = liveServer(spec)
    if (raced) {
      return raced
    }
    const refused = refusal?.()
    if (refused) {
      throw refused
    }
  }
  return startServer(spec)
}

type PrewarmHost = {
  relaying(): boolean
  sample(): void
  liveServer(spec: CodexSharedServer['spec']): CodexSharedServer | undefined
  startServer(spec: CodexSharedServer['spec']): CodexSharedServer
  scheduleIdleStop(server: CodexSharedServer): void
  onServerFreed(server: CodexSharedServer): void
  freeUnleased(server: CodexSharedServer | null): void
  ready(server: CodexSharedServer): Promise<void>
}

export async function prewarmCodexSharedServer(
  host: PrewarmHost,
  launch: CodexAppServerLaunch,
  options: CodexSharedServerPrewarmOptions
): Promise<() => void> {
  const noop = (): void => {}
  if (options.signal?.aborted || !options.codexVersion) {
    return noop
  }
  const keepable = options.keepable !== false
  const launchSpec = await codexSharedServerSpec(
    launch,
    options.skillRoots,
    options.codexVersion,
    options.launchAccount
  )
  if (options.signal?.aborted) {
    return noop
  }
  const spec =
    keepable || !host.relaying() ? launchSpec : { ...launchSpec, key: `${launchSpec.key}:app` }
  host.sample()
  const server = await selectOrStartFreshCodexServer(
    launch,
    spec,
    options.freshStart,
    (candidate) => host.liveServer(candidate),
    (candidate) => host.startServer(candidate),
    () => Boolean(options.signal?.aborted)
  )
  if (!server || options.signal?.aborted || server.exited || server.draining) {
    host.freeUnleased(server)
    return noop
  }
  const hold = Symbol('codex-prewarm')
  server.warmHolds.add(hold)
  if (server.leases.size === 0) {
    host.scheduleIdleStop(server)
  }
  let released = false
  const release = (): void => {
    if (released) {
      return
    }
    released = true
    if (server.warmHolds.delete(hold) && !server.exited && server.leases.size === 0) {
      host.onServerFreed(server)
    }
  }
  const onAbort = (): void => release()
  options.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    await host.ready(server)
    if (options.signal?.aborted || server.closed) {
      release()
      return noop
    }
    return release
  } catch (error) {
    release()
    throw error
  } finally {
    options.signal?.removeEventListener('abort', onAbort)
  }
}
