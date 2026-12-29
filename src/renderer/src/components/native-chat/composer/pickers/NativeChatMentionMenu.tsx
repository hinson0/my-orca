import { NativeChatStartHostToLoad } from '../../host-access/NativeChatStartHostToLoad'
import { memo, useContext, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import {
  NativeChatMentionOption,
  NativeChatUnavailableMentions,
  groupNativeChatMentionValues,
  nativeChatMentionAnnouncement,
  nativeChatMentionEmptyText,
  nativeChatMentionTitle
} from '../../NativeChatMentionOption'
import { PickerGroupHeading } from '../../NativeChatPickerGroupHeading'
import { NativeChatRoomContext } from '../../native-chat-room-context'
import type { NativeChatMentionFiles } from './use-native-chat-mention-files'
import { nativeChatMentionValue } from '../native-chat-composer-types'
import { Button } from '@/components/ui/button'
import { PickerListbox, PickerOptionButton, PickerStatus } from './NativeChatPickerParts'
import { NativeChatMentionOptionList } from './NativeChatMentionOptionList'
import { NativeChatMentionChatList } from './NativeChatMentionChatList'
import { cn } from '@/lib/class-names'

export const NativeChatMentionMenu = memo(function NativeChatMentionMenu({
  mention,
  activeIndex,
  listboxId,
  onChoose,
  onHover
}: {
  mention: NativeChatMentionFiles
  activeIndex: number
  listboxId: string
  onChoose: (path: string) => void
  onHover?: (index: number) => void
}): React.JSX.Element {
  const t = useTranslate()
  useUiLanguageRevision()
  const activeItemRef = useRef<HTMLButtonElement | null>(null)
  const { files, categories, activeCategory, keys = files } = mention
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!mention.loading) {
      setSlow(false)
      return
    }
    const timer = setTimeout(() => setSlow(true), 200)
    return () => clearTimeout(timer)
  }, [mention.loading, activeCategory?.category])
  const categoryCount = categories?.length ?? 0
  const room = useContext(NativeChatRoomContext)
  const selectedIndex = Math.min(activeIndex, keys.length - 1)
  const chats = room?.chats
  const drilled = chats?.drill.open ?? null

  useEffect(() => {
    activeItemRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex, keys, drilled, chats?.drill.activeIndex])

  // A bot's chats are read once its row has been highlighted or hovered a moment.
  const memberOf = (value: string) =>
    room?.mentions.find((mention) => nativeChatMentionValue(mention) === value) ??
    room?.agents?.find((mention) => nativeChatMentionValue(mention) === value)
  const matchOf = (value: string) => room?.matches?.find((match) => match.value === value)
  const [hovered, setHovered] = useState<string | null>(null)
  const highlighted = memberOf(keys[selectedIndex] ?? '')?.id ?? null
  const prefetch = chats?.picker.prefetch
  useEffect(() => {
    const botId = hovered ?? highlighted
    if (!prefetch || !botId || drilled) {
      return
    }
    const timer = setTimeout(() => prefetch(botId), BOT_CHATS_PREFETCH_MS)
    return () => clearTimeout(timer)
  }, [prefetch, hovered, highlighted, drilled])

  if (chats && drilled) {
    const member = room?.mentions.find((entry) => entry.id === drilled.botId)
    const shown =
      chats.picker.shown?.botId === drilled.botId
        ? chats.picker.shown
        : {
            botId: drilled.botId,
            name: member?.name ?? '',
            avatar: member?.icon,
            chats: { status: 'loading' as const }
          }
    return (
      <PickerListbox id={listboxId}>
        <NativeChatMentionChatList
          shown={shown}
          filter={drilled.filter}
          activeIndex={chats.drill.activeIndex}
          listboxId={listboxId}
          activeItemRef={activeItemRef}
          onPick={chats.drill.pick}
          onBack={chats.drill.back}
          onRetry={chats.picker.retry}
        />
      </PickerListbox>
    )
  }

  const source = activeCategory?.category.source
  const list = source && 'load' in source ? source : null
  const pending = mention.loading && (list || !files.length)
  const statusText = mention.hostHold
    ? null
    : pending
      ? slow
        ? (list?.loading(t) ??
          t('components.native-chat.composer.loadingFiles', 'Loading files...'))
        : null
      : mention.failed
        ? (list?.failed(t) ??
          t('components.native-chat.composer.filesLoadFailed', "Couldn't load files"))
        : list
          ? keys.length
            ? null
            : list.empty(t)
          : mention.categoriesOnly ||
              files.length ||
              (room && (keys.length || (room.withFiles && room.unavailable.length)))
            ? null
            : nativeChatMentionEmptyText(room !== null, room?.query)
  const status =
    statusText || pending ? (
      <PickerStatus busy={!!pending && slow} className="min-h-8">
        <span className="min-w-0 flex-1">{statusText}</span>
        {!pending && mention.failed && mention.retry ? (
          <Button
            type="button"
            tabIndex={-1}
            variant="ghost-inset"
            size="xs"
            onPointerDown={(event) => event.preventDefault()}
            onClick={mention.retry}
          >
            <RotateCcw aria-hidden className="size-3" />
            {t('components.native-chat.composer.retryChats', 'Retry')}
          </Button>
        ) : null}
      </PickerStatus>
    ) : null
  const header = activeCategory ? (
    <div className="sticky -top-1 z-10 -mx-1 -mt-1 bg-inherit px-1 pt-1">
      <button
        type="button"
        tabIndex={-1}
        onPointerDown={(event) => event.preventDefault()}
        onClick={activeCategory.back}
        className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs font-medium hover:bg-accent hover:text-accent-foreground"
      >
        <ChevronLeft aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        {activeCategory.category.label(t)}
      </button>
      {list ? status : null}
    </div>
  ) : null
  if (list && activeCategory) {
    return (
      <PickerListbox id={listboxId}>
        {header}
        <NativeChatMentionOptionList
          icon={activeCategory.category.icon}
          mention={mention}
          selectedIndex={selectedIndex}
          listboxId={listboxId}
          onChoose={onChoose}
          onHover={onHover}
        />
        <div aria-live="polite" className="sr-only">
          {statusText ?? (pending ? null : list.count(t, keys.length))}
        </div>
      </PickerListbox>
    )
  }
  const { bots, agentCount, listed } = groupNativeChatMentionValues(
    keys,
    room?.mentions,
    room?.agents
  )
  const recent = Math.min(room?.recentCount ?? 0, bots)
  const fileCount = files.length
  const grouped = room?.withFiles === true && bots + room.unavailable.length > 0
  const botsHeaded = (grouped && !activeCategory) || agentCount > 0 || recent > 0
  // Paused bots belong to the group but never count as pickable.
  const pausedListed = grouped && (room?.unavailable.length ?? 0) > 0
  const headed = grouped || agentCount > 0 || categories !== undefined
  const option = (path: string, index: number) => {
    const member = room ? memberOf(path) : undefined
    const selected = index === selectedIndex
    const opens = member?.id && chats?.picker.offers(member.id) ? member.id : null
    const row = (
      <PickerOptionButton
        key={path}
        id={`${listboxId}-option-${index}`}
        selected={selected}
        activeItemRef={activeItemRef}
        onChoose={() => onChoose(path)}
        onHover={onHover ? () => onHover(index) : undefined}
        onPointerEnter={member?.id ? () => setHovered(member.id ?? null) : undefined}
        title={room ? nativeChatMentionTitle(path, room.mentions) : undefined}
        // Room for the Chats action; important, as the row's own px-2 comes later in the CSS.
        className={cn(member && 'items-center', opens && '!pr-20')}
      >
        <NativeChatMentionOption
          value={path}
          member={member}
          match={room ? matchOf(path) : undefined}
        />
        {opens ? (
          <span className="sr-only">
            {t('components.native-chat.composer.chatsHint', 'Right arrow for chats')}
          </span>
        ) : null}
      </PickerOptionButton>
    )
    if (!opens || !chats) {
      return row
    }
    // Beside the option, never inside it, so the row stays one list option; → is the keyboard way.
    return (
      <div key={path} className="group/bot-row relative">
        {row}
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => chats.drill.enter(opens)}
          className={cn(
            'absolute top-1/2 right-2 h-6 -translate-y-1/2 items-center gap-0.5 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-background/60 hover:text-foreground',
            selected ? 'flex' : 'hidden group-hover/bot-row:flex'
          )}
        >
          {t('components.native-chat.composer.botChats', 'Chats')}
          <ChevronRight aria-hidden className="size-3" />
        </button>
      </div>
    )
  }
  // In a room the polite region counts what Enter can pick.
  return (
    <PickerListbox id={listboxId} maxHeight={room ? 'calc(var(--spacing) * 74)' : undefined}>
      {header}
      {categories?.map(({ prefix, label, icon: Icon }, index) => (
        <PickerOptionButton
          key={prefix}
          id={`${listboxId}-option-${index}`}
          selected={index === selectedIndex}
          activeItemRef={activeItemRef}
          onChoose={() => onChoose(keys[index])}
          onHover={onHover ? () => onHover(index) : undefined}
          className="items-center"
        >
          <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{label(t)}</span>
          <span className="font-mono text-xs text-muted-foreground">@{prefix}</span>
          <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        </PickerOptionButton>
      ))}
      {recent > 0 ? <PickerGroupHeading kind="recent" /> : null}
      <div className="flex flex-col gap-0.5" onPointerLeave={() => setHovered(null)}>
        {keys.slice(0, recent).map(option)}
        {botsHeaded && (bots > recent || pausedListed) ? <PickerGroupHeading kind="bots" /> : null}
        {keys.slice(recent, bots).map((path, index) => option(path, index + recent))}
      </div>
      {grouped ? <NativeChatUnavailableMentions room={room} /> : null}
      {agentCount > 0 ? <PickerGroupHeading kind="agents" /> : null}
      <div className="flex flex-col gap-0.5">
        {keys.slice(bots, listed).map((path, index) => option(path, index + bots))}
      </div>
      {headed && fileCount > 0 ? <PickerGroupHeading kind="files" /> : null}
      <div className="flex flex-col gap-0.5">
        {files.map((path, index) => option(path, index + listed + categoryCount))}
      </div>
      {mention.hostHold ? <NativeChatStartHostToLoad hold={mention.hostHold} /> : status}
      <div aria-live="polite" className="sr-only">
        {nativeChatMentionAnnouncement(
          room?.withFiles,
          bots,
          fileCount,
          statusText,
          mention.loading || mention.failed
        )}
      </div>
    </PickerListbox>
  )
})

/** How long a bot row stays highlighted or hovered before its chats are read. */
const BOT_CHATS_PREFETCH_MS = 150
