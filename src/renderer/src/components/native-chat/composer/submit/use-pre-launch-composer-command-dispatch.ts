import { useCallback, useState } from 'react'
import type { AgentType } from '../../../../../../shared/agent-status/contracts/agent-status-types'
import type { AgentSessionSlashCommand } from '../../../../../../shared/agent-session/agent-session-wire'
import { dispatchStructuredAgentSessionComposerCommand } from '../../../../../../shared/agent-session/view/structured-agent-session-composer'
import type {
  SessionOptionDescriptor,
  SessionOptionsSurface
} from '../../../../../../shared/native-chat/input/native-chat-session-options'
import type { NativeChatOptionPickerRequest } from '../../session/options/controls/native-chat-option-picker-request'
import { localizeStructuredComposerOutcome } from './structured-composer-command-error-text'
import type { NativeChatStructuredComposerTransport } from './native-chat-structured-composer-transport'

/** Shared host option command dispatcher (`/model`, `/effort`, `/plan`, `/default`) for pre-launch composers. */
export function usePreLaunchComposerCommandDispatch(args: {
  agent: AgentType
  optionsSurface: SessionOptionsSurface
  optionSnapshot: readonly SessionOptionDescriptor[]
  sessionCommands?: readonly AgentSessionSlashCommand[]
}): {
  dispatchCommand: NativeChatStructuredComposerTransport['dispatchCommand']
  optionPickerRequest: NativeChatOptionPickerRequest | null
} {
  const { agent, optionsSurface, optionSnapshot, sessionCommands } = args
  const [optionPickerRequest, setOptionPickerRequest] =
    useState<NativeChatOptionPickerRequest | null>(null)

  const dispatchCommand = useCallback<NativeChatStructuredComposerTransport['dispatchCommand']>(
    (text, onSent, writeOptions) =>
      dispatchStructuredAgentSessionComposerCommand(
        text,
        {
          agent,
          snapshot: optionSnapshot,
          invokeAction: async (id) => {
            const hasPicker =
              id === 'model'
                ? optionSnapshot.some((entry) => entry.category === 'model')
                : optionSnapshot.some((entry) => entry.id === id)
            if (!hasPicker) {
              return false
            }
            setOptionPickerRequest({ id, consume: () => setOptionPickerRequest(null) })
            return true
          },
          setOption: async (id, value) => {
            const descriptor = optionSnapshot.find((entry) => entry.id === id)
            if (!descriptor || !descriptor.settable) {
              return false
            }
            if (
              descriptor.kind.type === 'select' &&
              id !== 'model' &&
              !descriptor.kind.choices.some((choice) => choice.value === value)
            ) {
              return false
            }
            if (id === 'model' && (typeof value !== 'string' || value.trim().length === 0)) {
              return false
            }
            await optionsSurface.setOption(id, value)
            return true
          },
          sessionCommands
        },
        onSent,
        writeOptions
      ).then(localizeStructuredComposerOutcome),
    [agent, optionSnapshot, optionsSurface, sessionCommands]
  )

  return { dispatchCommand, optionPickerRequest }
}
