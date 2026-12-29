import { useLayoutEffect } from 'react'
import { cn } from '@/lib/class-names'
import { reasoningScrollFade } from './live-thinking-scroll'
import { NativeChatCodeBlock } from '../../markdown/code/NativeChatCodeBlock'
import { NativeChatMarkdown } from '../../markdown/NativeChatMarkdown'
import { NativeChatPacedMarkdown } from '../../markdown/NativeChatPacedMarkdown'
import { useNativeChatReasoningTailFollow } from './use-native-chat-reasoning-tail-follow'

/** Bound reasoning height so expanded streaming output cannot grow the transcript indefinitely. */
export function NativeChatReasoningBody({
  markdown,
  rowKey,
  live = false,
  streaming = live,
  growing = live,
  savedRevision
}: {
  markdown: string
  /** The reasoning block's disclosure key, shared by its live line and finished row. */
  rowKey?: string
  /** The block is still arriving under the live activity line. */
  live?: boolean
  /** Historical rows can still receive paced text until the turn ends. */
  streaming?: boolean
  /** The block is known to be arriving, so its box follows the end; an unknown state is not enough. */
  growing?: boolean
  /** The reasoning row's saved journal revision, while it streams. */
  savedRevision?: number
}): React.JSX.Element {
  const { scrollerRef, contentRef, onScroll, onWheel } = useNativeChatReasoningTailFollow(
    rowKey,
    growing
  )
  useLayoutEffect(() => {
    const viewport = scrollerRef.current
    const content = contentRef.current
    if (!viewport || !content) {
      return
    }
    const syncFade = () => {
      const fade = reasoningScrollFade(viewport)
      if (viewport.dataset.scrollFade !== fade) {
        viewport.dataset.scrollFade = fade
      }
    }
    syncFade()
    viewport.addEventListener('scroll', syncFade, { passive: true })
    const observer = new ResizeObserver(syncFade)
    observer.observe(content)
    observer.observe(viewport)
    return () => {
      observer.disconnect()
      viewport.removeEventListener('scroll', syncFade)
    }
  }, [scrollerRef, contentRef])
  const markdownProps = {
    variant: 'document' as const,
    className: 'text-sm',
    renderCodeBlock: NativeChatCodeBlock,
    linkifyFilePaths: true
  }
  return (
    <div
      ref={scrollerRef}
      data-native-chat-message-tone="faint"
      onScroll={onScroll}
      onWheel={onWheel}
      className={cn(
        'scrollbar-sleek mt-1 overflow-y-auto pl-5.5 text-chat-foreground-faint',
        live ? 'max-h-60' : 'max-h-80',
        'data-[scroll-fade]:[mask-position:left_top,right_top] data-[scroll-fade]:[mask-repeat:no-repeat,no-repeat] data-[scroll-fade]:[mask-size:calc(100%-var(--spacing)*3)_100%,calc(var(--spacing)*3)_100%]',
        'data-[scroll-fade=both]:[mask-image:linear-gradient(to_bottom,transparent,#000_calc(var(--spacing)*6),#000_calc(100%-var(--spacing)*6),transparent),linear-gradient(#000,#000)]',
        'data-[scroll-fade=bottom]:[mask-image:linear-gradient(to_bottom,#000_calc(100%-var(--spacing)*6),transparent),linear-gradient(#000,#000)]',
        'data-[scroll-fade=top]:[mask-image:linear-gradient(to_bottom,transparent,#000_calc(var(--spacing)*6)),linear-gradient(#000,#000)]'
      )}
    >
      <div ref={contentRef}>
        {/* Reasoning steps on the reveal clock, so a slow-to-draw block backs off as replies do; it
          stays mounted as it ends, keeping a reader's selection. */}
        {rowKey !== undefined ? (
          <NativeChatPacedMarkdown
            {...markdownProps}
            rowKey={rowKey}
            content={markdown}
            streaming={streaming}
            savedRevision={savedRevision}
          />
        ) : (
          <NativeChatMarkdown {...markdownProps} content={markdown} streaming={streaming} />
        )}
      </div>
    </div>
  )
}
