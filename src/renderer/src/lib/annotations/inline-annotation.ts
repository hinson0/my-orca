import { isPlainRecord } from '#shared/validation/plain-record'
import { isTokenSafe } from '#shared/native-chat/input/composer/native-chat-reported-skill'
import { formatNativeChatQuote } from '#shared/native-chat/input/quotes/native-chat-quote-selection'

export type AnnotationAnchor = {
  readonly messageId: string
  readonly startOffset: number
  readonly endOffset: number
  readonly quote: string
  /** Text nodes alone omit the visible separators between blocks and cells. */
  readonly anchorText?: string
}

export type AnnotationSkill = {
  /** UTF-16 offset in the comment, independent of the quote's anchor. */
  readonly offset: number
  readonly token: string
  readonly path: string
  readonly filePath: string
}

export type InlineAnnotation = AnnotationAnchor & {
  readonly id: string
  readonly comment: string
  readonly skills?: readonly AnnotationSkill[]
}

export function annotationSkillMatches(comment: string, offset: number, token: string): boolean {
  return comment.startsWith(token, offset) && !/[\w:-]/.test(comment.charAt(offset + token.length))
}

export function annotationComment(
  raw: string,
  picks: unknown
): Pick<InlineAnnotation, 'comment' | 'skills'> {
  const comment = raw.trim()
  const skills: AnnotationSkill[] = []
  const leading = raw.length - raw.trimStart().length
  let end = 0
  for (const pick of Array.isArray(picks) ? picks : []) {
    if (!isPlainRecord(pick)) {
      continue
    }
    const { offset, token, path, filePath } = pick
    if (
      typeof offset === 'number' &&
      Number.isSafeInteger(offset) &&
      offset >= end &&
      typeof token === 'string' &&
      /^[/$]/.test(token) &&
      isTokenSafe(token.slice(1)) &&
      annotationSkillMatches(raw, offset, token) &&
      typeof path === 'string' &&
      typeof filePath === 'string'
    ) {
      skills.push({ offset: offset - leading, token, path, filePath })
      end = offset + token.length
    }
  }
  return { comment, skills: skills.length ? skills : undefined }
}

function sameSkills(
  a: readonly AnnotationSkill[] = [],
  b: readonly AnnotationSkill[] = []
): boolean {
  return (
    a.length === b.length &&
    a.every(({ offset, token, path, filePath }, index) => {
      const other = b[index]
      return (
        offset === other.offset &&
        token === other.token &&
        path === other.path &&
        filePath === other.filePath
      )
    })
  )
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
    item.comment === other.comment &&
    sameSkills(item.skills, other.skills)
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
    const { id, comment, skills } = item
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
        ...annotationComment(comment, skills)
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
