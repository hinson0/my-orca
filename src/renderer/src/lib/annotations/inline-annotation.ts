import { isPlainRecord } from '#shared/validation/plain-record'
import { formatNativeChatQuote } from '#shared/native-chat/input/quotes/native-chat-quote-selection'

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

function isValidAnchorFields(value: Record<string, unknown>): value is AnnotationAnchor {
  const { messageId, quote, startOffset, endOffset } = value
  const anchorText = value.anchorText === undefined ? quote : value.anchorText
  return (
    typeof messageId === 'string' &&
    messageId.trim().length > 0 &&
    typeof quote === 'string' &&
    quote.trim().length > 0 &&
    typeof anchorText === 'string' &&
    anchorText.trim().length > 0 &&
    typeof startOffset === 'number' &&
    Number.isSafeInteger(startOffset) &&
    startOffset >= 0 &&
    Number.isSafeInteger(endOffset) &&
    endOffset === startOffset + anchorText.length
  )
}

export function isValidAnnotationAnchor(value: unknown): value is AnnotationAnchor {
  return isPlainRecord(value) && isValidAnchorFields(value)
}

export function sameInlineAnnotation(
  item: InlineAnnotation,
  other: InlineAnnotation | undefined
): boolean {
  return (
    item.id === other?.id &&
    item.messageId === other.messageId &&
    item.startOffset === other.startOffset &&
    item.endOffset === other.endOffset &&
    item.quote === other.quote &&
    item.anchorText === other.anchorText &&
    item.comment === other.comment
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
  return a.length === b.length && a.every((item, index) => sameInlineAnnotation(item, b[index]))
}

export function parseInlineAnnotations(value: unknown): InlineAnnotation[] {
  if (!Array.isArray(value)) {
    return []
  }
  const annotations = new Map<string, InlineAnnotation>()
  for (const item of value) {
    if (!isPlainRecord(item)) {
      continue
    }
    const { id, comment } = item
    if (
      typeof id === 'string' &&
      id.trim().length > 0 &&
      typeof comment === 'string' &&
      comment.trim().length > 0 &&
      isValidAnchorFields(item)
    ) {
      const normalizedId = id.trim()
      const anchorText = item.anchorText ?? item.quote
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
