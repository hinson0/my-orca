import { describe, expect, it } from 'vitest'
import type { ExecutionHostId } from '#shared/execution-host/execution-host'
import {
  resolveNativeChatSkillDiscoveryContext,
  type NativeChatSkillStateInputs
} from './native-chat-skill-discovery-context'

function baseState(
  overrides: Partial<NativeChatSkillStateInputs> = {}
): NativeChatSkillStateInputs {
  return {
    activeRepoId: null,
    activeWorkspaceExecutionHostId: null,
    activeWorktreeId: null,
    detectedWorktreesByRepo: {},
    floatingWorkspacePath: null,
    folderWorkspaces: [],
    projectGroups: [],
    projects: [],
    repos: [],
    restoredRuntimeHostIdByWorkspaceSessionKey: {},
    settings: null,
    structuredSessionLaunchDirectoryByTabId: {},
    tabsByWorktree: {},
    unifiedTabsByWorktree: {},
    worktreesByRepo: {},
    ...overrides
  }
}

type Repo = NativeChatSkillStateInputs['repos'][number]
type Worktree = NativeChatSkillStateInputs['worktreesByRepo'][string][number]

const repo = (overrides: Partial<Repo> = {}): Repo => ({
  id: 'repo-1',
  path: '/work/shop',
  displayName: 'shop',
  badgeColor: '#000',
  addedAt: 0,
  ...overrides
})

const worktree = (overrides: Partial<Worktree> = {}): Worktree => ({
  id: 'repo-1::/work/shop',
  repoId: 'repo-1',
  path: '/work/shop',
  head: '',
  branch: 'refs/heads/main',
  isBare: false,
  isMainWorktree: true,
  displayName: 'shop',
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
})

