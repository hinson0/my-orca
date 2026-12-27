import { appStoreActions } from '@/store/actions'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { withLocalSessionTabCloseOwner } from '@/runtime/web-session-tabs-sync/closing/local-session-tab-close-owner'
import { resolveHostSessionTabIdForWebSessionTab } from '@/runtime/web-session-tabs-sync/identity/tracking-mappings'
import {
  structuredAgentSessionFocusOwner,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { resolveStructuredSessionHostTabId } from '@/runtime/native-chat/tab-retirement/structured-agent-session-host-tab-retirement'
import { stopStructuredAgentSessionSends } from '@/components/native-chat/session/structured/delivery/structured-agent-session-message-sender'
import type { QuickNewChatHostId } from './quick-new-chat-target'
import { useQuickNewChatStore } from './quick-new-chat-store'

export async function retireUnstartedQuickNewChatTab(args: {
  worktreeId: string
  hostId: QuickNewChatHostId
  tabId: string
  sessionId: string
}): Promise<void> {
  useQuickNewChatStore.getState().clearSession(args.sessionId)
  const target = structuredAgentSessionTargetForHost(args.hostId)
  if (target) {
    const { environmentId } = structuredAgentSessionFocusOwner(target)
    const mapped = resolveHostSessionTabIdForWebSessionTab({
      environmentId,
      worktreeId: args.worktreeId,
      tabId: args.tabId
    })
    const hostTabId = resolveStructuredSessionHostTabId(args.sessionId, mapped ?? args.tabId)
    stopStructuredAgentSessionSends(args.sessionId)
    try {
      const closeCall = () =>
        callRuntimeRpc<{ closed?: boolean }>(target, 'session.tabs.close', {
          worktree: args.worktreeId,
          tabId: hostTabId,
          reason: 'user'
        })
      const result =
        target.kind === 'environment'
          ? await closeCall()
          : await withLocalSessionTabCloseOwner(args.worktreeId, hostTabId, closeCall)
      if (result?.closed === true) {
        return
      }
    } catch (error) {
      console.warn('[quick-new-chat] session.tabs.close failed; falling back', error)
    }
    try {
      await callRuntimeRpc(target, 'agentSession.close', { sessionId: args.sessionId })
    } catch (error) {
      console.warn('[quick-new-chat] agentSession.close fallback failed', error)
    }
  }
  appStoreActions.closeTab(args.tabId, { recordInteraction: false, reason: 'cleanup' })
}
