import type { AgentJournalMessageItem } from '../agent-session/journal/agent-session-journal-types'
import {
  isHostPreparedAiVaultHandoff,
  type AiVaultSessionHandoffArgs,
  type AiVaultSessionHandoffResult
} from '../ai-vault/contracts/ai-vault-session-handoff'
import { aiVaultHistoryAgents, type AiVaultSession } from '../ai-vault/contracts/ai-vault-types'
import { vaultTranscriptPath } from '../ai-vault/resume/ai-vault-session-continuation'
import { isOrcaJournalSessionPath } from '../ai-vault/session-display/orca-journal-session-path'
import {
  isWslUncPath,
  toWindowsWslDrivePath,
  windowsDrivePathToLinux,
  wslUncPathToLinux
} from '../file-access/wsl-paths'
import { sessionMentionLookup } from './session-mention-lookup'
import {
  SESSION_REFERENCE_HEADER,
  SESSION_REFERENCE_END,
  sessionMentionLabel
} from './session-mention-transcript'
import { sessionMentionKey, sessionMentionsAt, type SessionMention } from './session-mention'

export type SessionMentionVault = {
  wslDistro?: string | null
  list: () => Promise<AiVaultSession[]>
  snapshot: (args: AiVaultSessionHandoffArgs) => Promise<AiVaultSessionHandoffResult>
  readable: (filePath: string) => Promise<boolean>
}

async function transcriptPath(row: AiVaultSession, vault: SessionMentionVault) {
  const { agent, sessionId, filePath, executionHostId } = row
  if (isOrcaJournalSessionPath(filePath)) {
    return undefined
  }
  if (isHostPreparedAiVaultHandoff(row)) {
    const { transcriptPath: saved } = await vault.snapshot({
      agent,
      sessionId,
      filePath,
      executionHostId
    })
    if (!saved) {
      console.warn('[session-mention] no snapshot available', agent)
      return undefined
    }
    // Hand-off addresses a snapshot to the source distro. The receiving chat can run elsewhere.
    if (vault.wslDistro) {
      return windowsDrivePathToLinux(saved) ?? saved
    }
    return isWslUncPath(filePath) ? (toWindowsWslDrivePath(saved) ?? undefined) : saved
  }
  const path = vaultTranscriptPath(row)
  if (!path || !(await vault.readable(path))) {
    return undefined
  }
  return vault.wslDistro
    ? (wslUncPathToLinux(path, vault.wslDistro) ?? windowsDrivePathToLinux(path) ?? undefined)
    : path
}

type Reference = SessionMention & { offset?: number }
type EchoOffset =
  | number
  | (Pick<SessionMention, 'title' | 'workspace' | 'agent' | 'sessionId'> & { offset: number })
type ReferenceGroup = { mention: Reference; row?: AiVaultSession; offsets: EchoOffset[] }

function echoOffset(
  first: SessionMention,
  { title, agent, workspace, sessionId }: SessionMention,
  offset: number
): EchoOffset {
  return title === first.title &&
    agent === first.agent &&
    workspace === first.workspace &&
    sessionId === first.sessionId
    ? offset
    : { offset, title, workspace, agent, sessionId }
}

async function references(mentions: Reference[], vault?: SessionMentionVault) {
  const rows =
    vault && mentions.some((m) => m.executionHostId === 'local')
      ? ((await sessionMentionLookup('list', 3000, () => vault.list())) ?? [])
      : []
  // A provider ID can also name a different structured chat. Never merge ambiguous references with resolved rows.
  const unique = new Map<AiVaultSession | string, ReferenceGroup>()
  for (const mention of mentions) {
    const agents = aiVaultHistoryAgents(mention.agent)
    const matches =
      mention.executionHostId === 'local'
        ? rows.filter(
            (row) =>
              row.executionHostId === 'local' &&
              agents.includes(row.agent) &&
              (row.sessionId === mention.sessionId ||
                row.structuredSession?.sessionId === mention.sessionId)
          )
        : []
    const row = matches.length === 1 ? matches[0] : undefined
    const key = row ?? sessionMentionKey(mention)
    const group: ReferenceGroup = unique.get(key) ?? { mention, row, offsets: [] }
    if (mention.offset !== undefined) {
      group.offsets.push(echoOffset(group.mention, mention, mention.offset))
    }
    unique.set(key, group)
  }
  const lines = await Promise.all(
    Array.from(unique.values(), async ({ mention, row, offsets }) => {
      const { title, workspace, agent, sessionId, executionHostId } = mention
      const path =
        row && vault
          ? await sessionMentionLookup(
              isHostPreparedAiVaultHandoff(row) ? 'snapshot' : 'read transcript',
              5000,
              () => transcriptPath(row, vault)
            )
          : undefined
      return JSON.stringify({
        title,
        workspace,
        agent,
        session_id: sessionId,
        host: executionHostId,
        transcript_path: path,
        offsets: offsets.length ? offsets : undefined
      })
    })
  )
  return [SESSION_REFERENCE_HEADER, ...lines, SESSION_REFERENCE_END].join('\n')
}

export async function withSessionMentions(
  body: AgentJournalMessageItem,
  vault?: SessionMentionVault,
  transport: 'structured' | 'pty' = 'structured'
): Promise<AgentJournalMessageItem> {
  const mentions: Reference[] = []
  const ranges = body.quoted ?? []
  const quoted: [number, number][] = []
  let next = 0
  let offset = 0
  let shift = 0
  // Journal spans are offsets in messageWords. Keep both original quotes and inserted data inert.
  function carryQuotes(until: number) {
    while (next < ranges.length && ranges[next][1] <= until) {
      const [from, to] = ranges[next++]
      quoted.push([from + shift, to + shift])
    }
  }
  const blocks = body.blocks.map((block) => {
    if (block.type !== 'text' || !block.text) {
      return block
    }
    let text = ''
    let at = 0
    for (const mention of sessionMentionsAt(block.text)) {
      const start = offset + mention.start
      carryQuotes(start)
      if (next < ranges.length && ranges[next][0] < offset + mention.end) {
        continue
      }
      const line = block.text.lastIndexOf('\n', mention.start) + 1
      if (/^ {0,3}>/.test(block.text.slice(line, line + 4))) {
        continue
      }
      mentions.push({ ...mention, offset: transport === 'pty' ? start + shift : undefined })
      const label = sessionMentionLabel(mention.title)
      text += block.text.slice(at, mention.start) + label
      quoted.push([start + shift, start + shift + label.length])
      shift += label.length - (mention.end - mention.start)
      at = mention.end
    }
    offset += block.text.length + 1
    return at ? { ...block, text: text + block.text.slice(at) } : block
  })
  if (!mentions.length) {
    return body
  }
  carryQuotes(Infinity)
  for (const ref of mentions) {
    if (ref.offset !== undefined) {
      ref.offset = offset + shift - 1 - ref.offset
    }
  }
  const text = await references(mentions, vault)
  blocks.push({ type: 'text', text })
  quoted.push([offset + shift, offset + shift + text.length])
  return { ...body, blocks, quoted }
}
