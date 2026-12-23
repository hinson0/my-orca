import { useVirtualizer } from '@tanstack/react-virtual'
import { MessagesSquare } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { SessionTime } from '@/components/right-sidebar/ai-vault/session-list/ai-vault-session-time'
import { aiVaultAgentLabel } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import type { NativeChatMentionFiles } from './use-native-chat-mention-files'
import { PickerOptionButton, PickerStatus } from './NativeChatPickerParts'

export function NativeChatMentionSessionList({
  mention,
  selectedIndex,
  listboxId,
  onChoose,
  onHover
}: {
  mention: NativeChatMentionFiles
  selectedIndex: number
  listboxId: string
  onChoose: (value: string) => void
  onHover?: (index: number) => void
}) {
  const t = useTranslate()
  const rows = useRef<HTMLDivElement>(null)
  const activeItemRef = useRef<HTMLButtonElement>(null)
  const { files, sessions, loading, failed } = mention
  const [headerHeight, setHeaderHeight] = useState(0)
  useLayoutEffect(() => {
    setHeaderHeight(rows.current?.offsetTop ?? 0)
  }, [])
  const virtual = useVirtualizer({
    count: files.length,
    getScrollElement: () => rows.current?.parentElement ?? null,
    estimateSize: () => 48,
    scrollMargin: headerHeight,
    scrollPaddingStart: headerHeight,
    overscan: 5
  })
  useLayoutEffect(() => {
    if (selectedIndex >= 0) {
      virtual.scrollToIndex(selectedIndex, { align: 'auto' })
    }
  }, [virtual, files, selectedIndex])
  const status = loading
    ? t('components.native-chat.composer.loadingSessions', 'Loading sessions…')
    : failed
      ? t('components.native-chat.composer.sessionsLoadFailed', 'Couldn’t load session history')
      : !files.length
        ? t('components.native-chat.composer.noSessions', 'No matching sessions')
        : null
  return (
    <>
      <div ref={rows} className="relative" style={{ height: virtual.getTotalSize() }}>
        {virtual.getVirtualItems().map(({ index, start }) => {
          const key = files[index]
          const session = sessions?.get(key)
          if (!session) {
            return null
          }
          return (
            <div
              key={key}
              ref={virtual.measureElement}
              data-index={index}
              className="absolute inset-x-0 top-0"
              style={{ transform: `translateY(${start - headerHeight}px)` }}
            >
              <PickerOptionButton
                id={`${listboxId}-option-${index}`}
                selected={index === selectedIndex}
                activeItemRef={activeItemRef}
                onChoose={() => onChoose(key)}
                onHover={onHover ? () => onHover(index) : undefined}
                title={session.title}
                className="h-12 items-center"
              >
                <MessagesSquare aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{session.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {session.workspace} · {aiVaultAgentLabel(session.agent)}
                  </span>
                </span>
                <SessionTime value={new Date(session.at).toISOString()} />
              </PickerOptionButton>
            </div>
          )
        })}
      </div>
      {status ? <PickerStatus busy={loading}>{status}</PickerStatus> : null}
      <div aria-live="polite" className="sr-only">
        {status ??
          t('components.native-chat.composer.sessionCount', '{{count}} sessions', {
            count: files.length,
            defaultValue_one: '{{count}} session'
          })}
      </div>
    </>
  )
}
