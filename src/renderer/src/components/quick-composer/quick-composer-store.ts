import { create } from 'zustand'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import { isAgentSessionHandleProvider } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { useAppStore } from '@/store/index'
import { appStoreActions } from '@/store/actions'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { readNativeChatComposerDraft } from '@/components/native-chat/drafts/native-chat-composer-draft-store'
import { hasNativeChatStagedFiles } from '@/components/native-chat/drafts/native-chat-draft-attachment-staging'
import { isModalBackdropShown } from '@/lib/overlay-interaction/visible-overlay'
import { readBotGroups } from '@/lib/bot-group-catalog-snapshot'
import { readBots } from '@/lib/bot-catalog'
import {
  QUICK_COMPOSER_DRAFT_SCOPE_KEY,
  isHostSupportedForHome,
  isQuickComposerDraftNonEmpty,
  resolveQuickComposerDefaultTarget,
  resolveQuickComposerHostForHome,
  toggleQuickComposerHomeTarget,
  type QuickComposerProjectTarget,
  type QuickComposerTarget
} from './quick-composer-context'

export type QuickComposerNotice = 'home-host-fallback' | null

export type QuickComposerState = {
  target: QuickComposerTarget
  lastProjectTarget: QuickComposerProjectTarget | null
  agent: TuiAgent
  sessionOptions: Readonly<Record<string, string>>
  notice: QuickComposerNotice
  focusNonce: number
  initialized: boolean
  setTarget: (target: QuickComposerTarget, notice?: QuickComposerNotice) => void
  selectHost: (hostId: ExecutionHostId, compatibleTarget: QuickComposerTarget | null) => void
  toggleHomeTarget: () => void
  setAgent: (agent: TuiAgent, options?: Readonly<Record<string, string>>) => void
  setSessionOption: (id: string, value: string) => void
  resetAfterSend: () => void
  bumpFocus: () => void
}

function resolveDefaultStructuredAgent(): TuiAgent {
  const defaultAgent = useAppStore.getState().settings?.defaultTuiAgent
  if (defaultAgent && isAgentSessionHandleProvider(defaultAgent)) {
    return defaultAgent
  }
  return 'codex'
}

function captureContextTarget(): QuickComposerTarget {
  const appState = useAppStore.getState()
  return resolveQuickComposerDefaultTarget({
    activeWorktreeId: appState.activeWorktreeId,
    activeWorkspaceKey: appState.activeWorkspaceKey,
    activeWorkspaceExecutionHostId: appState.activeWorkspaceExecutionHostId,
    repos: appState.repos,
    projectGroups: appState.projectGroups,
    folders: selectFolderWorkspaces(appState),
    repoWorktrees: selectWorktreesByRepo(appState),
    bots: readBots(),
    botGroupFolderIds: new Set(readBotGroups().map((group) => group.folderWorkspaceId))
  })
}

export const useQuickComposerStore = create<QuickComposerState>((set) => ({
  target: { kind: 'home', hostId: LOCAL_EXECUTION_HOST_ID },
  lastProjectTarget: null,
  agent: 'codex',
  sessionOptions: {},
  notice: null,
  focusNonce: 0,
  initialized: false,

  setTarget: (target, notice = null) =>
    set((state) => ({
      target,
      lastProjectTarget:
        target.kind === 'home'
          ? state.target.kind !== 'home'
            ? state.target
            : state.lastProjectTarget
          : null,
      notice,
      sessionOptions: target.hostId === state.target.hostId ? state.sessionOptions : {}
    })),

  selectHost: (hostId, compatibleTarget) =>
    set((state) => {
      if (state.target.hostId === hostId) {
        return state
      }
      if (state.target.kind === 'home') {
        if (isHostSupportedForHome(hostId)) {
          return {
            target: { kind: 'home', hostId },
            lastProjectTarget: null,
            sessionOptions: {},
            notice: null
          }
        }
        if (compatibleTarget && compatibleTarget.hostId === hostId) {
          return {
            target: compatibleTarget,
            lastProjectTarget: null,
            sessionOptions: {},
            notice: null
          }
        }
        return {
          target: { kind: 'home', hostId: LOCAL_EXECUTION_HOST_ID },
          lastProjectTarget: null,
          sessionOptions: {},
          notice: 'home-host-fallback'
        }
      }
      if (compatibleTarget && compatibleTarget.hostId === hostId) {
        return {
          target: compatibleTarget,
          lastProjectTarget: null,
          sessionOptions: {},
          notice: null
        }
      }
      const homeHost = resolveQuickComposerHostForHome(hostId)
      return {
        target: { kind: 'home', hostId: homeHost.hostId },
        lastProjectTarget: null,
        sessionOptions: {},
        notice: homeHost.fellBackToLocal ? 'home-host-fallback' : null
      }
    }),

  toggleHomeTarget: () =>
    set((state) => ({
      ...toggleQuickComposerHomeTarget(state),
      focusNonce: state.focusNonce + 1
    })),

  setAgent: (agent, options) =>
    set({
      agent,
      sessionOptions: options ? { ...options } : {}
    }),

  setSessionOption: (id, value) =>
    set((state) => ({
      sessionOptions: { ...state.sessionOptions, [id]: value }
    })),

  resetAfterSend: () =>
    set({
      lastProjectTarget: null,
      initialized: false,
      notice: null
    }),

  bumpFocus: () => set((state) => ({ focusNonce: state.focusNonce + 1 }))
}))

export function openQuickComposerFromShortcut(): void {
  const appState = useAppStore.getState()
  const store = useQuickComposerStore.getState()
  if (appState.activeView === 'quick-composer') {
    if (appState.activeModal !== 'none') {
      store.bumpFocus()
      appStoreActions.openQuickComposerPage()
      return
    }
    if (typeof document !== 'undefined' && isModalBackdropShown()) {
      return
    }
    store.toggleHomeTarget()
    return
  }
  const hasDraft = isQuickComposerDraftNonEmpty(
    readNativeChatComposerDraft(QUICK_COMPOSER_DRAFT_SCOPE_KEY),
    hasNativeChatStagedFiles(QUICK_COMPOSER_DRAFT_SCOPE_KEY)
  )
  if (!hasDraft || !store.initialized) {
    const target = captureContextTarget()
    useQuickComposerStore.setState({
      target,
      lastProjectTarget: null,
      agent: store.initialized ? store.agent : resolveDefaultStructuredAgent(),
      sessionOptions:
        store.initialized && target.hostId === store.target.hostId ? store.sessionOptions : {},
      notice: null,
      initialized: true,
      focusNonce: store.focusNonce + 1
    })
  } else {
    // Non-empty draft is preserved silently along with its chosen target.
    store.bumpFocus()
  }
  appStoreActions.openQuickComposerPage()
}
