import type { DraftSubmission } from '@/store/native-chat/drafts/native-chat-composer-draft-memory'

export function setNativeChatComposerSubmissionDraft(
  submission: DraftSubmission,
  draft: DraftSubmission['draft']
): void {
  submission.draft = draft
}
