import { useEffect, useMemo, useReducer, useState } from 'react'
import { warnSessionMentionFailure } from '../../../../../../shared/native-chat/session-mention-lookup'
import type { MentionOption, MentionOptionSource } from './native-chat-mention-categories'
import type { SessionTarget } from './native-chat-session-options'

type OptionList = { rows: MentionOption[]; loading: boolean; failed: boolean }

export function useNativeChatMentionOptions(
  source: MentionOptionSource | null,
  query: string | null,
  { terminalTabId, paneKey, structuredSessionId, runtimeEnvironmentId }: SessionTarget
) {
  const [moved, setMoved] = useState<{ query: string; key: string }>()
  if (moved && (!source || moved.query !== query)) {
    setMoved(undefined)
  }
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
      .then(finish, (error: unknown) => {
        if (!signal.aborted) {
          warnSessionMentionFailure('load options', error)
          finish({ failed: true })
        }
      })
    return () => {
      controller.abort()
      setList(undefined)
    }
  }, [source, attempt, terminalTabId, paneKey, structuredSessionId, runtimeEnvironmentId])

  const filtered = useMemo(() => {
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
    return { options, keys: [...options.keys()] }
  }, [source, query, list])

  if (!filtered || query === null) {
    return null
  }
  // A history scan may reorder or remove the row the user selected.
  return {
    ...filtered,
    highlight: {
      index: moved ? filtered.keys.indexOf(moved.key) : 0,
      move: (index: number) => setMoved({ query, key: filtered.keys[index] })
    },
    files: [],
    loading: list?.loading ?? true,
    failed: list?.failed ?? false,
    retry
  }
}
