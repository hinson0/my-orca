import { access, constants, stat } from 'node:fs/promises'
import type { AgentSessionHandoverContext } from '../host/structured-agent-session-host-types'
import type { AgentJournalMessageItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { sessionMentionRows } from '../../../../shared/native-chat/session-mention-lookup'
import { mayContainSessionMention } from '../../../../shared/native-chat/session-mention'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import {
  withSessionMentions,
  type SessionMentionVault
} from '../../../../shared/native-chat/session-mention-prompt'

const localSessionMentionVault: SessionMentionVault = {
  async list() {
    const { listAiVaultSessions } = await import('../../../ai-vault/listing/cached-session-list')
    const { projectStructuredAiVaultSessions, OPENS_EVERY_STRUCTURED_CHAT } =
      await import('../../../ai-vault/structured-sessions/structured-session-ownership')
    const result = await listAiVaultSessions({
      unlimited: true,
      includeAntigravityIdeSessions: true
    })
    return sessionMentionRows(projectStructuredAiVaultSessions(result, OPENS_EVERY_STRUCTURED_CHAT))
  },
  async snapshot(args) {
    const { writeAiVaultSessionHandoffSnapshot } =
      await import('../../../ai-vault/session-handoff-snapshot')
    return writeAiVaultSessionHandoffSnapshot(args)
  },
  async readable(path) {
    await access(path, constants.R_OK)
    return (await stat(path)).isFile()
  }
}

export function prepareSessionMentions(
  ctx: AgentSessionHandoverContext,
  body: AgentJournalMessageItem,
  personal: boolean
) {
  if (
    !personal ||
    body.role !== 'user' ||
    body.from !== undefined ||
    body.command !== undefined ||
    body.sentAs !== undefined ||
    isBotGroupMemberSession(ctx.sessionId) ||
    !body.blocks.some((b) => b.type === 'text' && mayContainSessionMention(b.text))
  ) {
    return undefined
  }
  const location = ctx.record()?.location
  const local =
    location?.executionHostId === 'local' && (!body.typedBy || body.typedBy.by === 'host')
  return withSessionMentions(
    body,
    local ? { ...localSessionMentionVault, wslDistro: location.wslDistro } : undefined
  )
}
