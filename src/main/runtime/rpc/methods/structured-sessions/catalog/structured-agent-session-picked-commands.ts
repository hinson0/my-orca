import type { ModelCatalogWorkspaceFolder } from '../../../../session-tabs/chat/model-catalog-workspace-folder'
import type { AgentSessionCommandsResult } from '../../../../../../shared/agent-session/agent-session-wire'
import { isAgentSessionRefusalError } from '../../../../../../shared/agent-session/failures/agent-session-wire-refusals'
import type { AgentSessionExecutionLocation } from '../../../../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentSessionTargetSelection } from '../../../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { isAgentSessionProviderSwitchReleased } from '../../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import type { StructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { hostSupportsTargetAgent } from '../../../../../native-chat/agent-session-wire/operations/structured-agent-session-provider-switch-commit'
import {
  queuedPickApprovalRefusal,
  queuedPickPermissionMode
} from '../../../../../native-chat/agent-session-wire/operations/structured-agent-session-provider-handoff'
import { AT_REST_COMMANDS_READ_BUDGET_MS } from '../../../../../native-chat/agent-session-wire/options/at-rest-command-catalog'
import type { StructuredAgentSessionAtRestCommands } from '../../../../../native-chat/agent-session-wire/options/structured-agent-session-at-rest-commands'
import { foundAgentSessionRecord } from '../../../../agent-session/records/agent-session-record-founding'
import { ensureThreadHomeProbeTarget } from '../../../../repositories/thread-home'
import type { StructuredChatHost } from '../../../../session-tabs/chat/structured-chat-host-contract'

const PRE_LAUNCH_COMMAND_PROBE_ID = 'orca:pre-launch-commands'

async function readAtRestCatalogForTarget(args: {
  host: StructuredAgentSessionHost
  runtime: Pick<StructuredChatHost, 'resolveStructuredAgentAccountHome'>
  catalog: StructuredAgentSessionAtRestCommands
  sessionId: string
  claimKeyId: string
  now: number
  agent: StructuredAgentSessionTargetSelection['agent']
  location: AgentSessionExecutionLocation
  launchDirectory?: string
  permissionMode?: string
}): Promise<AgentSessionCommandsResult> {
  const {
    host,
    runtime,
    catalog,
    sessionId,
    claimKeyId,
    now,
    agent,
    location,
    launchDirectory,
    permissionMode
  } = args
  let accountHome: Awaited<ReturnType<typeof runtime.resolveStructuredAgentAccountHome>>
  try {
    accountHome = await runtime.resolveStructuredAgentAccountHome(agent, 'catalog', {
      location,
      launchDirectory,
      permissionMode
    })
  } catch (error) {
    if (sessionId !== PRE_LAUNCH_COMMAND_PROBE_ID || isAgentSessionRefusalError(error)) {
      // An account or host refusal won't resolve on an immediate menu poll either.
      return {}
    }
    host.deps.logger.warn('Failed to resolve account home for at-rest command catalog', {
      scope: 'at-rest-commands',
      agent,
      sessionId,
      error
    })
    throw error
  }
  const picked = foundAgentSessionRecord(
    { sessionId, location, launchDirectory, provider: agent, accountHome },
    { claimKeyId, now }
  )
  if (!hostSupportsTargetAgent(host.deps, picked, agent)) {
    return {}
  }
  const commands = catalog.settled
    ? await catalog.settled(picked, AT_REST_COMMANDS_READ_BUDGET_MS, true)
    : catalog.read(picked)
  const snapshot = catalog.snapshot?.(picked)
  if (snapshot?.retryableFailure) {
    throw new Error('Command discovery unavailable')
  }
  return {
    commands: snapshot ? snapshot.commands : commands,
    commandsPending: snapshot?.commandsPending
  }
}

/** A draft pick has no live session yet. Only the folder carries over to its catalog. */
export async function readPickedAgentCommands(
  host: StructuredAgentSessionHost,
  chatHost: Pick<StructuredChatHost, 'resolveStructuredAgentAccountHome'>,
  sessionId: string,
  { agent, permissionMode }: Pick<StructuredAgentSessionTargetSelection, 'agent' | 'permissionMode'>
): Promise<AgentSessionCommandsResult> {
  const record = host.deps.store.getRecord(sessionId)
  if (!record) {
    return {}
  }
  if (record.provider === agent) {
    const reply = await host.reads.readCommands(sessionId, true)
    return host.reads.sessionAgent(sessionId) === agent ? reply : {}
  }
  const catalog = host.deps.agents.registration(agent)?.adapter.atRestCommands
  if (
    !isAgentSessionProviderSwitchReleased() ||
    !catalog ||
    !hostSupportsTargetAgent(host.deps, record, agent) ||
    // The send refuses this pick, so its agent's list would offer commands that never run.
    queuedPickApprovalRefusal(agent, record) !== undefined
  ) {
    return {}
  }
  return readAtRestCatalogForTarget({
    host,
    runtime: chatHost,
    catalog,
    sessionId,
    claimKeyId: record.lease.claimKeyId,
    now: record.updatedAt,
    agent,
    location: record.location,
    launchDirectory: record.launchDirectory,
    permissionMode: queuedPickPermissionMode(
      agent,
      permissionMode,
      record,
      host.deps.configuredPermissionMode
    )
  })
}

/** A pre-launch composer has no session record yet; probe against its target workspace or Home base. */
export async function readPreLaunchAgentCommands(
  host: StructuredAgentSessionHost,
  runtime: Pick<StructuredChatHost, 'resolveStructuredAgentAccountHome'>,
  folder: Pick<ModelCatalogWorkspaceFolder, 'resolvePreLaunchCommandTarget'>,
  {
    agent,
    permissionMode
  }: Pick<StructuredAgentSessionTargetSelection, 'agent' | 'permissionMode'>,
  worktree?: string
): Promise<AgentSessionCommandsResult> {
  const catalog = host.deps.agents.registration(agent)?.adapter.atRestCommands
  if (!catalog) {
    return {}
  }
  // Workspace-less probes pin the thread root because THREAD_HOME_REQUEST has no stored workspace row yet.
  const target = worktree
    ? await folder.resolvePreLaunchCommandTarget(worktree)
    : await ensureThreadHomeProbeTarget()
  if (!target) {
    return {}
  }
  return readAtRestCatalogForTarget({
    host,
    runtime,
    catalog,
    sessionId: PRE_LAUNCH_COMMAND_PROBE_ID,
    claimKeyId: PRE_LAUNCH_COMMAND_PROBE_ID,
    now: Date.now(),
    agent,
    location: target.location,
    launchDirectory: target.launchDirectory,
    permissionMode
  })
}
