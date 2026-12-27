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

export function resolveQuickNewChatHost(
  hostId: ExecutionHostId | null | undefined
): QuickNewChatHostId {
  if (!hostId) {
    return LOCAL_EXECUTION_HOST_ID
  }
  const parsed = parseRoutableExecutionHostId(hostId)
  return parsed && parsed.kind !== 'ssh' ? parsed.id : LOCAL_EXECUTION_HOST_ID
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
  const activeKey = snapshot.activeWorkspaceKey ?? snapshot.activeWorktreeId
  if (!activeKey) {
    return {
      kind: 'home',
      hostId: resolveQuickNewChatHost(snapshot.activeWorkspaceExecutionHostId)
    }
  }
  const parsed = parseWorkspaceKey(activeKey)
  if (parsed?.type === 'folder') {
    const folder = snapshot.folders.find((row) => row.id === parsed.folderWorkspaceId)
    if (!folder || folder.isArchived) {
      return {
        kind: 'home',
        hostId: resolveQuickNewChatHost(snapshot.activeWorkspaceExecutionHostId)
      }
    }
    const folderHost = folder.executionHostId ?? snapshot.activeWorkspaceExecutionHostId
    if (
      isHomeOrBotFolder(folder, snapshot.projectGroups, snapshot.bots, snapshot.botGroupFolderIds)
    ) {
      return { kind: 'home', hostId: resolveQuickNewChatHost(folderHost) }
    }
    const parsedHost = parseRoutableExecutionHostId(getRepoExecutionHostId(folder))
    if (!parsedHost || parsedHost.kind === 'ssh') {
      return { kind: 'home', hostId: LOCAL_EXECUTION_HOST_ID }
    }
    return { kind: 'folder-project', hostId: parsedHost.id, worktreeId: activeKey }
  }

  const worktreeId = snapshot.activeWorktreeId ?? activeKey
  const wt = findWorktree(
    snapshot.repoWorktrees,
    worktreeId,
    snapshot.activeWorkspaceExecutionHostId
  )
  if (!wt || !isEligibleWorktree(wt)) {
    return {
      kind: 'home',
      hostId: resolveQuickNewChatHost(snapshot.activeWorkspaceExecutionHostId)
    }
  }
  const rawHostId = wt.hostId ?? snapshot.activeWorkspaceExecutionHostId ?? LOCAL_EXECUTION_HOST_ID
  const parsedHost = parseRoutableExecutionHostId(rawHostId)
  if (!parsedHost || parsedHost.kind === 'ssh') {
    return { kind: 'home', hostId: LOCAL_EXECUTION_HOST_ID }
  }
  const repo = snapshot.repos.find(
    (row) => row.id === wt.repoId && getRepoExecutionHostId(row) === parsedHost.id
  )
  if (!repo) {
    return { kind: 'home', hostId: parsedHost.id }
  }
  if (isFolderRepo(repo)) {
    return { kind: 'folder-project', hostId: parsedHost.id, worktreeId: wt.id }
  }
  const primaryWorktreeId = pickPrimaryGitWorktreeId(repo, parsedHost.id, snapshot.repoWorktrees)
  if (!primaryWorktreeId) {
    return { kind: 'home', hostId: parsedHost.id }
  }
  return {
    kind: 'git-project',
    repoId: repo.id,
    hostId: parsedHost.id,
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
  if (lastProjectTarget) {
    return {
      target: lastProjectTarget,
      lastProjectTarget: null
    }
  }
  return {
    target: current,
    lastProjectTarget: null
  }
}
