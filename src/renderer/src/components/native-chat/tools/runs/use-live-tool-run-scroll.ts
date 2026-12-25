import { useLayoutEffect, type RefObject } from 'react'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import {
  reasoningScrollFade,
  shouldFollowLiveThinking
} from '../../messages/reasoning/live-thinking-scroll'

export const LIVE_TOOL_RUN_VIEWPORT_CLASS =
  'scrollbar-sleek max-h-60 overflow-y-auto data-[scroll-fade]:[mask-position:left_top,right_top] data-[scroll-fade]:[mask-repeat:no-repeat,no-repeat] data-[scroll-fade]:[mask-size:calc(100%-var(--spacing)*3)_100%,calc(var(--spacing)*3)_100%] data-[scroll-fade=both]:[mask-image:linear-gradient(to_bottom,transparent,#000_calc(var(--spacing)*6),#000_calc(100%-var(--spacing)*6),transparent),linear-gradient(#000,#000)] data-[scroll-fade=bottom]:[mask-image:linear-gradient(to_bottom,#000_calc(100%-var(--spacing)*6),transparent),linear-gradient(#000,#000)] data-[scroll-fade=top]:[mask-image:linear-gradient(to_bottom,transparent,#000_calc(var(--spacing)*6)),linear-gradient(#000,#000)]'

export function useLiveToolRunScroll(
  viewportRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null>,
  enabled: boolean
): void {
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    const content = contentRef.current
    if (!enabled || !viewport || !content) {
      if (viewport) {
        delete viewport.dataset.scrollFade
      }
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
      followedTop = shouldFollowLiveThinking(viewport, followedTop) ? viewport.scrollTop : null
      syncFade()
    }

    follow()
    syncFade()
    viewport.addEventListener('scroll', onScroll, { passive: true })
    const observer = new ResizeObserver(() => {
      if (followedTop !== null) {
        follow()
      }
      syncFade()
    })
    observer.observe(content)
    observer.observe(viewport)
    return () => {
      observer.disconnect()
      viewport.removeEventListener('scroll', onScroll)
      delete viewport.dataset.scrollFade
    }
  }, [contentRef, enabled, viewportRef])
}
