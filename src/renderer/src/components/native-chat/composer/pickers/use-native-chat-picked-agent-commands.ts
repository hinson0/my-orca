import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import {
  AGENT_SESSION_AT_REST_COMMANDS_CAPABILITY,
  AGENT_SESSION_PICKED_AGENT_COMMANDS_CAPABILITY
} from '../../../../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import type { StructuredAgentSessionTargetSelection } from '../../../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AgentSessionCommandsResult } from '../../../../../../shared/agent-session/agent-session-wire'
import { startAgentSessionCommandMenuQuery } from '../../../../../../shared/agent-session/requests/agent-session-command-menu-query'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'

export type PickedAgentCommandsQueryScope =
  | { kind: 'pre-launch'; worktree?: string }
  | { kind: 'session'; sessionId: string | undefined }

type PickedScope =
  | {
      kind: 'pre-launch'
      target: RuntimeClientTarget
      worktree?: string
      pickedAgent: Pick<StructuredAgentSessionTargetSelection, 'agent' | 'permissionMode'>
    }
  | {
      kind: 'session'
      target: RuntimeClientTarget
      sessionId: string
      pickedAgent: Pick<StructuredAgentSessionTargetSelection, 'agent' | 'permissionMode'>
    }

/** A pending harness pick or pre-launch composer has no live session subscription; query the host directly. */
export function useNativeChatPickedAgentCommands(
  target: RuntimeClientTarget | null | undefined,
  scopeOrSessionId: PickedAgentCommandsQueryScope | string | undefined,
  pick: Pick<StructuredAgentSessionTargetSelection, 'agent' | 'permissionMode'> | undefined,
  commandDrafted: boolean
) {
  const [open, setOpen] = useState(false)
  const agent = pick?.agent
  const permissionMode = pick?.permissionMode
  const queryScope: PickedAgentCommandsQueryScope =
    typeof scopeOrSessionId === 'object'
      ? scopeOrSessionId
      : { kind: 'session', sessionId: scopeOrSessionId }
  const preLaunch = queryScope.kind === 'pre-launch'
  const sessionId = queryScope.kind === 'session' ? queryScope.sessionId : undefined
  const worktree = queryScope.kind === 'pre-launch' ? queryScope.worktree : undefined
  const targetKind = target?.kind ?? null
  const targetEnvId = target?.kind === 'environment' ? target.environmentId : null
  const normalizedTarget = useMemo<RuntimeClientTarget | undefined>(
    () =>
      targetKind === 'local'
        ? { kind: 'local' }
        : targetKind === 'environment' && targetEnvId
          ? { kind: 'environment', environmentId: targetEnvId }
          : undefined,
    [targetEnvId, targetKind]
  )
  const capability = useStructuredAgentSessionHostCapabilityState(
    agent && normalizedTarget?.kind === 'environment' ? normalizedTarget : null,
    preLaunch
      ? AGENT_SESSION_AT_REST_COMMANDS_CAPABILITY
      : AGENT_SESSION_PICKED_AGENT_COMMANDS_CAPABILITY,
    true
  )
  const scope = useMemo((): PickedScope | undefined => {
    if (
      !agent ||
      !normalizedTarget ||
      (normalizedTarget.kind !== 'local' && capability !== 'supported')
    ) {
      return undefined
    }
    const pickedAgent = { agent, ...(permissionMode ? { permissionMode } : {}) }
    if (preLaunch) {
      return {
        kind: 'pre-launch',
        target: normalizedTarget,
        ...(worktree ? { worktree } : {}),
        pickedAgent
      }
    }
    return sessionId !== undefined
      ? { kind: 'session', target: normalizedTarget, sessionId, pickedAgent }
      : undefined
  }, [agent, capability, normalizedTarget, permissionMode, preLaunch, sessionId, worktree])
  // Kept while the menu is closed: Send classifies the draft against the pick's last answer.
  const [reply, setReply] = useState<{
    scope: PickedScope
    result?: AgentSessionCommandsResult
    failed?: boolean
  }>()
  // Answers land for the pick that asked, even after the menu closes, so a fast Send still has one.
  const live = useRef<PickedScope | undefined>(undefined)
  const inFlight = useRef<
    { scope: PickedScope; promise: Promise<AgentSessionCommandsResult> } | undefined
  >(undefined)
  const read = useCallback((askedScope: PickedScope): Promise<AgentSessionCommandsResult> => {
    if (inFlight.current?.scope === askedScope) {
      return inFlight.current.promise
    }
    const params =
      askedScope.kind === 'pre-launch'
        ? {
            ...(askedScope.worktree ? { worktree: askedScope.worktree } : {}),
            pickedAgent: askedScope.pickedAgent
          }
        : {
            sessionId: askedScope.sessionId,
            pickedAgent: askedScope.pickedAgent
          }
    const promise = callStructuredAgentSession<RpcResultByMethod['agentSession.commands']>(
      askedScope.target,
      'agentSession.commands',
      params
    )
      .then((result) => {
        if (live.current === askedScope) {
          setReply({ scope: askedScope, result })
        }
        return result
      })
      .finally(() => {
        if (inFlight.current?.promise === promise) {
          inFlight.current = undefined
        }
      })
    inFlight.current = { scope: askedScope, promise }
    return promise
  }, [])
  useEffect(() => {
    live.current = scope
  }, [scope])
  // One read per pick once a command is drafted, so a pasted one sends against the pick's list
  // without the menu opening; a pick on an idle or hidden chat reads nothing.
  const asked = useRef<PickedScope | undefined>(undefined)
  useEffect(() => {
    if (scope && commandDrafted && asked.current !== scope) {
      asked.current = scope
      read(scope).catch((error: unknown) => {
        if (asked.current === scope) {
          asked.current = undefined
        }
        console.warn('[native-chat] pre-read of picked agent commands failed', error)
      })
    }
  }, [commandDrafted, read, scope])
  useEffect(() => {
    if (!scope || !open) {
      return
    }
    setReply((previous) =>
      previous?.scope === scope && previous.failed ? { ...previous, failed: false } : previous
    )
    // Failed or still-pending reads keep checking until the query gives up; an earlier answer stays shown.
    const query = startAgentSessionCommandMenuQuery(
      () => read(scope),
      () => {},
      () => {
        if (live.current === scope) {
          setReply((previous) =>
            previous?.scope === scope ? { ...previous, failed: true } : { scope, failed: true }
          )
        }
      }
    )
    return () => query.dispose()
  }, [open, read, scope])
  const own = reply?.scope === scope ? reply : undefined
  const answer = own?.result
  return {
    commands: answer?.commands,
    checking: open && !!scope && !own?.failed && (!answer || answer.commandsPending === true),
    setOpen
  }
}
