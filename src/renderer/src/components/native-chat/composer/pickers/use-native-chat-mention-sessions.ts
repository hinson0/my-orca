import { useEffect, useMemo, useState } from 'react'
import { aiVaultAgentLabel } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import { createNonSecureContextUuid } from '../../../../../../shared/identifiers/non-secure-context-uuid'
import { sessionMentionKey } from '../../../../../../shared/native-chat/session-mention'
import type { SessionOption, SessionTarget } from './native-chat-session-options'

type SessionList = { rows: SessionOption[]; loading: boolean; failed: boolean }

export function useNativeChatMentionSessions(
  query: string | null,
  { terminalTabId, paneKey, structuredSessionId, runtimeEnvironmentId }: SessionTarget
) {
  const enabled = query !== null
  const [list, setList] = useState<SessionList>()
  useEffect(() => {
    if (!enabled) {
      return
    }
    const target = { terminalTabId, paneKey, structuredSessionId, runtimeEnvironmentId }
    const requestToken = createNonSecureContextUuid()
    let disposed = false
    let scanning = false
    async function load() {
      const { sessionOptions } = await import('./native-chat-session-options')
      if (disposed) {
        return
      }
      setList({ rows: sessionOptions(target, []), loading: true, failed: false })
      scanning = true
      const result = await window.api.aiVault.listSessions({
        executionHostScope: 'all',
        unlimited: true,
        includeAntigravityIdeSessions: true,
        requestToken
      })
      if (!disposed) {
        setList({
          rows: sessionOptions(target, result.sessions),
          loading: false,
          failed: !!result.cancelled
        })
      }
    }
    void load()
      .catch(() => {
        if (!disposed) {
          setList((previous) => ({ rows: previous?.rows ?? [], loading: false, failed: true }))
        }
      })
      .finally(() => {
        scanning = false
      })
    return () => {
      disposed = true
      setList(undefined)
      if (scanning) {
        void window.api.aiVault.cancelListSessions({ requestToken }).catch(() => {})
      }
    }
  }, [enabled, terminalTabId, paneKey, structuredSessionId, runtimeEnvironmentId])

  return useMemo(() => {
    if (query === null) {
      return null
    }
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const sessions = new Map<string, SessionOption>()
    for (const row of list?.rows ?? []) {
      const text = [row.title, row.workspace, aiVaultAgentLabel(row.agent), row.agent]
        .join(' ')
        .toLowerCase()
      if (words.every((word) => text.includes(word))) {
        sessions.set(sessionMentionKey(row), row)
      }
    }
    return {
      sessions,
      files: [...sessions.keys()],
      loading: list?.loading ?? true,
      failed: list?.failed ?? false
    }
  }, [query, list])
}
