import { resolveTerminalSessionMentions } from '@/lib/agent-session/messaging/terminal-session-mentions'
import { mayContainSessionMention } from '#shared/native-chat/session-mention'
import { resolvePaneWslDistro } from '@/components/terminal-pane/host-state/terminal-pane-wsl-distro'
import { useAppStore } from '@/store'
import { getTerminalTabOwnerWorktreeId } from '@/store/terminals/ownership/terminal-tab-owner-index'
import {
  workspaceTabById,
  workspaceTabs
} from '@/lib/agent-session/tab-identity/structured-chat-tab-index'
import { getKnownExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { resolveNativeChatTabDirectory } from '../../pane/routing/native-chat-tab-directory'
import { parseAppSshPtyId } from '#shared/remote-runtime/ssh/ssh-pty-id'
import { nativeChatComposerTargetIsRemote } from './native-chat-composer-target'

export function preparePtySessionMentions(text: string, tabId: string, ptyId: string) {
  if (!mayContainSessionMention(text)) {
    return undefined
  }
  const state = useAppStore.getState()
  const worktreeId = getTerminalTabOwnerWorktreeId(state.tabsByWorktree, tabId)
  const host =
    worktreeId &&
    (workspaceTabById(workspaceTabs(state.unifiedTabsByWorktree, worktreeId), tabId)
      ?.executionHostId ??
      getKnownExecutionHostIdForWorktree(state, worktreeId))
  const local =
    host === 'local' && !nativeChatComposerTargetIsRemote(ptyId) && !parseAppSshPtyId(ptyId)
  const path =
    local && worktreeId ? resolveNativeChatTabDirectory(state, tabId, worktreeId, host) : null
  const wslDistro = worktreeId && path ? resolvePaneWslDistro(state, worktreeId, path) : null
  return () => resolveTerminalSessionMentions(text, local, wslDistro)
}
