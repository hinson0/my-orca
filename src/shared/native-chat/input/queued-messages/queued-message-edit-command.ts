import { parseAgentSessionInteractionCommand } from '../../../agent-session/options/permissions/agent-session-interaction-mode'
import type { AgentType } from '../../../agent-status/contracts/agent-status-types'
import type { AgentSessionSlashCommand } from '../../../agent-session/agent-session-wire'
import {
  prepareStructuredAgentSessionComposerCommand,
  isStructuredAgentSessionGoalCommand
} from '../../../agent-session/view/structured-agent-session-composer'

/** Provider prompt commands remain content; host actions cannot replace a queued body. */
export function queuedMessageEditAcceptsText(
  text: string,
  agent: AgentType,
  reported: readonly AgentSessionSlashCommand[] | undefined,
  hostSetsGoals: boolean,
  hostSetsInteractionMode: boolean,
  opensMcpPanel = false
): boolean {
  return prepareQueuedMessageEditText(
    agent,
    reported,
    hostSetsGoals,
    hostSetsInteractionMode,
    opensMcpPanel
  )(text)
}

export function prepareQueuedMessageEditText(
  agent: AgentType,
  reported: readonly AgentSessionSlashCommand[] | undefined,
  hostSetsGoals: boolean,
  hostSetsInteractionMode: boolean,
  opensMcpPanel = false
): (text: string) => boolean {
  const hostCommand = prepareStructuredAgentSessionComposerCommand(agent, reported)
  return (text) =>
    !(
      hostCommand(text) ||
      (hostSetsInteractionMode && parseAgentSessionInteractionCommand(agent, text) !== null) ||
      (hostSetsGoals && isStructuredAgentSessionGoalCommand(text)) ||
      /^\/(?:resume|btw|side)(?:\s|$)/i.test(text) ||
      (opensMcpPanel && /^\/mcp(?:\s|$)/i.test(text))
    )
}

const CONVERSATION_DEPENDENT_SLASH_COMMANDS: ReadonlySet<string> = new Set([
  'clear',
  'new',
  'compact',
  'resume',
  'btw',
  'side',
  'mcp'
])

/** Pre-session composers with an options surface keep `/model`, `/effort`, `/plan` and agent built-ins,
 *  while dropping commands that require an existing conversation. */
export function preparePendingSessionCommandAvailable(
  hasModelOptions: boolean
): (name: string) => boolean {
  return (name) => {
    const normalized = name.trim().toLowerCase()
    if (CONVERSATION_DEPENDENT_SLASH_COMMANDS.has(normalized)) {
      return false
    }
    if (!hasModelOptions && (normalized === 'model' || normalized === 'effort')) {
      return false
    }
    return true
  }
}
