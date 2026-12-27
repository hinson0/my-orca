import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { isThreadHomeRequestOrGroup } from '../../../../shared/folder-workspaces/thread-home'
import { isFolderRepo } from '../../../../shared/repository/repo-kind'
import { isBotHome, type BotHomeOwner } from '../../../../shared/bots/bot-homes'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { getRepoMainWorktreeId } from '../../../../shared/worktree/id'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { NativeChatComposerDraft } from '@/components/native-chat/drafts/native-chat-composer-draft-storage'

export const QUICK_COMPOSER_DRAFT_SCOPE_KEY = 'myorca:quick-composer'

export type QuickComposerHomeHostId = Exclude<ExecutionHostId, `ssh:${string}`>

export type QuickComposerTarget =
  | { kind: 'home'; hostId: QuickComposerHomeHostId }
  | { kind: 'git'; hostId: ExecutionHostId; repoId: string; mode: 'new'; baseBranch?: string }
  | { kind: 'git'; hostId: ExecutionHostId; repoId: string; mode: 'existing'; worktreeId: string }
  | { kind: 'folder-group'; hostId: ExecutionHostId; projectGroupId: string; mode: 'new' }
  | {
      kind: 'folder-group'
      hostId: ExecutionHostId
      projectGroupId: string
      mode: 'existing'
      workspaceKey: string
    }
  | { kind: 'folder-repo'; hostId: ExecutionHostId; repoId: string; worktreeId: string }

export type QuickComposerContextSnapshot = {
  activeWorktreeId: string | null
  activeWorkspaceKey: string | null
  activeWorkspaceExecutionHostId: ExecutionHostId | null
  repos: readonly Repo[]
  projectGroups: readonly ProjectGroup[]
  folders: readonly FolderWorkspace[]
  repoWorktrees: Readonly<Record<string, readonly Worktree[]>>
  bots: readonly BotHomeOwner[]
  botGroupFolderIds: ReadonlySet<string>
}

export function isHostSupportedForHome(hostId: ExecutionHostId): hostId is QuickComposerHomeHostId {
  const parsed = parseRoutableExecutionHostId(hostId)
  return parsed !== null && parsed.kind !== 'ssh'
}

export function resolveQuickComposerHostForHome(hostId: ExecutionHostId | null | undefined): {
  hostId: QuickComposerHomeHostId
  fellBackToLocal: boolean
} {
  if (!hostId || !isHostSupportedForHome(hostId)) {
    return {
      hostId: LOCAL_EXECUTION_HOST_ID,
      fellBackToLocal: Boolean(hostId)
    }
  }
  return { hostId, fellBackToLocal: false }
}

export function isHomeOrBotFolderWorkspace(
  folder: FolderWorkspace,
  projectGroups: readonly ProjectGroup[],
  bots: readonly BotHomeOwner[],
  botGroupFolderIds: ReadonlySet<string>
): boolean {
  if (folder.botOwner || folder.orchestrationProvenance) {
    return true
  }
  if (isThreadHomeRequestOrGroup(folder.projectGroupId)) {
    return true
  }
  const group = projectGroups.find((row) => row.id === folder.projectGroupId)
  if (group?.createdFrom === 'thread-home') {
    return true
  }
  if (botGroupFolderIds.has(folder.id)) {
    return true
  }
  return bots.some((bot) => isBotHome(folder, bot))
}

function findWorktreeAcrossRepos(
  worktreesByRepo: Readonly<Record<string, readonly Worktree[]>>,
  worktreeId: string,
  hostId: ExecutionHostId | null
): Worktree | null {
  if (hostId) {
    for (const list of Object.values(worktreesByRepo)) {
      const exact = list.find(
        (wt) => wt.id === worktreeId && (wt.hostId ?? LOCAL_EXECUTION_HOST_ID) === hostId
      )
      if (exact) {
        return exact
      }
    }
  }
  for (const list of Object.values(worktreesByRepo)) {
    const fallback = list.find((wt) => wt.id === worktreeId)
    if (fallback) {
      return fallback
    }
  }
  return null
}

function homeTarget(hostId: ExecutionHostId | null | undefined): QuickComposerTarget {
  return {
    kind: 'home',
    hostId: resolveQuickComposerHostForHome(hostId).hostId
  }
}

