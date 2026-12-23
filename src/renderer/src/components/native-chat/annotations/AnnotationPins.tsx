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

function placePin(origin: DOMRect, line: DOMRect, pin: HTMLElement, taken: DOMRect[]): DOMRect {
  const { offsetWidth: width, offsetHeight: height } = pin
  const start = Math.max(0, Math.min(origin.width - width, line.right - origin.left - height / 2))
  const slot = new DOMRect(start, line.top - origin.top - height * 0.75, width, height)
  // Repeated selections can share the same end point. Wrap a full line within the row.
  for (;;) {
    const collision = taken.find(
      (box) =>
        box.top < slot.bottom &&
        box.bottom > slot.top &&
        box.left < slot.right &&
        box.right > slot.left
    )
    if (!collision) {
      break
    }
    slot.x = collision.right + 2
    if (slot.right > origin.width) {
      slot.x = 0
      slot.y += height + 2
    }
  }
  taken.push(slot)
  return slot
}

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
    const layout = (): void => {
      const bounds = row.getBoundingClientRect()
      const visible: { pin: HTMLElement; line: DOMRect }[] = []
      // Unhide before measuring so pins waking from display:none have real dimensions.
      for (const [pin, range] of resolved) {
        const line = range.getClientRects()[0]
        pin.hidden = !line
        if (line) {
          visible.push({ pin, line })
        }
      }
      const positions: DOMRect[] = []
      for (const { pin, line } of visible) {
        const slot = placePin(bounds, line, pin, positions)
        pin.style.left = `${slot.x}px`
        pin.style.top = `${slot.y}px`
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
    const resize = new ResizeObserver(layout)
    resize.observe(row)
    resize.observe(body)
    body.addEventListener('scroll', layout, true)
    return () => {
      changes.disconnect()
      resize.disconnect()
      body.removeEventListener('scroll', layout, true)
      highlights.clear(instance)
    }
  }, [annotations, messageId])
  if (!editor || !annotations?.some((item) => pinAnchor(item).messageId === messageId)) {
    return null
  }
  return (
    <div
      ref={pins}
      data-annotation-ignore=""
      data-native-chat-find-skip=""
      className="pointer-events-none absolute inset-0 select-none"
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
            size="icon-xs"
            className="pointer-events-auto absolute z-10 h-4 min-w-4 w-auto rounded-full px-1 text-3xs font-semibold tabular-nums shadow-xs focus-visible:ring-2 focus-visible:ring-ring"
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
