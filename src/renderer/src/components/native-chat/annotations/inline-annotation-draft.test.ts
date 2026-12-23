// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { hydrateNativeChatComposerDrafts } from '../drafts/native-chat-composer-draft-load'
import { nativeChatComposerDraftWritesSettled } from '../drafts/native-chat-composer-draft-persistence'
import { readNativeChatComposerDraft } from '../drafts/native-chat-composer-draft-store'
import {
  createMemoryNativeChatComposerDraftStorage,
  setNativeChatComposerDraftStorageForTests
} from '../drafts/native-chat-composer-draft-storage'
import { clearNativeChatComposerDraftsForTests } from '../drafts/native-chat-draft-reset'
import {
  addInlineAnnotation,
  editInlineAnnotation,
  removeInlineAnnotation,
  clearInlineAnnotations
} from './use-inline-annotations'

const anchor = { messageId: 'first', startOffset: 0, endOffset: 4, quote: 'here' }

afterEach(() => {
  clearNativeChatComposerDraftsForTests()
  localStorage.clear()
})

it('persists only valid annotations, even with no text, and clears only the chosen conversation', async () => {
  const storage = createMemoryNativeChatComposerDraftStorage()
  const restart = async () => {
    await nativeChatComposerDraftWritesSettled()
    clearNativeChatComposerDraftsForTests()
    setNativeChatComposerDraftStorageForTests(storage)
    await hydrateNativeChatComposerDrafts()
  }
  await restart()
  addInlineAnnotation('a', anchor, '   ')
  addInlineAnnotation('a', anchor, 'old')
  addInlineAnnotation('a', { ...anchor, messageId: 'second' }, 'new')
  addInlineAnnotation('b', anchor, 'other')
  const [first, second] = readNativeChatComposerDraft('a').annotations!
  editInlineAnnotation('a', second.id, '  revised  ')
  editInlineAnnotation('a', second.id, '  ')
  removeInlineAnnotation('a', first.id)
  await restart()
  expect(readNativeChatComposerDraft('a').annotations).toEqual([
    { ...anchor, id: second.id, messageId: 'second', comment: 'revised' }
  ])
  clearInlineAnnotations('a')
  await restart()
  expect(readNativeChatComposerDraft('a').annotations).toBeUndefined()
  expect(readNativeChatComposerDraft('b').annotations?.[0].comment).toBe('other')
})
