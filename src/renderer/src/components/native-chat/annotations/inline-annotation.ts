import { serializeVisibleRangeText } from '../../../../../shared/markdown/markdown-math-selection'
import { formatNativeChatQuote } from '../../../../../shared/native-chat/input/quotes/native-chat-quote-selection'
import {
  createStyleCaches,
  isHiddenLeaf,
  isSelectableElement,
  enclosingClosedDetailsBody
} from '../../../../../shared/native-chat/input/quotes/selection-dom-visibility'

export type AnnotationAnchor = {
  readonly messageId: string
  readonly startOffset: number
  readonly endOffset: number
  readonly quote: string
  /** Text nodes alone omit the visible separators between blocks and cells. */
  readonly anchorText?: string
}

export type InlineAnnotation = AnnotationAnchor & {
  readonly id: string
  readonly comment: string
}

function isValidAnchorFields(value: Record<string, unknown>): value is {
  messageId: string
  quote: string
  anchorText: string
  startOffset: number
  endOffset: number
} {
  const { messageId, quote, startOffset, endOffset } = value
  const anchorText = value.anchorText === undefined ? quote : value.anchorText
  return (
    typeof messageId === 'string' &&
    messageId.trim().length > 0 &&
    typeof quote === 'string' &&
    quote.trim().length > 0 &&
    typeof anchorText === 'string' &&
    anchorText.length > 0 &&
    Number.isSafeInteger(startOffset) &&
    (startOffset as number) >= 0 &&
    Number.isSafeInteger(endOffset) &&
    endOffset === (startOffset as number) + anchorText.length
  )
}

export function isValidAnnotationAnchor(value: unknown): value is AnnotationAnchor {
  return (
    !!value && typeof value === 'object' && isValidAnchorFields(value as Record<string, unknown>)
  )
}

export function sameInlineAnnotations(
  left: readonly InlineAnnotation[] | undefined,
  right: readonly InlineAnnotation[] | undefined
): boolean {
  if (left === right) {
    return true
  }
  const a = left ?? []
  const b = right ?? []
  if (a.length !== b.length) {
    return false
  }
  return a.every(
    (item, index) =>
      item.id === b[index].id &&
      item.messageId === b[index].messageId &&
      item.startOffset === b[index].startOffset &&
      item.endOffset === b[index].endOffset &&
      item.quote === b[index].quote &&
      item.anchorText === b[index].anchorText &&
      item.comment === b[index].comment
  )
}

const ignored =
  '[data-native-chat-secret], [data-annotation-ignore], button, [aria-hidden=true], .sr-only, .select-none, svg'

export function indexAnnotationText(root: HTMLElement) {
  const styles = createStyleCaches()
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const spans: { node: Text; start: number; end: number }[] = []
  let text = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (
      node instanceof Text &&
      node.length &&
      parent &&
      !parent.closest(ignored) &&
      !isHiddenLeaf(parent, styles) &&
      isSelectableElement(parent, styles) &&
      !enclosingClosedDetailsBody(node, styles)
    ) {
      const start = text.length
      text += node.data
      spans.push({ node, start, end: text.length })
    }
  }
  return { text, spans }
}

export function captureAnnotationAnchor(
  root: HTMLElement,
  messageId: string,
  range: Range
): AnnotationAnchor | null {
  if (range.collapsed || !root.contains(range.commonAncestorContainer)) {
    return null
  }
  const { text, spans } = indexAnnotationText(root)
  const selected = spans.filter(({ node }) => range.intersectsNode(node))
  const first = selected[0]
  const last = selected.at(-1)
  if (!first || !last) {
    return null
  }
  const startOffset = first.start + (range.startContainer === first.node ? range.startOffset : 0)
  const endOffset = range.endContainer === last.node ? last.start + range.endOffset : last.end
  const anchorText = text.slice(startOffset, endOffset)
  const quote = serializeVisibleRangeText(range, root)
  return quote.trim() && anchorText
    ? { messageId, quote, startOffset, endOffset, ...(anchorText !== quote && { anchorText }) }
    : null
}

export function resolveAnnotationRange(
  root: HTMLElement,
  messageId: string,
  anchor: AnnotationAnchor,
  index = indexAnnotationText(root)
): Range | null {
  if (messageId !== anchor.messageId || !anchor.quote.trim()) {
    return null
  }
  const { text, spans } = index
  const quote = anchor.anchorText ?? anchor.quote
  let start = anchor.startOffset
  if (text.slice(start, anchor.endOffset) !== quote) {
    start = text.indexOf(quote)
    if (start < 0 || text.includes(quote, start + 1)) {
      return null
    }
  }
  const end = start + quote.length
  const first = spans.find((span) => span.end > start)
  const last = spans.find((span) => span.end >= end)
  if (!first || !last) {
    return null
  }
  const range = root.ownerDocument.createRange()
  range.setStart(first.node, start - first.start)
  range.setEnd(last.node, end - last.start)
  return range
}

export function parseInlineAnnotations(value: unknown): InlineAnnotation[] {
  if (!Array.isArray(value)) {
    return []
  }
  const annotations = new Map<string, InlineAnnotation>()
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') {
      continue
    }
    const item = raw as Record<string, unknown>
    const { id, comment } = item
    if (
      typeof id === 'string' &&
      id.trim().length > 0 &&
      typeof comment === 'string' &&
      comment.trim().length > 0 &&
      isValidAnchorFields(item)
    ) {
      const normalizedId = id.trim()
      const anchorText = item.anchorText === undefined ? item.quote : (item.anchorText as string)
      annotations.set(normalizedId, {
        id: normalizedId,
        messageId: item.messageId.trim(),
        quote: item.quote,
        ...(anchorText !== item.quote && { anchorText }),
        startOffset: item.startOffset,
        endOffset: item.endOffset,
        comment: comment.trim()
      })
    }
  }
  return [...annotations.values()]
}

export function withInlineAnnotations(
  text: string,
  annotations?: readonly InlineAnnotation[]
): string {
  if (!annotations?.length) {
    return text
  }
  const parts = annotations.map(
    ({ quote, comment }, index) =>
      `${index + 1}.\n${formatNativeChatQuote(quote).trimEnd()}\n${comment}`
  )
  if (text.trim()) {
    parts.push(text)
  }
  return parts.join('\n\n')
}
