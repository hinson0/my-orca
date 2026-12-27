import { describe, expect, it } from 'vitest'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  resolveNextQuickNewChatToggleTarget,
  resolveQuickNewChatTarget,
  type QuickNewChatContextSnapshot
} from './quick-new-chat-target'

function makeRepo(overrides: Partial<Repo> & Pick<Repo, 'id' | 'path' | 'displayName'>): Repo {
  return { badgeColor: '#000', addedAt: 0, ...overrides }
}

function makeWorktree(
  overrides: Partial<Worktree> & Pick<Worktree, 'id' | 'repoId' | 'path' | 'branch'>
): Worktree {
  return {
    head: 'abc',
    isBare: false,
    isMainWorktree: false,
    displayName: overrides.branch,
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 0,
    ...overrides
  }
}

function makeGroup(
  overrides: Partial<ProjectGroup> & Pick<ProjectGroup, 'id' | 'name' | 'parentPath'>
): ProjectGroup {
  return {
    parentGroupId: null,
    createdFrom: 'manual',
    tabOrder: 0,
    isCollapsed: false,
    color: null,
    createdAt: 0,
    updatedAt: 0,
    ...overrides
  }
}

function makeFolder(
  overrides: Partial<FolderWorkspace> &
    Pick<FolderWorkspace, 'id' | 'projectGroupId' | 'name' | 'folderPath'>
): FolderWorkspace {
  return {
    isArchived: false,
    comment: '',
    linkedTask: null,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 0,
    createdAt: 0,
    updatedAt: 0,
    ...overrides
  }
}

function makeSnapshot(
  overrides: Partial<QuickNewChatContextSnapshot> = {}
): QuickNewChatContextSnapshot {
  return {
    activeWorktreeId: null,
    activeWorkspaceKey: null,
    activeWorkspaceExecutionHostId: 'local',
    repos: [
      makeRepo({
        id: 'repo-a',
        path: '/tmp/repo-a',
        displayName: 'repo-a',
        executionHostId: 'local'
      }),
      makeRepo({
        id: 'repo-a',
        path: '/home/dev/repo-a',
        displayName: 'repo-a',
        connectionId: 'dev-box',
        executionHostId: 'ssh:dev-box'
      }),
      makeRepo({
        id: 'repo-bare',
        path: '/tmp/repo-bare',
        displayName: 'repo-bare',
        executionHostId: 'local'
      }),
      makeRepo({
        id: 'repo-folder',
        path: '/tmp/notes',
        displayName: 'Notes',
        kind: 'folder',
        executionHostId: 'local'
      })
    ],
    projectGroups: [
      makeGroup({ id: 'group-docs', name: 'Docs', parentPath: '/tmp/docs' }),
      makeGroup({
        id: 'thread-home-local',
        name: 'Home',
        parentPath: '/tmp/home',
        createdFrom: 'thread-home'
      })
    ],
    folders: [
      makeFolder({
        id: 'fw-docs',
        projectGroupId: 'group-docs',
        name: 'weekly',
        folderPath: '/tmp/docs/weekly'
      }),
      makeFolder({
        id: 'fw-home',
        projectGroupId: 'thread-home-local',
        name: 'home',
        folderPath: '/tmp/home'
      }),
      makeFolder({
        id: 'fw-bot',
        projectGroupId: 'group-docs',
        name: 'bot-home',
        folderPath: '/tmp/bot'
      })
    ],
    repoWorktrees: {
      'repo-a': [
        makeWorktree({
          id: 'wt-a-main',
          repoId: 'repo-a',
          path: '/tmp/repo-a',
          branch: 'refs/heads/main',
          isMainWorktree: true,
          hostId: 'local'
        }),
        makeWorktree({
          id: 'wt-a-child',
          repoId: 'repo-a',
          path: '/tmp/repo-a-wt',
          branch: 'refs/heads/feat/x',
          hostId: 'local'
        }),
        makeWorktree({
          id: 'wt-a-shared',
          repoId: 'repo-a',
          path: '/home/dev/repo-a',
          branch: 'refs/heads/feat/x',
          hostId: 'ssh:dev-box'
        })
      ],
      'repo-bare': [
        makeWorktree({
          id: 'repo-bare::/tmp/repo-bare',
          repoId: 'repo-bare',
          path: '/tmp/repo-bare',
          branch: '',
          isBare: true,
          isMainWorktree: true,
          hostId: 'local'
        }),
        makeWorktree({
          id: 'wt-bare-child',
          repoId: 'repo-bare',
          path: '/tmp/repo-bare-main',
          branch: 'refs/heads/main',
          hostId: 'local'
        })
      ],
      'repo-folder': [
        makeWorktree({
          id: 'wt-folder',
          repoId: 'repo-folder',
          path: '/tmp/notes',
          branch: '',
          hostId: 'local'
        })
      ]
    },
    bots: [{ folderWorkspaceId: 'fw-bot', hostId: 'local' }],
    botGroupFolderIds: new Set<string>(),
    ...overrides
  }
}

