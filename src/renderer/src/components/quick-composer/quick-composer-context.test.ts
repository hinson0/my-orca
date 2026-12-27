import { describe, expect, it } from 'vitest'
import { isTopLevelView } from '../../../../shared/ui-chrome/top-level-view'
import { TopLevelViewSchema } from '../../../../shared/rpc-contract/client-ui/client-ui-params'
import { sanitizeHydratedActiveView } from '@/store/slices/ui/ui-slice-hydration-sanitizers'
import { appendHistoryEntry, isViewEntry } from '@/store/slices/ui/workspace-navigation-history'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  isQuickComposerDraftNonEmpty,
  resolveQuickComposerDefaultTarget,
  resolveQuickComposerDiscoveryScope,
  resolveQuickComposerHostForHome,
  toggleQuickComposerHomeTarget,
  type QuickComposerContextSnapshot
} from './quick-composer-context'

function makeRepo(overrides: Partial<Repo> & Pick<Repo, 'id' | 'path' | 'displayName'>): Repo {
  return {
    badgeColor: '#000',
    addedAt: 0,
    ...overrides
  }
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
  overrides: Partial<QuickComposerContextSnapshot> = {}
): QuickComposerContextSnapshot {
  return {
    activeWorktreeId: null,
    activeWorkspaceKey: null,
    activeWorkspaceExecutionHostId: 'local',
    repos: [
      makeRepo({
        id: 'repo-a',
        path: '/tmp/repo-a',
        displayName: 'repo-a',
        worktreeBaseRef: 'main'
      }),
      makeRepo({
        id: 'repo-a',
        path: '/home/dev/repo-a',
        displayName: 'repo-a',
        connectionId: 'dev-box',
        executionHostId: 'ssh:dev-box'
      }),
      makeRepo({ id: 'repo-folder', path: '/tmp/notes', displayName: 'Notes', kind: 'folder' })
    ],
    projectGroups: [
      makeGroup({ id: 'group-docs', name: 'Docs', parentPath: '/tmp/docs', createdFrom: 'manual' }),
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
          id: 'wt-a',
          repoId: 'repo-a',
          path: '/tmp/repo-a/main',
          branch: 'refs/heads/main',
          hostId: 'local'
        }),
        makeWorktree({
          id: 'wt-a-shared',
          repoId: 'repo-a',
          path: '/tmp/repo-a/shared',
          branch: 'refs/heads/shared',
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

describe('quick-composer-context', () => {
  it('defaults to the active git repo and its base branch as new worktree', () => {
    const target = resolveQuickComposerDefaultTarget(
      makeSnapshot({
        activeWorktreeId: 'wt-a',
        activeWorkspaceKey: 'wt-a',
        activeWorkspaceExecutionHostId: 'local'
      })
    )
    expect(target).toEqual({
      kind: 'git',
      hostId: 'local',
      repoId: 'repo-a',
      mode: 'new',
      baseBranch: 'main'
    })
  })

  it('prefers exact (worktreeId, hostId) match across repos', () => {
    const target = resolveQuickComposerDefaultTarget(
      makeSnapshot({
        activeWorktreeId: 'wt-a-shared',
        activeWorkspaceKey: 'wt-a-shared',
        activeWorkspaceExecutionHostId: 'ssh:dev-box'
      })
    )
    expect(target).toEqual({
      kind: 'git',
      hostId: 'ssh:dev-box',
      repoId: 'repo-a',
      mode: 'new'
    })
  })

  it('distinguishes folder-group from folder-repo', () => {
    expect(
      resolveQuickComposerDefaultTarget(
        makeSnapshot({ activeWorktreeId: 'folder:fw-docs', activeWorkspaceKey: 'folder:fw-docs' })
      )
    ).toEqual({
      kind: 'folder-group',
      hostId: 'local',
      projectGroupId: 'group-docs',
      mode: 'new'
    })

    expect(
      resolveQuickComposerDefaultTarget(
        makeSnapshot({ activeWorktreeId: 'wt-folder', activeWorkspaceKey: 'wt-folder' })
      )
    ).toEqual({
      kind: 'folder-repo',
      hostId: 'local',
      repoId: 'repo-folder',
      worktreeId: 'wt-folder'
    })
  })

  it('defaults to Home for thread-home, bot-home, and empty workspace contexts', () => {
    expect(
      resolveQuickComposerDefaultTarget(
        makeSnapshot({ activeWorktreeId: 'folder:fw-home', activeWorkspaceKey: 'folder:fw-home' })
      )
    ).toEqual({ kind: 'home', hostId: 'local' })

    expect(
      resolveQuickComposerDefaultTarget(
        makeSnapshot({ activeWorktreeId: 'folder:fw-bot', activeWorkspaceKey: 'folder:fw-bot' })
      )
    ).toEqual({ kind: 'home', hostId: 'local' })

    expect(resolveQuickComposerDefaultTarget(makeSnapshot())).toEqual({
      kind: 'home',
      hostId: 'local'
    })
  })

  it('falls back SSH hosts to local for Home', () => {
    expect(resolveQuickComposerHostForHome('ssh:dev-box')).toEqual({
      hostId: 'local',
      fellBackToLocal: true
    })
    expect(resolveQuickComposerHostForHome('runtime:env-1')).toEqual({
      hostId: 'runtime:env-1',
      fellBackToLocal: false
    })
    expect(resolveQuickComposerHostForHome('local')).toEqual({
      hostId: 'local',
      fellBackToLocal: false
    })
  })

  it('detects non-empty drafts across text, images, pasted files, and staged files', () => {
    expect(isQuickComposerDraftNonEmpty({ text: '   ', images: [] }, false)).toBe(false)
    expect(isQuickComposerDraftNonEmpty({ text: 'hi', images: [] }, false)).toBe(true)
    expect(
      isQuickComposerDraftNonEmpty({ text: '', images: [{ id: '1', path: '/a.png' }] }, false)
    ).toBe(true)
    expect(
      isQuickComposerDraftNonEmpty(
        { text: '', images: [], pastedTextFiles: { 'a.txt': 'x' } },
        false
      )
    ).toBe(true)
    expect(isQuickComposerDraftNonEmpty({ text: '', images: [] }, true)).toBe(true)
  })

  it('keeps quick-composer transient across persistence, RPC, and navigation history', () => {
    expect(isTopLevelView('quick-composer')).toBe(true)
    expect(sanitizeHydratedActiveView('quick-composer')).toBe('terminal')
    expect(TopLevelViewSchema.parse('quick-composer')).toBe('terminal')
    expect(isViewEntry('quick-composer')).toBe(true)

    const initial = { worktreeNavHistory: ['wt-a'], worktreeNavHistoryIndex: 0 }
    const next = appendHistoryEntry(initial, 'quick-composer')
    expect(next.worktreeNavHistory).toEqual(['wt-a', 'quick-composer'])
    expect(next.worktreeNavHistoryIndex).toBe(1)
  })

  it('toggles between project targets and Home with host fallback and idempotent Home', () => {
    const opts = { model: 'o3' }
    const localGit = {
      kind: 'git' as const,
      hostId: 'local' as const,
      repoId: 'repo-a',
      mode: 'new' as const,
      baseBranch: 'main'
    }
    const toLocalHome = toggleQuickComposerHomeTarget({
      target: localGit,
      lastProjectTarget: null,
      sessionOptions: opts
    })
    expect(toLocalHome).toEqual({
      target: { kind: 'home', hostId: 'local' },
      lastProjectTarget: localGit,
      sessionOptions: opts,
      notice: null
    })
    expect(toggleQuickComposerHomeTarget(toLocalHome)).toEqual({
      target: localGit,
      lastProjectTarget: null,
      sessionOptions: opts,
      notice: null
    })

    const sshGit = {
      kind: 'git' as const,
      hostId: 'ssh:dev-box' as const,
      repoId: 'repo-a',
      mode: 'new' as const
    }
    const toFallbackHome = toggleQuickComposerHomeTarget({
      target: sshGit,
      lastProjectTarget: null,
      sessionOptions: opts
    })
    expect(toFallbackHome).toEqual({
      target: { kind: 'home', hostId: 'local' },
      lastProjectTarget: sshGit,
      sessionOptions: {},
      notice: 'home-host-fallback'
    })
    expect(toggleQuickComposerHomeTarget(toFallbackHome)).toEqual({
      target: sshGit,
      lastProjectTarget: null,
      sessionOptions: {},
      notice: null
    })

    const runtimeFolder = {
      kind: 'folder-group' as const,
      hostId: 'runtime:env-1' as const,
      projectGroupId: 'group-docs',
      mode: 'new' as const
    }
    expect(
      toggleQuickComposerHomeTarget({
        target: runtimeFolder,
        lastProjectTarget: null,
        sessionOptions: opts
      })
    ).toEqual({
      target: { kind: 'home', hostId: 'runtime:env-1' },
      lastProjectTarget: runtimeFolder,
      sessionOptions: opts,
      notice: null
    })

    expect(
      toggleQuickComposerHomeTarget({
        target: { kind: 'home', hostId: 'local' },
        lastProjectTarget: null,
        sessionOptions: opts
      })
    ).toEqual({
      target: { kind: 'home', hostId: 'local' },
      lastProjectTarget: null,
      sessionOptions: opts,
      notice: null
    })
  })

  it('resolves discovery scope across Home, multi-host repos, and bare checkouts', () => {
    const snap = makeSnapshot({
      repoWorktrees: {
        'repo-a': [
          makeWorktree({
            id: 'repo-a::/tmp/repo-a',
            repoId: 'repo-a',
            path: '/tmp/repo-a',
            branch: '',
            isBare: true,
            hostId: 'local'
          }),
          makeWorktree({
            id: 'wt-local-feature',
            repoId: 'repo-a',
            path: '/tmp/repo-a-feature',
            branch: 'refs/heads/feat',
            hostId: 'local'
          }),
          makeWorktree({
            id: 'wt-ssh-main',
            repoId: 'repo-a',
            path: '/home/dev/repo-a',
            branch: 'refs/heads/main',
            hostId: 'ssh:dev-box'
          })
        ]
      }
    })
    expect(
      resolveQuickComposerDiscoveryScope(
        { kind: 'home', hostId: 'local' },
        snap.repos,
        snap.repoWorktrees
      )
    ).toEqual({ executionHostId: 'local' })
    expect(
      resolveQuickComposerDiscoveryScope(
        { kind: 'folder-group', hostId: 'local', projectGroupId: 'group-docs', mode: 'new' },
        snap.repos,
        snap.repoWorktrees
      )
    ).toEqual({ executionHostId: 'local' })
    expect(
      resolveQuickComposerDiscoveryScope(
        { kind: 'git', hostId: 'local', repoId: 'repo-a', mode: 'new' },
        snap.repos,
        snap.repoWorktrees
      )
    ).toEqual({ executionHostId: 'local', worktreeId: 'wt-local-feature' })
    expect(
      resolveQuickComposerDiscoveryScope(
        { kind: 'git', hostId: 'ssh:dev-box', repoId: 'repo-a', mode: 'new' },
        snap.repos,
        snap.repoWorktrees
      )
    ).toEqual({ executionHostId: 'ssh:dev-box', worktreeId: 'wt-ssh-main' })
  })
})
