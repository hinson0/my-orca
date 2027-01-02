// @vitest-environment happy-dom
import type { JSONContent } from '@tiptap/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { FILE_REFERENCE_NODE } from '@/store/native-chat/drafts/native-chat-prompt-document-text'
import { readNativeChatComposerDraft } from '@/store/native-chat/drafts/native-chat-composer-draft-store'
import { clearNativeChatComposerDraftsForTests } from '@/store/native-chat/drafts/native-chat-draft-reset'
import {
  clearNativeChatReplyTarget,
  createNativeChatReplyTarget,
  readNativeChatReplyTarget,
  setNativeChatReplyTarget
} from '@/store/native-chat/replies/native-chat-reply-target'
import { returnMessageToComposer } from './structured-agent-session-message-hand-back'

function collectFileChips(node: JSONContent | undefined): { path?: string; token?: string }[] {
  if (!node) {
    return []
  }
  const chips: { path?: string; token?: string }[] = []
  if (node.type === FILE_REFERENCE_NODE) {
    chips.push({
      path: typeof node.attrs?.path === 'string' ? node.attrs.path : undefined,
      token: typeof node.attrs?.token === 'string' ? node.attrs.token : undefined
    })
  }
  for (const child of node.content ?? []) {
    chips.push(...collectFileChips(child))
  }
  return chips
}

describe('returnMessageToComposer file chip restoration', () => {
  beforeEach(() => {
    localStorage.clear()
    clearNativeChatComposerDraftsForTests()
  })

  it('restores only the non-code occurrence when the same path appears inside and outside a fence or inline code span', () => {
    const text = '```\n@/tmp/report.pdf\n```\n@/tmp/report.pdf\n`@/tmp/inline.pdf` @/tmp/inline.pdf'
    expect(
      returnMessageToComposer('agent-session:hand-back-same-path', 'msg-3', [
        { type: 'text', text }
      ])
    ).toBe(true)

    const draft = readNativeChatComposerDraft('agent-session:hand-back-same-path')
    expect(draft.text).toBe(text)
    expect(collectFileChips(draft.document)).toEqual([
      { path: '/tmp/report.pdf', token: '@/tmp/report.pdf' },
      { path: '/tmp/inline.pdf', token: '@/tmp/inline.pdf' }
    ])
    const paragraphs = draft.document?.content ?? []
    expect(paragraphs[1]?.content).toEqual([{ type: 'text', text: '@/tmp/report.pdf' }])
    expect(paragraphs[3]?.content).toEqual([
      { type: FILE_REFERENCE_NODE, attrs: { token: '@/tmp/report.pdf', path: '/tmp/report.pdf' } }
    ])
    expect(paragraphs[4]?.content).toEqual([
      { type: 'text', text: '`@/tmp/inline.pdf` ' },
      { type: FILE_REFERENCE_NODE, attrs: { token: '@/tmp/inline.pdf', path: '/tmp/inline.pdf' } }
    ])
  })

  it('preserves annotations while marking expired images and keeping a displaced reply quote', () => {
    const scope = 'agent-session:hand-back-annotated'
    const newerReply = createNativeChatReplyTarget({
      messageId: 'm-new',
      author: 'agent',
      text: 'new reply'
    })
    setNativeChatReplyTarget(scope, newerReply)
    const note = {
      id: 'n1',
      messageId: 'm1',
      quote: 'hello',
      startOffset: 0,
      endOffset: 5,
      comment: '$fix',
      skills: [{ offset: 0, token: '$fix', path: '/fix', filePath: '/fix/SKILL.md' }]
    }
    expect(
      returnMessageToComposer(
        scope,
        'msg-annotated',
        [
          {
            type: 'text',
            text: '> Replying to the earlier message from Codex:\n> old reply\n\n1.\n> hello\n$fix\n\n$check'
          },
          {
            type: 'image-ref',
            path: '/tmp/agent-session-attachments/11111111-1111-4111-8111-111111111111/shot.png'
          }
        ],
        undefined,
        new Set(['11111111-1111-4111-8111-111111111111']),
        undefined,
        { replyCustody: 0, independent: false },
        undefined,
        {
          text: '$check',
          images: [
            {
              id: 'img-1',
              path: '/tmp/agent-session-attachments/11111111-1111-4111-8111-111111111111/shot.png'
            }
          ],
          annotations: [note],
          document: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'nativeChatSkill',
                    attrs: { token: '$check', path: '/check', filePath: '/check/SKILL.md' }
                  }
                ]
              }
            ]
          }
        }
      )
    ).toBe(true)

    const draft = readNativeChatComposerDraft(scope)
    expect(draft.annotations).toEqual([note])
    expect(draft.text).toBe('> Replying to the earlier message from Codex:\n> old reply\n\n$check')
    expect(draft.document?.content?.[3]?.content).toEqual([
      {
        type: 'nativeChatSkill',
        attrs: { token: '$check', path: '/check', filePath: '/check/SKILL.md' }
      }
    ])
    expect(draft.document?.content?.[0]?.content?.[0]).toEqual({
      type: 'text',
      text: '> Replying to the earlier message from Codex:'
    })
    expect(draft.images[0]?.unavailableName).toBe('shot.png')
    expect(readNativeChatReplyTarget(scope)?.id).toBe(newerReply.id)
    clearNativeChatReplyTarget(scope, newerReply.id)
  })
})
