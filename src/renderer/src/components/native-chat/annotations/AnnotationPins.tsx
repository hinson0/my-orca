import { useLayoutEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { createDomTextSearchHighlights } from '@/lib/text-search/dom-text-search-highlights'
import { resolveAnnotationRange, indexAnnotationText } from './inline-annotation'
import {
  ANNOTATION_SOURCE,
  deleteAnnotationPinRange,
  registerAnnotationPinRange,
  useAnnotationEditor,
  type AnnotationPinItem
} from './AnnotationProvider'
import './annotation-pins.css'

const pinAnchor = (item: AnnotationPinItem) =>
  item.kind === 'saved' ? item.annotation : item.anchor

const highlights = createDomTextSearchHighlights({
  match: 'native-chat-annotation',
  active: 'native-chat-annotation-active'
})

export function AnnotationPins({ messageId }: { messageId: string }): React.JSX.Element | null {
  const editor = useAnnotationEditor()
  const t = useTranslate()
  const pins = useRef<HTMLDivElement>(null)
  const annotations = editor?.pins
  useLayoutEffect(() => {
    const container = pins.current
    const row = container?.parentElement
    const body = row?.querySelector<HTMLElement>(ANNOTATION_SOURCE)
    if (!container || !row || !body || !annotations) {
      return
    }
    const instance = {}
    const resolved = new Map<HTMLElement, Range>()
    let layoutFrame = 0
    const layout = (): void => {
      const visible: { pin: HTMLElement; center: number }[] = []
      // Unhide before measuring so pins waking from display:none have real dimensions.
      for (const [pin, range] of resolved) {
        const line = Array.from(range.getClientRects()).find(
          (rect) => rect.width > 0 || rect.height > 0
        )
        pin.hidden = !line
        if (line) {
          visible.push({ pin, center: line.top + line.height / 2 })
        }
      }
      // Keep pins in flow so even a stack on the last line reserves space before the next row.
      visible.sort((a, b) => a.center - b.center)
      const heights = visible.map(({ pin }) => pin.getBoundingClientRect().height)
      const rawGap = Number.parseFloat(getComputedStyle(container).rowGap)
      const gap = Number.isFinite(rawGap) ? rawGap : 0
      let next = container.getBoundingClientRect().top
      visible.forEach(({ pin, center }, index) => {
        const height = heights[index]
        const offset = Math.max(0, center - height / 2 - next)
        const order = String(index)
        const marginTop = `${offset}px`
        if (pin.style.order !== order) {
          pin.style.order = order
        }
        if (pin.style.marginTop !== marginTop) {
          pin.style.marginTop = marginTop
        }
        next += offset + height + gap
      })
    }
    const scheduleLayout = (): void => {
      if (layoutFrame === 0) {
        layoutFrame = requestAnimationFrame(() => {
          layoutFrame = 0
          layout()
        })
      }
    }
    const rebuild = (): void => {
      const index = indexAnnotationText(body)
      resolved.clear()
      for (const pin of container.querySelectorAll<HTMLElement>('[data-annotation-pin]')) {
        const item = annotations[Number(pin.dataset.annotationPin) - 1]
        if (!item) {
          pin.hidden = true
          deleteAnnotationPinRange(pin)
          continue
        }
        const range = resolveAnnotationRange(body, messageId, pinAnchor(item), index)
        pin.hidden = !range
        if (range) {
          resolved.set(pin, range)
          registerAnnotationPinRange(pin, range)
        } else {
          deleteAnnotationPinRange(pin)
        }
      }
      highlights.setMatches(instance, [...resolved.values()])
      layout()
    }
    rebuild()
    const changes = new MutationObserver(rebuild)
    changes.observe(body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['hidden', 'open', 'aria-hidden', 'class', 'style']
    })
    const resize = new ResizeObserver(scheduleLayout)
    resize.observe(body)
    body.addEventListener('scroll', scheduleLayout, true)
    return () => {
      if (layoutFrame !== 0) {
        cancelAnimationFrame(layoutFrame)
      }
      changes.disconnect()
      resize.disconnect()
      body.removeEventListener('scroll', scheduleLayout, true)
      highlights.clear(instance)
    }
  }, [annotations, messageId])
  if (!editor || !annotations?.some((item) => pinAnchor(item).messageId === messageId)) {
    return null
  }
  return (
    <div
      ref={pins}
      data-annotation-pins=""
      data-annotation-ignore=""
      data-native-chat-find-skip=""
      className="flex flex-col items-end gap-0.5 self-start pl-2 select-none"
    >
      {annotations.map((item, index) => {
        if (pinAnchor(item).messageId !== messageId) {
          return null
        }
        return (
          <Button
            key={item.kind === 'saved' ? item.annotation.id : 'draft'}
            type="button"
            variant="media-note"
            size="annotation-pin"
            aria-label={t('components.native-chat.annotation.edit', 'Edit annotation {{number}}', {
              number: index + 1
            })}
            data-annotation-pin={index + 1}
            data-annotation-id={item.kind === 'saved' ? item.annotation.id : undefined}
            data-annotation-draft={item.kind === 'draft' ? '' : undefined}
            onClick={() => item.kind === 'saved' && editor.openPin(item.annotation.id)}
          >
            {index + 1}
          </Button>
        )
      })}
    </div>
  )
}
