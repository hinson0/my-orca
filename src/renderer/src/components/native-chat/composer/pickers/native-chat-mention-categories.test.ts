import { expect, it } from 'vitest'
import { matchMentionTrigger } from '../../../../../../shared/native-chat/input/composer/native-chat-composer-autocomplete'
import {
  changeMentionCategory,
  mentionCategory,
  nativeChatMentionCategories,
  topLevelMentionQuery
} from './native-chat-mention-categories'

it('only drills into available categories after a complete prefix, including beside CJK', () => {
  const categories = nativeChatMentionCategories(true)
  const parse = (before: string) => {
    const trigger = matchMentionTrigger(before, (query) => !!mentionCategory(query, categories))
    return trigger && mentionCategory(trigger.query, categories)
  }
  expect(parse('请问@bots:eng rev')).toMatchObject({
    category: { prefix: 'bots:' },
    query: 'eng rev'
  })
  expect(parse('参考@session:Orca Codex')).toMatchObject({
    category: { prefix: 'session:' },
    query: 'Orca Codex'
  })
  expect(parse('请看@bots.ts')).toBeNull()
  expect(parse('@src/bots:rev')).toBeNull()
  expect(parse('dev@bots:rev')).toBeNull()
  expect(mentionCategory('bots:', nativeChatMentionCategories(false))).toBeNull()
})

it('returns from a filtered category to the same @, keeping surrounding text and caret', () => {
  const draft = '请问@bots:eng rev 后文'
  const trigger = matchMentionTrigger(draft.slice(0, 15), () => true)!
  const edit = changeMentionCategory(trigger.start, 15)
  expect(edit).toEqual({
    changes: [{ from: 3, to: 15, text: '' }],
    selection: { start: 3, end: 3 }
  })
})

it('matches only available categories by prefix, translated label or alias', () => {
  const matches = (query: string, hasBots = true) =>
    topLevelMentionQuery(
      query,
      nativeChatMentionCategories(hasBots),
      () => 'Sitzungen'
    ).categories.map(({ prefix }) => prefix)

  expect(matches('')).toEqual(['session:', 'bots:'])
  expect(matches('se')).toEqual(['session:'])
  expect(matches('SiTz', false)).toEqual(['session:'])
  expect(matches('CONV')).toEqual(['session:'])
  expect(matches('会')).toEqual(['session:'])
  expect(matches('bot')).toEqual(['bots:'])
  expect(matches('bot', false)).toEqual([])
  expect(matches('agn')).toEqual([])
})

it('disables files at bare @ and keeps the keyboard list in display order while filtering', () => {
  const top = (query: string) =>
    topLevelMentionQuery(query, nativeChatMentionCategories(true), (_, label) => label)
  const results = { files: ['conversion/', 'conversation/'], loading: false, failed: false }
  const bare = top('')
  expect(bare.fileQuery).toBeNull()
  expect(bare.list(results)).toMatchObject({ keys: ['\0session:', '\0bots:'], files: [] })

  const filtered = top('Conv')
  expect(filtered.fileQuery).toBe('Conv')
  expect(filtered.list(results).keys).toEqual(['\0session:', 'conversion/', 'conversation/'])
  expect(changeMentionCategory(2, 7, filtered.categories[0])).toEqual({
    changes: [{ from: 3, to: 7, text: 'session:' }],
    selection: { start: 11, end: 11 }
  })
  expect(top('agn').list({ ...results, files: ['agent.ts'] }).keys).toEqual(['agent.ts'])

  const failure = { files: [], loading: false, failed: true }
  expect(filtered.list(failure)).toMatchObject({ keys: ['\0session:'], failed: true })
  expect(bare.list(failure)).toMatchObject({ keys: ['\0session:', '\0bots:'], failed: false })
})
