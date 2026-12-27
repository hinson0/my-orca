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
        {
          ...row,
          sessionId: 'unreadable',
          structuredSession: undefined,
          filePath: '/missing.jsonl'
        }
      ],
      snapshot: async () => ({ transcriptPath: '/snapshot.txt' }),
      readable: async (path) => path !== '/missing.jsonl'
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
  const changed = sent.replace('@[Plan] @[Plan] @[Plan]', '@[Plan] @[Plan] @[Edit]')
  expect(restorePtySessionMentions(changed)).toBe(changed)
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

it('keeps an ambiguous ID separate from the readable chat sharing its provider ID in either order', async () => {
  const row = {
    ...aiVaultSessionAt('/a'),
    filePath: '/sessions/a.jsonl',
    sessionId: 'p',
    title: 'Plan',
    workspace: 'Project',
    structuredSession: { sessionId: 'a', workspaceId: 'w' }
  }
  const other = {
    ...row,
    sessionId: 'b',
    structuredSession: { sessionId: 'p', workspaceId: 'w' },
    filePath: '/sessions/b.jsonl'
  }
  const ambiguous = sessionMentionToken(row)
  const unique = sessionMentionToken({ ...row, sessionId: 'a' })
  for (const text of [ambiguous + unique, unique + ambiguous]) {
    const sent = messageWords(
      await withSessionMentions(
        { kind: 'message', role: 'user', blocks: [{ type: 'text', text }] },
        { list: async () => [row, other], readable: async () => true, snapshot: async () => ({}) },
        'pty'
      )
    )
    const lines = sent.split('\n')
    const metadata = lines.find((line) => line.includes('"session_id":"p"'))
    expect(metadata).toBeDefined()
    expect(metadata).not.toContain('transcript_path')
    expect(lines.find((line) => line.includes('"session_id":"a"'))).toContain(
      '"transcript_path":"/sessions/a.jsonl"'
    )
    expect(restorePtySessionMentions(sent)).toBe(text)
  }
})

it('isolates failed and empty snapshots and unreadable files from other references', async () => {
  const file = {
    ...aiVaultSessionAt('/ok'),
    filePath: '/sessions/ok.jsonl',
    title: 'Plan',
    workspace: 'Project'
  }
  const db = {
    ...file,
    agent: 'hermes' as const,
    sessionId: 'failed',
    filePath: '/state.db#failed',
    lastUserPrompt: 'private'
  }
  const rows = [
    file,
    { ...file, sessionId: 'metadata', filePath: '/sessions/metadata.json' },
    db,
    { ...db, sessionId: 'empty', filePath: '/state.db#empty' },
    { ...file, sessionId: 'denied', filePath: '/denied.jsonl' }
  ]
  const text = rows.map(sessionMentionToken).join(' ')
  const sent = messageWords(
    await withSessionMentions(
      { kind: 'message', role: 'user', blocks: [{ type: 'text', text }] },
      {
        list: async () => rows,
        readable: async (path) => {
          if (path === '/denied.jsonl') {
            throw new Error('permission denied')
          }
          return true
        },
        snapshot: async ({ sessionId }) => {
          if (sessionId === 'failed') {
            throw new Error('export failed')
          }
          return {}
        }
      }
    )
  )
  expect(sent.match(/"session_id":"[^"]+"/g)).toEqual([
    '"session_id":"/ok"',
    '"session_id":"metadata"',
    '"session_id":"failed"',
    '"session_id":"empty"',
    '"session_id":"denied"'
  ])
  expect(sent.match(/"transcript_path":"[^"]+"/g)).toEqual([
    '"transcript_path":"/sessions/ok.jsonl"'
  ])
  expect(sent).not.toMatch(/state\.db|private|\/denied/)
})
