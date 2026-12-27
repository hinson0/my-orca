import { create } from 'zustand'
import type {
  QuickNewChatHostId,
  QuickNewChatProjectTarget,
  QuickNewChatTarget
} from './quick-new-chat-target'

export type QuickNewChatSlot = QuickNewChatTarget & {
  tabId: string
  sessionId: string
  worktreeId: string
}

export type QuickNewChatToggleEntry = {
  repoId: string
  hostId: QuickNewChatHostId
  worktreeId: string
  tabId: string
  armed: boolean
}

type QuickNewChatStoreState = {
  activeSlot: QuickNewChatSlot | null
  lastProjectTarget: QuickNewChatProjectTarget | null
  toggleBySessionId: Record<string, QuickNewChatToggleEntry>
  registerSlot: (
    slot: QuickNewChatSlot,
    options: { lastProjectTarget?: QuickNewChatProjectTarget | null; armed?: boolean }
  ) => void
  setArmed: (sessionId: string, armed: boolean) => void
  toggleArmed: (sessionId: string) => void
  clearSession: (sessionId: string) => void
}

export const useQuickNewChatStore = create<QuickNewChatStoreState>((set) => ({
  activeSlot: null,
  lastProjectTarget: null,
  toggleBySessionId: {},

  registerSlot: (slot, options) =>
    set((state) => {
      const nextToggles =
        slot.kind === 'git-project'
          ? {
              ...state.toggleBySessionId,
              [slot.sessionId]: {
                repoId: slot.repoId,
                hostId: slot.hostId,
                worktreeId: slot.worktreeId,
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
