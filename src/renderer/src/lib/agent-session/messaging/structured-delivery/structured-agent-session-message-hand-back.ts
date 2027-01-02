import type { JSONContent } from '@tiptap/react'
import {
  nativeChatReplyTargetFromSentText,
  restoreNativeChatReplyTarget
} from '@/store/native-chat/replies/native-chat-reply-target'
import { agentSessionAttachmentUploadIdOfPath } from '../../../../../../shared/agent-session/agent-session-attachments'
import {
  isAttachmentCardPath,
  nativeChatAttachmentSpans,
  type ChatAttachmentSpan
} from '../../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import type { AgentJournalMessageItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { formatNativeChatQuote } from '#shared/native-chat/input/quotes/native-chat-quote-selection'
import type { InlineAnnotation } from '@/lib/annotations/inline-annotation'
import {
  normalizeSelectionQuote,
  type NativeChatComposerDraft,
  type NativeChatComposerDraftImage,
  type NativeChatComposerDraftOwner
} from '@/store/native-chat/drafts/native-chat-composer-draft-storage'
import { parseLoneSideQuestion } from '@/lib/annotations/selection-message'
import {
  appendToNativeChatComposerDraft,
  readNativeChatComposerDraft
} from '@/store/native-chat/drafts/native-chat-composer-draft-store'
import { isNativeChatStagedUploadPath } from '@/store/native-chat/drafts/native-chat-draft-attachment-staging'
import { structuredAgentSessionDraftScopeKey } from '@/store/native-chat/drafts/native-chat-draft-scope'
import { unavailableNativeChatComposerDraftImage } from '@/store/native-chat/drafts/native-chat-composer-draft-persistence'
import { promptMarkersToImageReferences } from '../../../../../../shared/native-chat/transcript/images/native-chat-sent-image-prompt-markers'
import {
  FILE_REFERENCE_NODE,
  promptLeafString,
  promptTextContent,
  seedPromptSkillReferences
} from '@/store/native-chat/drafts/native-chat-prompt-document-text'

type HandBackDraftBase = Pick<
  NativeChatComposerDraft,
  'text' | 'document' | 'skillOrigin' | 'pastedTextFiles' | 'images'
>
type NonEmptyAnnotations = readonly [InlineAnnotation, ...InlineAnnotation[]]

export type AnnotatedComposerHandBackDraft = HandBackDraftBase &
  (
    | { readonly annotations: NonEmptyAnnotations; readonly selectionQuote?: string }
    | { readonly annotations?: undefined; readonly selectionQuote: string }
  )

export function toAnnotatedHandBackDraft(
  draft: NativeChatComposerDraft
): AnnotatedComposerHandBackDraft | undefined {
  const selectionQuote = normalizeSelectionQuote(draft.selectionQuote)
  const annotations: NonEmptyAnnotations | undefined = draft.annotations?.length
    ? [draft.annotations[0], ...draft.annotations.slice(1)]
    : undefined
  if (!annotations && !selectionQuote) {
    return undefined
  }
  const base: HandBackDraftBase = {
    text: draft.text,
    ...(draft.document !== undefined ? { document: draft.document } : {}),
    ...(draft.skillOrigin !== undefined ? { skillOrigin: draft.skillOrigin } : {}),
    ...(draft.pastedTextFiles !== undefined ? { pastedTextFiles: draft.pastedTextFiles } : {}),
    images: draft.images
  }
  return annotations
    ? { ...base, annotations, ...(selectionQuote ? { selectionQuote } : {}) }
    : { ...base, selectionQuote: selectionQuote! }
}

function seedPromptFileReferences(
  document: JSONContent,
  spans: readonly ChatAttachmentSpan[]
): JSONContent {
  if (spans.length === 0 || !document.content?.length) {
    return document
  }
  let offset = 0
  let spanIndex = 0
  const content = document.content.map((block, blockIndex) => {
    if (blockIndex > 0) {
      offset += 1
    }
    if (!block.content?.length) {
      return block
    }
    let changed = false
    const nextChildren = block.content.flatMap((child): JSONContent[] => {
      const value = promptLeafString(child.type, child.attrs, child.text)
      const nodeStart = offset
      const nodeEnd = offset + value.length
      offset = nodeEnd
      while (spanIndex < spans.length && spans[spanIndex]!.end <= nodeStart) {
        spanIndex += 1
      }
      if (child.type !== 'text' || !child.text) {
        return [child]
      }
      const next: JSONContent[] = []
      let localPos = 0
      while (spanIndex < spans.length) {
        const span = spans[spanIndex]!
        if (span.start >= nodeEnd) {
          break
        }
        if (span.start < nodeStart || span.end > nodeEnd) {
          spanIndex += 1
          continue
        }
        const localStart = span.start - nodeStart
        const localEnd = span.end - nodeStart
        if (localStart > localPos) {
          next.push({ type: 'text', text: child.text.slice(localPos, localStart) })
        }
        next.push({ type: FILE_REFERENCE_NODE, attrs: { token: span.token, path: span.path } })
        localPos = localEnd
        spanIndex += 1
      }
      if (next.length === 0) {
        return [child]
      }
      changed = true
      if (localPos < child.text.length) {
        next.push({ type: 'text', text: child.text.slice(localPos) })
      }
      return next
    })
    return changed ? { ...block, content: nextChildren } : block
  })
  return { ...document, content }
}

export function structuredAgentSessionMessageText(body: AgentJournalMessageItem): string {
  return body.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
}

