import type { InlineAnnotation } from './inline-annotation'

type SelectionComment = Readonly<Pick<InlineAnnotation, 'quote' | 'comment'>>
type NonEmptySelectionComments = readonly [SelectionComment, ...SelectionComment[]]

export type SelectionMessage =
  | {
      readonly kind: 'side-question'
      readonly annotations: readonly SelectionComment[]
      readonly selectionQuote: string
      readonly text: string
    }
  | {
      readonly kind: 'annotations'
      readonly annotations: NonEmptySelectionComments
      readonly selectionQuote?: undefined
      readonly text: string
    }

const SIDE = 'Side question'
const BODY = 'Additional message'
const annotation = (number: number) => `Inline annotation ${number}`

// Widen the delimiter instead of escaping the user's Markdown or counting bytes across transports.
function sectionPrefix(text: string, annotations: readonly SelectionComment[]): string {
  const used = new Set<number>()
  for (const source of [text, ...annotations.map((item) => item.comment)]) {
    for (const match of source.matchAll(/^:{3,}(?= )/gm)) {
      used.add(match[0].length)
    }
  }
  let width = 3
  while (used.has(width)) {
    width++
  }
  return `${':'.repeat(width)} `
}

function quoted(quote: string): string {
  return quote
    .split(/\r\n|[\r\n\u2028\u2029]/)
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n')
}

function nonEmptyComments(items: readonly SelectionComment[]): NonEmptySelectionComments | null {
  return items.length > 0 ? [items[0], ...items.slice(1)] : null
}

export function withInlineAnnotations(
  text: string,
  annotations: readonly SelectionComment[] = [],
  selectionQuote?: string
): string {
  const sideQuote = selectionQuote?.trim() && text.trim() ? selectionQuote : undefined
  if (!annotations.length && !sideQuote) {
    return text
  }
  const prefix = sectionPrefix(text, annotations)
  const sections = annotations.map(
    ({ quote, comment }, index) => `${annotation(index + 1)}\n${quoted(quote)}\n\n${comment}`
  )
  if (sideQuote) {
    sections.push(`${SIDE}\n${quoted(sideQuote)}\n\n${text}`)
  } else if (text.trim()) {
    sections.push(`${BODY}\n${text}`)
  }
  return prefix + sections.join(`\n\n${prefix}`)
}

function readQuote(lines: string[]): string | null {
  if (!lines.every((line) => line === '>' || line.startsWith('> '))) {
    return null
  }
  const quote = lines.map((line) => line.slice(2)).join('\n')
  return quote.trim() ? quote : null
}

export function parseSelectionMessage(source: string): SelectionMessage | null {
  if (/^1\.\r?\n> /.test(source)) {
    return legacyAnnotations(source.replaceAll('\r\n', '\n'))
  }
  const prefix = /^:{3,} /.exec(source)?.[0]
  if (!prefix) {
    return null
  }
  const sections = source.slice(prefix.length).replaceAll('\r\n', '\n').split(`\n\n${prefix}`)
  const annotations: SelectionComment[] = []
  for (const [index, section] of sections.entries()) {
    const [head, ...lines] = section.split('\n')
    const last = index === sections.length - 1
    if (head === BODY && last) {
      const nonEmpty = nonEmptyComments(annotations)
      if (!nonEmpty) {
        return null
      }
      // Stripping `[Image #N]` markers from a delivered image-only body leaves no lines under BODY.
      if (lines.length === 0) {
        return { kind: 'annotations', annotations: nonEmpty, text: '' }
      }
      const body = lines.join('\n')
      return body.trim() ? { kind: 'annotations', annotations: nonEmpty, text: body } : null
    }
    const end = lines.indexOf('')
    if (end < 1) {
      return null
    }
    const quote = readQuote(lines.slice(0, end))
    const comment = lines.slice(end + 1).join('\n')
    if (!quote || !comment.trim()) {
      return null
    }
    if (head === SIDE && last) {
      return { kind: 'side-question', annotations, selectionQuote: quote, text: comment }
    }
    if (head !== annotation(index + 1)) {
      return null
    }
    annotations.push({ quote, comment })
  }
  const nonEmpty = nonEmptyComments(annotations)
  return nonEmpty ? { kind: 'annotations', annotations: nonEmpty, text: '' } : null
}

export function parseLoneSideQuestion(
  source: string
): Extract<SelectionMessage, { readonly kind: 'side-question' }> | null {
  const selection = parseSelectionMessage(source)
  return selection?.kind === 'side-question' && !selection.annotations.length ? selection : null
}

function shortKeyHash(value: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

type KeyedSelectionComment = SelectionComment & { readonly key: string }

export function selectionMessageItems(selection: SelectionMessage): KeyedSelectionComment[] {
  const seen = new Map<string, number>()
  const items =
    selection.kind === 'side-question'
      ? [...selection.annotations, { quote: selection.selectionQuote, comment: selection.text }]
      : selection.annotations
  return items.map((item) => {
    const hash = shortKeyHash(`${item.quote}\0${item.comment}`)
    const count = seen.get(hash) ?? 0
    seen.set(hash, count + 1)
    return { ...item, key: `${hash}:${count}` }
  })
}

export function selectionMessageWords(source: string): string | null {
  const selection = parseSelectionMessage(source)
  return selection
    ? [...selection.annotations.map((item) => item.comment), selection.text]
        .filter(Boolean)
        .join('\n\n')
    : null
}

// Old sends have no body marker. Only the last note's first blank line can separate extra prose.
function legacyAnnotations(source: string): SelectionMessage | null {
  const sections = source.split(/\n\n(?=\d+\.\n> )/)
  const annotations: SelectionComment[] = []
  let text = ''
  for (const [index, section] of sections.entries()) {
    const [head, ...lines] = section.split('\n')
    const end = lines.findIndex((line) => line !== '>' && !line.startsWith('> '))
    if (head !== `${index + 1}.` || end < 1 || !lines[end].trim()) {
      return null
    }
    const quote = readQuote(lines.slice(0, end))
    if (!quote) {
      return null
    }
    let comment = lines.slice(end).join('\n')
    const gap = comment.indexOf('\n\n')
    if (gap !== -1 && index === sections.length - 1) {
      text = comment.slice(gap + 2)
      comment = comment.slice(0, gap)
    }
    annotations.push({ quote, comment })
  }
  const nonEmpty = nonEmptyComments(annotations)
  return nonEmpty ? { kind: 'annotations', annotations: nonEmpty, text } : null
}
