import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { appStoreActions } from '@/store/actions'
import { resolveHostSessionTabIdForWebSessionTab } from '@/runtime/web-session-tabs-sync/identity/tracking-mappings'
import {
  structuredAgentSessionFocusOwner,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { retireStructuredAgentSessionTab } from '@/runtime/native-chat/tab-retirement/structured-agent-session-host-tab-retirement'
import { stopStructuredAgentSessionSends } from '@/components/native-chat/session/structured/delivery/structured-agent-session-message-sender'
import { useQuickNewChatStore, type QuickNewChatTabRef } from './quick-new-chat-store'

function reportRetireFailure(error?: unknown): void {
  console.warn('[quick-new-chat] failed to retire unstarted chat tab', error)
  toast.error(
    translate('quickNewChat.retireFailed', 'Could not close the previous blank chat tab.')
  )
}

export async function retireUnstartedQuickNewChatTab(args: QuickNewChatTabRef): Promise<boolean> {
  useQuickNewChatStore.getState().clearSession(args.sessionId)
  const target = structuredAgentSessionTargetForHost(args.hostId)
  if (target) {
    const { environmentId } = structuredAgentSessionFocusOwner(target)
    const mapped = resolveHostSessionTabIdForWebSessionTab({
      environmentId,
      worktreeId: args.worktreeId,
      tabId: args.tabId
    })
    stopStructuredAgentSessionSends(args.sessionId)
    const retired = await retireStructuredAgentSessionTab({
      target,
      worktreeId: args.worktreeId,
      sessionId: args.sessionId,
      hostTabId: mapped ?? args.tabId,
      onError: reportRetireFailure
    })
    if (!retired) {
      return false
    }
  }
  appStoreActions.closeTab(args.tabId, { recordInteraction: false, reason: 'cleanup' })
  return true
}
