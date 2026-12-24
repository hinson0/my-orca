import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId,
  toSshExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { isFolderRepo } from '../../../../shared/repository/repo-kind'
import { isThreadHomeRequestOrGroup } from '../../../../shared/folder-workspaces/thread-home'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import type { QuickComposerTarget } from './quick-composer-context'

export type QuickComposerHostOption = {
  id: ExecutionHostId
  label: string
  supportsHome: boolean
  kind: 'local' | 'runtime' | 'ssh'
}

export type QuickComposerProjectOption =
  | {
      source: 'git-repo'
      id: string
      name: string
      hostId: ExecutionHostId
      baseBranch?: string
      existingCount: number
    }
  | {
      source: 'folder-repo'
      id: string
      name: string
      hostId: ExecutionHostId
      existingCount: number
    }
  | {
      source: 'folder-group'
      id: string
      name: string
      hostId: ExecutionHostId
      existingCount: number
    }

export type QuickComposerExistingWorkspaceOption = {
  id: string
  label: string
}

export function buildHostOptions(
  localLabel: string,
  environments: readonly { id: string; name?: string | null }[],
  sshLabels: ReadonlyMap<string, string>
): QuickComposerHostOption[] {
  const items: QuickComposerHostOption[] = [
    {
      id: LOCAL_EXECUTION_HOST_ID,
      label: localLabel,
      supportsHome: true,
      kind: 'local'
    }
  ]
  for (const env of environments) {
    items.push({
      id: toRuntimeExecutionHostId(env.id),
      label: env.name || env.id,
      supportsHome: true,
      kind: 'runtime'
    })
  }
  for (const [targetId, label] of sshLabels.entries()) {
    items.push({
      id: toSshExecutionHostId(targetId),
      label: label || targetId,
      supportsHome: false,
      kind: 'ssh'
    })
  }
  return items
}

export function buildProjectOptions(
  repos: readonly Repo[],
  projectGroups: readonly ProjectGroup[],
  folderWorkspaces: readonly FolderWorkspace[],
  worktreesByRepo: Readonly<Record<string, readonly Worktree[]>>
): QuickComposerProjectOption[] {
  const list: QuickComposerProjectOption[] = []
  for (const repo of repos) {
    if (repo.connectionId === '__pending__') {
      continue
    }
    const repoHostId = getRepoExecutionHostId(repo)
    const count = (worktreesByRepo[repo.id] ?? []).filter(
      (wt) => !wt.isArchived && !wt.isBare && !wt.botOwner && !wt.orchestrationProvenance
    ).length
    if (isFolderRepo(repo)) {
      if (count > 0) {
        list.push({
          source: 'folder-repo',
          id: repo.id,
          name: repo.displayName || repo.path,
          hostId: repoHostId,
          existingCount: count
        })
      }
      continue
    }
    list.push({
      source: 'git-repo',
      id: repo.id,
      name: repo.displayName || repo.path,
      hostId: repoHostId,
      ...(repo.worktreeBaseRef ? { baseBranch: repo.worktreeBaseRef } : {}),
      existingCount: count
    })
  }
  for (const group of projectGroups) {
    if (group.createdFrom === 'thread-home' || isThreadHomeRequestOrGroup(group.id)) {
      continue
    }
    const count = folderWorkspaces.filter(
      (row) => row.projectGroupId === group.id && !row.isArchived && !row.botOwner
    ).length
    list.push({
      source: 'folder-group',
      id: group.id,
      name: group.name,
      hostId: getRepoExecutionHostId(group),
      existingCount: count
    })
  }
  return list
}

export function projectOptionToDefaultTarget(
  option: QuickComposerProjectOption,
  worktreesByRepo: Readonly<Record<string, readonly Worktree[]>>
): QuickComposerTarget | null {
  if (option.source === 'git-repo') {
    return {
      kind: 'git',
      hostId: option.hostId,
      repoId: option.id,
      mode: 'new',
      ...(option.baseBranch ? { baseBranch: option.baseBranch } : {})
    }
  }
  if (option.source === 'folder-group') {
    return {
      kind: 'folder-group',
      hostId: option.hostId,
      projectGroupId: option.id,
      mode: 'new'
    }
  }
  const firstWt = (worktreesByRepo[option.id] ?? []).find(
    (wt) => !wt.isArchived && !wt.isBare && !wt.botOwner && !wt.orchestrationProvenance
  )
  if (!firstWt) {
    return null
  }
  return {
    kind: 'folder-repo',
    hostId: option.hostId,
    repoId: option.id,
    worktreeId: firstWt.id
  }
}

export function listExistingWorkspacesForTarget(
  target: QuickComposerTarget,
  worktreesByRepo: Readonly<Record<string, readonly Worktree[]>>,
  folderWorkspaces: readonly FolderWorkspace[]
): QuickComposerExistingWorkspaceOption[] {
  if (target.kind === 'home') {
    return []
  }
  if (target.kind === 'folder-group') {
    return folderWorkspaces
      .filter(
        (row) => row.projectGroupId === target.projectGroupId && !row.isArchived && !row.botOwner
      )
      .map((row) => ({
        id: folderWorkspaceKey(row.id),
        label: row.name || row.folderPath
      }))
  }
  return (worktreesByRepo[target.repoId] ?? [])
    .filter((wt) => !wt.isArchived && !wt.isBare && !wt.botOwner && !wt.orchestrationProvenance)
    .map((wt) => ({
      id: wt.id,
      label: wt.displayName || wt.branch.replace(/^refs\/heads\//, '') || wt.path
    }))
}
