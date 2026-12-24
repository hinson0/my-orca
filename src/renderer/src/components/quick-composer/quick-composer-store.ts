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
import { readBotGroups } from '@/lib/bot-group-catalog-snapshot'
import { readBots } from '@/lib/bot-catalog'
import {
  QUICK_COMPOSER_DRAFT_SCOPE_KEY,
  isHostSupportedForHome,
  isQuickComposerDraftNonEmpty,
  resolveQuickComposerDefaultTarget,
  resolveQuickComposerHostForHome,
  type QuickComposerTarget
} from './quick-composer-context'

export type QuickComposerNotice = 'home-host-fallback' | null

export type QuickComposerState = {
  target: QuickComposerTarget
  agent: TuiAgent
  sessionOptions: Readonly<Record<string, string>>
  notice: QuickComposerNotice
  focusNonce: number
  initialized: boolean
  setTarget: (target: QuickComposerTarget, notice?: QuickComposerNotice) => void
  selectHost: (hostId: ExecutionHostId, compatibleTarget: QuickComposerTarget | null) => void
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
    folderWorkspaces: selectFolderWorkspaces(appState),
    worktreesByRepo: selectWorktreesByRepo(appState),
    bots: readBots(),
    botGroupFolderIds: new Set(readBotGroups().map((group) => group.folderWorkspaceId))
  })
}

export const useQuickComposerStore = create<QuickComposerState>((set) => ({
  target: { kind: 'home', hostId: LOCAL_EXECUTION_HOST_ID },
  agent: 'codex',
  sessionOptions: {},
  notice: null,
  focusNonce: 0,
  initialized: false,

  setTarget: (target, notice = null) =>
    set((state) => ({
      target,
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
            sessionOptions: {},
            notice: null
          }
        }
        if (compatibleTarget && compatibleTarget.hostId === hostId) {
          return {
            target: compatibleTarget,
            sessionOptions: {},
            notice: null
          }
        }
        return {
          target: { kind: 'home', hostId: LOCAL_EXECUTION_HOST_ID },
          sessionOptions: {},
          notice: 'home-host-fallback'
        }
      }
      if (compatibleTarget && compatibleTarget.hostId === hostId) {
        return {
          target: compatibleTarget,
          sessionOptions: {},
          notice: null
        }
      }
      const homeHost = resolveQuickComposerHostForHome(hostId)
      return {
        target: { kind: 'home', hostId: homeHost.hostId },
        sessionOptions: {},
        notice: homeHost.fellBackToLocal ? 'home-host-fallback' : null
      }
    }),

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
      initialized: false,
      notice: null
    }),

  bumpFocus: () => set((state) => ({ focusNonce: state.focusNonce + 1 }))
}))

export function openQuickComposerFromShortcut(): void {
  const hasDraft = isQuickComposerDraftNonEmpty(
    readNativeChatComposerDraft(QUICK_COMPOSER_DRAFT_SCOPE_KEY),
    hasNativeChatStagedFiles(QUICK_COMPOSER_DRAFT_SCOPE_KEY)
  )
  const store = useQuickComposerStore.getState()
  if (!hasDraft || !store.initialized) {
    const target = captureContextTarget()
    useQuickComposerStore.setState({
      target,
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
