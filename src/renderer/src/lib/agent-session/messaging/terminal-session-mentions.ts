import { sessionMentionRows } from '#shared/native-chat/session-mention-lookup'
import { messageWords } from '#shared/agent-session/lifecycle/stopping/agent-session-stopped-history'
import {
  withSessionMentions,
  type SessionMentionVault
} from '#shared/native-chat/session-mention-prompt'

const vault: SessionMentionVault = {
  async list() {
    const result = await window.api.aiVault.listSessions({
      executionHostScope: 'local',
      unlimited: true,
      includeAntigravityIdeSessions: true
    })
    return sessionMentionRows(result)
  },
  snapshot: (args) => window.api.aiVault.prepareSessionHandoff(args),
  async readable(filePath) {
    await window.api.fs.readFileChunk({
      filePath,
      offset: 0,
      length: 1,
      access: { kind: 'user-file' }
    })
    return true
  }
}

export async function resolveTerminalSessionMentions(
  text: string,
  local: boolean,
  wslDistro: string | null
) {
  return messageWords(
    await withSessionMentions(
      { kind: 'message', role: 'user', blocks: [{ type: 'text', text }] },
      local ? { ...vault, wslDistro } : undefined,
      'pty'
    )
  )
}
