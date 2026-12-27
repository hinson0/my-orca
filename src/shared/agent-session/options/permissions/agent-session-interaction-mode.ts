import type { TuiAgent } from '../../../agent-launch/catalog/tui-agent'
import type { SessionOptionDescriptor } from '../../../native-chat/input/native-chat-session-options'
import type { StructuredAgentSessionOptionState } from '../structured-agent-session-options'

export type AgentSessionInteractionMode = 'default' | 'plan'

export function isAgentSessionInteractionMode(
  value: unknown
): value is AgentSessionInteractionMode {
  return value === 'default' || value === 'plan'
}

export function structuredAgentSessionInteractionDescriptor(
  state: StructuredAgentSessionOptionState
): SessionOptionDescriptor | null {
  if (!state.interactionModeSupported) {
    return null
  }
  const tracked = state.record.values.interactionMode
  return {
    id: 'interactionMode',
    label: 'Mode',
    description: 'Applies to the next turn',
    category: 'mode',
    kind: {
      type: 'select',
      currentValue: isAgentSessionInteractionMode(tracked?.value) ? tracked.value : 'default',
      choices: [
        { value: 'default', label: 'Build' },
        { value: 'plan', label: 'Plan' }
      ]
    },
    valueSource: state.acceptedInputSources?.interactionMode
      ? (tracked?.source ?? 'dispatched')
      : 'default',
    transport: 'agent-session',
    settable: true
  }
}

const INTERACTION_MODE_SUPPORT_BY_AGENT = {
  claude: true,
  'claude-agent-teams': false,
  codebuddy: false,
  openclaude: false,
  codex: true,
  autohand: false,
  opencode: true,
  opencode2: true,
  'mimo-code': true,
  'minimax-code': false,
  pi: false,
  omp: false,
  qoder: false,
  'qoder-cn': false,
  gemini: false,
  antigravity: false,
  aider: false,
  goose: false,
  amp: false,
  kilo: true,
  kiro: false,
  crush: false,
  aug: false,
  cline: false,
  codebuff: false,
  freebuff: false,
  'command-code': false,
  continue: false,
  cursor: false,
  droid: false,
  kimi: false,
  'mistral-vibe': false,
  'qwen-code': false,
  rovo: false,
  hermes: false,
  openclaw: false,
  copilot: true,
  grok: false,
  devin: false,
  ante: false,
  trae: false,
  muse: false,
  zcode: false,
  'prime-agent': false,
  dsh: false,
  reasonix: false,
  jcode: false
} as const satisfies Record<TuiAgent, boolean>

/** Agents whose structured chat supports host-managed Plan/Build `interactionMode`. */
export const INTERACTION_MODE_SUPPORTED_AGENTS: ReadonlySet<string> = new Set(
  Object.entries(INTERACTION_MODE_SUPPORT_BY_AGENT)
    .filter(([, supported]) => supported)
    .map(([agent]) => agent)
)

export function supportsAgentSessionInteractionMode(agent: string): boolean {
  return INTERACTION_MODE_SUPPORTED_AGENTS.has(agent)
}

/** Agents whose chat classifies a typed /default as a host mode command. */
export const INTERACTION_MODE_COMMAND_AGENTS: ReadonlySet<string> = new Set([
  'codex',
  'opencode',
  'opencode2'
])

export type AgentSessionInteractionCommand = {
  mode: AgentSessionInteractionMode
  token: '/plan' | '/default'
  prompt: string
}

/** Line-leading `/plan` (and `/default` on mode-command agents) with optional prompt text. */
export function parseAgentSessionInteractionCommand(
  agent: string,
  draft: string
): AgentSessionInteractionCommand | null {
  if (!draft.startsWith('/')) {
    return null
  }
  const match = /^\/([^\s]+)(?:[^\S\r\n]*\r?\n([\s\S]*)|[^\S\r\n]+([\s\S]*))?$/.exec(
    draft.trimEnd()
  )
  if (!match) {
    return null
  }
  const command = match[1]!.toLowerCase()
  const mode: AgentSessionInteractionMode | null =
    command === 'plan'
      ? 'plan'
      : command === 'default' && INTERACTION_MODE_COMMAND_AGENTS.has(agent)
        ? 'default'
        : null
  if (mode === null) {
    return null
  }
  const prompt =
    match[2] !== undefined
      ? match[2].replace(/^(?:[^\S\r\n]*\r?\n)+/, '')
      : (match[3]?.trimStart() ?? '')
  return {
    mode,
    token: mode === 'plan' ? '/plan' : '/default',
    prompt
  }
}

/** Exact commands only; skill picks and unsupported hosts are classified by the caller. */
export function agentSessionInteractionCommand(
  agent: string,
  draft: string
): AgentSessionInteractionMode | null {
  const parsed = parseAgentSessionInteractionCommand(agent, draft)
  return parsed !== null && parsed.prompt === '' ? parsed.mode : null
}

/** A staged cross-agent switch keeps the running session's interaction mode off the composer until handoff. */
export function structuredAgentSessionComposerSnapshot(
  snapshot: SessionOptionDescriptor[],
  switchingAgent: boolean
): SessionOptionDescriptor[] {
  return switchingAgent && snapshot.some((entry) => entry.id === 'interactionMode')
    ? snapshot.filter((entry) => entry.id !== 'interactionMode')
    : snapshot
}
