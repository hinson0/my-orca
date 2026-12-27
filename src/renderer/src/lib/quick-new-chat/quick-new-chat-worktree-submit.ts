import { useEffect } from 'react'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { getRepoExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { suggestCreatureNameForPaths } from '../../../../shared/worktree/naming/worktree-name-suggestion'
import { agentPickerLaunchInputs } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import { tuiAgentToAgentKind } from '../../../../shared/agent-status/identity/agent-kind'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import type { SessionOptionDescriptor } from '../../../../shared/native-chat/input/native-chat-session-options'
import { encodeStructuredAgentSessionOptionValue } from '../../../../shared/agent-session/options/selection/structured-agent-session-option-codec'
import {
  pendingCreationChatDraftScopeKey,
  type WorktreeCreationRequest
} from '@/lib/workspace/creation/pending-worktree-creation'
import { runBackgroundWorktreeCreation } from '@/lib/workspace/creation/worktree-creation-flow'
import {
  hasNativeChatStagedFiles,
  holdNativeChatStagedInput,
  moveNativeChatStagedFiles
} from '@/components/native-chat/drafts/native-chat-draft-attachment-staging'
import { structuredAgentSessionDraftScopeKey } from '@/components/native-chat/drafts/native-chat-draft-scope'
import { updateNativeChatComposerDraft } from '@/components/native-chat/drafts/native-chat-composer-draft-store'
import type { NativeChatStructuredComposerTransport } from '@/components/native-chat/composer/submit/native-chat-structured-composer-transport'
import type { NativeChatComposerImageAttachment } from '@/components/native-chat/attachments/chips/native-chat-image-attachment'
import type { StructuredAgentSessionSendRequest } from '@/components/native-chat/session/structured/delivery/structured-agent-session-send-slot'
import { useQuickNewChatStore, type QuickNewChatToggleEntry } from './quick-new-chat-store'
import { retireUnstartedQuickNewChatTab } from './quick-new-chat-retire'

const CARRIED_OPTION_IDS = new Set([
  'model',
  'effort',
  'interactionMode',
  'permissionMode',
  'serviceTier',
  'fastMode'
])

function readExplicitOptions(snapshot: readonly SessionOptionDescriptor[]): Record<string, string> {
  const options: Record<string, string> = {}
  for (const descriptor of snapshot) {
    if (!CARRIED_OPTION_IDS.has(descriptor.id)) {
      continue
    }
    if (descriptor.valueSource !== 'dispatched' && descriptor.valueSource !== 'applied') {
      continue
    }
    const rawValue =
      descriptor.kind.type === 'select'
        ? descriptor.kind.currentValue
        : descriptor.kind.currentValue
    if (rawValue === undefined) {
      continue
    }
    const encoded = encodeStructuredAgentSessionOptionValue(descriptor.id, rawValue)
    if (encoded !== null) {
      options[descriptor.id] = encoded
    }
  }
  return options
}

export function submitQuickNewChatToNewWorktree(args: {
  toggle: QuickNewChatToggleEntry
  sessionId: string
  agent: TuiAgent
  optionSnapshot: readonly SessionOptionDescriptor[]
  text: string
  attachments: readonly NativeChatComposerImageAttachment[]
  request?: StructuredAgentSessionSendRequest
  onError: (message: string | null) => void
}): boolean {
  const { toggle, sessionId, agent, optionSnapshot, text, attachments, request, onError } = args
  if (!text.trim() && attachments.length === 0) {
    return false
  }
  const appState = useAppStore.getState()
  const repo = appState.repos.find(
    (row) => row.id === toggle.repoId && getRepoExecutionHostId(row) === toggle.hostId
  )
  if (!repo) {
    onError(translate('quickNewChat.projectMissing', 'Selected project is no longer available.'))
    return false
  }
  const existingWorktrees = selectWorktreesByRepo(appState)[repo.id] ?? []
  const sourceWorktree = existingWorktrees.find((wt) => wt.id === toggle.worktreeId)
  const sourceBranch = sourceWorktree?.branch?.replace(/^refs\/heads\//, '').trim() || undefined
  const baseBranch = sourceBranch || repo.worktreeBaseRef
  const sessionOptions = readExplicitOptions(optionSnapshot)
  const launchInputs =
    Object.keys(sessionOptions).length > 0
      ? agentPickerLaunchInputs({
          agent,
          surface: 'chat',
          choices: {
            ...(sessionOptions.model ? { model: sessionOptions.model } : {}),
            options: sessionOptions
          }
        })
      : undefined
  const generatedName = suggestCreatureNameForPaths(existingWorktrees.map((wt) => wt.path))
  const creationRequest: WorktreeCreationRequest = {
    repoId: repo.id,
    executionHostId: toggle.hostId,
    worktreeCreateProgressMode: 'indeterminate',
    name: generatedName,
    nameWasGenerated: true,
    displayName: generatedName,
    displayNameKind: 'generated',
    ...(baseBranch ? { baseBranch } : {}),
    setupDecision: 'inherit',
    telemetrySource: 'shortcut',
    agent,
    agentLaunchRoute: 'structured-native-chat',
    requestedSurface: 'chat',
    ...(launchInputs ? { launchInputs } : {}),
    pendingFirstAgentMessageRename: true,
    note: '',
    startupPlan: null,
    quickPrompt: text,
    promptDelivery: 'auto-submit',
    quickTelemetry: {
      agent_kind: tuiAgentToAgentKind(agent),
      launch_source: 'new_workspace_composer',
      request_kind: 'new'
    }
  }
  const creationId = runBackgroundWorktreeCreation(creationRequest)
  const sourceScope = structuredAgentSessionDraftScopeKey(sessionId)
  const pendingScope = pendingCreationChatDraftScopeKey(creationId)
  if (attachments.length > 0 || hasNativeChatStagedFiles(sourceScope)) {
    moveNativeChatStagedFiles(sourceScope, pendingScope)
    holdNativeChatStagedInput(pendingScope, { text, attachments })
  }
  const images = attachments.map(({ id, path, connectionId }) => ({
    id,
    path,
    ...(connectionId ? { connectionId } : {})
  }))
  useAppStore.getState().updatePendingWorktreeCreation(creationId, {
    heldChatMessage: text,
    ...(images.length > 0 ? { heldChatAttachments: images } : {}),
    ...(request?.skills?.length ? { heldChatSkills: request.skills } : {})
  })
  updateNativeChatComposerDraft(sourceScope, { text: '', images: [] }, 'immediate')
  void retireUnstartedQuickNewChatTab({
    worktreeId: toggle.worktreeId,
    hostId: toggle.hostId,
    tabId: toggle.tabId,
    sessionId
  })
  return true
}

export function useQuickNewChatTransport(args: {
  sessionId: string
  agent: string
  baseTransport: NativeChatStructuredComposerTransport
  optionSnapshot: readonly SessionOptionDescriptor[]
  isEmptyPreWork: boolean
  historyKnown: boolean
  focusComposer: () => void
  onError: (message: string | null) => void
}): NativeChatStructuredComposerTransport {
  const {
    sessionId,
    agent,
    baseTransport,
    optionSnapshot,
    isEmptyPreWork,
    historyKnown,
    focusComposer,
    onError
  } = args
  const toggle = useQuickNewChatStore((s) => s.toggleBySessionId[sessionId])
  useEffect(() => {
    if (toggle && !isEmptyPreWork && historyKnown) {
      useQuickNewChatStore.getState().clearSession(sessionId)
    }
  }, [historyKnown, isEmptyPreWork, sessionId, toggle])
  if (!toggle || !isEmptyPreWork) {
    return baseTransport
  }
  return {
    ...baseTransport,
    newWorktreeToggle: {
      armed: toggle.armed,
      onToggle: () => {
        useQuickNewChatStore.getState().toggleArmed(sessionId)
        focusComposer()
      }
    },
    send: (text, attachments, request) => {
      if (toggle.armed) {
        const resolvedAgent: TuiAgent = isTuiAgent(agent) ? agent : 'codex'
        return submitQuickNewChatToNewWorktree({
          toggle,
          sessionId,
          agent: resolvedAgent,
          optionSnapshot,
          text,
          attachments,
          request,
          onError
        })
      }
      const result = baseTransport.send(text, attachments, request)
      if (result) {
        useQuickNewChatStore.getState().clearSession(sessionId)
      }
      return result
    }
  }
}