export function resolveQuickComposerDefaultTarget(
  state: QuickComposerContextSnapshot
): QuickComposerTarget {
  const activeKey = state.activeWorkspaceKey ?? state.activeWorktreeId
  if (!activeKey) {
    return homeTarget(state.activeWorkspaceExecutionHostId)
  }

  const parsed = parseWorkspaceKey(activeKey)
  if (parsed?.type === 'folder') {
    const folder = state.folders.find((row) => row.id === parsed.folderWorkspaceId)
    if (!folder || folder.isArchived) {
      return homeTarget(state.activeWorkspaceExecutionHostId)
    }
    if (
      isHomeOrBotFolderWorkspace(folder, state.projectGroups, state.bots, state.botGroupFolderIds)
    ) {
      return homeTarget(
        folder.executionHostId ?? state.activeWorkspaceExecutionHostId ?? LOCAL_EXECUTION_HOST_ID
      )
    }
    const group = state.projectGroups.find((row) => row.id === folder.projectGroupId)
    if (!group) {
      return homeTarget(state.activeWorkspaceExecutionHostId)
    }
    return {
      kind: 'folder-group',
      hostId: getRepoExecutionHostId(folder),
      projectGroupId: group.id,
      mode: 'new'
    }
  }

  const worktreeId = state.activeWorktreeId ?? activeKey
  const wt = findWorktreeAcrossRepos(
    state.repoWorktrees,
    worktreeId,
    state.activeWorkspaceExecutionHostId
  )
  if (!wt || wt.isArchived || wt.isBare || wt.botOwner || wt.orchestrationProvenance) {
    return homeTarget(state.activeWorkspaceExecutionHostId)
  }
  const hostId = wt.hostId ?? state.activeWorkspaceExecutionHostId ?? LOCAL_EXECUTION_HOST_ID
  const repo = state.repos.find(
    (row) => row.id === wt.repoId && getRepoExecutionHostId(row) === hostId
  )
  if (!repo) {
    return homeTarget(hostId)
  }
  if (isFolderRepo(repo)) {
    return {
      kind: 'folder-repo',
      hostId: getRepoExecutionHostId(repo),
      repoId: repo.id,
      worktreeId: wt.id
    }
  }
  return {
    kind: 'git',
    hostId: getRepoExecutionHostId(repo),
    repoId: repo.id,
    mode: 'new',
    ...(repo.worktreeBaseRef ? { baseBranch: repo.worktreeBaseRef } : {})
  }
}

export type QuickComposerProjectTarget = Exclude<QuickComposerTarget, { kind: 'home' }>

export type QuickComposerHomeToggleInput = {
  target: QuickComposerTarget
  lastProjectTarget: QuickComposerProjectTarget | null
  sessionOptions: Readonly<Record<string, string>>
}

export type QuickComposerHomeToggleResult = {
  target: QuickComposerTarget
  lastProjectTarget: QuickComposerProjectTarget | null
  sessionOptions: Readonly<Record<string, string>>
  notice: 'home-host-fallback' | null
}

export function toggleQuickComposerHomeTarget(
  state: QuickComposerHomeToggleInput
): QuickComposerHomeToggleResult {
  if (state.target.kind !== 'home') {
    const resolved = resolveQuickComposerHostForHome(state.target.hostId)
    return {
      target: { kind: 'home', hostId: resolved.hostId },
      lastProjectTarget: state.target,
      sessionOptions: resolved.hostId === state.target.hostId ? state.sessionOptions : {},
      notice: resolved.fellBackToLocal ? 'home-host-fallback' : null
    }
  }
  if (state.lastProjectTarget) {
    const restored = state.lastProjectTarget
    return {
      target: restored,
      lastProjectTarget: null,
      sessionOptions: restored.hostId === state.target.hostId ? state.sessionOptions : {},
      notice: null
    }
  }
  return {
    target: state.target,
    lastProjectTarget: null,
    sessionOptions: state.sessionOptions,
    notice: null
  }
}

export function isQuickComposerDraftNonEmpty(
  draft: Pick<NativeChatComposerDraft, 'text' | 'images' | 'pastedTextFiles'>,
  hasStagedFiles: boolean
): boolean {
  if (draft.text.trim().length > 0 || draft.images.length > 0) {
    return true
  }
  if (draft.pastedTextFiles && Object.keys(draft.pastedTextFiles).length > 0) {
    return true
  }
  return hasStagedFiles
}

/** Map a Quick Composer target to its skill and pre-launch command discovery scope. */
export function resolveQuickComposerDiscoveryScope(
  target: QuickComposerTarget,
  repos: readonly Repo[],
  worktreesByRepo: Readonly<Record<string, readonly Worktree[]>>
): { executionHostId: ExecutionHostId; worktreeId?: string } {
  if (target.kind === 'home') {
    return { executionHostId: target.hostId }
  }
  if (target.kind === 'folder-group') {
    return target.mode === 'existing'
      ? { executionHostId: target.hostId, worktreeId: target.workspaceKey }
      : { executionHostId: target.hostId }
  }
  if (target.kind === 'folder-repo') {
    return { executionHostId: target.hostId, worktreeId: target.worktreeId }
  }
  if (target.mode === 'existing') {
    return { executionHostId: target.hostId, worktreeId: target.worktreeId }
  }
  const repo = repos.find(
    (row) => row.id === target.repoId && getRepoExecutionHostId(row) === target.hostId
  )
  if (!repo) {
    return { executionHostId: target.hostId }
  }
  const mainId = repo.path ? getRepoMainWorktreeId({ ...repo, path: repo.path }) : undefined
  const repoWorktrees = worktreesByRepo[repo.id] ?? []
  const activeOnHost = repoWorktrees.filter(
    (wt) => !wt.isBare && !wt.isArchived && (wt.hostId ?? LOCAL_EXECUTION_HOST_ID) === target.hostId
  )
  const mainMatch = mainId ? activeOnHost.find((wt) => wt.id === mainId) : undefined
  const chosenId =
    mainMatch?.id ?? activeOnHost[0]?.id ?? (repoWorktrees.length === 0 ? mainId : undefined)
  return chosenId
    ? { executionHostId: target.hostId, worktreeId: chosenId }
    : { executionHostId: target.hostId }
}
