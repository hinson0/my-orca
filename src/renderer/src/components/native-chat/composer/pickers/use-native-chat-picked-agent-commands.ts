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

type PickedScope = {
  target: RuntimeClientTarget
  sessionId?: string
  worktree?: string
  pickedAgent: Pick<StructuredAgentSessionTargetSelection, 'agent' | 'permissionMode'>
}

/** A pending harness pick or pre-launch composer has no live session subscription; query the host directly. */
export function useNativeChatPickedAgentCommands(
  target: RuntimeClientTarget | null | undefined,
  sessionId: string | undefined,
  pick: Pick<StructuredAgentSessionTargetSelection, 'agent' | 'permissionMode'> | undefined,
  commandDrafted: boolean,
  options?: { preLaunch?: boolean; worktree?: string }
) {
  const [open, setOpen] = useState(false)
  const agent = pick?.agent
  const permissionMode = pick?.permissionMode
  const preLaunch = options?.preLaunch === true
  const worktree = options?.worktree
  const targetKind = target?.kind ?? null
  const targetEnvId = target?.kind === 'environment' ? target.environmentId : null
  const remoteTarget = useMemo<RuntimeClientTarget | null>(
    () =>
      agent && targetKind === 'environment' && targetEnvId
        ? { kind: 'environment', environmentId: targetEnvId }
        : null,
    [agent, targetEnvId, targetKind]
  )
  const capability = useStructuredAgentSessionHostCapabilityState(
    remoteTarget,
    preLaunch
      ? AGENT_SESSION_AT_REST_COMMANDS_CAPABILITY
      : AGENT_SESSION_PICKED_AGENT_COMMANDS_CAPABILITY,
    true
  )
  const normalizedTarget = useMemo<RuntimeClientTarget | undefined>(
    () =>
      targetKind === 'local'
        ? { kind: 'local' }
        : targetKind === 'environment' && targetEnvId
          ? { kind: 'environment', environmentId: targetEnvId }
          : undefined,
    [targetEnvId, targetKind]
  )
  const scope = useMemo(
    (): PickedScope | undefined =>
      agent &&
      normalizedTarget &&
      (preLaunch || sessionId !== undefined) &&
      (normalizedTarget.kind === 'local' || capability === 'supported')
        ? {
            target: normalizedTarget,
            ...(preLaunch ? (worktree ? { worktree } : {}) : sessionId ? { sessionId } : {}),
            pickedAgent: { agent, ...(permissionMode ? { permissionMode } : {}) }
          }
        : undefined,
    [agent, capability, normalizedTarget, permissionMode, preLaunch, sessionId, worktree]
  )
  // Kept while the menu is closed: Send classifies the draft against the pick's last answer.
  const [reply, setReply] = useState<{
    scope: PickedScope
    result?: AgentSessionCommandsResult
    failed?: boolean
  }>()
  // Answers land for the pick that asked, even after the menu closes, so a fast Send still has one.
  const live = useRef<PickedScope | undefined>(undefined)
  const read = useCallback(async (asked: PickedScope): Promise<AgentSessionCommandsResult> => {
    const result = await callStructuredAgentSession<AgentSessionCommandsResult>(
      asked.target,
      'agentSession.commands',
      {
        ...(asked.sessionId ? { sessionId: asked.sessionId } : {}),
        ...(asked.worktree ? { worktree: asked.worktree } : {}),
        pickedAgent: asked.pickedAgent
      }
    )
    if (live.current === asked) {
      setReply({ scope: asked, result })
    }
    return result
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
      read(scope).catch(() => {})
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
