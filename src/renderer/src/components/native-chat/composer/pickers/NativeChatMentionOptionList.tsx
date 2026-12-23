import { useWindowedVirtualizer } from '@/lib/list-interaction/use-windowed-command-virtualizer'
import type { LucideIcon } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { SessionTime } from '@/components/right-sidebar/ai-vault/session-list/ai-vault-session-time'
import type { NativeChatMentionFiles } from './use-native-chat-mention-files'
import { PickerOptionButton } from './NativeChatPickerParts'

export function NativeChatMentionOptionList({
  mention,
  icon: Icon,
  selectedIndex,
  listboxId,
  onChoose,
  onHover
}: {
  icon: LucideIcon
  mention: NativeChatMentionFiles
  selectedIndex: number
  listboxId: string
  onChoose: (value: string) => void
  onHover?: (index: number) => void
}) {
  const rows = useRef<HTMLDivElement>(null)
  const activeItemRef = useRef<HTMLButtonElement>(null)
  const { keys = [], options } = mention
  const [headerHeight, setHeaderHeight] = useState(0)
  useLayoutEffect(() => {
    const header = rows.current?.previousElementSibling
    const measure = () => setHeaderHeight(rows.current?.offsetTop ?? 0)
    measure()
    if (!header) {
      return
    }
    const observer = new ResizeObserver(measure)
    observer.observe(header)
    return () => observer.disconnect()
  }, [])
  const { virtualizer, virtualItems, totalSize } = useWindowedVirtualizer({
    count: keys.length,
    getScrollElement: () => rows.current?.closest<HTMLDivElement>('[role="listbox"]') ?? null,
    estimateSize: () => 48,
    scrollMargin: headerHeight,
    scrollPaddingStart: headerHeight,
    overscan: 5
  })
  useLayoutEffect(() => {
    if (selectedIndex >= 0) {
      virtualizer.scrollToIndex(selectedIndex, { align: 'auto' })
    }
  }, [virtualizer, keys, selectedIndex, headerHeight])
  return (
    <div ref={rows} className="relative" style={{ height: totalSize }}>
      {virtualItems.map(({ index, start }) => {
        const key = keys[index]
        const option = options?.get(key)
        if (!option) {
          return null
        }
        return (
          <div
            key={key}
            ref={virtualizer.measureElement}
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
              title={option.title}
              className="h-12 items-center"
            >
              <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{option.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {option.detail}
                </span>
              </span>
              {option.at !== undefined ? (
                <SessionTime className="text-xs" value={new Date(option.at).toISOString()} />
              ) : null}
            </PickerOptionButton>
          </div>
        )
      })}
    </div>
  )
}
