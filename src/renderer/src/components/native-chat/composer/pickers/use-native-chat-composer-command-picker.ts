import { useCallback, useMemo } from 'react'
import { isAgentChatPermissionMode } from '../../../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { AGENT_CHAT_PERMISSION_MODE_OPTION_ID } from '../../../../../../shared/agent-launch/permissions/agent-chat-permission-mode-option-id'
import { isStructuredAgentId } from '../../../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { preSessionSlashCommandAvailable } from '../../../../../../shared/native-chat/input/commands/pre-session-slash-commands'
import { prepareQueuedMessageEditText } from '../../../../../../shared/native-chat/input/queued-messages/queued-message-edit-command'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import type { NativeChatSkillLaunchScope } from './native-chat-skill-discovery-context'
import { useNativeChatPickedAgentCommands } from './use-native-chat-picked-agent-commands'
import { useNativeChatComposerCatalog } from './use-native-chat-composer-catalog'
import {
  useNativeChatPickerState,
  type NativeChatPickerState
} from './use-native-chat-picker-state'
import {
  useNativeChatResumeCommand,
  type NativeChatResumeCommand
} from './use-native-chat-resume-command'
import type { NativeChatStructuredComposerTransport } from '../submit/native-chat-structured-composer-transport'
import { useNativeChatSideChatCommand } from './use-native-chat-side-chat-command'
import {
  useNativeChatMentionNameMatches,
  useNativeChatMentionNavigation,
  type MentionNavigation
} from './use-native-chat-mention-list'
import type { NativeChatComposerRoom } from '../native-chat-composer-types'
import type { NativeChatPickerItem } from '../../../../../../shared/native-chat/input/composer/native-chat-picker-items'
import { isNativeChatSideChatCommand } from '../../../../../../shared/native-chat/input/commands/native-chat-side-chat-command'

type PickerArgs = Parameters<typeof useNativeChatPickerState>[0]
type ResumeArgs = Parameters<typeof useNativeChatResumeCommand>[0]

