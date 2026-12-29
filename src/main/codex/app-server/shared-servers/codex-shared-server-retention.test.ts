import { afterEach, describe, expect, it, vi } from 'vitest'
import { installProviderRelayRoute } from '../../../provider-relay/app-provider-relays'
import { CodexSharedServer } from './codex-shared-server'
import { chat, fakeCodex, launch } from './codex-shared-server-pool-fixture'
import {
  leaseOf,
  relayedPool,
  resetScriptedRelays,
  scriptedRelays
} from './codex-shared-server-relayed.test-fixture'

vi.mock('../codex-app-server-relay', async (original) =>
  (await import('./codex-shared-server-relayed.test-fixture')).withScriptedRelay(await original())
)

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  installProviderRelayRoute(null)
  resetScriptedRelays()
})

describe('CodexSharedServerPool capped idle retention and empty-tab prewarm', () => {
  it('honors finite idle windows (<30m and 30m) and caps >30m and Never at 30 minutes', async () => {
    vi.useFakeTimers()
    const { servers, pool } = fakeCodex()

    pool.setIdleStopMs(() => 15 * 60_000)
    const first = await pool.open(launch(), chat().handlers, { sessionId: 'a', skillRoots: [] })
    await first.close()
    await vi.advanceTimersByTimeAsync(15 * 60_000 - 1)
    expect(servers).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    const second = await pool.open(launch(), chat().handlers, { sessionId: 'b', skillRoots: [] })
    expect(servers).toHaveLength(2)

    for (const configured of [60 * 60_000, null] as const) {
      pool.setIdleStopMs(() => configured)
      const active =
        servers.length === 2
          ? second
          : await pool.open(launch(), chat().handlers, { sessionId: 'next', skillRoots: [] })
      const countBefore = servers.length
      await active.close()
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      const reused = await pool.open(launch(), chat().handlers, {
        sessionId: 'reused',
        skillRoots: []
      })
      expect(servers).toHaveLength(countBefore)
      await reused.close()

      await vi.advanceTimersByTimeAsync(30 * 60_000 - 1)
      await vi.advanceTimersByTimeAsync(1)
      const afterCap = await pool.open(launch(), chat().handlers, {
        sessionId: 'after-cap',
        skillRoots: []
      })
      expect(servers).toHaveLength(countBefore + 1)
      await afterCap.close()
      await vi.advanceTimersByTimeAsync(30 * 60_000)
    }
  })

  it('prewarms only initialize, extends a 60s close timer when a new empty tab opens, and joins the next chat', async () => {
    vi.useFakeTimers()
    const { servers, pool } = fakeCodex()
    pool.setIdleStopMs(() => 30 * 60_000)

    const releaseFirstTab = await pool.prewarm(launch(), {
      skillRoots: [],
      codexVersion: 'codex-cli 0.167.0'
    })
    expect(servers).toHaveLength(1)
    expect(servers[0]!.requests.map((request) => request.method)).toEqual(['initialize'])

    releaseFirstTab()
    await vi.advanceTimersByTimeAsync(55_000)
    const releaseSecondTab = await pool.prewarm(launch(), {
      skillRoots: [],
      codexVersion: 'codex-cli 0.167.0'
    })
    await vi.advanceTimersByTimeAsync(10_000)
    const conn = await pool.open(launch(), chat().handlers, { sessionId: 'a', skillRoots: [] })
    releaseSecondTab()
    expect(servers).toHaveLength(1)
    await conn.close()
    await vi.advanceTimersByTimeAsync(30 * 60_000)

    const releaseUnused = await pool.prewarm(launch(), {
      skillRoots: [],
      codexVersion: 'codex-cli 0.167.0'
    })
    expect(servers).toHaveLength(2)
    releaseUnused()
    await vi.advanceTimersByTimeAsync(60_000)
    const afterUnused = await pool.open(launch(), chat().handlers, {
      sessionId: 'b',
      skillRoots: []
    })
    expect(servers).toHaveLength(3)
    await afterUnused.close()
    await vi.advanceTimersByTimeAsync(30 * 60_000)

    // An open empty tab under Never (`null`) still obeys the 30-minute hard cap.
    pool.setIdleStopMs(() => null)
    await pool.prewarm(launch(), {
      skillRoots: [],
      codexVersion: 'codex-cli 0.167.0'
    })
    expect(servers).toHaveLength(4)
    await vi.advanceTimersByTimeAsync(30 * 60_000 - 1)
    const beforeCap = await pool.open(launch(), chat().handlers, {
      sessionId: 'before-30m-cap',
      skillRoots: []
    })
    expect(servers).toHaveLength(4)
    await beforeCap.close()
    await vi.advanceTimersByTimeAsync(30 * 60_000)

    const releaseUnclosedPrewarm = await pool.prewarm(launch(), {
      skillRoots: [],
      codexVersion: 'codex-cli 0.167.0'
    })
    expect(servers).toHaveLength(5)
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    releaseUnclosedPrewarm()
    const afterUnclosedCap = await pool.open(launch(), chat().handlers, {
      sessionId: 'after-unclosed-30m-cap',
      skillRoots: []
    })
    expect(servers).toHaveLength(6)
    await afterUnclosedCap.close()
  })

  it('stops an unused relayed prewarm directly in 60s without detaching it to the daemon', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const pool = relayedPool(async () => true)
    const handBackSpy = vi.spyOn(pool.kept, 'handBack')
    pool.setIdleStopMs(() => 30 * 60_000)
    const releaseWarm = await pool.prewarm(launch(), {
      skillRoots: [],
      codexVersion: 'codex-cli 0.167.0'
    })
    expect(scriptedRelays()).toHaveLength(1)

    releaseWarm()
    await vi.advanceTimersByTimeAsync(59_999)
    expect(scriptedRelays()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(handBackSpy).not.toHaveBeenCalled()

    const next = leaseOf(
      await pool.open(launch(), chat().handlers, { sessionId: 'after-prewarm', skillRoots: [] })
    )
    expect(scriptedRelays()).toHaveLength(2)
    if (!(next.host instanceof CodexSharedServer)) {
      throw new Error('expected shared server')
    }
    expect(next.host.exited).toBe(false)
    await next.close()
  })
})
