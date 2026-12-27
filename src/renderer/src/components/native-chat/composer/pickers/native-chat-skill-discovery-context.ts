import {
  getRepoExecutionHostId,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import { getRepoMainWorktreeId } from '../../../../../../shared/worktree/id'
import { getExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { runtimeEnvironmentIdForWorkspaceOwner } from '@/lib/workspace/ownership/resolve-owner'
import { getLocalProjectExecutionRuntimeContext } from '@/runtime/hosts/preflight/local-preflight-context'
import { resolveWorkspaceDirectory } from '@/lib/workspace/paths/workspace-directory'
import {
  resolveNativeChatTabDirectory,
  resolveNativeChatTabDirectoryResolution
} from '../../pane/routing/native-chat-tab-directory'
import type { NativeChatTabDirectoryState } from '../../pane/routing/native-chat-tab-directory'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import type { AppState } from '../../../../store/types'
import type { SkillDiscoveryTarget } from '../../../../../../shared/skills/discovery/skills'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

export type NativeChatSkillStateInputs = Pick<
  AppState,
  | 'activeRepoId'
  | 'activeWorkspaceExecutionHostId'
  | 'activeWorktreeId'
  | 'detectedWorktreesByRepo'
  | 'floatingWorkspacePath'
  | 'folderWorkspaces'
  | 'projectGroups'
  | 'projects'
  | 'repos'
  | 'restoredRuntimeHostIdByWorkspaceSessionKey'
  | 'settings'
  | 'structuredSessionLaunchDirectoryByTabId'
  | 'tabsByWorktree'
  | 'unifiedTabsByWorktree'
  | 'worktreesByRepo'
>

type NativeChatSkillTab = { id: string; startupCwd?: string }

type NativeChatSkillWorktreeState = NativeChatTabDirectoryState & {
  tabsByWorktree: Record<string, readonly NativeChatSkillTab[]>
}

export type NativeChatSkillLaunchScope =
  | { worktreeId: string; executionHostId?: ExecutionHostId | null }
  | { worktreeId?: string; executionHostId: ExecutionHostId }

export type NativeChatSkillDiscoveryContext =
  | {
      key: string
      cwd: string
      executionHostKind: 'ssh'
    }
  | {
      key: string
      cwd: string
      executionHostKind: 'local' | 'runtime'
      runtimeTarget: RuntimeClientTarget
      discoveryTarget: SkillDiscoveryTarget
    }

const HOST_GLOBAL_SKILL_SOURCE_KINDS = ['home', 'bundled', 'plugin'] as const

export function selectNativeChatSkillStateInputs(state: AppState): NativeChatSkillStateInputs {
  return {
    activeRepoId: state.activeRepoId,
    // Why: the owner resolver needs the picked host and detected rows to tell twins apart.
    activeWorkspaceExecutionHostId: state.activeWorkspaceExecutionHostId,
    activeWorktreeId: state.activeWorktreeId,
    detectedWorktreesByRepo: selectDetectedWorktreesByRepo(state),
    floatingWorkspacePath: state.floatingWorkspacePath,
    folderWorkspaces: selectFolderWorkspaces(state),
    projectGroups: state.projectGroups,
    projects: state.projects,
    repos: state.repos,
    restoredRuntimeHostIdByWorkspaceSessionKey: state.restoredRuntimeHostIdByWorkspaceSessionKey,
    settings: state.settings,
    structuredSessionLaunchDirectoryByTabId: state.structuredSessionLaunchDirectoryByTabId,
    tabsByWorktree: state.tabsByWorktree,
    unifiedTabsByWorktree: state.unifiedTabsByWorktree,
    worktreesByRepo: selectWorktreesByRepo(state)
  }
}

export function resolveNativeChatSkillDiscoveryCwd(
  state: NativeChatSkillWorktreeState,
  terminalTabId: string
): string | null {
  const found = findNativeChatTab(state, terminalTabId)
  if (!found) {
    return null
  }
  // Scan and cache by pane startup directory, which may differ from the workspace root.
  const startupCwd = found.tab.startupCwd?.trim()
  if (startupCwd) {
    return startupCwd
  }
  return resolveNativeChatTabDirectory(state, terminalTabId, found.worktreeId)
}

/** A missing context that is not a failure: the chat's folder is known soon, when its pin arrives. */
export function isNativeChatSkillDiscoveryAwaitingDirectory(
  state: NativeChatSkillWorktreeState,
  terminalTabId: string
): boolean {
  const found = findNativeChatTab(state, terminalTabId)
  if (!found || found.tab.startupCwd?.trim()) {
    return false
  }
  return (
    resolveNativeChatTabDirectoryResolution(state, terminalTabId, found.worktreeId).status ===
    'awaiting-pin'
  )
}

function buildSkillDiscoveryContext(args: {
  hostId: ExecutionHostId
  parsedHost: ReturnType<typeof parseExecutionHostId>
  runtimeEnvironmentId: string | null
  cwd: string | null
  worktreeId: string | null
  projectRuntime?: ReturnType<typeof getLocalProjectExecutionRuntimeContext>
}): NativeChatSkillDiscoveryContext {
  const { hostId, parsedHost, runtimeEnvironmentId, cwd, worktreeId, projectRuntime } = args
  if (parsedHost?.kind === 'ssh') {
    return {
      key: JSON.stringify(['ssh', hostId, worktreeId, cwd]),
      cwd: cwd ?? '',
      executionHostKind: 'ssh'
    }
  }
  const runtimeTarget: RuntimeClientTarget = runtimeEnvironmentId
    ? { kind: 'environment', environmentId: runtimeEnvironmentId }
    : { kind: 'local' }
  const projectRuntimeKey =
    projectRuntime?.status === 'resolved'
      ? projectRuntime.runtime.cacheKey
      : projectRuntime?.repair.cacheKey
  const discoveryTarget: SkillDiscoveryTarget = worktreeId
    ? {
        ...(cwd ? { cwd } : {}),
        worktreeId,
        ...(projectRuntime ? { projectRuntime } : {})
      }
    : { sourceKinds: [...HOST_GLOBAL_SKILL_SOURCE_KINDS] }
  return {
    key: JSON.stringify([
      runtimeTarget.kind,
      runtimeTarget.kind === 'environment' ? runtimeTarget.environmentId : null,
      hostId,
      projectRuntimeKey ?? null,
      worktreeId,
      cwd
    ]),
    cwd: cwd ?? '',
    executionHostKind: runtimeEnvironmentId ? 'runtime' : 'local',
    runtimeTarget,
    discoveryTarget
  }
}

function resolveRepoMainDirectoryFallback(
  state: Pick<NativeChatSkillStateInputs, 'repos'>,
  worktreeId: string,
  hostId: ExecutionHostId
): string | null {
  const repo = state.repos.find(
    (row) =>
      row.path &&
      getRepoExecutionHostId(row) === hostId &&
      getRepoMainWorktreeId({ ...row, path: row.path }) === worktreeId
  )
  return repo?.path ?? null
}

function buildHostOnlySkillDiscoveryContext(
  launchExecutionHostId: ExecutionHostId | null | undefined
): NativeChatSkillDiscoveryContext | null {
  const parsedHost = launchExecutionHostId ? parseExecutionHostId(launchExecutionHostId) : null
  if (!launchExecutionHostId || !parsedHost) {
    return null
  }
  return buildSkillDiscoveryContext({
    hostId: launchExecutionHostId,
    parsedHost,
    runtimeEnvironmentId: parsedHost.kind === 'runtime' ? parsedHost.environmentId : null,
    cwd: null,
    worktreeId: null
  })
}

/** Pre-launch panels have no tab yet: scan the target workspace, or host global roots when no workspace applies. */
export function resolveNativeChatSkillDiscoveryContext(
  state: NativeChatSkillStateInputs,
  terminalTabId: string,
  launchScope?: NativeChatSkillLaunchScope
): NativeChatSkillDiscoveryContext | null {
  const launchWorktreeId = launchScope?.worktreeId
  const launchExecutionHostId = launchScope?.executionHostId
  const worktreeId = launchWorktreeId ?? findNativeChatTab(state, terminalTabId)?.worktreeId ?? null
  if (!worktreeId) {
    return buildHostOnlySkillDiscoveryContext(launchExecutionHostId)
  }
  const hostId = launchExecutionHostId ?? getExecutionHostIdForWorktree(state, worktreeId)
  const parsedHost = parseExecutionHostId(hostId)
  const cwd = launchWorktreeId
    ? (resolveWorkspaceDirectory(state, launchWorktreeId, hostId) ??
      resolveRepoMainDirectoryFallback(state, launchWorktreeId, hostId))
    : resolveNativeChatSkillDiscoveryCwd(state, terminalTabId)
  if (!cwd && !launchWorktreeId) {
    return null
  }

  if (parsedHost?.kind === 'ssh') {
    return buildSkillDiscoveryContext({
      hostId,
      parsedHost,
      runtimeEnvironmentId: null,
      cwd,
      worktreeId
    })
  }

  let runtimeEnvironmentId: string | null
  if (launchExecutionHostId && parsedHost) {
    runtimeEnvironmentId = parsedHost.kind === 'runtime' ? parsedHost.environmentId : null
  } else {
    const owner = runtimeEnvironmentIdForWorkspaceOwner(state, { workspaceId: worktreeId })
    // Why: listing one twin's skills under the other's chat would offer skills that host lacks.
    if (owner.kind === 'ambiguous') {
      return null
    }
    runtimeEnvironmentId = owner.environmentId
    // Global runtime selection cannot prove pane ownership; ambiguous legacy panes remain not-ready.
    if (parsedHost?.kind === 'runtime' && !runtimeEnvironmentId) {
      return null
    }
  }
  // Let the owning runtime resolve WSL project preferences when this client lacks them.
  const projectRuntime = runtimeEnvironmentId
    ? undefined
    : getLocalProjectExecutionRuntimeContext(state, worktreeId)
  return buildSkillDiscoveryContext({
    hostId,
    parsedHost,
    runtimeEnvironmentId,
    cwd,
    worktreeId,
    projectRuntime
  })
}

function findNativeChatTab(
  state: Pick<NativeChatSkillWorktreeState, 'tabsByWorktree' | 'unifiedTabsByWorktree'>,
  tabId: string
): { worktreeId: string; tab: NativeChatSkillTab } | null {
  return (
    findTerminalTab(state.tabsByWorktree, tabId) ??
    findTerminalTab(state.unifiedTabsByWorktree ?? {}, tabId)
  )
}

function findTerminalTab(
  tabsByWorktree: Record<string, readonly NativeChatSkillTab[]>,
  terminalTabId: string
): { worktreeId: string; tab: NativeChatSkillTab } | null {
  for (const [worktreeId, tabs] of Object.entries(tabsByWorktree)) {
    const tab = tabs.find((entry) => entry.id === terminalTabId)
    if (tab) {
      return { worktreeId, tab }
    }
  }
  return null
}
