import { useTranslate } from '@/i18n/use-translate'
import {
  useContext,
  useMemo,
  useEffect,
  useCallback,
  type RefObject,
  type KeyboardEvent
} from 'react'
import {
  nativeChatRoomNameMatches,
  rankNativeChatRoomMembers
} from '../../../../../../shared/native-chat/input/native-chat-room-mentions'
import {
  NativeChatBotChatRoomContext,
  type NativeChatBotChatRoom
} from '../../native-chat-room-context'
import type { NativeChatComposerRoom } from '../native-chat-composer-types'
import type { NativeChatComposerInput } from '../editor/native-chat-composer-input'
import { useNativeChatRecentMentions } from '../../native-chat-recent-mentions'
import {
  useNativeChatMentionFiles,
  type NativeChatMentionFiles
} from './use-native-chat-mention-files'
import type { SessionTarget } from './native-chat-session-options'
import { useNativeChatMentionOptions } from './use-native-chat-mention-options'
import type { NativeChatMentionChatDrill } from './use-native-chat-mention-chat-drill'
import {
  categoryKey,
  changeMentionCategory,
  mentionCategory,
  nativeChatMentionCategories,
  topLevelMentionQuery,
  type MentionCategory
} from './native-chat-mention-categories'

const NO_MATCHES: NativeChatMentionFiles = { files: [], loading: false, failed: false }

export type MentionNavigation = {
  categories: readonly MentionCategory[]
  input: RefObject<NativeChatComposerInput | null>
}

export function useNativeChatMentionNavigation(
  ownRoom: NativeChatComposerRoom | undefined,
  input: MentionNavigation['input']
): MentionNavigation | undefined {
  const bots = useContext(NativeChatBotChatRoomContext)
  const hasBots = bots?.mentions.some((bot) => !bot.unavailable) ?? false
  return useMemo(
    () => (ownRoom ? undefined : { categories: nativeChatMentionCategories(hasBots), input }),
    [ownRoom, hasBots, input]
  )
}

/** Spaces stay in a category filter or a matching room member's name. */
export function useNativeChatMentionNameMatches(
  ownRoom: NativeChatComposerRoom | undefined,
  navigation?: MentionNavigation
): ((query: string) => boolean) | undefined {
  const botChatRoom = useContext(NativeChatBotChatRoomContext)
  const mentions = (ownRoom ?? botChatRoom)?.mentions
  return useMemo(
    () =>
      navigation
        ? (query: string) => !!mentionCategory(query, navigation.categories)
        : mentions
          ? (query: string) => nativeChatRoomNameMatches(mentions, query)
          : undefined,
    [mentions, navigation]
  )
}

export function useNativeChatMentionList({
  navigation,
  draft,
  caret,
  drill,
  typedQuery,
  ownRoom,
  botChatRoom,
  files
}: {
  navigation?: MentionNavigation
  draft: string
  caret: number
  drill: NativeChatMentionChatDrill
  typedQuery: string | null
  ownRoom?: NativeChatComposerRoom
  botChatRoom?: NativeChatBotChatRoom
  files: SessionTarget & Omit<Parameters<typeof useNativeChatMentionFiles>[0], 'query'>
}) {
  // Back from a bot's chats, the bots show for the `@query` they were found by.
  const raw = drill.parent?.query ?? typedQuery
  const active = navigation && raw !== null ? mentionCategory(raw, navigation.categories) : null
  const category = active?.category
  const query = active?.query ?? raw
  const source = category?.source
  const room =
    ownRoom ??
    (!navigation || drill.open || (source && 'members' in source) ? botChatRoom : undefined)
  const t = useTranslate()
  const topLevel = useMemo(
    () =>
      navigation && !drill.open && !category && raw !== null
        ? topLevelMentionQuery(raw, navigation.categories, t)
        : null,
    [navigation, drill.open, category, raw, t]
  )
  const categories = topLevel?.categories
  const from = drill.parent?.from ?? (raw === null ? null : caret - raw.length - 1)
  const navigate = useCallback(
    (next?: MentionCategory) => {
      const input = navigation?.input.current
      if (input && from !== null && input.value === draft && input.selectionStart === caret) {
        input.applyTextEdit?.(changeMentionCategory(from, caret, next))
      }
    },
    [navigation, from, caret, draft]
  )
  const opened = query !== null && room && !ownRoom ? botChatRoom?.opened : undefined
  useEffect(() => {
    opened?.()
  }, [opened])
  const recent = useNativeChatRecentMentions()
  const directFileQuery = query !== null && /\s/.test(query) ? null : query
  const fileQuery = topLevel ? topLevel.fileQuery : directFileQuery
  const workspaceFiles = useNativeChatMentionFiles({
    ...files,
    query: category || drill.open || (room && !room.withFiles) ? null : fileQuery
  })
  const options = useNativeChatMentionOptions(
    source && 'load' in source ? source : null,
    query,
    files
  )
  const ranked = useMemo(
    () => (room && query !== null ? rankNativeChatRoomMembers(room.mentions, query, recent) : null),
    [room, query, recent]
  )
  const pickable = useMemo(
    () => ranked?.matches.filter((match) => !match.unavailable).map((match) => match.value) ?? [],
    [ranked]
  )
  const mentionFiles = useMemo<NativeChatMentionFiles>(() => {
    if (category) {
      return {
        ...(options ?? { ...NO_MATCHES, keys: pickable }),
        activeCategory: { category, back: () => navigate() }
      }
    }
    if (topLevel) {
      return topLevel.list(workspaceFiles)
    }
    if (!room) {
      return workspaceFiles
    }
    if (room.withFiles) {
      return fileQuery === null
        ? { ...NO_MATCHES, keys: pickable }
        : { ...workspaceFiles, keys: [...pickable, ...workspaceFiles.files] }
    }
    return query === null ? NO_MATCHES : { ...NO_MATCHES, keys: pickable }
  }, [room, query, fileQuery, pickable, workspaceFiles, topLevel, category, navigate, options])
  const chooseCategory = useCallback(
    (value: string) => {
      const target = categories?.find((entry) => categoryKey(entry) === value)
      if (!target) {
        return false
      }
      navigate(target)
      return true
    },
    [categories, navigate]
  )
  const categoryKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>, index: number) => {
      const plain = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey
      const target = categories?.[index]
      if (
        target &&
        plain &&
        event.key === 'ArrowRight' &&
        (caret >= draft.length || /\s/.test(draft[caret]))
      ) {
        event.preventDefault()
        navigate(target)
        return true
      }
      if (category) {
        if (
          event.key === 'Escape' ||
          (plain && !query && (event.key === 'Backspace' || event.key === 'ArrowLeft'))
        ) {
          event.preventDefault()
          navigate()
          return true
        }
        if (
          !mentionFiles.keys?.length &&
          !event.shiftKey &&
          (event.key === 'Enter' || event.key === 'Tab')
        ) {
          event.preventDefault()
          return true
        }
      }
      return false
    },
    [categories, category, caret, draft, query, navigate, mentionFiles.keys?.length]
  )
  return { room, query, ranked, mentionFiles, chooseCategory, categoryKeyDown }
}
