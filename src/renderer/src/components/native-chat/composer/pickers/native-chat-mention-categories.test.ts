import { expect, it } from 'vitest'
import { matchMentionTrigger } from '../../../../../../shared/native-chat/input/composer/native-chat-composer-autocomplete'
import {
  changeMentionCategory,
  mentionCategory,
  nativeChatMentionCategories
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
