import { workspaceFileRoot } from '@/lib/files/search/workspace-file-root'
import { useMemo, useReducer } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useRuntimeFileListForWorktree } from '@/components/file-actions/quick-open/quick-open-file-list'
import { rankQuickOpenFilesWithHistory } from '@/components/file-actions/quick-open/quick-open-history-ranking'
import { useQuickOpenHistory } from '@/lib/files/search/quick-open-file-history'
import { worktreeHostFoldsUnicodeSpellings } from '@/runtime/hosts/platform/worktree-host-folds-unicode-spellings'
import { chatWorkspaceByTabId as findTerminalTabWorktreeId } from '../../../../lib/agent-session/tab-identity/structured-chat-tab-index'
import { useFileListWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { withFolderPaths } from '../../../../../../shared/quick-open/quick-open-folder-paths'

import type { MentionOption, MentionCategory } from './native-chat-mention-categories'

const MENTION_FILE_LIMIT = 20
const NO_FILES: readonly string[] = []

export type NativeChatWorkspaceFiles = {
  files: readonly string[]
  loading: boolean
  failed: boolean
  retry?: () => void
}

export type NativeChatMentionFiles = NativeChatWorkspaceFiles & {
  highlight?: { index: number; move: (index: number) => void }
  options?: ReadonlyMap<string, MentionOption>
  categoriesOnly?: boolean
  categories?: readonly MentionCategory[]
  activeCategory?: { category: MentionCategory; back: () => void }
  /** Pickable keys in display order. A plain file list uses its paths directly. */
  keys?: readonly string[]
}

/** `query` is null while no `@` token is open. */
export function useNativeChatMentionFiles(args: {
  query: string | null
  terminalTabId: string
  structuredWorktreeId?: string
}): NativeChatWorkspaceFiles {
  const { query, terminalTabId, structuredWorktreeId } = args
  const enabled = query !== null
  // Closed is the common state, so the tab scan only runs while a token is open.
  const worktreeId = useAppStoreKey('tabsByWorktree', (tabsByWorktree) =>
    enabled
      ? (structuredWorktreeId ?? findTerminalTabWorktreeId(tabsByWorktree, terminalTabId))
      : null
  )
  const worktreePath = workspaceFileRoot(useFileListWorktree(worktreeId))
  const history = useQuickOpenHistory(worktreeId, worktreePath)
  const [refreshNonce, retry] = useReducer((value: number) => value + 1, 0)
  const list = useRuntimeFileListForWorktree({
    refreshNonce,
    enabled,
    worktreeId,
    query: query ?? '',
    recentPaths: history
  })
  const failed = list.loadError !== null

  return useMemo(
    () => ({
      files:
        query === null
          ? NO_FILES
          : rankQuickOpenFilesWithHistory(query, withFolderPaths(list.files), history, () =>
              worktreeHostFoldsUnicodeSpellings(worktreeId, worktreePath)
            )
              .slice(0, MENTION_FILE_LIMIT)
              .map((item) => item.path),
      loading: list.loading,
      retry,
      failed
    }),
    [failed, history, list.files, list.loading, query, worktreeId, worktreePath]
  )
}
