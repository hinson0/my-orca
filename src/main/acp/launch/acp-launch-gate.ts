// Fence chat starts during host account/runtime changes to prevent stale writes or deleted-file use.

import { posix, win32 } from 'node:path'
import '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { AgentSessionPreSpawnError } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import type { ProviderAcquisitionConnection } from '../../provider-process/provider-acquisition-starts'
import {
  agentSessionAccountHomePath,
  type AgentSessionAccountHome
} from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'

export type AcpSpawnWindowPriority = 'session' | 'listing'

export type AcpSpawnWindowOptions =
  | { priority?: 'session'; onPreempt?: never }
  | { priority: 'listing'; onPreempt?: () => void }

type SpawnWindowHolder = {
  priority: AcpSpawnWindowPriority
  onPreempt?: () => void
  preempted: boolean
}

type SpawnWindowWaiter = {
  priority: AcpSpawnWindowPriority
  onPreempt?: () => void
  grant: () => void
}

type SpawnWindowState = {
  holder: SpawnWindowHolder
  waiters: SpawnWindowWaiter[]
}

/** Account-home key for startup serialization; another home never waits on this one. */
export function acpSpawnWindowKey(
  home: AgentSessionAccountHome | undefined,
  platform: NodeJS.Platform = process.platform
): string {
  if (!home) {
    return ''
  }
  const raw = agentSessionAccountHomePath(home)
  if (raw === null) {
    return JSON.stringify(home)
  }
  const normalized = (platform === 'win32' ? win32.normalize(raw) : posix.normalize(raw)).replace(
    /[\\/]+$/,
    ''
  )
  const key = normalized || raw
  return platform === 'win32' ? key.toLowerCase() : key
}

/** Holds `gate`'s account spawn window across `spawn`; releases on failure unless handed off. */
export async function withAcpSpawnWindow<T>(
  gate: AcpLaunchGate | undefined,
  accountHome: AgentSessionAccountHome | undefined,
  signal: AbortSignal | undefined,
  onPreSpawnAbort: () => void,
  spawn: (release: () => void, handoff: () => () => void, info: { waited: boolean }) => Promise<T>
): Promise<T> {
  if (!gate) {
    const noop = (): void => {}
    return spawn(noop, () => noop, { waited: false })
  }
  let releaseWindow: (() => void) | undefined
  let waited = false
  try {
    const acquired = await gate.enterSpawnWindowDetailed(acpSpawnWindowKey(accountHome), signal)
    releaseWindow = acquired.release
    waited = acquired.waited
  } catch (error) {
    onPreSpawnAbort()
    throw new AgentSessionPreSpawnError(error)
  }
  const release = (): void => {
    const fn = releaseWindow
    releaseWindow = undefined
    fn?.()
  }
  let handedOff = false
  try {
    return await spawn(
      release,
      () => {
        handedOff = true
        return release
      },
      { waited }
    )
  } catch (error) {
    if (!handedOff) {
      release()
    }
    throw error
  }
}

export class AcpLaunchGate {
  private operating = false
  private readonly starts = new Map<AbortController, Promise<void>>()
  private readonly spawnWindows = new Map<string, SpawnWindowState>()
  private readonly retained = new Set<ProviderAcquisitionConnection>()
  private readonly refusal: string

  constructor(
    private readonly label: string,
    /** Sees every process started here, as it starts. */
    private readonly onRetain?: (connection: ProviderAcquisitionConnection) => void
  ) {
    this.refusal = `${label}'s setup is changing on this host. Try again after it finishes.`
  }

  /** Refuses starts during an operation and aborts existing starts when one begins. */
  enter(signal: AbortSignal | undefined): { signal: AbortSignal; leave: () => void } {
    if (this.operating) {
      throw new AgentSessionPreSpawnError(new Error(this.refusal), {
        reason: 'accountSwitchInProgress'
      })
    }
    const controller = new AbortController()
    const left = Promise.withResolvers<void>()
    this.starts.set(controller, left.promise)
    return {
      signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      leave: () => {
        this.starts.delete(controller)
        left.resolve()
      }
    }
  }

  /**
   * Serializes cold starts on the same account home from spawn until the session opens (or its
   * child exits). Aborting a queued waiter leaves the queue immediately; once held, the caller's
   * cleanup owns release so the next process cannot overlap an exiting one.
   */
  enterSpawnWindow(
    key: string,
    signal?: AbortSignal,
    options?: AcpSpawnWindowOptions
  ): Promise<() => void> {
    return this.acquireSpawnWindow(key, signal, options, (release) => release)
  }

