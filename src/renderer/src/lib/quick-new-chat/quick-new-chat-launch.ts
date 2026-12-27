import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { appStoreActions } from '@/store/actions'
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
import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import { THREAD_HOME_REQUEST } from '../../../../shared/folder-workspaces/thread-home'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseRoutableExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { isModalBackdropShown } from '@/lib/overlay-interaction/visible-overlay'
import { readBots } from '@/lib/bot-catalog'
import { readBotGroups } from '@/lib/bot-group-catalog-snapshot'
import { structuredAgentSessionDraftScopeKey } from '@/components/native-chat/drafts/native-chat-draft-scope'
import { moveNativeChatComposerDraft } from '@/components/native-chat/drafts/native-chat-composer-draft-move'
import {
  resolveNextQuickNewChatToggleTarget,
  resolveQuickNewChatTarget,
  type QuickNewChatTarget
} from './quick-new-chat-target'
import { retireUnstartedQuickNewChatTab } from './quick-new-chat-retire'
import { waitForNewChatTab } from './quick-new-chat-tab-wait'
import {
  readQuickNewChatDraftLaunchState,
  useQuickNewChatStore,
  type QuickNewChatSlot
} from './quick-new-chat-store'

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

function revealSlotWorkspace(worktreeId: string, executionHostId: QuickNewChatSlot['hostId']) {
  return activateAndRevealWorkspaceWithOutcome(worktreeId, {
    executionHostId,
    providesInitialSurface: true,
    revealInSidebar: true,
    clearSidebarFilters: false
  })
}

async function openChatSlot(
  target: QuickNewChatTarget,
  agent: TuiAgent,
  sessionOptions?: Record<string, string>
): Promise<QuickNewChatSlot | null> {
  const worktreeId = await resolveWorkspaceIdForTarget(target)
  if (!worktreeId) {
    return null
  }
  const existingIds = new Set(
    (useAppStore.getState().unifiedTabsByWorktree[worktreeId] ?? []).map((tab) => tab.id)
  )
  const hasSessionOptions = Boolean(sessionOptions && Object.keys(sessionOptions).length > 0)
  const outcome = launchAgentInNewTabWithOutcome({
    requestId: createNonSecureContextUuid(),
    agent,
    worktreeId,
    workspaceExecutionHostId: target.hostId,
    requestedSurface: 'chat',
    ...(hasSessionOptions ? { sessionOptions, chatSessionOptions: sessionOptions } : {}),
    beforeSurfaceOpen: () =>
      reportAgentWorkspaceActivation(revealSlotWorkspace(worktreeId, target.hostId), agent)
  })
  if (!outcome || 'refused' in outcome) {
    return null
  }
  const expectedTabId = outcome.surface.kind === 'local-chat' ? outcome.surface.tabId : undefined
  const structuredSettlement =
    'structuredSettlement' in outcome ? outcome.structuredSettlement : undefined
  const added = await waitForNewChatTab(worktreeId, existingIds, {
    expectedTabId,
    structuredSettlement
  })
  if (!added) {
    return null
  }
  return {
    target,
    worktreeId,
    hostId: target.hostId,
    tabId: added.tabId,
    sessionId: added.sessionId
  }
}

function focusExistingSlot(slot: QuickNewChatSlot): void {
  revealSlotWorkspace(slot.worktreeId, slot.hostId)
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
  void runShortcut()
    .catch((error) => {
      console.warn('[quick-new-chat] failed to open from shortcut', error)
      toast.error(translate('quickNewChat.openFailed', 'Could not open Quick New Chat.'))
    })
    .finally(() => {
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
  if (activeSlot && activeTab && isViewingSlot(activeSlot)) {
    const { target, lastProjectTarget } = resolveNextQuickNewChatToggleTarget(
      activeSlot.target,
      store.lastProjectTarget
    )
    if (target.kind === activeSlot.target.kind && target.hostId === activeSlot.target.hostId) {
      focusExistingSlot(activeSlot)
      return
    }
    const draftState = readQuickNewChatDraftLaunchState(activeSlot.sessionId)
    const tabAgent = activeTab.agentSessionAgent
    const agent =
      draftState?.agent ??
      (tabAgent && isTuiAgent(tabAgent) && isAgentSessionHandleProvider(tabAgent)
        ? tabAgent
        : resolveDefaultStructuredAgent())
    const nextSlot = await openChatSlot(target, agent, draftState?.options)
    if (!nextSlot) {
      return
    }
    // Why: activeSlot may have started or closed during the async open; abort rather than closing an active chat.
    const latestActive = useQuickNewChatStore.getState().activeSlot
    if (latestActive?.sessionId !== activeSlot.sessionId || !findLiveSlotTab(activeSlot)) {
      void retireUnstartedQuickNewChatTab(nextSlot)
      return
    }
    moveNativeChatComposerDraft(
      structuredAgentSessionDraftScopeKey(activeSlot.sessionId),
      structuredAgentSessionDraftScopeKey(nextSlot.sessionId)
    )
    useQuickNewChatStore.getState().registerSlot(nextSlot, {
      lastProjectTarget,
      armed: nextSlot.target.kind === 'git-project'
    })
    void retireUnstartedQuickNewChatTab(activeSlot)
    return
  }

  const target = captureSnapshotTarget()
  if (
    activeSlot &&
    activeTab &&
    activeSlot.target.kind === target.kind &&
    activeSlot.target.hostId === target.hostId &&
    (target.kind === 'home' || activeSlot.worktreeId === target.worktreeId)
  ) {
    focusExistingSlot(activeSlot)
    return
  }

  const effectiveTarget = resolveEffectiveTarget(target)
  const opened = await openChatSlot(effectiveTarget, resolveDefaultStructuredAgent())
  if (opened) {
    useQuickNewChatStore.getState().registerSlot(opened, {
      lastProjectTarget: null,
      armed: opened.target.kind === 'git-project'
    })
  }
}

function resolveEffectiveTarget(target: QuickNewChatTarget): QuickNewChatTarget {
  if (target.kind === 'home') {
    return target
  }
  const ownerHost = getExecutionHostIdForWorktree(useAppStore.getState(), target.worktreeId)
  const parsed = parseRoutableExecutionHostId(ownerHost)
  if (!parsed || parsed.kind === 'ssh') {
    return { kind: 'home', hostId: LOCAL_EXECUTION_HOST_ID }
  }
  return { ...target, hostId: parsed.id }
}