export function useNativeChatComposerCommandPicker(
  args: Omit<
    PickerArgs,
    | 'agentCommands'
    | 'sessionSkills'
    | 'onPickerOpened'
    | 'onPickerDemand'
    | 'skillsChecking'
    | 'persistSkillOrigin'
    | 'launchScope'
    | 'mentionNameMatches'
    | keyof ResumeArgs['editor']
  > &
    Pick<ResumeArgs, 'editor' | 'setNotice'> & {
      structuredTransport: NativeChatStructuredComposerTransport | undefined
      /** `edit` edits a queued message; `launch` is a bare first-prompt box with no option controls;
       *  `pending` is a full pre-session composer (Quick Composer / worktree creation) with option controls. */
      mode?: 'edit' | 'launch' | 'pending'
      room: NativeChatComposerRoom | undefined
    }
): {
  picker: NativeChatPickerState & { navigation?: MentionNavigation }
  orcaCommands: NativeChatResumeCommand
  /** Send opens a `/btw` or `/side` draft as a side chat, so the editor shows it as one. */
  sideChat: boolean
  /** The draft is a side question whose fork is still opening. */
  sideChatOpening: (draft: string) => boolean
  /** The draft is the side question whose Send is opening that fork. */
  sideChatSent: (draft: string) => boolean
} {
  const { structuredTransport, editor, setNotice, mode, room, ...pickerArgs } = args
  const { agent, terminalTabId } = pickerArgs
  const preLaunch = mode === 'launch' || mode === 'pending'
  const harnessPick =
    mode === undefined || mode === 'pending'
      ? structuredTransport?.harnessSwitch?.pickedTargetSelection
      : undefined
  const menuAgent = harnessPick?.agent ?? agent
  const permissionKind = structuredTransport?.optionSnapshot.find(
    (entry) => entry.id === AGENT_CHAT_PERMISSION_MODE_OPTION_ID
  )?.kind
  const preLaunchPermissionMode =
    harnessPick?.permissionMode ??
    (permissionKind?.type === 'select' && isAgentChatPermissionMode(permissionKind.currentValue)
      ? permissionKind.currentValue
      : undefined)
  const queryPick = useMemo(() => {
    if (!preLaunch) {
      return harnessPick
    }
    if (!isStructuredAgentId(menuAgent)) {
      return undefined
    }
    return {
      agent: menuAgent,
      ...(preLaunchPermissionMode ? { permissionMode: preLaunchPermissionMode } : {})
    }
  }, [harnessPick, menuAgent, preLaunch, preLaunchPermissionMode])
  const discoveryTarget = useMemo(
    () =>
      preLaunch
        ? structuredAgentSessionTargetForHost(structuredTransport?.launchExecutionHostId)
        : structuredTransport?.harnessSwitch?.target,
    [
      preLaunch,
      structuredTransport?.harnessSwitch?.target,
      structuredTransport?.launchExecutionHostId
    ]
  )
  const queriedCommands = useNativeChatPickedAgentCommands(
    discoveryTarget,
    preLaunch
      ? { kind: 'pre-launch', worktree: structuredTransport?.worktreeId }
      : { kind: 'session', sessionId: structuredTransport?.sessionId },
    queryPick,
    /^\s*[/$]/.test(pickerArgs.draft)
  )
  const usesQueriedCommands = preLaunch || Boolean(harnessPick?.agent)
  const reported = usesQueriedCommands
    ? queriedCommands.commands
    : structuredTransport?.sessionCommands
  const { agentCommands, sessionSkills } = useNativeChatComposerCatalog(
    agent,
    structuredTransport,
    menuAgent,
    reported
  )
  const optionSnapshot = structuredTransport?.optionSnapshot
  const hostSetsGoals = structuredTransport?.threadGoal !== undefined
  const hostSetsInteractionMode =
    optionSnapshot?.some((entry) => entry.id === 'interactionMode') === true
  const opensMcpPanel = structuredTransport?.mcpPanel !== undefined
  const acceptsText = useMemo(
    () =>
      prepareQueuedMessageEditText(
        agent,
        reported,
        hostSetsGoals,
        hostSetsInteractionMode,
        opensMcpPanel
      ),
    [agent, reported, hostSetsGoals, hostSetsInteractionMode, opensMcpPanel]
  )
  const commandAvailable = useMemo<(name: string) => boolean>(() => {
    if (mode === undefined) {
      return () => true
    }
    if (mode === 'launch') {
      return preSessionSlashCommandAvailable({ mode: 'launch' })
    }
    if (mode === 'pending') {
      return preSessionSlashCommandAvailable({ mode: 'pending', options: optionSnapshot ?? [] })
    }
    return (name) => acceptsText(`/${name}`)
  }, [acceptsText, mode, optionSnapshot])
  const launchScope = useMemo<NativeChatSkillLaunchScope | undefined>(() => {
    if (!preLaunch) {
      return undefined
    }
    const worktreeId = structuredTransport?.worktreeId
    const executionHostId = structuredTransport?.launchExecutionHostId
    if (worktreeId !== undefined) {
      return { worktreeId, executionHostId }
    }
    return executionHostId ? { executionHostId } : undefined
  }, [preLaunch, structuredTransport?.launchExecutionHostId, structuredTransport?.worktreeId])
  const onPickerDemand = usesQueriedCommands
    ? queriedCommands.setOpen
    : structuredTransport?.setCommandsMenuOpen
  const navigation = useNativeChatMentionNavigation(room, editor.textareaRef)
  const listed = useNativeChatPickerState({
    ...pickerArgs,
    agent: menuAgent,
    ...(launchScope ? { launchScope } : {}),
    ...editor,
    agentCommands,
    commandAvailable,
    sessionSkills,
    mentionNameMatches: useNativeChatMentionNameMatches(room, navigation),
    onPickerDemand,
    onPickerOpened: onPickerDemand ? undefined : structuredTransport?.refreshCommands,
    persistSkillOrigin: mode !== 'edit',
    skillsChecking: usesQueriedCommands
      ? queriedCommands.checking
      : structuredTransport?.commandsChecking === true
  })
  const { completeItem: complete } = listed
  const { textareaRef } = editor
  // Tab, Enter or a click: a picked `/btw` reads as the pill, as a typed `/btw ` does.
  const completeItem = useCallback(
    (item: NativeChatPickerItem) => {
      complete(item)
      if (item.kind === 'command' && item.orcaOwned && isNativeChatSideChatCommand(item.name)) {
        textareaRef.current?.pillSideChatCommand?.()
      }
    },
    [complete, textareaRef]
  )
  const picker = { ...listed, completeItem, navigation }
  const resume = useNativeChatResumeCommand({
    structuredTransport,
    agent,
    terminalTabId,
    picker,
    editor,
    setNotice
  })
  const side = useNativeChatSideChatCommand({ structuredTransport, picker, editor })
  // `/btw` and `/resume` never collide, so each draft and pick has at most one owner.
  const { consume: sideConsume, matchesDraft: sideMatches, interceptPick: sideIntercept } = side
  const {
    consume: resumeConsume,
    matchesDraft: resumeMatches,
    interceptPick: resumeIntercept
  } = resume
  const orcaCommands = useMemo(
    (): NativeChatResumeCommand => ({
      matchesDraft: (draft) => sideMatches(draft) || resumeMatches(draft),
      consume: (draft) => sideConsume(draft) || resumeConsume(draft),
      interceptPick: (pick) => sideIntercept(resumeIntercept(pick))
    }),
    [resumeConsume, resumeIntercept, resumeMatches, sideConsume, sideIntercept, sideMatches]
  )
  return {
    picker,
    orcaCommands,
    sideChat: mode === undefined && structuredTransport?.sideChat !== undefined,
    sideChatOpening: side.opening,
    sideChatSent: side.sent
  }
}
