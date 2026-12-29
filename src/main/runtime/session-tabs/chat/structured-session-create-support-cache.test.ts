import { afterEach, describe, expect, it, vi } from 'vitest'
import { notifyAgentsRefreshedOnHost } from '../../../preflight/agents-refreshed-on-host'
import type { LaunchEnvironmentSettings } from '../../agent-session/launch/structured-agent-launch-support'
import { StructuredCreateSupportCache } from './structured-session-create-support-cache'

afterEach(() => {
  vi.useRealTimers()
})

const location = {
  executionHostId: 'local' as const,
  wslDistro: null,
  workspaceId: 'w1',
  workspaceKind: 'folder' as const
}

describe('StructuredCreateSupportCache', () => {
  it('deduplicates concurrent probes, invalidates on settings/epoch changes, and never caches unsupported results', async () => {
    vi.useFakeTimers()
    const cache = new StructuredCreateSupportCache()
    let settings: LaunchEnvironmentSettings = {
      agentDefaultArgs: {},
      agentDefaultEnv: {},
      nativeChatInheritShellEnvironment: true,
      nativeChatShellEnvironmentVariables: [],
      httpProxyUrl: '',
      httpProxyBypassRules: ''
    }

    let runs = 0
    const gate = Promise.withResolvers<{ supported: boolean }>()
    const keyInput = () => ({
      placeKey: 'w:w1',
      location,
      agent: 'codex' as const,
      readSettings: () => settings
    })

    const first = cache.run(keyInput(), () => {
      runs += 1
      return gate.promise
    })
    const second = cache.run(keyInput(), async () => {
      runs += 1
      return { supported: true }
    })
    gate.resolve({ supported: true })
    expect(await Promise.all([first, second])).toEqual([{ supported: true }, { supported: true }])
    expect(runs).toBe(1)

    // Changing `agentDefaultArgs` misses the cache immediately.
    settings = { ...settings, agentDefaultArgs: { codex: '--profile alt' } }
    await cache.run(keyInput(), async () => {
      runs += 1
      return { supported: false, reason: 'chat-program' }
    })
    expect(runs).toBe(2)

    // `supported: false` is never cached.
    await cache.run(keyInput(), async () => {
      runs += 1
      return { supported: true }
    })
    expect(runs).toBe(3)

    // An agent refresh while a probe is in flight prevents stale-epoch writeback.
    await vi.advanceTimersByTimeAsync(2_000)
    const staleFlight = Promise.withResolvers<{ supported: boolean }>()
    const inFlight = cache.run(keyInput(), () => {
      runs += 1
      return staleFlight.promise
    })
    notifyAgentsRefreshedOnHost(true)
    staleFlight.resolve({ supported: true })
    await inFlight

    await cache.run(keyInput(), async () => {
      runs += 1
      return { supported: true }
    })
    expect(runs).toBe(5)
  })
})
