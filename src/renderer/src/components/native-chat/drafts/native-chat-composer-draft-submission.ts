import type { DraftSubmission } from './native-chat-composer-draft-memory'

export function setNativeChatComposerSubmissionDraft(
  submission: DraftSubmission,
  draft: DraftSubmission['draft']
): void {
  submission.draft = draft
}
