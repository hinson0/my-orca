import { useLayoutEffect, useRef } from 'react'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import { cn } from '@/lib/class-names'
import { shouldFollowLiveThinking } from './live-thinking-scroll'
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
    if (!live || !viewport || !content) {
      return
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
      followedTop = shouldFollowLiveThinking(viewport, followedTop) ? viewport.scrollTop : null
    }
    follow()
    viewport.addEventListener('scroll', onScroll)
    // Paced Markdown keeps growing between incoming chunks, even after the viewport caps out.
    const observer = new ResizeObserver(() => {
      if (followedTop !== null) {
        follow()
      }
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
        live ? 'max-h-30' : 'max-h-80'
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
