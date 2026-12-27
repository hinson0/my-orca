import {
  CONVERSATION_COMMANDS,
  STRUCTURED_AGENT_SESSION_MCP_COMMAND,
  STRUCTURED_AGENT_SESSION_SLASH_COMMANDS
} from '../../../agent-session/view/structured-agent-session-slash-menu'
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

/** Filters `/` menu commands before a session exists:
 *  - `launch` (popover prompt box with no options bar): drops all host option and conversation commands.
 *  - `pending` (Quick Composer / worktree creation): keeps host option/mode commands and agent built-ins,
 *    dropping conversation-only commands. */
export function preSessionSlashCommandAvailable(
  mode: 'launch' | 'pending',
  hasModelOptions: boolean
): (name: string) => boolean {
  return (name) => {
    const normalized = name.trim().toLowerCase()
    if (isConversationDependentCommand(normalized)) {
      return false
    }
    if (mode === 'launch') {
      return !HOST_OPTION_NAMES.has(normalized)
    }
    if (!hasModelOptions && (normalized === 'model' || normalized === 'effort')) {
      return false
    }
    return true
  }
}
