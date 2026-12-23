import { useCallback, useLayoutEffect } from 'react'
import {
  useNativeChatMessageRevealAnswer,
  type NativeChatRevealMessage
} from '../../composer/reply/native-chat-reply-context'
import {
  nativeChatSlotIndexOf,
  nativeChatSlotKeyAt
} from '../../conversation/slots/native-chat-transcript-slot-selection'
import type { NativeChatTranscriptSlot } from '../../conversation/slots/native-chat-transcript-slots'

/** A waiting message's drawn row: those rows sit after the window, unindexed. */
export function waitingRowOf(
  container: HTMLElement | null,
  waitingSlots: readonly NativeChatTranscriptSlot[],
  messageId: string
): HTMLElement | null {
  const index = waitingSlots.findIndex(
    (_, at) => nativeChatSlotKeyAt(waitingSlots, at) === messageId
  )
  return index === -1
    ? null
    : (container?.querySelector<HTMLElement>(`[data-native-chat-waiting-index="${index}"]`) ?? null)
}

/** Answers a composer's "show the original" from the transcript. Only persistent anchors page beyond the loaded reply slots. */
export function useNativeChatMessageReveal({
  slots,
  scrollRef,
  subagentId,
  jumpToMessage
}: {
  slots: readonly NativeChatTranscriptSlot[]
  scrollRef: React.RefObject<HTMLDivElement | null>
  subagentId: string | null
  jumpToMessage: (messageId: string, settled?: NativeChatRevealMessage['onHistorySettled']) => void
}): void {
  const revealMessage = useCallback(
    ({ messageId, onHistorySettled }: NativeChatRevealMessage, probe: boolean): string | null => {
      if (!probe && messageId && onHistorySettled) {
        jumpToMessage(messageId, onHistorySettled)
        return messageId
      }
      if (!messageId || nativeChatSlotIndexOf(slots, messageId) < 0) {
        return null
      }
      if (!probe) {
        jumpToMessage(messageId)
      }
      return messageId
    },
    [jumpToMessage, slots]
  )
  // A subagent's view holds no conversation messages.
  useNativeChatMessageRevealAnswer(scrollRef, subagentId === null ? revealMessage : null)
  // Marks a subagent's view, whose rows offer no Reply; every render, as the scroller can mount late.
  useLayoutEffect(() => {
    scrollRef.current?.toggleAttribute('data-native-chat-subagent-view', subagentId !== null)
  })
}
