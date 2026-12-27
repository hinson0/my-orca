import { describe, expect, it } from 'vitest'
import { CommandsParams } from './structured-agent-session-params'

const SESSION_ID = '00000000-0000-4000-8000-000000000001'

describe('CommandsParams wire contract', () => {
  it('requires sessionId or pickedAgent and rejects unknown fields', () => {
    expect(CommandsParams.safeParse({ sessionId: SESSION_ID }).success).toBe(true)
    expect(
      CommandsParams.safeParse({
        sessionId: SESSION_ID,
        pickedAgent: { agent: 'antigravity', permissionMode: 'auto' }
      }).success
    ).toBe(true)
    expect(CommandsParams.safeParse({ pickedAgent: { agent: 'antigravity' } }).success).toBe(true)
    expect(
      CommandsParams.safeParse({
        pickedAgent: { agent: 'antigravity' },
        worktree: 'repo-a::/tmp/repo-a'
      }).success
    ).toBe(true)
    expect(CommandsParams.safeParse({}).success).toBe(false)
    expect(CommandsParams.safeParse({ worktree: 'repo-a::/tmp/repo-a' }).success).toBe(false)
    expect(
      CommandsParams.safeParse({ sessionId: SESSION_ID, worktree: 'repo-a::/tmp/repo-a' }).success
    ).toBe(false)
    expect(
      CommandsParams.safeParse({ pickedAgent: { agent: 'antigravity' }, unknownKey: true }).success
    ).toBe(false)
  })
})
