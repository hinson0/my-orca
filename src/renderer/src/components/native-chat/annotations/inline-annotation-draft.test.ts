// @vitest-environment happy-dom
import { moveNativeChatComposerDraft } from '@/store/native-chat/drafts/native-chat-composer-draft-move'
import {
  snapshotNativeChatComposerDraftJournal,
  replayNativeChatComposerDraftJournal
} from '@/store/native-chat/drafts/native-chat-composer-draft-journal'
import type { StoredNativeChatComposerDraft } from '@/store/native-chat/drafts/native-chat-composer-draft-storage'
import { rebasePaneDraft } from '@/store/native-chat/drafts/native-chat-pane-draft-rebase'
import { afterEach, expect, it } from 'vitest'
import { hydrateNativeChatComposerDrafts } from '@/store/native-chat/drafts/native-chat-composer-draft-load'
import { nativeChatComposerDraftWritesSettled } from '@/store/native-chat/drafts/native-chat-composer-draft-persistence'
import { readNativeChatComposerDraft } from '@/store/native-chat/drafts/native-chat-composer-draft-store'
import {
  createMemoryNativeChatComposerDraftStorage,
  setNativeChatComposerDraftStorageForTests
} from '@/store/native-chat/drafts/native-chat-composer-draft-storage'
import { clearNativeChatComposerDraftsForTests } from '@/store/native-chat/drafts/native-chat-draft-reset'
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

it('keeps the picked occurrence and file through a pane move and restart until edited out', async () => {
  const storage = createMemoryNativeChatComposerDraftStorage()
  setNativeChatComposerDraftStorageForTests(storage)
  await hydrateNativeChatComposerDrafts()
  const skill = { offset: 7, token: '$check', path: 'agent-check', filePath: '/check/SKILL.md' }
  addInlineAnnotation('from', anchor, '  $check\n$check ', [{ ...skill, offset: 9 }])
  moveNativeChatComposerDraft('from', 'to')
  await nativeChatComposerDraftWritesSettled()
  clearNativeChatComposerDraftsForTests()
  setNativeChatComposerDraftStorageForTests(storage)
  await hydrateNativeChatComposerDrafts()
  const [saved] = readNativeChatComposerDraft('to').annotations!
  expect(saved).toMatchObject({ comment: '$check\n$check', skills: [skill] })
  editInlineAnnotation('to', saved.id, saved.comment, [{ ...skill, path: 'other' }])
  expect(readNativeChatComposerDraft('to').annotations?.[0].skills?.[0].path).toBe('other')
  editInlineAnnotation('to', saved.id, '$check')
  expect(readNativeChatComposerDraft('to').annotations?.[0].skills).toBeUndefined()
})

it('rebases an annotation edit and deletion over a concurrent addition without a text body', () => {
  const a = { ...anchor, id: 'a', comment: 'drop' }
  const picked = { offset: 0, token: '$review', path: '/old', filePath: '/old/SKILL.md' }
  const b = { ...anchor, id: 'b', comment: '$review', skills: [picked] }
  const c = { ...anchor, id: 'c', comment: 'other' }
  const updated = { ...b, skills: [{ ...picked, path: '/new' }] }
  const base = { text: '', images: [], annotations: [a, b], savedAt: 1 }
  expect(
    rebasePaneDraft(base, { ...base, annotations: [updated] }, { ...base, annotations: [a, b, c] })
      ?.annotations
  ).toEqual([updated, c])
})

it('moves pure-annotation drafts across scopes and replays valid journaled annotations', async () => {
  addInlineAnnotation('src-scope', anchor, 'carry over')
  moveNativeChatComposerDraft('src-scope', 'dst-scope')
  expect(readNativeChatComposerDraft('src-scope').annotations).toBeUndefined()
  expect(readNativeChatComposerDraft('dst-scope').annotations?.[0].comment).toBe('carry over')

  const valid = { ...anchor, id: 'ok', comment: 'restored' }
  const bad = { ...anchor, id: 'bad', startOffset: 0, endOffset: 99, comment: 'broken' }
  localStorage.setItem(
    'orca:nativeChatComposerDraftJournal:v1',
    JSON.stringify([
      {
        scopeKey: 'journal-scope',
        at: 100,
        run: 'previous-run',
        addition: { text: '', images: [], annotations: [valid, bad] }
      }
    ])
  )
  const drafts = new Map<string, StoredNativeChatComposerDraft | null>()
  replayNativeChatComposerDraftJournal(drafts, snapshotNativeChatComposerDraftJournal())
  expect(drafts.get('journal-scope')?.annotations).toEqual([valid])
})