describe('resolveNativeChatSkillDiscoveryContext', () => {
  it("reads the picked host's copy of a repo that has no worktree", () => {
    const state = baseState({
      repos: [repo(), repo({ path: '/srv/shop', executionHostId: 'runtime:env-1' })]
    })
    const targetOn = (hostId: ExecutionHostId) => {
      const context = resolveNativeChatSkillDiscoveryContext(state, 'start-page:1', {
        executionHostId: hostId,
        repoId: 'repo-1'
      })
      if (!context || context.executionHostKind === 'ssh') {
        throw new Error('Expected a scannable launch host')
      }
      return [context.runtimeTarget, context.discoveryTarget]
    }

    expect(targetOn('local')).toEqual([{ kind: 'local' }, { cwd: '/work/shop' }])
    expect(targetOn('runtime:env-1')).toEqual([
      { kind: 'environment', environmentId: 'env-1' },
      { cwd: '/srv/shop' }
    ])
    // A host without the repo must not read another host's folder.
    expect(targetOn('runtime:env-2')).toEqual([
      { kind: 'environment', environmentId: 'env-2' },
      { sourceKinds: ['home', 'bundled', 'plugin'] }
    ])
  })

  it('disambiguates a twin worktree on StartPage when an explicit launch hostId is supplied', () => {
    const twinId = 'repo-1::/work/shop'
    const state = baseState({
      repos: [
        repo({ id: 'repo-1', path: '/work/shop', executionHostId: 'local' }),
        repo({ id: 'repo-1', path: '/work/shop', executionHostId: 'runtime:env-1' })
      ],
      worktreesByRepo: {
        'repo-1': [
          worktree({ id: twinId, path: '/work/shop', hostId: 'local' }),
          worktree({
            id: twinId,
            path: '/work/shop',
            hostId: 'runtime:env-1',
            runtimeOwnerEnvironmentId: 'env-1'
          })
        ]
      }
    })

    // Without an explicit host, ambiguous twins stay refused.
    expect(
      resolveNativeChatSkillDiscoveryContext(state, 'start-page:1', { worktreeId: twinId })
    ).toBeNull()

    // With StartPage's explicit host selection, the chosen copy resolves cleanly.
    const context = resolveNativeChatSkillDiscoveryContext(state, 'start-page:1', {
      worktreeId: twinId,
      executionHostId: 'runtime:env-1',
      repoId: 'repo-1'
    })
    expect(context).toEqual({
      key: JSON.stringify(['environment', 'env-1', 'runtime:env-1', null, twinId, '/work/shop']),
      cwd: '/work/shop',
      executionHostKind: 'runtime',
      runtimeTarget: { kind: 'environment', environmentId: 'env-1' },
      discoveryTarget: { cwd: '/work/shop', worktreeId: twinId }
    })
  })

  it("never scans a server's own disk for a project on the server's SSH target", () => {
    const nestedRepo = (connectionId: string) =>
      repo({ path: '/srv/shop', executionHostId: 'runtime:env-1', connectionId })
    const nestedWorktree = worktree({
      id: 'repo-1::/srv/shop',
      path: '/srv/shop',
      hostId: 'ssh:t',
      runtimeOwnerEnvironmentId: 'env-1'
    })
    const kindFor = (repos: Repo[], worktrees: Worktree[]) =>
      resolveNativeChatSkillDiscoveryContext(
        baseState({ repos, worktreesByRepo: { 'repo-1': worktrees } }),
        'start-page:1',
        { worktreeId: worktrees[0]?.id, executionHostId: 'runtime:env-1', repoId: 'repo-1' }
      )?.executionHostKind

    expect(kindFor([nestedRepo('t')], [nestedWorktree])).toBe('ssh')
    expect(kindFor([nestedRepo('t')], [])).toBe('ssh')
    expect(kindFor([nestedRepo('t'), nestedRepo('u')], [])).toBe('ssh')
  })

  it('restricts workspace-less Home discovery to host global skill roots', () => {
    const localHome = resolveNativeChatSkillDiscoveryContext(baseState(), 'quick-composer', {
      executionHostId: 'local'
    })
    expect(localHome).toMatchObject({
      cwd: '',
      executionHostKind: 'local',
      runtimeTarget: { kind: 'local' },
      discoveryTarget: { sourceKinds: ['home', 'bundled', 'plugin'] }
    })

    const remoteHome = resolveNativeChatSkillDiscoveryContext(baseState(), 'quick-composer', {
      executionHostId: 'runtime:env-1'
    })
    expect(remoteHome).toMatchObject({
      cwd: '',
      executionHostKind: 'runtime',
      runtimeTarget: { kind: 'environment', environmentId: 'env-1' },
      discoveryTarget: { sourceKinds: ['home', 'bundled', 'plugin'] }
    })
  })

  it('keeps unhydrated launch worktree identity for host resolution instead of falling back to global roots', () => {
    const context = resolveNativeChatSkillDiscoveryContext(baseState(), 'quick-composer', {
      worktreeId: 'repo-remote::/srv/repo-remote',
      executionHostId: 'runtime:env-1'
    })
    expect(context).toMatchObject({
      cwd: '',
      executionHostKind: 'runtime',
      runtimeTarget: { kind: 'environment', environmentId: 'env-1' },
      discoveryTarget: { worktreeId: 'repo-remote::/srv/repo-remote' }
    })
  })

  it('refuses ambiguous twin workspaces unless launchScope names an explicit execution host', () => {
    const twinWorktreeId = 'repo-twin::/work/twin'
    const twinState = baseState({
      repos: [
        {
          id: 'repo-twin',
          path: '/work/twin',
          displayName: 'twin',
          badgeColor: '#000',
          addedAt: 0,
          executionHostId: 'local'
        },
        {
          id: 'repo-twin',
          path: '/work/twin',
          displayName: 'twin',
          badgeColor: '#000',
          addedAt: 0,
          executionHostId: 'runtime:env-1'
        }
      ],
      worktreesByRepo: {
        'repo-twin': [
          {
            id: twinWorktreeId,
            repoId: 'repo-twin',
            path: '/work/twin',
            branch: 'main',
            head: 'a',
            isBare: false,
            isMainWorktree: true,
            displayName: 'main',
            comment: '',
            linkedIssue: null,
            linkedPR: null,
            linkedLinearIssue: null,
            isArchived: false,
            isUnread: false,
            isPinned: false,
            sortOrder: 0,
            lastActivityAt: 0,
            hostId: 'local'
          },
          {
            id: twinWorktreeId,
            repoId: 'repo-twin',
            path: '/work/twin',
            branch: 'main',
            head: 'a',
            isBare: false,
            isMainWorktree: true,
            displayName: 'main',
            comment: '',
            linkedIssue: null,
            linkedPR: null,
            linkedLinearIssue: null,
            isArchived: false,
            isUnread: false,
            isPinned: false,
            sortOrder: 0,
            lastActivityAt: 0,
            hostId: 'runtime:env-1'
          }
        ]
      }
    })

    expect(
      resolveNativeChatSkillDiscoveryContext(twinState, 'launch-prompt', {
        worktreeId: twinWorktreeId
      })
    ).toBeNull()

    expect(
      resolveNativeChatSkillDiscoveryContext(twinState, 'launch-prompt', {
        worktreeId: twinWorktreeId,
        executionHostId: 'local'
      })
    ).toMatchObject({
      executionHostKind: 'local',
      runtimeTarget: { kind: 'local' },
      discoveryTarget: { cwd: '/work/twin', worktreeId: twinWorktreeId }
    })
  })

  it('marks SSH launch targets without fabricating a local runtimeTarget', () => {
    const sshContext = resolveNativeChatSkillDiscoveryContext(baseState(), 'quick-composer', {
      worktreeId: 'ssh-repo::/home/dev/app',
      executionHostId: 'ssh:dev-box'
    })
    expect(sshContext).toEqual({
      key: JSON.stringify(['ssh', 'ssh:dev-box', 'ssh-repo::/home/dev/app', null]),
      cwd: '',
      executionHostKind: 'ssh'
    })
  })
})
