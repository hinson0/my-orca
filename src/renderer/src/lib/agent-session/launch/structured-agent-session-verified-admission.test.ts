import { afterEach, describe, expect, it, vi } from 'vitest'
import { VerifiedHostLaunchAdmission } from './structured-agent-session-verified-admission'

afterEach(() => {
  vi.useRealTimers()
})

describe('VerifiedHostLaunchAdmission', () => {
  it('consumes at most once and expires after its TTL so cancelled or retried launches re-verify', () => {
    vi.useFakeTimers()
    const token = VerifiedHostLaunchAdmission.issue({
      admission: { kind: 'admitted', seedOptions: { model: 'gpt-5' } },
      permission: { kind: 'allowed' }
    })
    expect(token.take()).toEqual({ seedOptions: { model: 'gpt-5' } })
    expect(token.take()).toBeNull()

    const expiring = VerifiedHostLaunchAdmission.issue({
      admission: { kind: 'admitted', seedOptions: { model: 'gpt-5' } },
      permission: { kind: 'allowed' }
    })
    vi.advanceTimersByTime(2_000)
    expect(expiring.take()).toBeNull()
  })
})
