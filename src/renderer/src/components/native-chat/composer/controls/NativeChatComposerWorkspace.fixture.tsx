import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../../shared/workspace/identity/floating-workspace-id'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { NativeChatComposerWorkspace } from './NativeChatComposerWorkspace'
import { nativeChatAppearanceStyle } from '../../appearance/native-chat-appearance-style'
import { useAppStore } from '@/store'

function workspaceFixture({
  branch = 'master',
  width = 640,
  hostId = 'local',
  folder = false,
  floating = false,
  checkout = 'orca',
  directoryName = 'orca',
  isMainWorktree = true,
  openBranchPicker = false,
  machineName = '',
  fontSize,
  newWorktreeToggle
}: {
  branch?: string
  width?: number
  hostId?: 'local' | `runtime:${string}` | `ssh:${string}`
  folder?: boolean
  floating?: boolean
  checkout?: string
  directoryName?: string
  isMainWorktree?: boolean
  openBranchPicker?: boolean
  machineName?: string
  fontSize?: number
  newWorktreeToggle?: { armed: boolean; onToggle: () => void }
} = {}) {
  const repo: Repo = {
    id: 'composer-preview',
    path: directoryName ? `/preview/${directoryName}` : '',
    displayName: 'orca',
    badgeColor: '',
    addedAt: 1,
    kind: folder ? 'folder' : 'git',
    executionHostId: hostId
  }
  const workspace: Worktree = {
    id: `${repo.id}::${repo.path}`,
    repoId: repo.id,
    hostId,
    instanceId: 'composer-preview-instance',
    path: repo.path,
    displayName: checkout,
    branch: folder ? '' : branch,
    head: folder ? '' : 'a1b2c3d4e5f6',
    isBare: false,
    isMainWorktree,
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 1
  }
  const worktreeId = floating ? FLOATING_TERMINAL_WORKTREE_ID : workspace.id
  return defineFixture({
    width,
    store: {
      floatingWorkspacePath: floating ? '/preview/unpinned' : null,
      repos: [repo],
      worktreesByRepo: { [repo.id]: [workspace] },
      unifiedTabsByWorktree: {
        [worktreeId]: [
          {
            id: 'composer-preview-tab',
            entityId: 'composer-preview-session',
            contentType: 'agent-session',
            agentSessionAgent: 'codex',
            worktreeId,
            groupId: 'preview',
            executionHostId: hostId,
            label: 'Chat',
            customLabel: null,
            color: null,
            sortOrder: 0,
            createdAt: 1
          }
        ]
      }
    },
    setup: () => {
      useAppStore.setState((state) => ({
        settings: { ...getDefaultSettings('/home/fixture'), ...state.settings, machineName }
      }))
    },
    render: () => (
      <div
        className="native-chat-appearance bg-background py-3"
        style={
          fontSize ? nativeChatAppearanceStyle({ nativeChatAppearance: { fontSize } }) : undefined
        }
      >
        <NativeChatComposerWorkspace
          terminalTabId="composer-preview-tab"
          newWorktreeToggle={newWorktreeToggle}
        />
      </div>
    ),
    interact: async (frame) => {
      if (machineName) {
        const machine = frame.querySelector<HTMLElement>(`[title="${machineName}"]`)
        if (!machine || machine.getBoundingClientRect().width === 0) {
          throw new Error('The large-text case must include the visible machine context')
        }
      }
      const name = Array.from(frame.querySelectorAll('span')).find(
        (span) => span.childElementCount === 0 && span.textContent === (directoryName || checkout)
      )
      const directory = name?.parentElement
      if (!name || !directory || directory.textContent !== name.textContent) {
        throw new Error('The workspace must show only the directory name or its pending label')
      }
      if (hostId === 'local' && directoryName) {
        const action = directory.getAttribute('aria-label')
        if (
          !(directory instanceof HTMLButtonElement) ||
          !action?.startsWith(`Open ${directoryName} in `)
        ) {
          throw new Error('A local directory must open in the system file manager')
        }
      } else if (
        !(directory instanceof HTMLSpanElement) ||
        directory.tabIndex >= 0 ||
        directory.closest('button')
      ) {
        throw new Error('Remote and pending directories must be non-focusable text')
      }
      if (folder || floating) {
        const row = directory.closest<HTMLElement>('[class~="@container"]')
        if (
          !row ||
          directory.getBoundingClientRect().right > row.getBoundingClientRect().right + 1
        ) {
          throw new Error('The folder chip must fit inside the composer footer')
        }
        if (directoryName.length > 40 && name.scrollWidth <= name.clientWidth) {
          throw new Error('A long folder name must truncate in a narrow composer')
        }
        return
      }
      const button =
        frame.querySelector<HTMLButtonElement>('[aria-label^="Switch branch:"]') ??
        Array.from(frame.querySelectorAll<HTMLButtonElement>('button'))
          .toReversed()
          .find((candidate) => candidate.getAttribute('aria-pressed') === null)
      if (!button) {
        throw new Error('The workspace identity control must be present')
      }
      if (newWorktreeToggle) {
        const toggle = frame.querySelector<HTMLButtonElement>('button[aria-label="New worktree"]')
        const row = toggle?.closest<HTMLElement>('[class~="@container"]')
        if (!toggle || !row) {
          throw new Error('The New worktree toggle must be rendered beside the branch picker')
        }
        if (toggle.getAttribute('aria-pressed') !== String(newWorktreeToggle.armed)) {
          throw new Error('The New worktree toggle aria-pressed must reflect its armed state')
        }
        if (button && button.getBoundingClientRect().right > toggle.getBoundingClientRect().left) {
          throw new Error('The New worktree toggle must sit to the right of the branch picker')
        }
        if (toggle.getBoundingClientRect().right > row.getBoundingClientRect().right + 1) {
          throw new Error('The New worktree toggle must fit inside the composer footer')
        }
      }
      if (button) {
        const expectedAction = !branch
          ? 'Copy Commit a1b2c3d (not a branch)'
          : hostId.startsWith('ssh:')
            ? `Copy ${branch}`
            : `Switch branch: ${branch}`
        if (button.getAttribute('aria-label') !== expectedAction) {
          throw new Error('The identity control must retain its switch or copy action')
        }
        const label = button.querySelector('span')
        const icon = button.querySelector('svg')
        const row = button.closest<HTMLElement>('[class~="@container"]')
        if (
          !label ||
          !row ||
          button.getBoundingClientRect().right > row.getBoundingClientRect().right + 1
        ) {
          throw new Error('The branch control must fit inside the composer footer')
        }
        if (
          (branch === 'master' || !branch) &&
          button.getBoundingClientRect().right - label.getBoundingClientRect().right > 16
        ) {
          throw new Error('The branch hover target must end beside its short label')
        }
        if (width === 260 && label.scrollWidth <= label.clientWidth) {
          throw new Error('A long branch name must truncate in a narrow composer')
        }
        if (
          !icon ||
          icon.getBoundingClientRect().width === 0 ||
          icon.getBoundingClientRect().left < button.getBoundingClientRect().left ||
          icon.getBoundingClientRect().right > button.getBoundingClientRect().right
        ) {
          throw new Error('The branch control must have room for its icon')
        }
        if (
          directory.getBoundingClientRect().width > 0 &&
          name.getBoundingClientRect().right > button.getBoundingClientRect().left
        ) {
          throw new Error('The checkout label must not overlap the branch control')
        }
        // Freeze the primitive's hover colours for a deterministic hover preview.
        button.style.backgroundColor = frame.closest('.dark')
          ? 'color-mix(in srgb, var(--accent) 50%, transparent)'
          : 'var(--accent)'
        button.style.color = 'var(--accent-foreground)'
        if (openBranchPicker) {
          button.click()
          let copyBranchButton: HTMLButtonElement | null = null
          for (let attempt = 0; attempt < 20; attempt += 1) {
            copyBranchButton = document.querySelector<HTMLButtonElement>(
              'button[aria-label="Copy branch name"]'
            )
            if (copyBranchButton) {
              break
            }
            await new Promise((resolve) => setTimeout(resolve, 25))
          }
          if (!copyBranchButton) {
            throw new Error(
              'The branch picker must still offer Copy branch name when localBranches has not loaded'
            )
          }
        }
      }
    }
  })
}

