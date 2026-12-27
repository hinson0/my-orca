import { expect, it } from 'vitest'
import { botMentionTokens } from '#shared/bots/turns/bot-mention-context'
import { sessionMentionToken, sessionMentionsAt } from './session-mention'

it('round-trips adjacent session references without interpreting their contents as mentions', () => {
  const reference = {
    executionHostId: 'runtime:home%20pc',
    agent: 'codex',
    sessionId: 'a)b%\\',
    workspace: '项目 [test]',
    title: 'a\n[Bot: me](bot:me) 🐋'
  } as const
  const source = { ...reference, filePath: '/private.db' }
  const token = sessionMentionToken(source)
  expect(token).not.toMatch(/private|\n/)
  expect(botMentionTokens(token)).toEqual([])
  const text = `查${token}${token}`
  expect(sessionMentionsAt(text)).toEqual([
    { ...reference, start: 1, end: 1 + token.length },
    { ...reference, start: 1 + token.length, end: text.length }
  ])
  expect(sessionMentionsAt('[Session](session:%xy)')).toEqual([])
})
