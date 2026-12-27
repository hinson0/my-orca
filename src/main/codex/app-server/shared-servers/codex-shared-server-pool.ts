import {
  spawnCodexAppServerConnection,
  type CodexAppServerLaunch
} from '../codex-app-server-connection'
import type {
  CodexAppServerConnection,
  CodexAppServerConnectionHandlers
} from '../codex-app-server-connection-types'
import type {
  CodexSharedServerFreshStartCheck,
  CodexSharedServerOpenOptions
} from './codex-shared-server-key'
export type { CodexSharedServerFreshStartCheck, CodexSharedServerOpenOptions }
import {
  CodexSharedServerIdleTimers,
  MAX_IDLE_SERVER_STOP_MS,
  prewarmCodexSharedServer,
  retireAuthMatchingCodexServers,
  type CodexSharedServerPrewarmOptions
} from './codex-shared-server-prewarm'
export { MAX_IDLE_SERVER_STOP_MS, type CodexSharedServerPrewarmOptions }
import { CodexSharedServer } from './codex-shared-server'
import type { CodexSharedServerProcessSweep } from './codex-shared-server-chat-workload'
import { CodexSharedServerMemoryCeiling } from './codex-shared-server-memory-ceiling'
import { CodexSharedServerWindowsJob } from './codex-shared-server-windows-job'
import {
  onProviderRelayQuit,
  providerRelayQuitting,
  providerRelayRouteInstalled
} from '../../../provider-relay/app-provider-relays'
import { codexSharedRelayChatKey, onCodexSharedRelayChats } from './codex-shared-server-relay'
import {
  codexAccountMatches,
  codexPooledRunOf,
  sameCodexRun,
  type CodexAccountTarget,
  type CodexPooledRun
} from './codex-shared-server-kept-runs'
import { CodexKeptServers } from './codex-shared-server-kept-servers'
import { cleanKept, preparePlacedRun, type KeptChat } from './codex-shared-server-kept-cleanup'
import { reportCodexSharedServerProblem } from '../codex-server-launch-telemetry'
import { codexSharedServerProblemFacts } from './codex-shared-server-problem-facts'
import { openCodexSharedServer } from './codex-shared-server-open'

let configuredPoolIdleStopMs: (() => number | null) | undefined

/** One server per launch key serves every chat on it; a new one starts only once it drains. */
export class CodexSharedServerPool {
  private readonly servers = new Map<string, CodexSharedServer[]>()
  private readonly idleTimers = new CodexSharedServerIdleTimers()
  /** Out of selection, kept until their exit is proven so none is orphaned. */
  private readonly stopping = new Set<CodexSharedServer>()
  /** Stops that couldn't prove an exit, retried when the next chat opens. */
  private readonly unproven = new Set<CodexSharedServer>()
  /** Windows: settles once the server's tree is proven held in its job, after it is ready. */
  private readonly contained = new WeakMap<CodexSharedServer, Promise<void>>()
  private readonly ceiling = new CodexSharedServerMemoryCeiling(
    () => this.allServers(),
    (server) => this.onServerFreed(server)
  )
  /** Relayed servers by relay, and the kept ones a chat's run is on. */
  readonly kept = new CodexKeptServers({
    track: (server) => this.track(server),
    freed: (server) => this.onServerFreed(server),
    sweep: () => this.sweep
  })

  constructor(
    private readonly connect?: typeof spawnCodexAppServerConnection,
    private readonly sweep?: CodexSharedServerProcessSweep,
    /** Windows: each server's job; null when one can't be made. Undefined elsewhere. */
    private readonly createWindowsJob?: () => CodexSharedServerWindowsJob | null | undefined,
    /** Configured chat idle-stop window (`null` means Never, capped at 30 minutes). */
    private idleStopMs?: () => number | null
  ) {
    onProviderRelayQuit(() => {
      this.kept.clearProofs()
      for (const server of this.allServers()) {
        server.keep.settleQuit()
      }
    })
  }

  setIdleStopMs(idleStopMs: (() => number | null) | undefined): void {
    this.idleStopMs = idleStopMs
  }

  /** The daemon runs servers where it can (never for an injected test spawn). */
  private get relaying(): boolean {
    return !this.connect && providerRelayRouteInstalled()
  }

