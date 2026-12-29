import { describe, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import {
  resolveNativeChatSkillDiscoveryContext,
  selectNativeChatSkillStateInputs,
  type NativeChatSkillStateInputs
} from './native-chat-skill-discovery-context'

function makeState(
  overrides: Partial<NativeChatSkillStateInputs> = {}
): NativeChatSkillStateInputs {
  return {
    ...selectNativeChatSkillStateInputs(useAppStore.getState()),
    ...overrides
  }
}

describe('resolveNativeChatSkillDiscoveryContext', () => {
  it('restricts workspace-less Home discovery to host global skill roots', () => {
    const localHome = resolveNativeChatSkillDiscoveryContext(makeState(), 'quick-composer', {
      executionHostId: 'local'
    })
    expect(localHome).toMatchObject({
      cwd: '',
      executionHostKind: 'local',
      runtimeTarget: { kind: 'local' },
      discoveryTarget: { sourceKinds: ['home', 'bundled', 'plugin'] }
    })

    const remoteHome = resolveNativeChatSkillDiscoveryContext(makeState(), 'quick-composer', {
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
    const context = resolveNativeChatSkillDiscoveryContext(makeState(), 'quick-composer', {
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
    const twinState = makeState({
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
    const sshContext = resolveNativeChatSkillDiscoveryContext(makeState(), 'quick-composer', {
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
