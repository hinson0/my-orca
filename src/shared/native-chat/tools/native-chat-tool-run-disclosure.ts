import type { NativeChatToolCallBlock } from '../native-chat-types'

export type NativeChatToolRunDisclosureInput = {
  disclosureId: string | undefined
  live: boolean
  showLiveActivity: boolean
  expandSignal: boolean
  revealedDiffRequestId: number | undefined
  loneCommandCall: NativeChatToolCallBlock | undefined
}

export type NativeChatToolRunDisclosurePlan = {
  disclosureKey: string | undefined
  initialOpen: boolean
  openedCommand: NativeChatToolCallBlock | undefined
  liveViewport: boolean
}

export function resolveNativeChatToolRunDisclosure({
  disclosureId,
  live,
  showLiveActivity,
  expandSignal,
  revealedDiffRequestId,
  loneCommandCall
}: NativeChatToolRunDisclosureInput): NativeChatToolRunDisclosurePlan {
  const hasRevealedDiff = revealedDiffRequestId !== undefined
  const autoLive = live && showLiveActivity && !expandSignal && !hasRevealedDiff
  // Isolate live auto-open under its own key so manual collapse holds while running and settlement returns to the settled key's state.
  const disclosureKey =
    disclosureId === undefined
      ? undefined
      : autoLive
        ? `run:live:${disclosureId}`
        : `run:${disclosureId}:${expandSignal}:${revealedDiffRequestId ?? '-'}`
  return {
    disclosureKey,
    initialOpen: hasRevealedDiff || expandSignal || autoLive,
    openedCommand: live ? undefined : loneCommandCall,
    liveViewport: live && !hasRevealedDiff
  }
}