  open(
    launch: CodexAppServerLaunch,
    handlers: CodexAppServerConnectionHandlers,
    options: CodexSharedServerOpenOptions
  ): Promise<CodexAppServerConnection> {
    return openCodexSharedServer(
      {
        relaying: () => this.relaying,
        kept: this.kept,
        sample: () => {
          this.ceiling.sampleIfStale()
          for (const server of this.unproven) {
            this.stop(server)
          }
        },
        liveServer: (spec) => this.liveServer(spec),
        startServer: (spec) => this.startServer(spec),
        cancelIdleStop: (server) => this.cancelIdleStop(server),
        freeUnleased: (server) => this.freeUnleased(server),
        ready: (server) => this.contained.get(server) ?? server.ready
      },
      launch,
      handlers,
      options
    )
  }

  /** Ensures a matching shared server has completed `initialize` without leasing a thread or placing a run. */
  prewarm(
    launch: CodexAppServerLaunch,
    options: CodexSharedServerPrewarmOptions
  ): Promise<() => void> {
    return prewarmCodexSharedServer(
      {
        relaying: () => this.relaying,
        sample: () => this.ceiling.sampleIfStale(),
        liveServer: (spec) => this.liveServer(spec),
        startServer: (spec) => this.startServer(spec),
        scheduleIdleStop: (server) => this.scheduleIdleStop(server),
        onServerFreed: (server) => this.onServerFreed(server),
        freeUnleased: (server) => this.freeUnleased(server),
        ready: (server) => this.contained.get(server) ?? server.ready
      },
      launch,
      options
    )
  }

  /** Stops an unopened kept chat's threads on its shared server (or confirms the server is gone). */
  stopKeptChat(input: KeptChat): Promise<boolean> {
    return cleanKept(this.cleanupHost, input)
  }

  canPassivelyRestore(sessionId: string, run: CodexPooledRun): boolean {
    return sameCodexRun(run, codexPooledRunOf(sessionId)) && !this.kept.partial(sessionId, run)
  }

  preparePlacedRun(
    sessionId: string,
    target: CodexAccountTarget,
    start: NonNullable<CodexSharedServerOpenOptions['start']>,
    root: string | null
  ): Promise<boolean> {
    return preparePlacedRun(this.cleanupHost, sessionId, target, start, root)
  }

  /** Marks pooled servers for `codexHome` (or `accountId`) as auth-retired so no chat joins them
   *  and idle non-relayed ones stop immediately. */
  retireAuthForHome(codexHome: string, accountId?: string): void {
    retireAuthMatchingCodexServers(this.servers.values(), codexHome, accountId, (server) =>
      this.onServerFreed(server)
    )
  }

  private readonly cleanupHost = {
    kept: this.kept,
    freeUnleased: (server: CodexSharedServer) => this.freeUnleased(server),
    cancelIdleStop: (server: CodexSharedServer) => this.cancelIdleStop(server)
  }

  private freeUnleased(server: CodexSharedServer | null): void {
    if (server && !server.exited && server.leases.size === 0) {
      this.onServerFreed(server)
    }
  }

  private allServers(): CodexSharedServer[] {
    return [...[...this.servers.values()].flat(), ...this.stopping]
  }

  private liveServer(spec: CodexSharedServer['spec']): CodexSharedServer | undefined {
    return this.servers
      .get(spec.key)
      ?.find(
        (server) =>
          !server.draining && !server.relayed?.attach && codexAccountMatches(spec, server.spec)
      )
  }

  private startServer(spec: CodexSharedServer['spec']): CodexSharedServer {
    const willRelay = this.relaying && !spec.key.endsWith(':app')
    const createJob =
      this.createWindowsJob ??
      (process.platform === 'win32' ? () => CodexSharedServerWindowsJob.create() : undefined)
    const prepared = CodexSharedServerWindowsJob.prepareStart(
      willRelay,
      this.connect ?? spawnCodexAppServerConnection,
      createJob
    )
    const server = new CodexSharedServer(
      spec,
      (ended) => this.onServerFreed(ended),
      prepared.connect,
      this.sweep,
      willRelay ? { chatKey: codexSharedRelayChatKey(spec.key) } : undefined,
      prepared.wrapRelayed
    )
    this.track(server)
    const held = prepared.watchContainment(server, () => this.stop(server))
    if (held) {
      this.contained.set(server, held)
    }
    return server
  }

