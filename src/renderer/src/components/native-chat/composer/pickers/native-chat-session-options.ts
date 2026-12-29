import { floatingWorkspaceToWorktree } from '#shared/workspace/identity/floating-workspace-worktree'
import { selectFloatingWorkspaceEnabled } from '@/store/workspaces/floating/floating-workspace-panel-selector'
import {
  aiVaultScanNoticeIssues,
  blockingAiVaultScanIssue
} from '../../../../../../shared/ai-vault/scanning/ai-vault-scan-issue-state'
import { createNonSecureContextUuid } from '../../../../../../shared/identifiers/non-secure-context-uuid'
import {
  getActivityThreadInputs,
  readActivityInboxThreadSnapshot
} from '@/components/activity/threads/activity-thread-projection'
import { buildAiVaultProjectContext } from '@/components/right-sidebar/ai-vault/scope/ai-vault-session-projects'
import { aiVaultSessionOwnerWorkspaces } from '@/components/right-sidebar/ai-vault/session-list/ai-vault-session-worktree'
import { resolvePaneLastAgentConversation } from '@/lib/agent-session/identity/pane-agent-conversations'
import { findIndexedRepoOwnerForHost } from '@/lib/workspace/ownership/repo-owner-index'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { useAppStore } from '@/store'
import { getIndexedAllWorktrees } from '@/store/slices/worktrees/listing/worktree-catalog-index'
import { getTerminalTabOwnerWorktreeId } from '@/store/terminals/ownership/terminal-tab-owner-index'
import { chatPaneKey } from '../../../../../../shared/agent-session/view/structured-agent-session-projection'
import {
  aiVaultHistoryAgents,
  isAiVaultAgent,
  isAiVaultScanCancelledError,
  type AiVaultSession
} from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import { warnSessionMentionFailure } from '../../../../../../shared/native-chat/session-mention-lookup'
import { folderLabel } from '../../../../../../shared/ai-vault/session-display/ai-vault-session-filters'
import { createAiVaultSessionWorktreeResolver } from '../../../../../../shared/ai-vault/session-display/ai-vault-session-worktree'
import { toRuntimeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import {
  sessionMentionKey,
  type SessionMention
} from '../../../../../../shared/native-chat/session-mention'

export type SessionOption = SessionMention & { at: number }

export type SessionTarget = {
  terminalTabId: string
  paneKey?: string
  structuredSessionId?: string
  runtimeEnvironmentId?: string | null
}

function providerKey(row: Pick<SessionMention, 'executionHostId' | 'agent' | 'sessionId'>) {
  return sessionMentionKey({ ...row, agent: aiVaultHistoryAgents(row.agent)[0] })
}

function workspaceLabel(project?: string, workspace?: string) {
  return [...new Set([project, workspace].filter(Boolean))].join(' / ')
}

// Snapshot on opening and on scan completion. Typing in the filter never rescans tabs or history.
export function sessionOptions(target: SessionTarget, history: AiVaultSession[]): SessionOption[] {
  const { terminalTabId, paneKey, structuredSessionId, runtimeEnvironmentId } = target
  const state = useAppStore.getState()
  const inputs = getActivityThreadInputs('all')
  const { allThreads, storeData } = readActivityInboxThreadSnapshot(inputs)
  const { repos, folderWorkspaces, worktreesByRepo } = storeData
  const worktrees = aiVaultSessionOwnerWorkspaces(
    getIndexedAllWorktrees(worktreesByRepo),
    folderWorkspaces,
    selectFloatingWorkspaceEnabled(state) && state.floatingWorkspacePath
      ? { ...floatingWorkspaceToWorktree(state.floatingWorkspacePath), exactPathOnly: true }
      : null
  )
  const resolveWorkspace = createAiVaultSessionWorktreeResolver({ repos, worktrees })
  const { sessionProjectById, projectLabelByKey } = buildAiVaultProjectContext({
    activeRepo: null,
    activeWorktree: null,
    repos,
    worktrees,
    sessions: history,
    projectHostSetupProjection: getProjectHostSetupProjectionFromState(state)
  })
  const workspaceName = (id: string, host: SessionMention['executionHostId']) => {
    const worktree = state.getKnownWorktreeById(id, host)
    const repo = worktree && findIndexedRepoOwnerForHost(repos, worktree.repoId, host)
    return workspaceLabel(repo?.displayName, worktree?.displayName)
  }

  const chatHost = runtimeEnvironmentId ? toRuntimeExecutionHostId(runtimeEnvironmentId) : 'local'
  const currentChat = (host: string, id?: string) =>
    !!id && host === chatHost && id === structuredSessionId
  const worktreeId = getTerminalTabOwnerWorktreeId(state.tabsByWorktree, terminalTabId)
  const pane =
    !structuredSessionId && paneKey && worktreeId
      ? resolvePaneLastAgentConversation(state, { worktreeId, paneKey }, isAiVaultAgent)
      : null
  const excluded = new Set<string>()
  if (pane) {
    excluded.add(providerKey({ ...pane, sessionId: pane.providerSession.id }))
  }

  const rows = new Map<string, SessionOption>()
  const byChat = new Map<string, string>()
  const chatKey = (host: string, id: string) => JSON.stringify([host, id])
  for (const session of history) {
    const { executionHostId, agent, sessionId, structuredSession, title } = session
    const key = providerKey(session)
    if (currentChat(executionHostId, structuredSession?.sessionId)) {
      excluded.add(key)
      continue
    }
    const owner = resolveWorkspace(session)
    const project = sessionProjectById.get(session.id)
    const projectName = project?.kind === 'repo' ? projectLabelByKey.get(project.key) : undefined
    const workspace = workspaceLabel(projectName, owner?.label) || folderLabel(session.cwd)
    const at = Date.parse(session.updatedAt ?? session.modifiedAt) || 0
    const row = {
      executionHostId,
      agent,
      sessionId: structuredSession?.sessionId ?? sessionId,
      title: title || sessionId,
      workspace,
      at
    }
    if ((rows.get(key)?.at ?? -1) < at) {
      rows.set(key, row)
    }
    if (structuredSession) {
      byChat.set(chatKey(executionHostId, structuredSession.sessionId), key)
    }
  }

  const activity = new Map(allThreads.map((thread) => [thread.paneKey, thread]))
  for (const [tab, { owner, sessionId, savedName }] of inputs.chatNames) {
    const agent = tab.agentSessionAgent
    if (!owner || !isAiVaultAgent(agent) || currentChat(owner, sessionId)) {
      continue
    }
    const key = byChat.get(chatKey(owner, sessionId))
    const saved = key ? rows.get(key) : undefined
    const active = activity.get(chatPaneKey(sessionId))
    const at = Math.max(tab.createdAt, active?.latestTimestamp ?? 0, saved?.at ?? 0)
    const title = savedName || saved?.title || tab.label || sessionId
    const row = saved
      ? { ...saved, agent, sessionId, title, at }
      : {
          executionHostId: owner,
          agent,
          sessionId,
          title,
          workspace: workspaceName(tab.worktreeId, owner),
          at
        }
    rows.set(key ?? providerKey(row), row)
  }
  for (const thread of allThreads) {
    const entry = thread.currentAgentEntry ?? thread.paneEntry ?? thread.latestEvent?.entry
    if (
      !entry ||
      !isAiVaultAgent(thread.agentType) ||
      !state.tabsByWorktree[thread.worktree.id]?.some((tab) => tab.id === thread.tab.id)
    ) {
      continue
    }
    const conversation = resolvePaneLastAgentConversation(
      state,
      { worktreeId: thread.worktree.id, paneKey: thread.paneKey },
      isAiVaultAgent
    )
    if (!conversation) {
      continue
    }
    const {
      executionHostId,
      agent,
      providerSession: { id: sessionId }
    } = conversation
    const key = providerKey({ executionHostId, agent, sessionId })
    const saved = rows.get(key)
    const at = Math.max(thread.latestTimestamp, saved?.at ?? 0)
    rows.set(
      key,
      saved
        ? { ...saved, at }
        : {
            executionHostId,
            agent,
            sessionId,
            title: thread.paneTitle || sessionId,
            workspace: workspaceName(thread.worktree.id, executionHostId),
            at
          }
    )
  }
  for (const key of excluded) {
    rows.delete(key)
  }
  return [...rows.values()].sort((a, b) => b.at - a.at)
}

export async function loadSessionOptions(
  target: SessionTarget,
  signal: AbortSignal,
  publish: (rows: SessionOption[]) => void
) {
  if (signal.aborted) {
    return { failed: false }
  }
  publish(sessionOptions(target, []))
  const requestToken = createNonSecureContextUuid()
  const cancel = () => {
    void window.api.aiVault.cancelListSessions({ requestToken }).catch((error: unknown) => {
      if (!isAiVaultScanCancelledError(error)) {
        warnSessionMentionFailure('cancel history scan', error)
      }
    })
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const result = await window.api.aiVault.listSessions({
      executionHostScope: 'all',
      unlimited: true,
      includeAntigravityIdeSessions: true,
      requestToken
    })
    if (!signal.aborted) {
      publish(sessionOptions(target, result.sessions))
    }
    return {
      failed:
        !!result.cancelled ||
        !!blockingAiVaultScanIssue(result) ||
        aiVaultScanNoticeIssues(result).length > 0
    }
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
