import { workspaceFileRoot } from '@/lib/files/search/workspace-file-root'
import { useMemo } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useRuntimeFileListForWorktree } from '@/components/file-actions/quick-open/quick-open-file-list'
import { rankQuickOpenFilesWithHistory } from '@/components/file-actions/quick-open/quick-open-history-ranking'
import { useQuickOpenHistory } from '@/lib/files/search/quick-open-file-history'
import { worktreeHostFoldsUnicodeSpellings } from '@/runtime/hosts/platform/worktree-host-folds-unicode-spellings'
import { chatWorkspaceByTabId as findTerminalTabWorktreeId } from '../../../../lib/agent-session/tab-identity/structured-chat-tab-index'
import { useFileListWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { withFolderPaths } from '../../../../../../shared/quick-open/quick-open-folder-paths'

import type { SessionOption } from './native-chat-session-options'
import type { MentionCategory } from './native-chat-mention-categories'

const MENTION_FILE_LIMIT = 20
const NO_FILES: readonly string[] = []

export type NativeChatMentionFiles = {
  sessions?: ReadonlyMap<string, SessionOption>
  categories?: readonly MentionCategory[]
  activeCategory?: { category: MentionCategory; back: () => void }
  /** Keyboard options in display order, including category keys before workspace paths. */
  files: readonly string[]
  loading: boolean
  failed: boolean
}

/** `query` is null while no `@` token is open. */
export function useNativeChatMentionFiles(args: {
  query: string | null
  terminalTabId: string
  structuredWorktreeId?: string
}): NativeChatMentionFiles {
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
  const list = useRuntimeFileListForWorktree({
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
      failed
    }),
    [failed, history, list.files, list.loading, query, worktreeId, worktreePath]
  )
}
