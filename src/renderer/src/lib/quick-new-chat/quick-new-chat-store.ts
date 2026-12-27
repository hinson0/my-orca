import { create } from 'zustand'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import type {
  QuickNewChatHostId,
  QuickNewChatProjectTarget,
  QuickNewChatTarget
} from './quick-new-chat-target'

export type QuickNewChatTabRef = {
  worktreeId: string
  hostId: QuickNewChatHostId
  tabId: string
  sessionId: string
}

export type QuickNewChatSlot = QuickNewChatTabRef & {
  target: QuickNewChatTarget
}

export type QuickNewChatToggleEntry = Extract<QuickNewChatTarget, { kind: 'git-project' }> & {
  tabId: string
  armed: boolean
}

export type QuickNewChatDraftLaunchState = {
  agent: TuiAgent
  options: Record<string, string>
}

const draftLaunchReaders = new Map<string, () => QuickNewChatDraftLaunchState>()

export function registerQuickNewChatDraftLaunchReader(
  sessionId: string,
  reader: () => QuickNewChatDraftLaunchState
): () => void {
  draftLaunchReaders.set(sessionId, reader)
  return () => {
    if (draftLaunchReaders.get(sessionId) === reader) {
      draftLaunchReaders.delete(sessionId)
    }
  }
}

export function readQuickNewChatDraftLaunchState(
  sessionId: string
): QuickNewChatDraftLaunchState | null {
  return draftLaunchReaders.get(sessionId)?.() ?? null
}

type RegisterSlotOptions = {
  lastProjectTarget?: QuickNewChatProjectTarget | null
  armed?: boolean
}

type QuickNewChatStoreState = {
  activeSlot: QuickNewChatSlot | null
  lastProjectTarget: QuickNewChatProjectTarget | null
  toggleBySessionId: Record<string, QuickNewChatToggleEntry>
  registerSlot: (slot: QuickNewChatSlot, options?: RegisterSlotOptions) => void
  setArmed: (sessionId: string, armed: boolean) => void
  toggleArmed: (sessionId: string) => void
  clearSession: (sessionId: string) => void
}

export const useQuickNewChatStore = create<QuickNewChatStoreState>((set) => ({
  activeSlot: null,
  lastProjectTarget: null,
  toggleBySessionId: {},

  registerSlot: (slot, options = {}) =>
    set((state) => {
      const nextToggles =
        slot.target.kind === 'git-project'
          ? {
              ...state.toggleBySessionId,
              [slot.sessionId]: {
                kind: 'git-project' as const,
                repoId: slot.target.repoId,
                hostId: slot.target.hostId,
                worktreeId: slot.target.worktreeId,
                tabId: slot.tabId,
                armed: options.armed ?? true
              }
            }
          : state.toggleBySessionId
      return {
        activeSlot: slot,
        lastProjectTarget:
          options.lastProjectTarget !== undefined
            ? options.lastProjectTarget
            : state.lastProjectTarget,
        toggleBySessionId: nextToggles
      }
    }),

  setArmed: (sessionId, armed) =>
    set((state) => {
      const entry = state.toggleBySessionId[sessionId]
      if (!entry || entry.armed === armed) {
        return state
      }
      return {
        toggleBySessionId: {
          ...state.toggleBySessionId,
          [sessionId]: { ...entry, armed }
        }
      }
    }),

  toggleArmed: (sessionId) =>
    set((state) => {
      const entry = state.toggleBySessionId[sessionId]
      if (!entry) {
        return state
      }
      return {
        toggleBySessionId: {
          ...state.toggleBySessionId,
          [sessionId]: { ...entry, armed: !entry.armed }
        }
      }
    }),

  clearSession: (sessionId) =>
    set((state) => {
      const hasToggle = Object.hasOwn(state.toggleBySessionId, sessionId)
      const isActive = state.activeSlot?.sessionId === sessionId
      if (!hasToggle && !isActive) {
        return state
      }
      const nextToggles = hasToggle
        ? Object.fromEntries(
            Object.entries(state.toggleBySessionId).filter(([key]) => key !== sessionId)
          )
        : state.toggleBySessionId
      return {
        activeSlot: isActive ? null : state.activeSlot,
        toggleBySessionId: nextToggles
      }
    })
}))
