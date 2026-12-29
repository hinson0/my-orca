import { useMemo } from 'react'
import { useAppStore } from '@/store'
import { useNewChatOptionSnapshot } from '@/components/native-chat/session/options/structured/use-new-chat-option-snapshot'
import { admitsPreLaunchSessionOption } from '@/components/native-chat/composer/submit/use-pre-launch-composer-command-dispatch'
import { encodeStructuredAgentSessionOptionValue } from '../../../../shared/agent-session/options/selection/structured-agent-session-option-codec'
import {
  pendingCreationChatAgent,
  pendingCreationChatOptions,
  pendingCreationHeldChatMessage,
  type PendingWorktreeCreation
} from '@/lib/workspace/creation/pending-worktree-creation'
import { rememberChosenModel } from '@/lib/agent-session/options/native-chat-session-option-settings-write'
import { usePendingNativeChatHarnessSwitch } from './use-pending-native-chat-harness-switch'
import type { SessionOptionsSurface } from '../../../../shared/native-chat/input/native-chat-session-options'

export function usePendingNativeChatOptions(
  entry: PendingWorktreeCreation | undefined,
  executionHostId: string | undefined,
  worktreeId: string | undefined
) {
  const agent = pendingCreationChatAgent(entry)
  const creationId = entry?.creationId
  const creating = entry?.status === 'creating' && !entry.chatInputHandedOff
  const {
    target,
    state,
    snapshot: rawSnapshot,
    demandModelCatalog,
    chosenModel
  } = useNewChatOptionSnapshot({
    scope: creationId,
    agent,
    picks: pendingCreationChatOptions(entry),
    executionHostId,
    worktreeId,
    locked: !creating
  })
  const firstMessageHeld = entry ? pendingCreationHeldChatMessage(entry) !== null : false
  const snapshot = useMemo(
    () =>
      firstMessageHeld
        ? rawSnapshot.map((option) =>
            option.id === 'interactionMode' ? { ...option, settable: false } : option
          )
        : rawSnapshot,
    [firstMessageHeld, rawSnapshot]
  )
  const surface = useMemo<SessionOptionsSurface>(() => {
    const admits: NonNullable<SessionOptionsSurface['admits']> = (id, value) =>
      creating && admitsPreLaunchSessionOption(state, snapshot, id, value)
    return {
      getSnapshot: () => snapshot,
      demandModelCatalog,
      admits,
      setOption: async (id, value) => {
        const store = useAppStore.getState()
        const current = creationId ? store.pendingWorktreeCreations[creationId] : undefined
        const encoded = encodeStructuredAgentSessionOptionValue(id, value)
        if (
          encoded === null ||
          !admits(id, value) ||
          !current ||
          current.status !== 'creating' ||
          current.chatInputHandedOff ||
          pendingCreationChatAgent(current) !== agent ||
          (id === 'interactionMode' && pendingCreationHeldChatMessage(current) !== null)
        ) {
          return { snapshot, accepted: false }
        }
        store.updatePendingWorktreeCreation(
          current.creationId,
          current.chatLaunchPick
            ? {
                chatLaunchPick: {
                  agent: current.chatLaunchPick.agent,
                  options: { ...current.chatLaunchPick.options, [id]: encoded }
                }
              }
            : { chatSessionOptions: { [id]: encoded } }
        )
        if (agent && target && (id === 'model' || id === 'effort')) {
          rememberChosenModel(
            target,
            agent,
            { ...(chosenModel ? { model: chosenModel } : {}), [id]: encoded },
            current.creationId
          )
        }
        return { snapshot, accepted: true }
      },
      invokeAction: async () => ({ snapshot }),
      subscribe: () => () => {}
    }
  }, [agent, creating, creationId, snapshot, state, chosenModel, demandModelCatalog, target])
  const harnessSwitch = usePendingNativeChatHarnessSwitch(entry, target, worktreeId)
  return { surface, snapshot, harnessSwitch }
}