  enterSpawnWindowDetailed(
    key: string,
    signal?: AbortSignal,
    options?: AcpSpawnWindowOptions
  ): Promise<{ release: () => void; waited: boolean }> {
    return this.acquireSpawnWindow(key, signal, options, (release, waited) => ({ release, waited }))
  }

  private acquireSpawnWindow<T>(
    key: string,
    signal: AbortSignal | undefined,
    options: AcpSpawnWindowOptions | undefined,
    mapResult: (release: () => void, waited: boolean) => T
  ): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(signal.reason ?? new Error('aborted'))
    }
    const priority = options?.priority ?? 'session'
    const existing = this.spawnWindows.get(key)
    if (!existing) {
      const state: SpawnWindowState = {
        holder: {
          priority,
          onPreempt: options?.onPreempt,
          preempted: false
        },
        waiters: []
      }
      this.spawnWindows.set(key, state)
      return Promise.resolve(mapResult(this.createSpawnWindowRelease(key, state), false))
    }
    return new Promise<T>((resolve, reject) => {
      let settled = false
      const { waiters } = existing
      const onAbort = (): void => {
        if (settled) {
          return
        }
        settled = true
        const index = waiters.indexOf(waiter)
        if (index !== -1) {
          waiters.splice(index, 1)
        }
        reject(signal?.reason ?? new Error('aborted'))
      }
      const waiter: SpawnWindowWaiter = {
        priority,
        onPreempt: options?.onPreempt,
        grant: () => {
          if (settled) {
            return
          }
          settled = true
          signal?.removeEventListener('abort', onAbort)
          if (signal?.aborted) {
            this.releaseSpawnWindow(key, existing)
            reject(signal.reason ?? new Error('aborted'))
            return
          }
          resolve(mapResult(this.createSpawnWindowRelease(key, existing), true))
        }
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      if (signal?.aborted) {
        onAbort()
        return
      }
      const insertAt =
        priority === 'session' ? waiters.findIndex((queued) => queued.priority === 'listing') : -1
      if (insertAt === -1) {
        waiters.push(waiter)
      } else {
        waiters.splice(insertAt, 0, waiter)
      }
      if (priority === 'session') {
        this.preemptHolder(existing.holder)
      }
    })
  }

  private createSpawnWindowRelease(key: string, state: SpawnWindowState): () => void {
    let released = false
    return () => {
      if (released) {
        return
      }
      released = true
      this.releaseSpawnWindow(key, state)
    }
  }

  private preemptHolder(holder: SpawnWindowHolder): void {
    if (holder.priority !== 'listing' || holder.preempted) {
      return
    }
    holder.preempted = true
    try {
      holder.onPreempt?.()
    } catch {
      // Preemption is advisory; cleanup release still governs the window.
    }
  }

  private releaseSpawnWindow(key: string, state: SpawnWindowState): void {
    const next = state.waiters.shift()
    if (next) {
      state.holder = {
        priority: next.priority,
        onPreempt: next.onPreempt,
        preempted: false
      }
      next.grant()
      if (state.waiters.some((queued) => queued.priority === 'session')) {
        this.preemptHolder(state.holder)
      }
      return
    }
    if (this.spawnWindows.get(key) === state) {
      this.spawnWindows.delete(key)
    }
  }

  /** Retain spawned children even after acquisition finishes, before their chats are loaded. */
  retain(connection: ProviderAcquisitionConnection): void {
    this.onRetain?.(connection)
    this.retained.add(connection)
    connection.onExit(() => this.retained.delete(connection))
  }

  /** Stop starts, live chats and (unless opted out) retained root processes before setup changes. */
  async run<T>(
    stopLive: () => Promise<void>,
    work: () => Promise<T>,
    options?: { stopRetained?: boolean }
  ): Promise<T> {
    if (this.operating) {
      throw new Error(this.refusal)
    }
    this.operating = true
    try {
      const starts = [...this.starts]
      starts.forEach(([controller]) => controller.abort())
      await Promise.all(starts.map(([, left]) => left))
      await stopLive()
      if (options?.stopRetained !== false) {
        await this.stopRetained()
      }
      return await work()
    } finally {
      this.operating = false
    }
  }

  private async stopRetained(): Promise<void> {
    const owners = [...this.retained]
    const closes = await Promise.allSettled(owners.map((owner) => owner.close()))
    closes.forEach((close, index) => {
      const result = close.status === 'fulfilled' ? close.value : false
      if (typeof result === 'boolean' ? result : result.root === 'exited') {
        this.retained.delete(owners[index])
      }
    })
    if (this.retained.size > 0) {
      throw new Error(`${this.label} could not be stopped on this host. Try again.`)
    }
  }
}
