import { useEffect, useMemo, useReducer, useState } from 'react'
import type { MentionOption, MentionOptionSource } from './native-chat-mention-categories'
import type { SessionTarget } from './native-chat-session-options'

type OptionList = { rows: MentionOption[]; loading: boolean; failed: boolean }

export function useNativeChatMentionOptions(
  source: MentionOptionSource | null,
  query: string | null,
  { terminalTabId, paneKey, structuredSessionId, runtimeEnvironmentId }: SessionTarget
) {
  const [list, setList] = useState<OptionList>()
  const [attempt, retry] = useReducer((value: number) => value + 1, 0)
  useEffect(() => {
    if (!source) {
      return
    }
    const target = { terminalTabId, paneKey, structuredSessionId, runtimeEnvironmentId }
    const controller = new AbortController()
    const { signal } = controller
    const finish = ({ failed }: { failed: boolean }) => {
      if (!signal.aborted) {
        setList((previous) => ({ rows: previous?.rows ?? [], loading: false, failed }))
      }
    }
    void source
      .load(target, signal, (rows) => {
        if (!signal.aborted) {
          setList({ rows, loading: true, failed: false })
        }
      })
      .then(finish, () => finish({ failed: true }))
    return () => {
      controller.abort()
      setList(undefined)
    }
  }, [source, attempt, terminalTabId, paneKey, structuredSessionId, runtimeEnvironmentId])

  return useMemo(() => {
    if (!source || query === null) {
      return null
    }
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const options = new Map<string, MentionOption>()
    for (const row of list?.rows ?? []) {
      if (words.every((word) => row.search.includes(word))) {
        options.set(row.key, row)
      }
    }
    return {
      options,
      keys: [...options.keys()],
      files: [],
      loading: list?.loading ?? true,
      failed: list?.failed ?? false,
      retry
    }
  }, [source, query, list])
}