type ReturnedSend = {
  /** Null when no reply was taken. Older messages have no custody information. */
  replyCustody?: number | null
  independent: boolean
}

/** Append returned input without replacing later typing; return true once durable. */
export function returnMessageToComposer(
  composerScopeKey: string,
  /** Unique to this message, so its images never collide with ones already attached. */
  attachmentIdPrefix: string,
  blocks: AgentJournalMessageItem['blocks'],
  /** Each image's SSH connection, in block order. */
  imageConnectionIds?: readonly (string | null)[],
  /** Uploads the host no longer stores: their chips come back asking to be attached again. */
  expiredUploadIds?: ReadonlySet<string>,
  skills?: AgentJournalMessageItem['skills'],
  send?: ReturnedSend,
  /** For a chat whose tab may be gone, so its workspace's removal still finds the draft. */
  owner?: NativeChatComposerDraftOwner,
  annotatedDraft?: AnnotatedComposerHandBackDraft
): boolean {
  // Its `[Image #k]` markers become chips for its k-th image, by the ids its images get below.
  const imageIds = blocks.flatMap((block, index) =>
    block.type === 'image-ref' ? [`${attachmentIdPrefix}-${index}`] : []
  )
  let image = 0
  // Not the attachment hook's helper: its imports reach the store, whose teardown imports this.
  const images = blocks.flatMap((block, index): NativeChatComposerDraftImage[] => {
    if (block.type !== 'image-ref') {
      return []
    }
    const connectionId = imageConnectionIds?.[image++]
    if (!block.path) {
      return []
    }
    const id = `${attachmentIdPrefix}-${index}`
    const uploadId = agentSessionAttachmentUploadIdOfPath(block.path)
    return uploadId && expiredUploadIds?.has(uploadId)
      ? [unavailableNativeChatComposerDraftImage({ id, path: block.path })]
      : [{ id, path: block.path, ...(connectionId ? { connectionId } : {}) }]
  })
  // A returned reply comes back as the user's words with its reply strip; when the box already
  // answers another message, the words keep their quote so the context isn't lost.
  const sent = structuredAgentSessionMessageText({ kind: 'message', role: 'user', blocks })
  const { rest, target: reply } = nativeChatReplyTargetFromSentText(sent)
  const replyCustody = send?.replyCustody
  const restored =
    reply !== null &&
    replyCustody !== null &&
    restoreNativeChatReplyTarget(composerScopeKey, reply, replyCustody)
  const replyPrefix = reply && !restored ? sent.slice(0, sent.length - rest.length) : ''
  // The packed prompt cannot recover annotation IDs, offsets, or the original editor document.
  if (annotatedDraft) {
    const draftImages = annotatedDraft.images.map((image, index) =>
      images[index]?.unavailableName ? unavailableNativeChatComposerDraftImage(image) : image
    )
    return appendToNativeChatComposerDraft(
      composerScopeKey,
      {
        ...annotatedDraft,
        images: draftImages,
        ...(replyPrefix && {
          text: replyPrefix + annotatedDraft.text,
          document:
            annotatedDraft.document?.content && replyPrefix.endsWith('\n')
              ? {
                  type: 'doc',
                  content: [
                    ...(promptTextContent(replyPrefix.slice(0, -1)).content ?? []),
                    ...annotatedDraft.document.content
                  ]
                }
              : promptTextContent(replyPrefix + annotatedDraft.text)
        })
      },
      owner,
      undefined,
      true
    )
  }
  // A rewind has no draft snapshot. A side quote needs no transcript anchor to be restored.
  const side = parseLoneSideQuestion(rest)
  const restoreSideCard =
    side !== null && !readNativeChatComposerDraft(composerScopeKey).selectionQuote
  const bodyText = side
    ? restoreSideCard
      ? side.text
      : `${formatNativeChatQuote(side.selectionQuote)}${side.text}`
    : rest
  const text = promptMarkersToImageReferences(replyPrefix + bodyText, imageIds)
  if (text === '' && images.length === 0) {
    return true
  }
  const fileSpans = text.includes('@')
    ? nativeChatAttachmentSpans(
        text,
        (path) => isAttachmentCardPath(path) || isNativeChatStagedUploadPath(path)
      )
    : []
  let document = skills?.length || fileSpans.length > 0 ? promptTextContent(text) : undefined
  if (document && fileSpans.length > 0) {
    document = seedPromptFileReferences(document, fileSpans)
  }
  if (document && skills?.length) {
    document = seedPromptSkillReferences(document, skills)
  }
  return appendToNativeChatComposerDraft(
    composerScopeKey,
    {
      text,
      images,
      ...(restoreSideCard ? { selectionQuote: side.selectionQuote } : {}),
      ...(document ? { document } : {})
    },
    owner,
    undefined,
    send?.independent
  )
}

/** Return unaccepted input to its conversation draft even when unmounted; true means durable. */
export function handBackStructuredAgentSessionMessage(
  sessionId: string,
  clientMessageId: string,
  body: AgentJournalMessageItem,
  imageConnectionIds?: readonly (string | null)[],
  expiredUploadIds?: ReadonlySet<string>,
  send?: ReturnedSend,
  annotatedDraft?: AnnotatedComposerHandBackDraft
): boolean {
  return returnMessageToComposer(
    structuredAgentSessionDraftScopeKey(sessionId),
    `returned-${clientMessageId}`,
    body.blocks,
    imageConnectionIds,
    expiredUploadIds,
    body.skills,
    send,
    undefined,
    annotatedDraft
  )
}
