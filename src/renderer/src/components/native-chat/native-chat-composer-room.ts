import {
  useCallback,
  useContext,
  useMemo,
  type ContextType,
  type Dispatch,
  type KeyboardEvent,
  type SetStateAction
} from 'react'
import type { SessionTarget } from './composer/pickers/native-chat-session-options'
import { useTranslate } from '@/i18n/use-translate'
import {
  nativeChatMentionValue,
  type NativeChatComposerRoom
} from './composer/native-chat-composer-types'
import type { NativeChatComposerNotice } from './composer/controls/native-chat-composer-notice'
import { useBotChatPillChecks } from './native-chat-mention-chats'
import { botGroupMentionToken } from '#shared/bots/groups/bot-group-reply-address'
import type { ComposerAutocomplete } from '../../../../shared/native-chat/input/composer/native-chat-composer-autocomplete'
// The composer pane provides the room it reads here.
export { NativeChatRoomContext } from './native-chat-room-context'
import {
  type NativeChatRoomContext,
  NativeChatBotChatPickerContext,
  NativeChatBotChatRoomContext
} from './native-chat-room-context'
import { recordNativeChatRecentMention } from './native-chat-recent-mentions'
import type { NativeChatMentionFiles } from './composer/pickers/use-native-chat-mention-files'
import { useNativeChatMentionChatDrill } from './composer/pickers/use-native-chat-mention-chat-drill'
import { useNativeChatPreferredSuggestion } from './composer/pickers/use-native-chat-preferred-suggestion'
import { nativeChatMentionChatOptions } from './composer/pickers/NativeChatMentionChatList'
import {
  useNativeChatMentionList,
  type MentionNavigation
} from './composer/pickers/use-native-chat-mention-list'
export { useNativeChatMentionNameMatches } from './composer/pickers/use-native-chat-mention-list'
import type { NativeChatMentionToken } from './composer/editor/native-chat-composer-input'

const memberOf = (room: NativeChatComposerRoom | undefined, value: string) =>
  room?.mentions.find((mention) => nativeChatMentionValue(mention) === value)

const NO_NOTICES: readonly NativeChatComposerNotice[] = []

