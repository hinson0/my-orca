import { isAiVaultAgent, type AiVaultAgent } from '../ai-vault/contracts/ai-vault-types'
import { parseExecutionHostId, type ExecutionHostId } from '../execution-host/execution-host'

export type SessionMention = {
  executionHostId: ExecutionHostId
  agent: AiVaultAgent
  sessionId: string
  title: string
  workspace: string
}

export function sessionMentionKey({
  executionHostId,
  agent,
  sessionId
}: Pick<SessionMention, 'executionHostId' | 'agent' | 'sessionId'>): string {
  return JSON.stringify([executionHostId, agent, sessionId])
}

const SESSION_TOKEN_START = '[Session](session:'

export function mayContainSessionMention(text: string): boolean {
  return text.includes(SESSION_TOKEN_START)
}

// A single Markdown link, even when a title contains newlines, links or other mention tokens.
export function sessionMentionToken({
  executionHostId,
  agent,
  sessionId,
  title,
  workspace
}: SessionMention): string {
  const payload = JSON.stringify([executionHostId, agent, sessionId, title, workspace])
  return `${SESSION_TOKEN_START}${encodeURIComponent(payload).replaceAll('(', '%28').replaceAll(')', '%29')})`
}

function decodeMention(payload: string): SessionMention | null {
  let fields: unknown
  try {
    fields = JSON.parse(decodeURIComponent(payload))
  } catch (error) {
    if (error instanceof URIError || error instanceof SyntaxError) {
      return null
    }
    throw error
  }
  if (
    !Array.isArray(fields) ||
    fields.length !== 5 ||
    !fields.every((v) => typeof v === 'string')
  ) {
    return null
  }
  const [host, agent, sessionId, title, workspace] = fields
  const executionHostId = parseExecutionHostId(host)?.id
  return executionHostId && isAiVaultAgent(agent) && sessionId && title
    ? { executionHostId, agent, sessionId, title, workspace }
    : null
}

type LocatedSessionMention = SessionMention & { start: number; end: number }

export function sessionMentionsAt(text: string): LocatedSessionMention[] {
  const mentions: LocatedSessionMention[] = []
  for (const match of text.matchAll(/\[Session\]\(session:([\w.!~*'%-]+)\)/g)) {
    const mention = decodeMention(match[1])
    if (mention && sessionMentionToken(mention) === match[0]) {
      mentions.push({ ...mention, start: match.index, end: match.index + match[0].length })
    }
  }
  return mentions
}
