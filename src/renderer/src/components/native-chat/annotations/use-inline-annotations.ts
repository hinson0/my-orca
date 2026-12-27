import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { setNativeChatComposerSubmissionDraft } from '../drafts/native-chat-composer-draft-submission'
import type { DraftSubmission } from '@/store/native-chat/drafts/native-chat-composer-draft-memory'
import { useCallback, useSyncExternalStore } from 'react'
import {
  readNativeChatComposerDraft,
  subscribeToNativeChatComposerDraft,
  updateNativeChatComposerDraft
} from '@/store/native-chat/drafts/native-chat-composer-draft-store'
import {
  isValidAnnotationAnchor,
  type AnnotationAnchor,
  type InlineAnnotation
} from '@/lib/agent-session/messaging/inline-annotation'

const empty: readonly InlineAnnotation[] = []

export function useInlineAnnotations(scopeKey: string): readonly InlineAnnotation[] {
  const subscribe = useCallback(
    (listener: () => void) => subscribeToNativeChatComposerDraft(scopeKey, listener),
    [scopeKey]
  )
  return useSyncExternalStore(
    subscribe,
    () => readNativeChatComposerDraft(scopeKey).annotations ?? empty
  )
}

function changeAnnotations(
  scopeKey: string,
  change: (current: readonly InlineAnnotation[]) => readonly InlineAnnotation[]
): void {
  const annotations = change(readNativeChatComposerDraft(scopeKey).annotations ?? empty)
  updateNativeChatComposerDraft(scopeKey, { annotations }, 'immediate', (draft) => ({
    ...draft,
    annotations: change(draft.annotations ?? empty)
  }))
}

export function addInlineAnnotation(
  scopeKey: string,
  anchor: AnnotationAnchor,
  rawComment: string
): void {
  const comment = rawComment.trim()
  if (!comment || !isValidAnnotationAnchor(anchor)) {
    return
  }
  const annotation: InlineAnnotation = {
    ...anchor,
    messageId: anchor.messageId.trim(),
    id: createNonSecureContextUuid(),
    comment
  }
  changeAnnotations(scopeKey, (current) =>
    current.some((item) => item.id === annotation.id) ? current : [...current, annotation]
  )
}

export function editInlineAnnotation(scopeKey: string, id: string, rawComment: string): void {
  const comment = rawComment.trim()
  if (comment) {
    changeAnnotations(scopeKey, (current) =>
      current.map((item) => (item.id === id ? { ...item, comment } : item))
    )
  }
}

export function removeInlineAnnotation(scopeKey: string, id: string): void {
  changeAnnotations(scopeKey, (current) => current.filter((item) => item.id !== id))
}

export function clearInlineAnnotations(scopeKey: string): void {
  changeAnnotations(scopeKey, () => empty)
}

/** Only take unchanged comments; a refusal can then return exactly the ones this send removed. */
export function takeSubmittedAnnotations(
  submission: DraftSubmission,
  sent: readonly InlineAnnotation[] | undefined
): void {
  const { scopeKey, draft } = submission
  if (!draft?.annotations?.length) {
    return
  }
  const current = readNativeChatComposerDraft(scopeKey).annotations ?? []
  const comments = new Map(sent?.map((item) => [item.id, item.comment]))
  const taken = current.filter((item) => comments.get(item.id) === item.comment)
  setNativeChatComposerSubmissionDraft(submission, { ...draft, annotations: taken })
  if (taken.length) {
    const annotations = current.filter((item) => comments.get(item.id) !== item.comment)
    updateNativeChatComposerDraft(scopeKey, { annotations }, 'immediate')
  }
}
