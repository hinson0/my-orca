import { useAppStore } from '@/store/index'
import { appStoreActions } from '@/store/actions'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'
import { selectFrontTab } from '@/store/slices/tabs/active-tab-selection'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { getExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { activateAndRevealWorkspaceWithOutcome } from '@/lib/workspace/activation/worktree-activation'
import { reportAgentWorkspaceActivation } from '@/lib/workspace/activation/worktree-activation-outcome'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import { isAgentSessionHandleProvider } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import { THREAD_HOME_REQUEST } from '../../../../shared/folder-workspaces/thread-home'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { parseRoutableExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { isModalBackdropShown } from '@/lib/overlay-interaction/visible-overlay'
import { readBots } from '@/lib/bot-catalog'
import { readBotGroups } from '@/lib/bot-group-catalog-snapshot'
import { structuredAgentSessionDraftScopeKey } from '@/components/native-chat/drafts/native-chat-draft-scope'
import { moveNativeChatComposerDraft } from '@/components/native-chat/drafts/native-chat-composer-draft-move'
import { readNativeChatComposerDraft } from '@/components/native-chat/drafts/native-chat-composer-draft-store'
import { hasNativeChatStagedFiles } from '@/components/native-chat/drafts/native-chat-draft-attachment-staging'
import {
  resolveNextQuickNewChatToggleTarget,
  resolveQuickNewChatTarget,
  type QuickNewChatHostId,
  type QuickNewChatTarget
} from './quick-new-chat-target'
import { retireUnstartedQuickNewChatTab } from './quick-new-chat-retire'
import { useQuickNewChatStore, type QuickNewChatSlot } from './quick-new-chat-store'

const OPEN_CHAT_TAB_TIMEOUT_MS = 10_000
let inFlight = false

function resolveDefaultStructuredAgent(): TuiAgent {
  const defaultAgent = useAppStore.getState().settings?.defaultTuiAgent
  return defaultAgent && isAgentSessionHandleProvider(defaultAgent) ? defaultAgent : 'codex'
}

function captureSnapshotTarget(): QuickNewChatTarget {
  const s = useAppStore.getState()
  return resolveQuickNewChatTarget({
    activeWorktreeId: s.activeWorktreeId,
    activeWorkspaceKey: s.activeWorkspaceKey,
    activeWorkspaceExecutionHostId: s.activeWorkspaceExecutionHostId,
    repos: s.repos,
    projectGroups: s.projectGroups,
    folders: selectFolderWorkspaces(s),
    repoWorktrees: selectWorktreesByRepo(s),
    bots: readBots(),
    botGroupFolderIds: new Set(readBotGroups().map((group) => group.folderWorkspaceId))
  })
}

function findLiveSlotTab(slot: QuickNewChatSlot) {
  const list = useAppStore.getState().unifiedTabsByWorktree[slot.worktreeId]
  return list?.find(
    (tab) =>
      tab.id === slot.tabId &&
      tab.contentType === 'agent-session' &&
      tab.entityId === slot.sessionId
  )
}

function isViewingSlot(slot: QuickNewChatSlot): boolean {
  const state = useAppStore.getState()
  const front = selectFrontTab(state)
  return (
    state.activeView === 'terminal' &&
    state.activeWorktreeId === slot.worktreeId &&
    front?.id === slot.tabId &&
    front?.entityId === slot.sessionId
  )
}

function hasDraftContent(sessionId: string): boolean {
  const scope = structuredAgentSessionDraftScopeKey(sessionId)
  const draft = readNativeChatComposerDraft(scope)
  return (
    draft.text.trim().length > 0 ||
    draft.images.length > 0 ||
    Boolean(draft.pastedTextFiles && Object.keys(draft.pastedTextFiles).length > 0) ||
    hasNativeChatStagedFiles(scope)
  )
}

function waitForNewChatTab(
  worktreeId: string,
  existingIds: ReadonlySet<string>,
  timeoutMs = OPEN_CHAT_TAB_TIMEOUT_MS
): Promise<{ tabId: string; sessionId: string } | null> {
  const findAdded = () => {
    const list = useAppStore.getState().unifiedTabsByWorktree[worktreeId] ?? []
    const added = list.find(
      (tab) =>
        tab.contentType === 'agent-session' && Boolean(tab.entityId) && !existingIds.has(tab.id)
    )
    return added?.entityId ? { tabId: added.id, sessionId: added.entityId } : null
  }
  const immediate = findAdded()
  if (immediate) {
    return Promise.resolve(immediate)
  }
  return new Promise((resolve) => {
    const finish = (value: { tabId: string; sessionId: string } | null) => {
      unsubscribe()
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => finish(findAdded()), timeoutMs)
    const unsubscribe = subscribeAppStoreKeys(['unifiedTabsByWorktree'], () => {
      const added = findAdded()
      if (added) {
        finish(added)
      }
    })
  })
}

async function resolveWorkspaceIdForTarget(target: QuickNewChatTarget): Promise<string | null> {
  if (target.kind !== 'home') {
    return target.worktreeId
  }
  const host = parseRoutableExecutionHostId(target.hostId)
  if (!host || host.kind === 'ssh') {
    return null
  }
  const home = await appStoreActions.createFolderWorkspace(
    { projectGroupId: THREAD_HOME_REQUEST, agentLaunchMode: 'structured' },
    { runtimeEnvironmentId: host.kind === 'runtime' ? host.environmentId : null }
  )
  return home ? folderWorkspaceKey(home.folderWorkspace.id) : null
}

async function openChatSlot(
  target: QuickNewChatTarget,
  agent: TuiAgent
): Promise<QuickNewChatSlot | null> {
  const worktreeId = await resolveWorkspaceIdForTarget(target)
  if (!worktreeId) {
    return null
  }
  const existingIds = new Set(
    (useAppStore.getState().unifiedTabsByWorktree[worktreeId] ?? []).map((tab) => tab.id)
  )
  const outcome = launchAgentInNewTabWithOutcome({
    requestId: createNonSecureContextUuid(),
    agent,
    worktreeId,
    workspaceExecutionHostId: target.hostId,
    requestedSurface: 'chat',
    beforeSurfaceOpen: () => {
      const result = activateAndRevealWorkspaceWithOutcome(worktreeId, {
        executionHostId: target.hostId,
        providesInitialSurface: true,
        revealInSidebar: true,
        clearSidebarFilters: false
      })
      return reportAgentWorkspaceActivation(result, agent)
    }
  })
  if (!outcome || 'refused' in outcome) {
    return null
  }
  const added = await waitForNewChatTab(worktreeId, existingIds)
  if (!added) {
    return null
  }
  return { ...target, worktreeId, tabId: added.tabId, sessionId: added.sessionId }
}

function focusExistingSlot(slot: QuickNewChatSlot): void {
  activateAndRevealWorkspaceWithOutcome(slot.worktreeId, {
    executionHostId: slot.hostId,
    providesInitialSurface: true,
    revealInSidebar: true,
    clearSidebarFilters: false
  })
  appStoreActions.setActiveTab(slot.tabId)
  appStoreActions.setActiveView('terminal')
}

export function openQuickNewChatFromShortcut(): void {
  if (inFlight) {
    return
  }
  const appState = useAppStore.getState()
  if (
    appState.activeModal !== 'none' ||
    (typeof document !== 'undefined' && isModalBackdropShown())
  ) {
    return
  }
  inFlight = true
  void runShortcut().finally(() => {
    inFlight = false
  })
}

async function runShortcut(): Promise<void> {
  const store = useQuickNewChatStore.getState()
  const activeSlot = store.activeSlot
  const activeTab = activeSlot ? findLiveSlotTab(activeSlot) : undefined
  if (activeSlot && !activeTab) {
    store.clearSession(activeSlot.sessionId)
  }
  const liveSlot = activeSlot && activeTab ? activeSlot : null
  if (liveSlot && isViewingSlot(liveSlot)) {
    const { target, lastProjectTarget } = resolveNextQuickNewChatToggleTarget(
      liveSlot,
      store.lastProjectTarget
    )
    if (target.kind === liveSlot.kind && target.hostId === liveSlot.hostId) {
      focusExistingSlot(liveSlot)
      return
    }
    const agent =
      (activeTab?.agentSessionAgent as TuiAgent | undefined) ?? resolveDefaultStructuredAgent()
    const nextSlot = await openChatSlot(target, agent)
    if (!nextSlot) {
      return
    }
    moveNativeChatComposerDraft(
      structuredAgentSessionDraftScopeKey(liveSlot.sessionId),
      structuredAgentSessionDraftScopeKey(nextSlot.sessionId)
    )
    useQuickNewChatStore.getState().registerSlot(nextSlot, {
      lastProjectTarget,
      armed: nextSlot.kind === 'git-project'
    })
    await retireUnstartedQuickNewChatTab(liveSlot)
    return
  }

  const target = captureSnapshotTarget()
  if (
    liveSlot &&
    liveSlot.kind === target.kind &&
    liveSlot.hostId === target.hostId &&
    (target.kind === 'home' || liveSlot.worktreeId === target.worktreeId)
  ) {
    focusExistingSlot(liveSlot)
    if (liveSlot.kind === 'git-project' && !hasDraftContent(liveSlot.sessionId)) {
      store.setArmed(liveSlot.sessionId, true)
    }
    return
  }

  const hostId =
    target.kind === 'home'
      ? target.hostId
      : getExecutionHostIdForWorktree(useAppStore.getState(), target.worktreeId)
  const effectiveTarget =
    target.kind === 'home'
      ? target
      : {
          ...target,
          hostId: hostId.startsWith('ssh:') ? ('local' as const) : (hostId as QuickNewChatHostId)
        }
  const opened = await openChatSlot(effectiveTarget, resolveDefaultStructuredAgent())
  if (opened) {
    useQuickNewChatStore.getState().registerSlot(opened, {
      lastProjectTarget: null,
      armed: opened.kind === 'git-project'
    })
  }
}