  private track(server: CodexSharedServer): CodexSharedServer {
    if (server.relayed?.attach) {
      server.everLeased = true
    }
    server.ready.catch(() => this.remove(server))
    const group = this.servers.get(server.spec.key) ?? []
    group.push(server)
    this.servers.set(server.spec.key, group)
    this.kept.noteAttached(server)
    return server
  }

  private scheduleIdleStop(server: CodexSharedServer): void {
    this.idleTimers.schedule(server, this.idleStopMs, (expired) => {
      if (expired.leases.size > 0 || providerRelayQuitting()) {
        return
      }
      if (expired.relay) {
        void this.retireRelayed(expired)
      } else {
        this.stop(expired)
      }
    })
  }

  /** Called when a chat leaves a server or the server exits. */
  private onServerFreed(server: CodexSharedServer): void {
    if (server.exited) {
      this.remove(server)
      this.stopping.delete(server)
      this.unproven.delete(server)
      return
    }
    server.keep.settleQuit()
    if (providerRelayQuitting() || server.leases.size > 0) {
      return
    }
    // A relayed one may run kept work of chats not open here: Codex says, after the idle wait.
    if (server.draining && !server.relay) {
      this.stop(server)
      return
    }
    this.scheduleIdleStop(server)
  }

  private cancelIdleStop(server: CodexSharedServer): void {
    this.idleTimers.cancel(server)
  }

  /** Goes back to its daemon with the work Codex reports, which stops it a minute after nothing
   *  runs. Never stopped here: the read is a snapshot (a helper's start can reach Orca after its
   *  parent's idle reply), and only the daemon counts every line after it (acks are held). */
  private async retireRelayed(server: CodexSharedServer): Promise<void> {
    const open = await server.keep.fencedOpenWork()
    if (server.leases.size > 0 || providerRelayQuitting() || server.exited) {
      server.keep.unfence()
      return
    }
    this.handBack(server, open)
  }

  /** Its daemon idle-stops it once nothing runs; a later open of one of its chats reattaches it. */
  private handBack(server: CodexSharedServer, open: Record<string, string[][]> | null): void {
    this.remove(server)
    void this.kept.handBack(server, open).then((handed) => {
      if (handed) {
        server.exitedWith(new Error('codex app-server handed back to its daemon'))
      } else if (!server.exited) {
        this.stop(server)
      }
    })
  }

  private stop(server: CodexSharedServer): void {
    this.remove(server)
    this.stopping.add(server)
    this.unproven.delete(server)
    void server.stop().then((proven) => {
      if (proven || server.exited || server.leases.size > 0) {
        this.stopping.delete(server)
        return
      }
      // No timer: its exit clears it, and the next chat to open retries the stop.
      console.warn(`[codex-shared-server] pid ${server.pid ?? '?'} has not proven its exit`)
      reportCodexSharedServerProblem('stop_unproven', codexSharedServerProblemFacts(server, 'stop'))
      this.unproven.add(server)
    })
  }

  private remove(server: CodexSharedServer): void {
    this.cancelIdleStop(server)
    this.kept.forget(server)
    const group = this.servers.get(server.spec.key)
    if (!group) {
      return
    }
    const remaining = group.filter((candidate) => candidate !== server)
    if (remaining.length > 0) {
      this.servers.set(server.spec.key, remaining)
    } else {
      this.servers.delete(server.spec.key)
    }
  }
}

let pool: CodexSharedServerPool | null = null

export function configureSharedCodexServerPool(o: { idleStopMs?: () => number | null }): void {
  configuredPoolIdleStopMs = o.idleStopMs
  pool?.setIdleStopMs(o.idleStopMs)
}

/** Built on the first shared open, so a host that never opts in never creates it. */
export function sharedCodexServerPool(): CodexSharedServerPool {
  pool ??= new CodexSharedServerPool(undefined, undefined, undefined, configuredPoolIdleStopMs)
  return pool
}

onCodexSharedRelayChats({
  holds: (chatKey, relayId) => pool?.kept.holds(chatKey, relayId) ?? true
})
export function pruneSharedCodexProofs(sessionIds: readonly string[]): void {
  for (const id of sessionIds) {
    pool?.kept.prune(id)
  }
}

export function retireSharedCodexServersForAuth(codexHome: string, accountId?: string): void {
  pool?.retireAuthForHome(codexHome, accountId)
}
