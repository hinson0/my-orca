import { useCallback, useState } from 'react'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import type { AgentType } from '../../../../../../shared/agent-status/contracts/agent-status-types'
import { structuredAgentSessionSeedCatalog } from '../../../../../../shared/agent-session/options/model-catalog/structured-agent-session-seed-catalog'
import { encodeStructuredAgentSessionOptionValue } from '../../../../../../shared/agent-session/options/selection/structured-agent-session-option-codec'
import {
  settleStructuredAgentSessionBuiltinCatalog,
  type StructuredAgentSessionOptionState
} from '../../../../../../shared/agent-session/options/structured-agent-session-options'
import { structuredAgentSessionFirstFrameOptionState } from '../../../../../../shared/agent-session/options/view/structured-agent-session-first-frame'
import { canSetStructuredAgentSessionOption } from '../../../../../../shared/agent-session/options/view/structured-agent-session-option-snapshot'
import {
  dispatchStructuredAgentSessionComposerCommand,
  type StructuredAgentSessionComposerOptions
} from '../../../../../../shared/agent-session/view/structured-agent-session-composer'
import type {
  SessionOptionDescriptor,
  SessionOptionValue,
  SessionOptionsSurface
} from '../../../../../../shared/native-chat/input/native-chat-session-options'
import type { NativeChatOptionPickerRequest } from '../../session/options/controls/native-chat-option-picker-request'
import { localizeStructuredComposerOutcome } from './structured-composer-command-error-text'
import type { NativeChatStructuredComposerTransport } from './native-chat-structured-composer-transport'

export function unhostedPreLaunchOptionState(agent: TuiAgent): StructuredAgentSessionOptionState {
  return {
    ...settleStructuredAgentSessionBuiltinCatalog(
      structuredAgentSessionFirstFrameOptionState(
        agent,
        structuredAgentSessionSeedCatalog(agent),
        undefined,
        { newLaunch: true }
      ),
      false
    ),
    interactionModeSupported: false
  }
}

function isSettableSnapshotOptionValue(
  snapshot: readonly SessionOptionDescriptor[],
  id: string,
  value: SessionOptionValue
): boolean {
  const descriptor = snapshot.find((entry) => entry.id === id)
  if (!descriptor?.settable) {
    return false
  }
  return (
    id === 'model' ||
    descriptor.kind.type !== 'select' ||
    descriptor.kind.choices.some((choice) => choice.value === value)
  )
}

export function admitsPreLaunchSessionOption(
  state: StructuredAgentSessionOptionState | null,
  snapshot: readonly SessionOptionDescriptor[],
  id: string,
  value: SessionOptionValue
): boolean {
  return (
    state !== null &&
    encodeStructuredAgentSessionOptionValue(id, value) !== null &&
    canSetStructuredAgentSessionOption(state, id, value, [...snapshot]) &&
    isSettableSnapshotOptionValue(snapshot, id, value)
  )
}

function createPreLaunchComposerCommandController(args: {
  agent: AgentType
  optionsSurface: Pick<SessionOptionsSurface, 'admits' | 'demandModelCatalog' | 'setOption'>
  optionSnapshot: readonly SessionOptionDescriptor[]
  onOpenPicker: (id: string) => void
}): StructuredAgentSessionComposerOptions {
  const { agent, optionsSurface, optionSnapshot, onOpenPicker } = args
  return {
    agent,
    snapshot: optionSnapshot,
    invokeAction: async (id) => {
      optionsSurface.demandModelCatalog?.()
      const hasPicker =
        id === 'model'
          ? optionSnapshot.some((entry) => entry.category === 'model' && entry.settable)
          : optionSnapshot.some((entry) => entry.id === id && entry.settable)
      if (!hasPicker) {
        return false
      }
      onOpenPicker(id)
      return true
    },
    setOption: async (id, value) => {
      if (optionsSurface.admits && !optionsSurface.admits(id, value)) {
        return false
      }
      if (!isSettableSnapshotOptionValue(optionSnapshot, id, value)) {
        return false
      }
      const result = await optionsSurface.setOption(id, value)
      return result.accepted !== false
    }
  }
}

/** Applies pre-launch host option commands locally and blocks host conversation commands from launching as text. */
export function usePreLaunchComposerCommandDispatch(args: {
  agent: AgentType | null | undefined
  optionsSurface: SessionOptionsSurface
  optionSnapshot: readonly SessionOptionDescriptor[]
}): {
  dispatchCommand: NativeChatStructuredComposerTransport['dispatchCommand']
  optionPickerRequest: NativeChatOptionPickerRequest | null
} {
  const { agent, optionsSurface, optionSnapshot } = args
  const [optionPickerRequest, setOptionPickerRequest] =
    useState<NativeChatOptionPickerRequest | null>(null)

  const dispatchCommand = useCallback<NativeChatStructuredComposerTransport['dispatchCommand']>(
    async (text, onSent, writeOptions) => {
      if (!agent) {
        return { handled: false, accepted: false, error: null }
      }
      const outcome = await dispatchStructuredAgentSessionComposerCommand(
        text,
        createPreLaunchComposerCommandController({
          agent,
          optionsSurface,
          optionSnapshot,
          onOpenPicker: (id) =>
            setOptionPickerRequest({ id, consume: () => setOptionPickerRequest(null) })
        }),
        onSent,
        writeOptions
      )
      return localizeStructuredComposerOutcome(outcome)
    },
    [agent, optionSnapshot, optionsSurface]
  )

  return { dispatchCommand, optionPickerRequest }
}
