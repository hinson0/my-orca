import { createNonSecureContextUuid } from '#shared/identifiers/non-secure-context-uuid'
import { setNativeChatComposerSubmissionDraft } from '../drafts/native-chat-composer-draft-submission'
import type { DraftSubmission } from '@/store/native-chat/drafts/native-chat-composer-draft-memory'
import { useCallback, useSyncExternalStore } from 'react'
import {
  readNativeChatComposerDraft,
  subscribeToNativeChatComposerDraft,
  updateNativeChatComposerDraft
} from '@/store/native-chat/drafts/native-chat-composer-draft-store'
import {
  annotationComment,
  isValidAnnotationAnchor,
  sameInlineAnnotation,
  type AnnotationAnchor,
  type AnnotationSkill,
  type InlineAnnotation
} from '@/lib/annotations/inline-annotation'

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
  rawComment: string,
  skills?: readonly AnnotationSkill[]
): void {
  const content = annotationComment(rawComment, skills)
  if (!content.comment || !isValidAnnotationAnchor(anchor)) {
    return
  }
  const annotation: InlineAnnotation = {
    ...anchor,
    messageId: anchor.messageId.trim(),
    id: createNonSecureContextUuid(),
    ...content
  }
  changeAnnotations(scopeKey, (current) =>
    current.some((item) => item.id === annotation.id) ? current : [...current, annotation]
  )
}

export function editInlineAnnotation(
  scopeKey: string,
  id: string,
  rawComment: string,
  skills?: readonly AnnotationSkill[]
): void {
  const content = annotationComment(rawComment, skills)
  if (content.comment) {
    changeAnnotations(scopeKey, (current) =>
      current.map((item) => (item.id === id ? { ...item, ...content } : item))
    )
  }
}

export function removeInlineAnnotation(scopeKey: string, id: string): void {
  changeAnnotations(scopeKey, (current) => current.filter((item) => item.id !== id))
}

export function clearInlineAnnotations(scopeKey: string): void {
  changeAnnotations(scopeKey, () => empty)
}

/** A refusal can return only the comments and selection this send actually took. */
export function takeSubmittedAnnotations(
  submission: DraftSubmission,
  sent: readonly InlineAnnotation[] | undefined,
  selectionQuote?: string
): void {
  const { scopeKey, draft } = submission
  if (!draft || (!draft.annotations?.length && !draft.selectionQuote)) {
    return
  }
  const latest = readNativeChatComposerDraft(scopeKey)
  const current = latest.annotations ?? []
  const takenQuote = selectionQuote === latest.selectionQuote ? selectionQuote : undefined
  const submitted = new Map(sent?.map((item) => [item.id, item]))
  const unchanged = (item: InlineAnnotation) => sameInlineAnnotation(item, submitted.get(item.id))
  const taken = current.filter(unchanged)
  setNativeChatComposerSubmissionDraft(submission, {
    ...draft,
    annotations: taken,
    selectionQuote: takenQuote
  })
  if (taken.length || takenQuote) {
    const annotations = current.filter((item) => !unchanged(item))
    updateNativeChatComposerDraft(
      scopeKey,
      { annotations, ...(takenQuote && { selectionQuote: undefined }) },
      'immediate'
    )
  }
}
