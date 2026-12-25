import { serializeVisibleRangeText } from '../../../../../shared/markdown/markdown-math-selection'
import {
  collectSelectedFormulas,
  formulaHasVisibleOverlap,
  trimZeroOverlapFormulaEndpoints
} from '../../../../../shared/markdown/markdown-math-overlap'
import { formatNativeChatQuote } from '../../../../../shared/native-chat/input/quotes/native-chat-quote-selection'
import {
  createStyleCaches,
  elementPreservesNewlines,
  isCollapsibleWhitespaceOnly,
  isHiddenLeaf,
  isSelectableElement,
  enclosingClosedDetailsBody,
  type StyleCaches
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
    anchorText.trim().length > 0 &&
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
  '[data-native-chat-secret], [data-annotation-ignore], button, .sr-only, .select-none, svg, .katex-mathml, .vlist-s'
const ZERO_WIDTH_RE = /[\u200b\ufeff]+/g

function isIgnoredAriaHidden(element: Element): boolean {
  const hidden = element.closest('[aria-hidden="true"]')
  if (!hidden) {
    return false
  }
  // KaTeX hides its visual layer from screen readers; keep it indexed when no outer ancestor hides the formula.
  const isFormulaVisual =
    hidden.classList.contains('katex-html') &&
    hidden.closest('[data-math-source]') !== null &&
    hidden.parentElement?.closest('[aria-hidden="true"]') === null
  return !isFormulaVisual
}

function isSkippableEdgeSpan(node: Text, range: Range, styles: StyleCaches): boolean {
  const start = node === range.startContainer ? range.startOffset : 0
  const end = node === range.endContainer ? range.endOffset : node.length
  if (start >= end) {
    return true
  }
  const parent = node.parentElement
  if (!parent || elementPreservesNewlines(parent, styles)) {
    return false
  }
  return isCollapsibleWhitespaceOnly(node.data.slice(start, end))
}

function normalizeFormulaRange(root: HTMLElement, range: Range, styles: StyleCaches): Range | null {
  const working = range.cloneRange()
  const ancestor = working.commonAncestorContainer
  let container = ancestor instanceof Element ? ancestor : ancestor.parentElement
  if (!container || !root.contains(container)) {
    return null
  }
  const containingFormula = container.closest<HTMLElement>('[data-math-source]')
  if (containingFormula && root.contains(containingFormula)) {
    if (
      isHiddenLeaf(containingFormula, styles) ||
      !isSelectableElement(containingFormula, styles) ||
      enclosingClosedDetailsBody(containingFormula, styles) ||
      !formulaHasVisibleOverlap(working, containingFormula)
    ) {
      return null
    }
    working.selectNodeContents(containingFormula)
    return working
  }
  const trim = trimZeroOverlapFormulaEndpoints(working)
  if (trim?.empty) {
    return null
  }
  if (trim) {
    working.setStart(trim.startNode, trim.startOffset)
    working.setEnd(trim.endNode, trim.endOffset)
    const trimmedAncestor = working.commonAncestorContainer
    container = trimmedAncestor instanceof Element ? trimmedAncestor : trimmedAncestor.parentElement
    if (working.collapsed || !container || !root.contains(container)) {
      return null
    }
  }
  const formulas = collectSelectedFormulas(container, working, styles)
  const firstFormula = formulas[0]
  const lastFormula = formulas.at(-1)
  if (firstFormula?.contains(working.startContainer)) {
    working.setStartBefore(firstFormula)
  }
  if (lastFormula?.contains(working.endContainer)) {
    working.setEndAfter(lastFormula)
  }
  return working
}

export function indexAnnotationText(root: HTMLElement, styles = createStyleCaches()) {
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
      !isIgnoredAriaHidden(parent) &&
      !(parent.closest('[data-math-source]') && !node.data.replace(ZERO_WIDTH_RE, '')) &&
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
  const styles = createStyleCaches()
  const workingRange = normalizeFormulaRange(root, range, styles)
  if (!workingRange) {
    return null
  }
  const { text, spans } = indexAnnotationText(root, styles)
  const selected = spans.filter(({ node }) => workingRange.intersectsNode(node))
  let firstIndex = 0
  let lastIndex = selected.length - 1
  while (
    firstIndex <= lastIndex &&
    isSkippableEdgeSpan(selected[firstIndex].node, workingRange, styles)
  ) {
    firstIndex += 1
  }
  while (
    lastIndex >= firstIndex &&
    isSkippableEdgeSpan(selected[lastIndex].node, workingRange, styles)
  ) {
    lastIndex -= 1
  }
  if (firstIndex > lastIndex) {
    return null
  }
  const first = selected[firstIndex]
  const last = selected[lastIndex]
  const startOffset =
    first.start + (workingRange.startContainer === first.node ? workingRange.startOffset : 0)
  const endOffset =
    workingRange.endContainer === last.node ? last.start + workingRange.endOffset : last.end
  const anchorText = text.slice(startOffset, endOffset)
  const quote = serializeVisibleRangeText(workingRange, root)
  return quote.trim() && anchorText.trim()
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
