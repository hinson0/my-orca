import { useEffect, useMemo } from 'react'
import { isTuiAgent } from '#shared/agent-launch/catalog/tui-agent-config'
import type { AgentType } from '#shared/agent-status/contracts/agent-status-types'
import type { SessionOptionDescriptor } from '#shared/native-chat/input/native-chat-session-options'
import {
  registerQuickNewChatDraftLaunchReader,
  useQuickNewChatStore
} from '@/lib/quick-new-chat/quick-new-chat-store'
import {
  quickNewChatLaunchState,
  submitQuickNewChatToNewWorktree
} from '@/lib/quick-new-chat/quick-new-chat-worktree-submit'
import type { NativeChatStructuredComposerTransport } from './native-chat-structured-composer-transport'

export function useQuickNewChatTransport(args: {
  sessionId: string
  agent: AgentType
  baseTransport: NativeChatStructuredComposerTransport
  optionSnapshot: readonly SessionOptionDescriptor[]
  isEmptyPreWork: boolean
  historyKnown: boolean
  onError: (message: string | null) => void
}): NativeChatStructuredComposerTransport {
  const { sessionId, agent, baseTransport, optionSnapshot, isEmptyPreWork, historyKnown, onError } =
    args
  const isActiveSlot = useQuickNewChatStore((s) => s.activeSlot?.sessionId === sessionId)
  const toggle = useQuickNewChatStore((s) => s.toggleBySessionId[sessionId])
  const tracked = isActiveSlot || toggle !== undefined
  const resolvedAgent = isTuiAgent(agent) ? agent : 'codex'
  const picked = baseTransport.harnessSwitch?.pickedTargetSelection

  useEffect(() => {
    // Why: once a conversation has history or starts a turn, Cmd+N must never treat it as a disposable blank tab.
    if (tracked && !isEmptyPreWork && (historyKnown || toggle !== undefined)) {
      useQuickNewChatStore.getState().clearSession(sessionId)
    }
  }, [historyKnown, isActiveSlot, isEmptyPreWork, sessionId, toggle, tracked])

  useEffect(() => {
    if (!tracked || !isEmptyPreWork) {
      return
    }
    return registerQuickNewChatDraftLaunchReader(sessionId, () =>
      quickNewChatLaunchState(resolvedAgent, optionSnapshot, picked)
    )
  }, [resolvedAgent, isEmptyPreWork, optionSnapshot, picked, sessionId, tracked])

  const armed = toggle?.armed
  const newWorktreeToggle = useMemo(() => {
    if (armed === undefined || !isEmptyPreWork) {
      return undefined
    }
    return {
      armed,
      onToggle: () => {
        useQuickNewChatStore.getState().toggleArmed(sessionId)
      }
    }
  }, [armed, isEmptyPreWork, sessionId])

  if (!tracked || !isEmptyPreWork) {
    return baseTransport
  }
  return {
    ...baseTransport,
    ...(newWorktreeToggle ? { newWorktreeToggle } : {}),
    send: (text, attachments, request) => {
      if (toggle?.armed) {
        return submitQuickNewChatToNewWorktree({
          toggle,
          sessionId,
          agent: resolvedAgent,
          optionSnapshot,
          text,
          attachments,
          request,
          sendBlockedReason: baseTransport.sendBlockedReason,
          onError
        })
      }
      const result = baseTransport.send(text, attachments, request)
      if (result instanceof Promise) {
        return result.then((ok) => {
          if (ok) {
            useQuickNewChatStore.getState().clearSession(sessionId)
          }
          return ok
        })
      }
      if (result === true || result === 'queued') {
        useQuickNewChatStore.getState().clearSession(sessionId)
      }
      return result
    }
  }
}
