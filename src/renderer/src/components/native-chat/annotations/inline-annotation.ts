import { serializeVisibleRangeText } from '../../../../../shared/markdown/markdown-math-selection'
import { formatNativeChatQuote } from '../../../../../shared/native-chat/input/quotes/native-chat-quote-selection'
import {
  createStyleCaches,
  isHiddenLeaf,
  isSelectableElement,
  enclosingClosedDetailsBody
} from '../../../../../shared/native-chat/input/quotes/selection-dom-visibility'

export type AnnotationAnchor = {
  messageId: string
  startOffset: number
  endOffset: number
  quote: string
  /** Text nodes alone omit the visible separators between blocks and cells. */
  anchorText?: string
}

export type InlineAnnotation = AnnotationAnchor & { id: string; comment: string }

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
  const annotations = new Map<string, InlineAnnotation>()
  if (Array.isArray(value)) {
    for (const item of value) {
      if (!item || typeof item !== 'object') {
        continue
      }
      const { id, messageId, quote, anchorText = quote, startOffset, endOffset, comment } = item
      if (
        typeof id === 'string' &&
        id &&
        typeof messageId === 'string' &&
        messageId &&
        typeof quote === 'string' &&
        quote.trim() &&
        typeof comment === 'string' &&
        comment.trim() &&
        Number.isSafeInteger(startOffset) &&
        startOffset >= 0 &&
        Number.isSafeInteger(endOffset) &&
        typeof anchorText === 'string' &&
        anchorText.length > 0 &&
        endOffset === startOffset + anchorText.length
      ) {
        annotations.set(id, {
          id,
          messageId,
          quote,
          ...(anchorText !== quote && { anchorText }),
          startOffset,
          endOffset,
          comment: comment.trim()
        })
      }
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
