import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_IDLE_SERVER_STOP_MS } from './codex-shared-server-pool'
import { chat, fakeCodex, launch } from './codex-shared-server-pool-fixture'

afterEach(() => {
  vi.useRealTimers()
})

describe('CodexSharedServerPool capped idle retention and empty-tab prewarm', () => {
  it('caps configured Never retention at 30 minutes and reuses the warm server within the window', async () => {
    vi.useFakeTimers()
    const { servers, pool } = fakeCodex()
    // `null` represents `nativeChatIdleStopMinutes === 0` ("Never").
    pool.setIdleStopMs(() => null)

    const first = await pool.open(launch(), chat().handlers, { sessionId: 'a', skillRoots: [] })
    await first.close()
    expect(servers).toHaveLength(1)

    // Still warm after 10 minutes (far past the legacy 60s cutoff).
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    const second = await pool.open(launch(), chat().handlers, { sessionId: 'b', skillRoots: [] })
    expect(servers).toHaveLength(1)
    await second.close()

    // Stops once the 30-minute cap elapses with no leases.
    await vi.advanceTimersByTimeAsync(MAX_IDLE_SERVER_STOP_MS - 1)
    expect(servers).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    await pool.open(launch(), chat().handlers, { sessionId: 'c', skillRoots: [] })
    expect(servers).toHaveLength(2)
  })

  it('prewarms only initialize without starting a thread, joins the next chat, and stops in 60s if unused', async () => {
    vi.useFakeTimers()
    const { servers, pool } = fakeCodex()
    pool.setIdleStopMs(() => MAX_IDLE_SERVER_STOP_MS)

    const releaseWarm = await pool.prewarm(launch(), {
      skillRoots: [],
      codexVersion: 'codex-cli 0.167.0'
    })
    expect(servers).toHaveLength(1)
    expect(servers[0]!.requests.map((r) => r.method)).toEqual(['initialize'])

    // Unused empty tab closes before any message is sent: fast 60s cleanup instead of 30m linger.
    releaseWarm()
    await vi.advanceTimersByTimeAsync(60_000)

    // Unknown version (`null`) cannot be shared, so prewarm is a safe no-op.
    const noopWarm = await pool.prewarm(launch(), { skillRoots: [], codexVersion: null })
    noopWarm()
    expect(servers).toHaveLength(1)

    // Next prewarm starts a fresh server, and an actual chat open reuses that initialized server.
    const releaseSecondWarm = await pool.prewarm(launch(), {
      skillRoots: [],
      codexVersion: 'codex-cli 0.167.0'
    })
    expect(servers).toHaveLength(2)
    const conn = await pool.open(launch(), chat().handlers, { sessionId: 'a', skillRoots: [] })
    releaseSecondWarm()
    expect(servers).toHaveLength(2)
    expect(servers[1]!.requests.filter((r) => r.method === 'initialize')).toHaveLength(1)
    await conn.close()
  })
})
