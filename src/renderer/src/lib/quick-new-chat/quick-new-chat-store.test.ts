import { beforeEach, describe, expect, it } from 'vitest'
import {
  readQuickNewChatDraftLaunchState,
  registerQuickNewChatDraftLaunchReader,
  useQuickNewChatStore
} from './quick-new-chat-store'

describe('quick-new-chat-store', () => {
  beforeEach(() => {
    useQuickNewChatStore.setState({
      activeSlot: null,
      lastProjectTarget: null,
      toggleBySessionId: {}
    })
  })

  it('tracks git-project toggles, ignores armed on non-git targets, and clears active slots cleanly', () => {
    const store = useQuickNewChatStore.getState()
    const gitTarget = {
      kind: 'git-project' as const,
      repoId: 'repo-a',
      hostId: 'local' as const,
      worktreeId: 'wt-main'
    }
    store.registerSlot(
      { target: gitTarget, worktreeId: 'wt-main', hostId: 'local', tabId: 't-1', sessionId: 's-1' },
      { armed: false }
    )
    expect(useQuickNewChatStore.getState().toggleBySessionId['s-1']?.armed).toBe(false)
    store.toggleArmed('s-1')
    expect(useQuickNewChatStore.getState().toggleBySessionId['s-1']?.armed).toBe(true)

    store.registerSlot(
      {
        target: { kind: 'home', hostId: 'local' },
        worktreeId: 'folder:home',
        hostId: 'local',
        tabId: 't-2',
        sessionId: 's-2'
      },
      { lastProjectTarget: gitTarget, armed: true }
    )
    expect(useQuickNewChatStore.getState().toggleBySessionId['s-2']).toBeUndefined()
    expect(useQuickNewChatStore.getState().activeSlot?.sessionId).toBe('s-2')
    expect(useQuickNewChatStore.getState().lastProjectTarget).toEqual(gitTarget)

    store.clearSession('s-2')
    expect(useQuickNewChatStore.getState().activeSlot).toBeNull()
    expect(useQuickNewChatStore.getState().toggleBySessionId['s-1']?.armed).toBe(true)
  })

  it('registers and unregisters live draft launch readers without clobbering replacements', () => {
    const removeFirst = registerQuickNewChatDraftLaunchReader('s-draft', () => ({
      agent: 'codex',
      options: { model: 'first' }
    }))
    expect(readQuickNewChatDraftLaunchState('s-draft')).toEqual({
      agent: 'codex',
      options: { model: 'first' }
    })

    const removeSecond = registerQuickNewChatDraftLaunchReader('s-draft', () => ({
      agent: 'claude',
      options: { model: 'second' }
    }))
    removeFirst()
    expect(readQuickNewChatDraftLaunchState('s-draft')).toEqual({
      agent: 'claude',
      options: { model: 'second' }
    })
    removeSecond()
    expect(readQuickNewChatDraftLaunchState('s-draft')).toBeNull()
  })
})