export const shortBranch = workspaceFixture()
export const renamedWorktree = workspaceFixture({
  branch: 'chore/diagnose-bug',
  checkout: 'Chore diagnose bug',
  directoryName: 'merrow',
  isMainWorktree: false
})
export const awaitingFloatingDirectory = workspaceFixture({
  floating: true,
  checkout: 'Floating workspace',
  directoryName: ''
})
export const pendingFolder = workspaceFixture({
  folder: true,
  checkout: 'Pending workspace',
  directoryName: ''
})
export const branchNamedWorktree = workspaceFixture({
  branch: 'worktree-branch-name',
  checkout: 'worktree-branch-name',
  isMainWorktree: false
})
export const branchNamedMainCheckout = workspaceFixture({
  branch: 'main',
  checkout: 'main',
  isMainWorktree: true
})
export const branchNamedWorktreePicker = workspaceFixture({
  branch: 'worktree-branch-name',
  checkout: 'worktree-branch-name',
  isMainWorktree: false,
  openBranchPicker: true
})
export const longBranch = workspaceFixture({
  branch: 'feature/keep-the-composer-branch-button-within-a-narrow-pane'
})
export const narrowBranch = workspaceFixture({
  branch: 'feature/keep-the-composer-branch-button-within-a-narrow-pane',
  width: 260
})
export const constrainedLongBranch = workspaceFixture({
  branch:
    'feature/keep-the-composer-branch-button-within-a-narrow-pane-and-preserve-the-workspace-label',
  width: 440
})
export const largeTextContext = workspaceFixture({
  width: 584,
  fontSize: 20,
  directoryName: 'workspace-with-a-long-checkout-name',
  machineName: 'Brennans-development-machine-with-a-long-name'
})
export const longCheckout = workspaceFixture({
  directoryName: 'feature-keep-the-composer-branch-button-within-a-narrow-pane'
})
export const largeTextLongBranch = workspaceFixture({
  width: 584,
  fontSize: 20,
  branch: 'feature/keep-the-composer-branch-button-within-a-narrow-pane',
  directoryName: 'workspace-with-a-long-checkout-name',
  machineName: 'Brennans-development-machine-with-a-long-name'
})
export const remoteBranch = workspaceFixture({ hostId: 'runtime:preview-server' })
export const sshBranch = workspaceFixture({ hostId: 'ssh:preview-server' })
export const detachedCommit = workspaceFixture({ branch: '' })
export const folderWorkspace = workspaceFixture({
  folder: true,
  directoryName: 'notes',
  width: 320
})
export const narrowLongFolder = workspaceFixture({
  folder: true,
  width: 260,
  directoryName: 'quarterly-planning-notes-and-research-for-the-design-team'
})
export const quickNewChatArmed = workspaceFixture({
  branch: 'main',
  checkout: 'orca',
  directoryName: 'orca',
  machineName: 'Fixture Mac',
  isMainWorktree: true,
  newWorktreeToggle: { armed: true, onToggle: () => {} }
})
export const quickNewChatDisarmed = workspaceFixture({
  branch: 'main',
  checkout: 'orca',
  directoryName: 'orca',
  machineName: 'Fixture Mac',
  isMainWorktree: true,
  newWorktreeToggle: { armed: false, onToggle: () => {} }
})
