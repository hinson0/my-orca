import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createFolderWorkspace: vi.fn(),
  launchAgentInNewTabWithOutcome: vi.fn(),
  activateAndRevealWorkspaceWithOutcome: vi.fn(() => ({ status: 'activated' as const })),
  reportAgentWorkspaceActivation: vi.fn(() => true)
}))

vi.mock('@/store/actions', () => ({
  appStoreActions: {
    createFolderWorkspace: mocks.createFolderWorkspace
  }
}))

vi.mock('@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab', () => ({
  launchAgentInNewTabWithOutcome: mocks.launchAgentInNewTabWithOutcome
}))

vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorkspaceWithOutcome: mocks.activateAndRevealWorkspaceWithOutcome
}))

vi.mock('@/lib/workspace/activation/worktree-activation-outcome', () => ({
  reportAgentWorkspaceActivation: mocks.reportAgentWorkspaceActivation
}))

import { useQuickComposerStore } from './quick-composer-store'
import { submitQuickComposerMessage } from './quick-composer-submit'

describe('submitQuickComposerMessage skill delivery vs attachment guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.createFolderWorkspace.mockResolvedValue({
      folderWorkspace: { id: 'home-fw-1' }
    })
    mocks.launchAgentInNewTabWithOutcome.mockImplementation((args) => {
      args.beforeSurfaceOpen?.({ kind: 'host-published' })
      return {
        surface: { kind: 'host-published' },
        pasteDraftAfterLaunch: false,
        structuredSettlement: Promise.resolve({ kind: 'chat', sessionId: 'sess-home-1' })
      }
    })
    useQuickComposerStore.setState({
      target: { kind: 'home', hostId: 'local' },
      agent: 'antigravity',
      sessionOptions: { model: 'gemini-neon' },
      notice: null
    })
  })

  it('delivers picked skills in Home (no project) mode without throwing while still rejecting image attachments', async () => {
    const pickedSkills = [
      { name: 'my-interview', path: '/Users/demo/.agents/skills/my-interview/SKILL.md' }
    ]
    const accepted = await submitQuickComposerMessage({
      text: '/my-interview align this idea',
      attachments: [],
      request: { skills: pickedSkills }
    })
    expect(accepted).toBe(true)
    expect(mocks.launchAgentInNewTabWithOutcome).toHaveBeenCalledTimes(1)
    expect(mocks.launchAgentInNewTabWithOutcome.mock.calls[0]?.[0]).toMatchObject({
      agent: 'antigravity',
      worktreeId: 'folder:home-fw-1',
      prompt: '/my-interview align this idea',
      promptSkills: pickedSkills,
      sessionOptions: { model: 'gemini-neon' }
    })

    await expect(
      submitQuickComposerMessage({
        text: 'look at this image',
        attachments: [{ id: 'img-1', path: '/tmp/shot.png', name: 'shot.png' } as never],
        request: { skills: pickedSkills }
      })
    ).rejects.toThrow(/Attachments are currently only supported/)
  })
})
