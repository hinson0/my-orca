import { sessionMentionRows } from '../../../../../../shared/native-chat/session-mention-lookup'
import { mayContainSessionMention } from '../../../../../../shared/native-chat/session-mention'
import { resolvePaneWslDistro } from '@/components/terminal-pane/host-state/terminal-pane-wsl-distro'
import { useAppStore } from '@/store'
import { messageWords } from '../../../../../../shared/agent-session/lifecycle/stopping/agent-session-stopped-history'
import {
  withSessionMentions,
  type SessionMentionVault
} from '../../../../../../shared/native-chat/session-mention-prompt'
import { getTerminalTabOwnerWorktreeId } from '@/store/terminals/ownership/terminal-tab-owner-index'
import {
  workspaceTabById,
  workspaceTabs
} from '@/lib/agent-session/tab-identity/structured-chat-tab-index'
import { getKnownExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { resolveNativeChatTabDirectory } from '../../pane/routing/native-chat-tab-directory'
import { parseAppSshPtyId } from '../../../../../../shared/remote-runtime/ssh/ssh-pty-id'
import { nativeChatComposerTargetIsRemote } from './native-chat-composer-target'

const vault: SessionMentionVault = {
  async list() {
    const result = await window.api.aiVault.listSessions({
      executionHostScope: 'local',
      unlimited: true,
      includeAntigravityIdeSessions: true
    })
    return sessionMentionRows(result)
  },
  snapshot: (args) => window.api.aiVault.prepareSessionHandoff(args),
  async readable(filePath) {
    await window.api.fs.readFileChunk({
      filePath,
      offset: 0,
      length: 1,
      access: { kind: 'user-file' }
    })
    return true
  }
}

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

export async function resolveTerminalSessionMentions(
  text: string,
  local: boolean,
  wslDistro: string | null
) {
  return messageWords(
    await withSessionMentions(
      { kind: 'message', role: 'user', blocks: [{ type: 'text', text }] },
      local ? { ...vault, wslDistro } : undefined,
      'pty'
    )
  )
}
