import { useLayoutEffect, useRef } from 'react'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import { cn } from '@/lib/class-names'
import { reasoningScrollFade, shouldFollowLiveThinking } from './live-thinking-scroll'
import { NativeChatCodeBlock } from '../../markdown/code/NativeChatCodeBlock'
import { NativeChatMarkdown } from '../../markdown/NativeChatMarkdown'
import { NativeChatPacedMarkdown } from '../../markdown/NativeChatPacedMarkdown'

/** Bound reasoning height so expanded streaming output cannot grow the transcript indefinitely. */
export function NativeChatReasoningBody({
  markdown,
  rowKey,
  live = false,
  streaming = live,
  savedRevision
}: {
  markdown: string
  /** The reasoning block's disclosure key, shared by its live line and finished row. */
  rowKey?: string
  /** The block is still arriving under the live activity line. */
  live?: boolean
  /** Historical rows can still receive paced text until the turn ends. */
  streaming?: boolean
  /** The reasoning row's saved journal revision, while it streams. */
  savedRevision?: number
}): React.JSX.Element {
  const viewportRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const viewport = viewportRef.current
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

    let followedTop: number | null = null
    const follow = () => {
      viewport.scrollTo({
        top: viewport.scrollHeight,
        behavior: motionSafeScrollBehavior('instant')
      })
      followedTop = viewport.scrollTop
    }
    const onScroll = () => {
      if (live) {
        followedTop = shouldFollowLiveThinking(viewport, followedTop) ? viewport.scrollTop : null
      }
      syncFade()
    }
    if (live) {
      follow()
    }
    syncFade()
    viewport.addEventListener('scroll', onScroll, { passive: true })
    // Paced Markdown keeps growing between incoming chunks, even after the viewport caps out.
    const observer = new ResizeObserver(() => {
      if (live && followedTop !== null) {
        follow()
      }
      syncFade()
    })
    observer.observe(content)
    observer.observe(viewport)
    return () => {
      observer.disconnect()
      viewport.removeEventListener('scroll', onScroll)
    }
  }, [rowKey, live])

  const markdownProps = {
    variant: 'document' as const,
    className: 'text-sm',
    renderCodeBlock: NativeChatCodeBlock,
    linkifyFilePaths: true
  }
  return (
    <div
      data-native-chat-message-tone="faint"
      ref={viewportRef}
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
