import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../shared/execution-host/execution-host'
import { suggestCreatureNameForPaths } from '../../../../shared/worktree/naming/worktree-name-suggestion'
import { agentPickerLaunchInputs } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import { tuiAgentToAgentKind } from '../../../../shared/agent-status/identity/agent-kind'
import { isTuiAgent } from '#shared/agent-launch/catalog/tui-agent-config'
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
} from '@/store/native-chat/drafts/native-chat-draft-attachment-staging'
import { structuredAgentSessionDraftScopeKey } from '@/store/native-chat/drafts/native-chat-draft-scope'
import { deleteNativeChatComposerDraft } from '@/store/native-chat/drafts/native-chat-composer-draft-removal'
import type { NativeChatComposerImageAttachment } from '@/store/native-chat/attachments/native-chat-image-attachment'
import type { StructuredAgentSessionSendRequest } from '@/lib/agent-session/messaging/structured-delivery/structured-agent-session-send-slot'
import type { QuickNewChatDraftLaunchState, QuickNewChatToggleEntry } from './quick-new-chat-store'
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
    const rawValue = descriptor.kind.currentValue
    if (rawValue === undefined) {
      continue
    }
    const encoded = encodeStructuredAgentSessionOptionValue(descriptor.id, rawValue)
    if (encoded !== null) {
      options[descriptor.id] = encoded
    } else {
      console.warn('[quick-new-chat] failed to encode session option', descriptor.id)
    }
  }
  return options
}

// A staged provider switch belongs to the next send. Its model and permissions
// must not inherit the previous provider's option snapshot.
export function quickNewChatLaunchState(
  current: TuiAgent,
  snapshot: readonly SessionOptionDescriptor[],
  picked: StructuredAgentSessionSendRequest['targetSelection']
): QuickNewChatDraftLaunchState {
  const agent = picked?.agent ?? current
  if (!isTuiAgent(agent)) {
    throw new Error('Cannot start a new chat with the selected agent')
  }
  const options = agent === current ? readExplicitOptions(snapshot) : {}
  return {
    agent,
    options: {
      ...options,
      ...picked?.options,
      ...(picked?.permissionMode ? { permissionMode: picked.permissionMode } : {})
    }
  }
}

export function submitQuickNewChatToNewWorktree(args: {
  toggle: QuickNewChatToggleEntry
  sessionId: string
  agent: TuiAgent
  optionSnapshot: readonly SessionOptionDescriptor[]
  text: string
  attachments: readonly NativeChatComposerImageAttachment[]
  request?: StructuredAgentSessionSendRequest
  sendBlockedReason?: string | null
  onError: (message: string | null) => void
}): boolean {
  const {
    toggle,
    sessionId,
    agent: current,
    optionSnapshot,
    text,
    attachments,
    request,
    sendBlockedReason,
    onError
  } = args
  if (sendBlockedReason) {
    return false
  }
  if (!text.trim() && attachments.length === 0 && !request?.skills?.length) {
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
  const existingWorktrees = (selectWorktreesByRepo(appState)[repo.id] ?? []).filter(
    (wt) => (wt.hostId ?? LOCAL_EXECUTION_HOST_ID) === toggle.hostId
  )
  const sourceWorktree = existingWorktrees.find((wt) => wt.id === toggle.worktreeId)
  const sourceBranch = sourceWorktree?.branch?.replace(/^refs\/heads\//, '').trim() || undefined
  const baseBranch = sourceBranch || repo.worktreeBaseRef
  const { agent, options: sessionOptions } = quickNewChatLaunchState(
    current,
    optionSnapshot,
    request?.targetSelection
  )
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
    // Why: structured-native-chat holds the first prompt and auto-submits once the new worktree chat opens.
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
  deleteNativeChatComposerDraft(sourceScope)
  void retireUnstartedQuickNewChatTab({
    worktreeId: toggle.worktreeId,
    hostId: toggle.hostId,
    tabId: toggle.tabId,
    sessionId
  })
  return true
}
