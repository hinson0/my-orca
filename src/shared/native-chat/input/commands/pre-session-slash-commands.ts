import {
  CONVERSATION_COMMANDS,
  STRUCTURED_AGENT_SESSION_MCP_COMMAND,
  STRUCTURED_AGENT_SESSION_SLASH_COMMANDS
} from '../../../agent-session/view/structured-agent-session-slash-menu'
import type { SessionOptionDescriptor } from '../native-chat-session-options'
import { isNativeChatSideChatCommand } from './native-chat-side-chat-command'

const CONVERSATION_ONLY_NAMES: ReadonlySet<string> = new Set([
  ...CONVERSATION_COMMANDS.map((entry) => entry.name),
  STRUCTURED_AGENT_SESSION_MCP_COMMAND.name,
  'new',
  'resume'
])

const HOST_OPTION_NAMES: ReadonlySet<string> = new Set([
  ...STRUCTURED_AGENT_SESSION_SLASH_COMMANDS.map((entry) => entry.name),
  'plan',
  'default'
])

function isConversationDependentCommand(name: string): boolean {
  return CONVERSATION_ONLY_NAMES.has(name) || isNativeChatSideChatCommand(name)
}

export type PreSessionSlashCommandScope =
  | { mode: 'launch' }
  | {
      mode: 'pending'
      options: readonly Pick<SessionOptionDescriptor, 'id' | 'category' | 'settable'>[]
    }

/** Drop live-session commands pre-launch, plus host option commands unavailable on the current pre-launch surface. */
export function preSessionSlashCommandAvailable(
  scope: PreSessionSlashCommandScope
): (name: string) => boolean {
  return (name) => {
    const normalized = name.trim().toLowerCase()
    if (isConversationDependentCommand(normalized)) {
      return false
    }
    if (scope.mode === 'launch') {
      return !HOST_OPTION_NAMES.has(normalized)
    }
    if (normalized === 'model') {
      return scope.options.some((entry) => entry.category === 'model' && entry.settable)
    }
    if (normalized === 'effort') {
      return scope.options.some((entry) => entry.id === 'effort' && entry.settable)
    }
    if (normalized === 'plan' || normalized === 'default') {
      const interactionMode = scope.options.find((entry) => entry.id === 'interactionMode')
      return interactionMode ? interactionMode.settable : true
    }
    return true
  }
}
