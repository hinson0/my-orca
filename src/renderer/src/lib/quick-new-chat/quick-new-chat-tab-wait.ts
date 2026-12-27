import { useAppStore } from '@/store/index'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'
import type { StructuredAgentLaunchSettlement } from '@/lib/agent-session/launch/continuation/structured-agent-launch-settlement'

const OPEN_CHAT_TAB_TIMEOUT_MS = 10_000

export function waitForNewChatTab(
  worktreeId: string,
  existingIds: ReadonlySet<string>,
  options: {
    expectedTabId?: string
    structuredSettlement?: Promise<StructuredAgentLaunchSettlement>
    timeoutMs?: number
  } = {}
): Promise<{ tabId: string; sessionId: string } | null> {
  const { expectedTabId, structuredSettlement, timeoutMs = OPEN_CHAT_TAB_TIMEOUT_MS } = options
  const findAdded = () => {
    const list = useAppStore.getState().unifiedTabsByWorktree[worktreeId] ?? []
    const added = expectedTabId
      ? list.find((tab) => tab.id === expectedTabId && tab.contentType === 'agent-session')
      : list.find(
          (tab) =>
            tab.contentType === 'agent-session' && Boolean(tab.entityId) && !existingIds.has(tab.id)
        )
    return added?.entityId ? { tabId: added.id, sessionId: added.entityId } : null
  }
  const immediate = findAdded()
  if (immediate) {
    return Promise.resolve(immediate)
  }
  return new Promise((resolve) => {
    let settled = false
    const finish = (value: { tabId: string; sessionId: string } | null) => {
      if (settled) {
        return
      }
      settled = true
      unsubscribe()
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => finish(findAdded()), timeoutMs)
    const unsubscribe = subscribeAppStoreKeys(['unifiedTabsByWorktree'], () => {
      const added = findAdded()
      if (added) {
        finish(added)
      }
    })
    if (structuredSettlement) {
      void structuredSettlement.then(
        (result) => {
          if (result.kind !== 'structured') {
            finish(findAdded())
          }
        },
        () => finish(null)
      )
    }
  })
}
