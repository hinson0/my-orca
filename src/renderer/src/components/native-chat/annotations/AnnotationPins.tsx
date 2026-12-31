import { useLayoutEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { createDomTextSearchHighlights } from '@/lib/text-search/dom-text-search-highlights'
import { resolveAnnotationRange, indexAnnotationText } from './inline-annotation'
import { placeAnnotationPin, type PinBox } from './annotation-pin-placement'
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

const SCROLL_CLIP_SELECTOR = '[data-native-chat-code-content], [data-math-source]'

function toLocalBox(rect: DOMRect, origin: DOMRect, clip?: DOMRect): PinBox | null {
  if (rect.width <= 0 && rect.height <= 0) {
    return null
  }
  const left = clip ? Math.max(rect.left, clip.left) : rect.left
  const right = clip ? Math.min(rect.right, clip.right) : rect.right
  const top = clip ? Math.max(rect.top, clip.top) : rect.top
  const bottom = clip ? Math.min(rect.bottom, clip.bottom) : rect.bottom
  if (right <= left || bottom <= top) {
    return null
  }
  return {
    left: left - origin.left,
    top: top - origin.top,
    right: right - origin.left,
    bottom: bottom - origin.top
  }
}

function scrollClipOf(node: Node): DOMRect | undefined {
  const el = node instanceof Element ? node : node.parentElement
  const scroller = el?.closest<HTMLElement>(SCROLL_CLIP_SELECTOR)
  return scroller ? scroller.getBoundingClientRect() : undefined
}

function collectOccupiedBoxes(body: HTMLElement, origin: DOMRect): PinBox[] {
  const boxes: PinBox[] = []
  const doc = body.ownerDocument
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  const measure = doc.createRange()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue || !node.nodeValue.trim()) {
      continue
    }
    if (node.parentElement?.closest('[data-annotation-ignore]')) {
      continue
    }
    const clip = scrollClipOf(node)
    measure.selectNodeContents(node)
    for (const rect of measure.getClientRects()) {
      const box = toLocalBox(rect, origin, clip)
      if (box) {
        boxes.push(box)
      }
    }
  }
  for (const control of body.querySelectorAll<HTMLElement>('button')) {
    if (control.closest('[data-annotation-ignore]')) {
      continue
    }
    const box = toLocalBox(control.getBoundingClientRect(), origin)
    if (box) {
      boxes.push(box)
    }
  }
  return boxes
}

function visibleSelectionBoxes(range: Range, origin: DOMRect): { boxes: PinBox[]; clip?: DOMRect } {
  const clip = scrollClipOf(range.startContainer)
  const boxes: PinBox[] = []
  for (const rect of range.getClientRects()) {
    const box = toLocalBox(rect, origin, clip)
    if (box) {
      boxes.push(box)
    }
  }
  return { boxes, clip }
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
    let layoutFrame = 0
    const layout = (): void => {
      const origin = row.getBoundingClientRect()
      const visible: { pin: HTMLElement; boxes: PinBox[]; clip?: DOMRect }[] = []
      // Unhide before measuring so pins waking from display:none have real dimensions.
      for (const [pin, range] of resolved) {
        const { boxes, clip } = visibleSelectionBoxes(range, origin)
        pin.hidden = boxes.length === 0
        if (boxes.length > 0) {
          visible.push({ pin, boxes, clip })
        }
      }
      if (visible.length === 0) {
        return
      }
      const occupied = collectOccupiedBoxes(body, origin)
      const taken: PinBox[] = []
      for (const { pin, boxes, clip } of visible) {
        const slot = placeAnnotationPin({
          originWidth: origin.width,
          selectionRects: boxes,
          occupied,
          width: pin.offsetWidth,
          height: pin.offsetHeight,
          taken,
          bounds: clip
            ? {
                minX: Math.max(0, clip.left - origin.left),
                maxX: Math.min(origin.width, clip.right - origin.left),
                minY: clip.top - origin.top
              }
            : undefined
        })
        const left = `${slot.x}px`
        const top = `${slot.y}px`
        if (pin.style.left !== left) {
          pin.style.left = left
        }
        if (pin.style.top !== top) {
          pin.style.top = top
        }
        pin.toggleAttribute('data-crowded', slot.crowded)
      }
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
    resize.observe(row)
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
            size="annotation-pin"
            className="pointer-events-auto absolute z-10"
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