describe('quick-new-chat-target', () => {
  it('resolves child git worktrees to the same-host primary non-bare worktree', () => {
    expect(
      resolveQuickNewChatTarget(
        makeSnapshot({
          activeWorktreeId: 'wt-a-child',
          activeWorkspaceKey: 'wt-a-child',
          activeWorkspaceExecutionHostId: 'local'
        })
      )
    ).toEqual({
      kind: 'git-project',
      repoId: 'repo-a',
      hostId: 'local',
      worktreeId: 'wt-a-main'
    })

    expect(
      resolveQuickNewChatTarget(
        makeSnapshot({
          activeWorktreeId: 'wt-bare-child',
          activeWorkspaceKey: 'wt-bare-child',
          activeWorkspaceExecutionHostId: 'local'
        })
      )
    ).toEqual({
      kind: 'git-project',
      repoId: 'repo-bare',
      hostId: 'local',
      worktreeId: 'wt-bare-child'
    })
  })

  it('routes folder projects directly and falls back SSH, Home, and bot homes to Home', () => {
    expect(
      resolveQuickNewChatTarget(
        makeSnapshot({ activeWorktreeId: 'wt-folder', activeWorkspaceKey: 'wt-folder' })
      )
    ).toEqual({ kind: 'folder-project', hostId: 'local', worktreeId: 'wt-folder' })

    expect(
      resolveQuickNewChatTarget(
        makeSnapshot({ activeWorktreeId: 'folder:fw-docs', activeWorkspaceKey: 'folder:fw-docs' })
      )
    ).toEqual({ kind: 'folder-project', hostId: 'local', worktreeId: 'folder:fw-docs' })

    expect(
      resolveQuickNewChatTarget(
        makeSnapshot({
          activeWorktreeId: 'wt-a-shared',
          activeWorkspaceKey: 'wt-a-shared',
          activeWorkspaceExecutionHostId: 'ssh:dev-box'
        })
      )
    ).toEqual({ kind: 'home', hostId: 'local' })

    expect(
      resolveQuickNewChatTarget(
        makeSnapshot({ activeWorktreeId: 'folder:fw-home', activeWorkspaceKey: 'folder:fw-home' })
      )
    ).toEqual({ kind: 'home', hostId: 'local' })

    expect(
      resolveQuickNewChatTarget(
        makeSnapshot({ activeWorktreeId: 'folder:fw-bot', activeWorkspaceKey: 'folder:fw-bot' })
      )
    ).toEqual({ kind: 'home', hostId: 'local' })
  })

  it('toggles between project and Home and stays on Home when no project was remembered', () => {
    const project = {
      kind: 'git-project' as const,
      repoId: 'repo-a',
      hostId: 'local' as const,
      worktreeId: 'wt-a-main'
    }
    const toHome = resolveNextQuickNewChatToggleTarget(project, null)
    expect(toHome).toEqual({
      target: { kind: 'home', hostId: 'local' },
      lastProjectTarget: project
    })
    expect(resolveNextQuickNewChatToggleTarget(toHome.target, toHome.lastProjectTarget)).toEqual({
      target: project,
      lastProjectTarget: null
    })
    expect(resolveNextQuickNewChatToggleTarget({ kind: 'home', hostId: 'local' }, null)).toEqual({
      target: { kind: 'home', hostId: 'local' },
      lastProjectTarget: null
    })
  })

  it('keeps explicit hostId strictly isolated and handles runtime hosts and fallbacks', () => {
    const runtimeSnapshot = makeSnapshot({
      repos: [
        makeRepo({
          id: 'repo-rt',
          path: '/srv/repo-rt',
          displayName: 'repo-rt',
          executionHostId: 'runtime:env-1'
        }),
        makeRepo({
          id: 'repo-main-id',
          path: '/tmp/repo-main-id',
          displayName: 'repo-main-id',
          executionHostId: 'local'
        }),
        makeRepo({
          id: 'repo-archived',
          path: '/tmp/repo-archived',
          displayName: 'repo-archived',
          executionHostId: 'local'
        })
      ],
      folders: [
        makeFolder({
          id: 'fw-rt-docs',
          projectGroupId: 'group-docs',
          name: 'rt-docs',
          folderPath: '/srv/docs'
        }),
        makeFolder({
          id: 'fw-rt-home',
          projectGroupId: 'thread-home-local',
          name: 'rt-home',
          folderPath: '/srv/home',
          executionHostId: 'runtime:env-1'
        })
      ],
      repoWorktrees: {
        'repo-rt': [
          makeWorktree({
            id: 'twin-wt',
            repoId: 'repo-rt',
            path: '/srv/repo-rt',
            branch: 'refs/heads/main',
            isMainWorktree: true,
            hostId: 'runtime:env-1'
          }),
          makeWorktree({
            id: 'twin-wt',
            repoId: 'repo-rt',
            path: '/home/dev/repo-rt',
            branch: 'refs/heads/main',
            isMainWorktree: true,
            hostId: 'ssh:dev-box'
          })
        ],
        'repo-main-id': [
          makeWorktree({
            id: 'wt-other',
            repoId: 'repo-main-id',
            path: '/tmp/repo-main-id-other',
            branch: 'refs/heads/feat',
            hostId: 'local'
          }),
          makeWorktree({
            id: 'repo-main-id::/tmp/repo-main-id',
            repoId: 'repo-main-id',
            path: '/tmp/repo-main-id',
            branch: 'refs/heads/main',
            hostId: 'local'
          })
        ],
        'repo-archived': [
          makeWorktree({
            id: 'wt-archived',
            repoId: 'repo-archived',
            path: '/tmp/repo-archived',
            branch: 'refs/heads/main',
            isArchived: true,
            hostId: 'local'
          })
        ]
      }
    })

    // Empty active workspace falls back to Home.
    expect(
      resolveQuickNewChatTarget({
        ...runtimeSnapshot,
        activeWorktreeId: null,
        activeWorkspaceKey: null,
        activeWorkspaceExecutionHostId: 'local'
      })
    ).toEqual({ kind: 'home', hostId: 'local' })

    // Twin worktreeId matches the requested runtime host exactly.
    expect(
      resolveQuickNewChatTarget({
        ...runtimeSnapshot,
        activeWorktreeId: 'twin-wt',
        activeWorkspaceKey: 'twin-wt',
        activeWorkspaceExecutionHostId: 'runtime:env-1'
      })
    ).toEqual({
      kind: 'git-project',
      repoId: 'repo-rt',
      hostId: 'runtime:env-1',
      worktreeId: 'twin-wt'
    })

    // Explicit hostId with no matching worktree never falls back across hosts.
    expect(
      resolveQuickNewChatTarget({
        ...runtimeSnapshot,
        activeWorktreeId: 'twin-wt',
        activeWorkspaceKey: 'twin-wt',
        activeWorkspaceExecutionHostId: 'local'
      })
    ).toEqual({ kind: 'home', hostId: 'local' })

    // Runtime folder with unset executionHostId inherits activeWorkspaceExecutionHostId.
    expect(
      resolveQuickNewChatTarget({
        ...runtimeSnapshot,
        activeWorktreeId: 'folder:fw-rt-docs',
        activeWorkspaceKey: 'folder:fw-rt-docs',
        activeWorkspaceExecutionHostId: 'runtime:env-1'
      })
    ).toEqual({ kind: 'folder-project', hostId: 'runtime:env-1', worktreeId: 'folder:fw-rt-docs' })

    // Runtime Home folder stays on its runtime host.
    expect(
      resolveQuickNewChatTarget({
        ...runtimeSnapshot,
        activeWorktreeId: 'folder:fw-rt-home',
        activeWorkspaceKey: 'folder:fw-rt-home',
        activeWorkspaceExecutionHostId: 'local'
      })
    ).toEqual({ kind: 'home', hostId: 'runtime:env-1' })

    // getRepoMainWorktreeId fallback selects main checkout when isMainWorktree is false.
    expect(
      resolveQuickNewChatTarget({
        ...runtimeSnapshot,
        activeWorktreeId: 'wt-other',
        activeWorkspaceKey: 'wt-other',
        activeWorkspaceExecutionHostId: 'local'
      })
    ).toEqual({
      kind: 'git-project',
      repoId: 'repo-main-id',
      hostId: 'local',
      worktreeId: 'repo-main-id::/tmp/repo-main-id'
    })

    // Ineligible (archived) active worktree falls back to Home.
    expect(
      resolveQuickNewChatTarget({
        ...runtimeSnapshot,
        activeWorktreeId: 'wt-archived',
        activeWorkspaceKey: 'wt-archived',
        activeWorkspaceExecutionHostId: 'local'
      })
    ).toEqual({ kind: 'home', hostId: 'local' })
  })
})