/** Chat categories, files and direct room recipients share one keyboard list. */
export function useNativeChatComposerMentions(
  ownRoom: NativeChatComposerRoom | undefined,
  draft: string,
  picker: {
    navigation?: MentionNavigation
    autocomplete: ComposerAutocomplete
    completeMention: (path: string, token?: NativeChatMentionToken, from?: number) => void
  },
  {
    caret: caretAt,
    notices = NO_NOTICES,
    setActiveSuggestion,
    ...files
  }: SessionTarget & {
    structuredWorktreeId: string | undefined
    caret?: number
    /** The composer's own notices; a picked chat that can't go adds its own. */
    notices?: readonly NativeChatComposerNotice[]
    setActiveSuggestion: Dispatch<SetStateAction<number>>
  }
) {
  const t = useTranslate()
  const caret = caretAt ?? draft.length
  const { completeMention, navigation } = picker
  const typedQuery =
    picker.autocomplete.mode === 'mention' ? (picker.autocomplete.query ?? null) : null
  // Other chats list the owner's bots (a bot's own chat, its other bots); a group room brings its own members.
  const botChatRoom = useContext(NativeChatBotChatRoomContext)
  const chatPicker = useContext(NativeChatBotChatPickerContext)
  // A group room keeps its own `@name` recipients: its members' chats are never offered there.
  const drillPicker = ownRoom ? undefined : chatPicker
  const complete = useCallback(
    (from: number, token: string) => completeMention('', token, from),
    [completeMention]
  )
  const drill = useNativeChatMentionChatDrill({
    picker: drillPicker,
    draft,
    caret,
    mentionOpen: typedQuery !== null,
    mentionQuery: typedQuery,
    complete
  })
  const { room, query, ranked, mentionFiles, chooseCategory, categoryKeyDown } =
    useNativeChatMentionList({
      navigation,
      draft,
      caret,
      drill,
      typedQuery,
      ownRoom,
      botChatRoom,
      files
    })
  const botIdOf = useCallback((value: string) => memberOf(room, value)?.id ?? null, [room])
  const chooseMention = useCallback(
    (value: string) => {
      if (chooseCategory(value)) {
        return
      }
      const source = mentionFiles.activeCategory?.category.source
      if (source && 'load' in source) {
        const option = mentionFiles.options?.get(value)
        if (option) {
          completeMention('', option.serialize())
        }
        return
      }
      const id = botIdOf(value)
      // The chat's own bot alone is this chat's bot: its row opens its other chats instead.
      if (id !== null && drillPicker && id === drillPicker.selfId) {
        drill.enter(id)
        return
      }
      const token = source
        ? source.serialize(value, botChatRoom)
        : ownRoom || !room
          ? undefined
          : botChatRoom?.token?.(value)
      const member = memberOf(room, value)
      if (member) {
        // Keyed the way the ranking reads it, so a member with a key but no recentKey still leads.
        recordNativeChatRecentMention(member.recentKey ?? member.name)
      }
      // Back from a bot's chats, the pick replaces the `@` and the filter typed after it.
      const picked = member
        ? (token ?? (ownRoom?.replies ? botGroupMentionToken(member.name) : `@${member.name}`))
        : undefined
      if (drill.parent) {
        completeMention(value, picked, drill.parent.from)
      } else {
        completeMention(value, picked)
      }
    },
    [
      mentionFiles.options,
      mentionFiles.activeCategory,
      botIdOf,
      drillPicker,
      drill,
      completeMention,
      room,
      ownRoom,
      botChatRoom,
      chooseCategory
    ]
  )

  const chosen = useBotChatPillChecks(draft, chatPicker)
  // Keep the toolbar stable while the audience label stays the same.
  const replies = room?.replies
  const label = useMemo(() => replies?.label(draft), [replies, draft])
  const replyControl = useMemo(
    () =>
      replies && label !== undefined
        ? (focusComposer?: () => void) => replies.render(label, focusComposer)
        : null,
    [replies, label]
  )
  const chats = useMemo(
    () => (drillPicker ? { picker: drillPicker, drill } : undefined),
    [drillPicker, drill]
  )
  const roomContext = useMemo<ContextType<typeof NativeChatRoomContext>>(
    () =>
      room
        ? {
            replies: replyControl,
            mentions: room.mentions,
            withFiles: room.withFiles === true,
            holdsContextUsage: room.holdsContextUsage,
            unavailable:
              ranked?.matches.filter((match) => match.unavailable).map((match) => match.value) ??
              [],
            matches: ranked?.matches,
            recentCount: ranked?.recentCount ?? 0,
            query: query ?? '',
            ...(chats ? { chats } : {})
          }
        : null,
    [room, replyControl, ranked, query, chats]
  )

  const handleKey = useCallback(
    (event: KeyboardEvent<HTMLElement>, activeSuggestion: number): boolean => {
      // Alt+↓ opens the chat list of the bot pill beside the caret.
      if (event.key === 'ArrowDown' && event.altKey && !event.metaKey && !event.ctrlKey) {
        const index = chosen.pills.findIndex(
          (entry) => entry.start <= caret && caret <= entry.end + 1
        )
        const pill = chosen.pills[index]
        if (pill && chatPicker && (pill.chatId || chatPicker.offers(pill.id))) {
          event.preventDefault()
          chosen.chooser.open(index)
          return true
        }
        return false
      }
      const keys = mentionFiles.keys ?? mentionFiles.files
      const index = Math.min(activeSuggestion, keys.length - 1)
      const highlighted = query !== null && index >= 0 ? botIdOf(keys[index]) : null
      if (drill.open) {
        return drill.onKey(event, highlighted)
      }
      return categoryKeyDown(event, index) || drill.onKey(event, highlighted)
    },
    [
      botIdOf,
      caret,
      chatPicker,
      chosen,
      drill,
      mentionFiles.keys,
      mentionFiles.files,
      query,
      categoryKeyDown
    ]
  )

  const notice = useMemo((): NativeChatComposerNotice | null => {
    const held = chosen.held
    if (!held || held.pick.state !== 'unavailable') {
      return null
    }
    const { retry } = held.pick
    return {
      key: 'bot-chat-unavailable',
      kind: 'error',
      text: typeof held.pick.why === 'string' ? held.pick.why : '',
      content: held.pick.why,
      action: retry
        ? { label: t('components.native-chat.composer.retryChats', 'Retry'), onClick: retry }
        : {
            label: t('components.native-chat.composer.chooseChat', 'Choose chat'),
            onClick: () => chosen.chooser.open(held.index)
          }
    }
  }, [chosen, t])

  const drilled = drill.open !== null
  const parentFrom = drill.parent?.from ?? null
  // A bot's chats, and the bots after going back from them, keep the `@` list open while the text
  // after the `@` has spaces its trigger can't hold.
  const autocomplete = useMemo<ComposerAutocomplete>(
    () =>
      (drilled || parentFrom !== null) && picker.autocomplete.mode !== 'mention'
        ? { mode: 'mention', query: query ?? '', triggerKey: `@:${parentFrom ?? 'chats'}` }
        : picker.autocomplete,
    [drilled, parentFrom, picker.autocomplete, query]
  )
  // Not `listed`: a bot's chats keep their own highlight, and going back returns to the bot's row.
  const navigateSuggestion = useNativeChatPreferredSuggestion(
    autocomplete,
    mentionFiles.files,
    draft,
    caret,
    setActiveSuggestion
  )
  // While a bot's chats show, the focused editor names their highlighted option, not a bot's.
  const shown = drillPicker?.shown
  const chatOptions = useMemo(
    () =>
      drill.open && shown?.botId === drill.open.botId
        ? nativeChatMentionChatOptions(shown, drill.open.filter)
        : null,
    [drill.open, shown]
  )
  const listed = useMemo<NativeChatMentionFiles>(
    () =>
      drilled
        ? {
            files: [],
            keys: chatOptions?.map((chat) => chat.id) ?? [],
            loading: false,
            failed: false
          }
        : mentionFiles,
    [drilled, chatOptions, mentionFiles]
  )
  const allNotices = useMemo(() => (notice ? [...notices, notice] : notices), [notices, notice])

  const sendHeldReason = useMemo(() => {
    const held = chosen.held
    if (!held) {
      return undefined
    }
    if (held.pick.state === 'unavailable') {
      return typeof held.pick.why === 'string' && held.pick.why.trim() !== ''
        ? held.pick.why
        : t('components.native-chat.composer.mentionUnavailable', "Can't send to this chat")
    }
    return t('components.native-chat.composer.mentionChecking', "Checking the bot's chat…")
  }, [chosen.held, t])

  return {
    autocomplete,
    notices: allNotices,
    /** Keyboard options for the visible level, using chat IDs inside a bot. */
    listed,
    /** The highlighted option among `listed` while a bot's chats show; else the composer's own. */
    activeIndex: drilled ? drill.activeIndex : null,
    /** Arrow-key and hover highlight moves; rows that change keep the row they land on until the next edit. */
    navigateSuggestion,
    mentionFiles,
    chooseMention,
    roomContext,
    hint: (ownRoom ?? botChatRoom)?.placeholder,
    handleKey,
    /** A picked chat Send can't carry yet: still being checked, or unavailable. */
    sendHeld: chosen.held !== null,
    /** Hover reason when a picked bot chat holds Send. */
    sendHeldReason,
    sendHold: { mentionHold: chosen.held !== null, mentionHoldReason: sendHeldReason },
    submitHold: { held: chosen.held !== null, heldReason: sendHeldReason },
    chooser: chosen.chooser
  }
}
