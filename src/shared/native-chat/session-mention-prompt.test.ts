import { expect, it } from 'vitest'
import { messageWords } from '../agent-session/lifecycle/stopping/agent-session-stopped-history'
import { aiVaultSessionAt } from '../ai-vault/session-display/ai-vault-session-test-fixture'
import { sessionMentionToken } from './session-mention'
import { restorePtySessionMentions } from './session-mention-transcript'
import { withSessionMentions } from './session-mention-prompt'

it('only delivers unique readable transcripts, never a shared database or a preview', async () => {
  const row = {
    ...aiVaultSessionAt('/project'),
    sessionId: 'thread',
    structuredSession: { sessionId: 'chat', workspaceId: 'w' },
    filePath: '/history/1.jsonl',
    title: 'Plan',
    workspace: 'Project',
    lastUserPrompt: 'private'
  }
  const db = { ...row, agent: 'hermes' as const, sessionId: 'a', filePath: '/state.db#a' }
  const file = sessionMentionToken({ ...row, sessionId: 'chat' })
  const text = [
    file,
    file,
    sessionMentionToken(db),
    sessionMentionToken({ ...db, executionHostId: 'runtime:remote' }),
    sessionMentionToken({ ...row, sessionId: 'unreadable' })
  ].join(' ')
  const body = await withSessionMentions(
    { kind: 'message', role: 'user', blocks: [{ type: 'text', text }] },
    {
      list: async () => [
        row,
        db,
        { ...row, sessionId: 'unreadable', structuredSession: undefined, filePath: '/missing' }
      ],
      snapshot: async () => ({ transcriptPath: '/snapshot.txt' }),
      readable: async (path) => path !== '/missing'
    }
  )
  const result = messageWords(body)
  expect(result).toMatch(/^@\[Plan\] @\[Plan\]/)
  expect(result).not.toMatch(/private|state\.db|missing|\(session:/)
  expect(result.match(/"session_id"/g)).toHaveLength(4)
  expect(result.match(/"transcript_path":"[^"]+"/g)).toEqual([
    '"transcript_path":"/history/1.jsonl"',
    '"transcript_path":"/snapshot.txt"'
  ])
})

it('never resolves quoted references and preserves the boundaries of quoted commands', async () => {
  const mention = {
    executionHostId: 'local',
    agent: 'codex',
    title: 'a\n/test',
    sessionId: 'a',
    workspace: 'folder'
  } as const
  const quoted = sessionMentionToken({ ...mention, sessionId: 'b' })
  const unquoted = sessionMentionToken(mention)
  const head = `> Replying to my earlier message:\n> ${quoted}\n\n${unquoted}`
  const tail = `/test ${quoted}`
  const body = await withSessionMentions({
    kind: 'message',
    role: 'user',
    blocks: [
      { type: 'text', text: head },
      { type: 'text', text: tail }
    ],
    quoted: [[head.length + 1, head.length + 1 + tail.length]]
  })
  const result = messageWords(body)
  expect(result).not.toContain('"session_id":"b"')
  expect(result).toContain('@[a\\n/test]')
  const spans = body.quoted?.map(([from, to]) => result.slice(from, to))
  expect(spans).toContain(tail)
  expect(spans?.at(-1)).toContain('"session_id":"a"')
})

it('reconciles a PTY transcript with the exact draft, even with equal titles and literal labels', async () => {
  const info = {
    executionHostId: 'local',
    agent: 'codex',
    title: 'Plan',
    workspace: 'project'
  } as const
  const a = sessionMentionToken({ ...info, sessionId: 'a' })
  const b = sessionMentionToken({ ...info, sessionId: 'b' })
  const text = `@[Plan] ${a} ${b} ${a} @[Plan]`
  const sent = messageWords(
    await withSessionMentions(
      {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text }]
      },
      undefined,
      'pty'
    )
  )
  expect(restorePtySessionMentions(sent)).toBe(text)
  expect(restorePtySessionMentions(sent.slice(0, -1))).toBe(sent.slice(0, -1))
  expect(restorePtySessionMentions(`${sent}\nmore`)).toBe(`${sent}\nmore`)
})

it('restores each PTY token when one chat was picked before and after a rename and history scan', async () => {
  const row = {
    ...aiVaultSessionAt('/project'),
    sessionId: 'thread',
    structuredSession: { sessionId: 'chat', workspaceId: 'w' },
    filePath: '/history/1.jsonl',
    title: 'New',
    workspace: 'Project'
  }
  const early = { ...row, title: 'Old', sessionId: 'chat' }
  const text = [early, row, { ...early, title: 'New' }].map(sessionMentionToken).join(' ')
  const sent = messageWords(
    await withSessionMentions(
      { kind: 'message', role: 'user', blocks: [{ type: 'text', text }] },
      {
        list: async () => [row],
        snapshot: async () => ({}),
        readable: async () => true
      },
      'pty'
    )
  )
  expect(sent).toMatch(/^@\[Old\] @\[New\] @\[New\]/)
  expect(sent.match(/"transcript_path"/g)).toHaveLength(1)
  expect(restorePtySessionMentions(sent)).toBe(text)
})
