import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { appStoreActions } from '@/store/actions'
import {
  getRepoExecutionHostId,
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { THREAD_HOME_REQUEST } from '../../../../shared/folder-workspaces/thread-home'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { suggestCreatureNameForPaths } from '../../../../shared/worktree/naming/worktree-name-suggestion'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import {
  pendingCreationChatDraftScopeKey,
  type WorktreeCreationRequest
} from '@/lib/workspace/creation/pending-worktree-creation'
import { runBackgroundWorktreeCreation } from '@/lib/workspace/creation/worktree-creation-flow'
import { activateAndRevealWorkspaceWithOutcome } from '@/lib/workspace/activation/worktree-activation'
import { reportAgentWorkspaceActivation } from '@/lib/workspace/activation/worktree-activation-outcome'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import {
  hasNativeChatStagedFiles,
  holdNativeChatStagedInput,
  moveNativeChatStagedFiles
} from '@/components/native-chat/drafts/native-chat-draft-attachment-staging'
import type { NativeChatComposerImageAttachment } from '@/components/native-chat/attachments/chips/native-chat-image-attachment'
import type { StructuredAgentSessionSendRequest } from '@/components/native-chat/session/structured/delivery/structured-agent-session-send-slot'
import {
  QUICK_COMPOSER_DRAFT_SCOPE_KEY,
  resolveQuickComposerHostForHome
} from './quick-composer-context'
import { useQuickComposerStore } from './quick-composer-store'
import { agentPickerLaunchInputs } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import { tuiAgentToAgentKind } from '../../../../shared/agent-status/identity/agent-kind'

function assertNoUnsupportedPayloadForDirectLaunch(
  attachments: readonly NativeChatComposerImageAttachment[],
  request?: StructuredAgentSessionSendRequest
): void {
  if (
    attachments.length > 0 ||
    hasNativeChatStagedFiles(QUICK_COMPOSER_DRAFT_SCOPE_KEY) ||
    (request?.skills && request.skills.length > 0)
  ) {
    throw new Error(
      translate(
        'quickComposer.directLaunchAttachmentsUnsupported',
        'Attachments and skills are currently only supported when creating a new Git worktree.'
      )
    )
  }
}

async function launchChatInWorkspace(args: {
  worktreeId: string
  hostId: ExecutionHostId
  agent: TuiAgent
  text: string
  sessionOptions: Readonly<Record<string, string>>
}): Promise<void> {
  const host = parseRoutableExecutionHostId(args.hostId)
  if (!host) {
    throw new Error(translate('quickComposer.invalidHost', 'The selected host is unavailable.'))
  }
  let opening = false
  const outcome = launchAgentInNewTabWithOutcome({
    requestId: createNonSecureContextUuid(),
    agent: args.agent,
    worktreeId: args.worktreeId,
    workspaceExecutionHostId: host.id,
    requestedSurface: 'chat',
    prompt: args.text,
    promptDelivery: 'auto-submit',
    ...(Object.keys(args.sessionOptions).length > 0
      ? {
          sessionOptions: args.sessionOptions,
          chatSessionOptions: args.sessionOptions
        }
      : {}),
    beforeSurfaceOpen: () => {
      const result = activateAndRevealWorkspaceWithOutcome(args.worktreeId, {
        executionHostId: host.id,
        providesInitialSurface: true,
        revealInSidebar: true,
        clearSidebarFilters: false
      })
      opening = reportAgentWorkspaceActivation(result, args.agent)
      return opening
    }
  })
  if (outcome === null) {
    throw new Error(
      translate('quickComposer.launchCancelled', 'Could not open the selected workspace.')
    )
  }
  if ('refused' in outcome) {
    const recovery = 'recovery' in outcome ? outcome.recovery : undefined
    throw new Error(
      recovery ??
        translate('quickComposer.launchRefused', 'Could not start the agent in this workspace.')
    )
  }
  if ('structuredSettlement' in outcome && outcome.structuredSettlement) {
    const settled = await outcome.structuredSettlement
    if (!settled || settled.kind === 'cancelled' || settled.kind === 'failed' || !opening) {
      const errorMessage =
        settled?.kind === 'failed' && settled.error instanceof Error
          ? settled.error.message
          : undefined
      throw new Error(
        errorMessage ?? translate('quickComposer.launchFailed', 'Failed to start the chat session.')
      )
    }
  }
}

export async function submitQuickComposerMessage(args: {
  text: string
  attachments: readonly NativeChatComposerImageAttachment[]
  request?: StructuredAgentSessionSendRequest
}): Promise<boolean> {
  const { text, attachments, request } = args
  if (!text.trim() && attachments.length === 0) {
    return false
  }
  const qc = useQuickComposerStore.getState()
  const { target, agent, sessionOptions } = qc
  const appState = useAppStore.getState()

  // 1. Home (no project attached)
  if (target.kind === 'home') {
    assertNoUnsupportedPayloadForDirectLaunch(attachments, request)
    const resolved = resolveQuickComposerHostForHome(target.hostId)
    const host = parseRoutableExecutionHostId(resolved.hostId)
    if (!host || host.kind === 'ssh') {
      throw new Error(
        translate(
          'quickComposer.homeHostUnsupported',
          'No project (Home) is only available on local and Orca Server hosts.'
        )
      )
    }
    const home = await appStoreActions.createFolderWorkspace(
      { projectGroupId: THREAD_HOME_REQUEST, agentLaunchMode: 'structured' },
      { runtimeEnvironmentId: host.kind === 'runtime' ? host.environmentId : null }
    )
    if (!home) {
      throw new Error(translate('quickComposer.homeCreateFailed', 'Could not open Home.'))
    }
    await launchChatInWorkspace({
      worktreeId: folderWorkspaceKey(home.folderWorkspace.id),
      hostId: host.id,
      agent,
      text,
      sessionOptions
    })
    qc.resetAfterSend()
    return true
  }

  // 2. Folder repo (existing workspace only; folder repos cannot call createFolderWorkspace)
  if (target.kind === 'folder-repo') {
    assertNoUnsupportedPayloadForDirectLaunch(attachments, request)
    await launchChatInWorkspace({
      worktreeId: target.worktreeId,
      hostId: target.hostId,
      agent,
      text,
      sessionOptions
    })
    qc.resetAfterSend()
    return true
  }

  // 3. Folder project group (existing or new folder workspace)
  if (target.kind === 'folder-group') {
    assertNoUnsupportedPayloadForDirectLaunch(attachments, request)
    if (target.mode === 'existing') {
      await launchChatInWorkspace({
        worktreeId: target.workspaceKey,
        hostId: target.hostId,
        agent,
        text,
        sessionOptions
      })
      qc.resetAfterSend()
      return true
    }
    const host = parseRoutableExecutionHostId(target.hostId)
    if (!host || host.kind === 'ssh') {
      throw new Error(
        translate(
          'quickComposer.folderHostUnsupported',
          'Creating a folder workspace is only supported on local and Orca Server hosts.'
        )
      )
    }
    const created = await appStoreActions.createFolderWorkspace(
      { projectGroupId: target.projectGroupId, agentLaunchMode: 'structured' },
      { runtimeEnvironmentId: host.kind === 'runtime' ? host.environmentId : null }
    )
    if (!created) {
      throw new Error(
        translate('quickComposer.folderCreateFailed', 'Could not create folder workspace.')
      )
    }
    const createdKey = folderWorkspaceKey(created.folderWorkspace.id)
    try {
      await launchChatInWorkspace({
        worktreeId: createdKey,
        hostId: host.id,
        agent,
        text,
        sessionOptions
      })
    } catch (error) {
      // Switch target to the created workspace so retrying reuses it instead of creating an orphan.
      qc.setTarget({
        kind: 'folder-group',
        hostId: host.id,
        projectGroupId: target.projectGroupId,
        mode: 'existing',
        workspaceKey: createdKey
      })
      throw error
    }
    qc.resetAfterSend()
    return true
  }

  // 4. Git repo: reuse existing worktree
  if (target.mode === 'existing') {
    assertNoUnsupportedPayloadForDirectLaunch(attachments, request)
    await launchChatInWorkspace({
      worktreeId: target.worktreeId,
      hostId: target.hostId,
      agent,
      text,
      sessionOptions
    })
    qc.resetAfterSend()
    return true
  }

  // 5. Git repo: New worktree (Option B — 0ms optimistic switch into PendingNativeChatCreation)
  const repo = appState.repos.find(
    (row) => row.id === target.repoId && getRepoExecutionHostId(row) === target.hostId
  )
  if (!repo) {
    throw new Error(
      translate('quickComposer.projectMissing', 'Selected project is no longer available.')
    )
  }
  const hostId = getRepoExecutionHostId(repo)
  const existingWorktrees = selectWorktreesByRepo(appState)[repo.id] ?? []
  const generatedName = suggestCreatureNameForPaths(existingWorktrees.map((wt) => wt.path))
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

  const creationRequest: WorktreeCreationRequest = {
    repoId: repo.id,
    executionHostId: hostId,
    worktreeCreateProgressMode: 'indeterminate',
    name: generatedName,
    nameWasGenerated: true,
    displayName: generatedName,
    displayNameKind: 'generated',
    ...(target.baseBranch ? { baseBranch: target.baseBranch } : {}),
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
  const pendingScope = pendingCreationChatDraftScopeKey(creationId)
  if (attachments.length > 0 || hasNativeChatStagedFiles(QUICK_COMPOSER_DRAFT_SCOPE_KEY)) {
    moveNativeChatStagedFiles(QUICK_COMPOSER_DRAFT_SCOPE_KEY, pendingScope)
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
  qc.resetAfterSend()
  return true
}
