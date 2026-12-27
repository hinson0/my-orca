import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { isThreadHomeRequestOrGroup } from '../../../../shared/folder-workspaces/thread-home'
import { isFolderRepo } from '../../../../shared/repository/repo-kind'
import { isBotHome, type BotHomeOwner } from '#shared/bots/workspaces/bot-homes'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { getRepoMainWorktreeId } from '../../../../shared/worktree/id'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'

export type QuickNewChatHostId = Exclude<ExecutionHostId, `ssh:${string}`>

export type QuickNewChatProjectTarget =
  | { kind: 'git-project'; repoId: string; hostId: QuickNewChatHostId; worktreeId: string }
  | { kind: 'folder-project'; hostId: QuickNewChatHostId; worktreeId: string }

export type QuickNewChatTarget =
  | QuickNewChatProjectTarget
  | { kind: 'home'; hostId: QuickNewChatHostId }

export type QuickNewChatContextSnapshot = {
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

function parseNonSshHostId(hostId: ExecutionHostId | null | undefined): QuickNewChatHostId | null {
  if (!hostId) {
    return null
  }
  const parsed = parseRoutableExecutionHostId(hostId)
  return parsed && parsed.kind !== 'ssh' ? parsed.id : null
}

export function resolveQuickNewChatHost(
  hostId: ExecutionHostId | null | undefined
): QuickNewChatHostId {
  return parseNonSshHostId(hostId) ?? LOCAL_EXECUTION_HOST_ID
}

function isHomeOrBotFolder(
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
  if (
    projectGroups.find((row) => row.id === folder.projectGroupId)?.createdFrom === 'thread-home'
  ) {
    return true
  }
  return botGroupFolderIds.has(folder.id) || bots.some((bot) => isBotHome(folder, bot))
}

function findWorktree(
  worktreesByRepo: Readonly<Record<string, readonly Worktree[]>>,
  worktreeId: string,
  hostId: ExecutionHostId | null
): Worktree | null {
  for (const list of Object.values(worktreesByRepo)) {
    // Explicit hostId must never silently bind to a twin worktree on another host.
    const match = list.find(
      (wt) =>
        wt.id === worktreeId &&
        (hostId === null || (wt.hostId ?? LOCAL_EXECUTION_HOST_ID) === hostId)
    )
    if (match) {
      return match
    }
  }
  return null
}

function isEligibleWorktree(wt: Worktree): boolean {
  return !wt.isBare && !wt.isArchived && !wt.botOwner && !wt.orchestrationProvenance
}

function pickPrimaryGitWorktreeId(
  repo: Repo,
  hostId: QuickNewChatHostId,
  worktreesByRepo: Readonly<Record<string, readonly Worktree[]>>
): string | null {
  const hostWorktrees = (worktreesByRepo[repo.id] ?? []).filter(
    (wt) => (wt.hostId ?? LOCAL_EXECUTION_HOST_ID) === hostId && isEligibleWorktree(wt)
  )
  const mainFlagged = hostWorktrees.find((wt) => wt.isMainWorktree)
  if (mainFlagged) {
    return mainFlagged.id
  }
  const mainId = repo.path ? getRepoMainWorktreeId({ ...repo, path: repo.path }) : null
  const mainById = mainId ? hostWorktrees.find((wt) => wt.id === mainId) : undefined
  if (mainById) {
    return mainById.id
  }
  return hostWorktrees[0]?.id ?? null
}

export function resolveQuickNewChatTarget(
  snapshot: QuickNewChatContextSnapshot
): QuickNewChatTarget {
  const fallbackHostId = resolveQuickNewChatHost(snapshot.activeWorkspaceExecutionHostId)
  const activeKey = snapshot.activeWorkspaceKey ?? snapshot.activeWorktreeId
  if (!activeKey) {
    return { kind: 'home', hostId: fallbackHostId }
  }
  const parsed = parseWorkspaceKey(activeKey)
  if (parsed?.type === 'folder') {
    const folder = snapshot.folders.find((row) => row.id === parsed.folderWorkspaceId)
    if (!folder || folder.isArchived) {
      return { kind: 'home', hostId: fallbackHostId }
    }
    const hostId = parseNonSshHostId(
      folder.executionHostId ?? snapshot.activeWorkspaceExecutionHostId ?? LOCAL_EXECUTION_HOST_ID
    )
    if (!hostId) {
      return { kind: 'home', hostId: LOCAL_EXECUTION_HOST_ID }
    }
    if (
      isHomeOrBotFolder(folder, snapshot.projectGroups, snapshot.bots, snapshot.botGroupFolderIds)
    ) {
      return { kind: 'home', hostId }
    }
    return { kind: 'folder-project', hostId, worktreeId: activeKey }
  }

  const worktreeId = snapshot.activeWorktreeId ?? activeKey
  const wt = findWorktree(
    snapshot.repoWorktrees,
    worktreeId,
    snapshot.activeWorkspaceExecutionHostId
  )
  if (!wt || !isEligibleWorktree(wt)) {
    return { kind: 'home', hostId: fallbackHostId }
  }
  const hostId = parseNonSshHostId(
    wt.hostId ?? snapshot.activeWorkspaceExecutionHostId ?? LOCAL_EXECUTION_HOST_ID
  )
  if (!hostId) {
    return { kind: 'home', hostId: LOCAL_EXECUTION_HOST_ID }
  }
  const repo = snapshot.repos.find(
    (row) => row.id === wt.repoId && getRepoExecutionHostId(row) === hostId
  )
  if (!repo) {
    return { kind: 'home', hostId }
  }
  if (isFolderRepo(repo)) {
    return { kind: 'folder-project', hostId, worktreeId: wt.id }
  }
  const primaryWorktreeId = pickPrimaryGitWorktreeId(repo, hostId, snapshot.repoWorktrees)
  if (!primaryWorktreeId) {
    return { kind: 'home', hostId }
  }
  return {
    kind: 'git-project',
    repoId: repo.id,
    hostId,
    worktreeId: primaryWorktreeId
  }
}

export function resolveNextQuickNewChatToggleTarget(
  current: QuickNewChatTarget,
  lastProjectTarget: QuickNewChatProjectTarget | null
): { target: QuickNewChatTarget; lastProjectTarget: QuickNewChatProjectTarget | null } {
  if (current.kind !== 'home') {
    return {
      target: { kind: 'home', hostId: current.hostId },
      lastProjectTarget: current
    }
  }
  return {
    target: lastProjectTarget ?? current,
    lastProjectTarget: null
  }
}
