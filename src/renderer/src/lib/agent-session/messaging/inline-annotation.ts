import { isRecord } from '#shared/validation/record'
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

function isValidAnchorFields(value: Record<string, unknown>): value is {
  messageId: string
  quote: string
  anchorText?: string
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
    anchorText.trim().length > 0 &&
    typeof startOffset === 'number' &&
    Number.isSafeInteger(startOffset) &&
    startOffset >= 0 &&
    Number.isSafeInteger(endOffset) &&
    endOffset === startOffset + anchorText.length
  )
}

export function isValidAnnotationAnchor(value: unknown): value is AnnotationAnchor {
  return isRecord(value) && isValidAnchorFields(value)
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

export function parseInlineAnnotations(value: unknown): InlineAnnotation[] {
  if (!Array.isArray(value)) {
    return []
  }
  const annotations = new Map<string, InlineAnnotation>()
  for (const item of value) {
    if (!isRecord(item)) {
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
