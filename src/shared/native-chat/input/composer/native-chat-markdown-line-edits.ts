import { indentListItem, listLineBreak } from './native-chat-markdown-list-items'
import {
  columns,
  fencedLines,
  type FencedBlock,
  leadingSpace,
  lineAt,
  mapOffset,
  type MarkdownTextChange
} from './native-chat-markdown-lines'

export type { MarkdownTextChange } from './native-chat-markdown-lines'

/** Plain-text edits for the composer's line keys, so the text stays exactly what the agent gets. */
export type MarkdownTextEdit = {
  /** Sorted. */
  changes: MarkdownTextChange[]
  /** In the edited text. */
  selection: { start: number; end: number }
}

const INDENT = '  '

/** The fenced code block holding the line at `offset`, read from the top; null on its closing fence. */
function codeBlockAt(text: string, offset: number): FencedBlock | null {
  const target = lineAt(text, offset).start
  for (const { line, block, closes } of fencedLines(text)) {
    if (line.start === target) {
      return closes ? null : block
    }
  }
  return null
}

/** Only an otherwise empty, top-level line can start a paired fence. */
export function markdownFenceInput(
  text: string,
  caret: number,
  typed: string
): 'prefix' | 'expand' | null {
  const line = lineAt(text, caret)
  const marker = line.text + typed
  if (caret !== line.end || !/^`{1,3}$/.test(marker) || codeBlockAt(text, caret)) {
    return null
  }
  return marker.length === 3 ? 'expand' : 'prefix'
}

/** Only a selection entirely between two matched fence lines is a code-body edit. */
export function markdownCodeBody(text: string, start: number, end: number) {
  for (const { line, block, closes } of fencedLines(text)) {
    if (line.start > end && closes && block && start > block.open.end) {
      return { ...block, close: line }
    }
    if (line.start > start && (!block || block.open.end >= start)) {
      break
    }
  }
  return null
}

export function emptyMarkdownFence(text: string, start: number, end: number) {
  const block = markdownCodeBody(text, start, end)
  if (!block || !block.open.text.startsWith('```') || block.close.start !== block.open.end + 2) {
    return null
  }
  return { from: block.open.start, to: block.close.end }
}

export function markdownFenceUpgrade(
  text: string,
  start: number,
  end: number,
  paste: string
): MarkdownTextChange[] {
  if (!paste.includes('`')) {
    return []
  }
  const block = markdownCodeBody(text, start, end)
  if (!block || !block.fence.marker.startsWith('`')) {
    return []
  }
  const { open, close, fence } = block
  // Include both joins: a paste can complete a run already started at the caret.
  let left = start
  let right = end
  while (text[left - 1] === '`') {
    left--
  }
  while (text[right] === '`') {
    right++
  }
  const body = text.slice(left, start) + paste + text.slice(end, right)
  let width = fence.marker.length
  for (const [run] of body.matchAll(/`{3,}/g)) {
    width = Math.max(width, run.length + 1)
  }
  if (width === fence.marker.length) {
    return []
  }
  return [open, close].map((line) => {
    const from = line.start + line.text.indexOf(fence.marker)
    let to = from + fence.marker.length
    while (text[to] === '`') {
      to++
    }
    return { from, to, text: '`'.repeat(width) }
  })
}

/** A new line that keeps the indent, or two blank lines ending an unclosed block close its fence. */
function codeLineBreak(text: string, start: number, end: number, block: FencedBlock) {
  const line = lineAt(text, start)
  const above = line.start > block.open.start ? lineAt(text, line.start - 1) : null
  // Code in a list item lines up under the fence, past the item's marker.
  const fenceIndent = ' '.repeat(block.fence.column)
  if (start === end && above && above.start > block.open.start && above.text.trim() === '') {
    if (text.slice(line.start).trim() === '') {
      const close = `\n${fenceIndent}${block.fence.marker}\n`
      return [{ from: above.start - 1, to: text.length, text: close }]
    }
  }
  const indent =
    line.start === block.open.start ? fenceIndent : leadingSpace(text.slice(line.start, start))
  return [{ from: start, to: end, text: `\n${indent}` }]
}

/** The length of the leading whitespace that reaches `column`, or all of it when shorter. */
function containerPrefix(line: string, column: number): number {
  const space = leadingSpace(line)
  let length = 0
  while (length < space.length && columns(space.slice(0, length)) < column) {
    length++
  }
  return length
}

function indentCode(
  text: string,
  start: number,
  end: number,
  block: FencedBlock,
  outdent: boolean
) {
  // A selection ending at a line's start leaves that line alone, as in a code editor.
  const stop = end > start && lineAt(text, end).start === end ? end - 1 : end
  const first = lineAt(text, start)
  const last = stop === start ? block : codeBlockAt(text, stop)
  if (first.start === block.open.start || last?.open.start !== block.open.start) {
    return null
  }
  if (start === end && !outdent) {
    return [{ from: start, to: start, text: INDENT }]
  }
  const changes: MarkdownTextChange[] = []
  for (let line = first; ; line = lineAt(text, line.end + 1)) {
    // Outdenting keeps the list item's indent that holds the line in its block.
    const kept = outdent ? containerPrefix(line.text, block.container) : 0
    const cut = outdent ? (/^(?: {1,2}|\t)/.exec(line.text.slice(kept))?.[0].length ?? 0) : 0
    if (cut > 0 || (!outdent && line.text !== '')) {
      const from = line.start + kept
      changes.push({ from, to: from + cut, text: outdent ? '' : INDENT })
    }
    if (line.end >= stop) {
      return changes
    }
  }
}

export type MarkdownKey = 'Backspace' | 'Enter' | 'Tab' | 'ArrowDown' | 'ArrowRight'

function exitCodeBody(text: string, caret: number, doubleEnter: boolean): MarkdownTextEdit | null {
  const line = lineAt(text, caret)
  const block = markdownCodeBody(text, caret, caret)
  if (!block || block.close.start !== line.end + 1) {
    return null
  }
  const changes: MarkdownTextChange[] = []
  if (doubleEnter) {
    // Remove only the line break and auto-indent the first Enter just inserted.
    if (line.start === block.open.end + 1 || line.text.trim() || caret !== line.end) {
      return null
    }
    changes.push({ from: line.start - 1, to: caret, text: '' })
  }
  if (block.close.end === text.length) {
    changes.push({ from: text.length, to: text.length, text: '\n' })
  }
  const below = mapOffset(changes, block.close.start) + block.close.text.length + 1
  return { changes, selection: { start: below, end: below } }
}

/** Moves below a closing fence at the end of the draft, since its line sits inside the code frame. */
function exitTrailingCodeBlock(
  text: string,
  start: number,
  end: number,
  key: 'ArrowDown' | 'ArrowRight',
  shift: boolean
): MarkdownTextEdit | null {
  if (shift || start !== end) {
    return null
  }
  const line = lineAt(text, start)
  if (line.end !== text.length || (key === 'ArrowRight' && start !== line.end)) {
    return null
  }
  for (const entry of fencedLines(text)) {
    if (entry.line.start === line.start) {
      return entry.closes
        ? {
            changes: [{ from: text.length, to: text.length, text: '\n' }],
            selection: { start: text.length + 1, end: text.length + 1 }
          }
        : null
    }
  }
  return null
}

/** Backspace unwraps an empty fenced code block. Enter in a fenced code block adds a line instead
 *  of sending (or exits on consecutive Enter from the last body line); Shift+Enter also continues a
 *  list. Tab and Shift+Tab indent a code block's selected lines or nest the list item at the caret.
 *  ArrowDown on a block's last body line or ArrowDown/ArrowRight on a trailing closing fence steps
 *  below the block. Null leaves the key's default: send, a plain newline, cursor move, or focus. */
export function markdownKeyEdit(
  text: string,
  start: number,
  end: number,
  key: MarkdownKey,
  shift: boolean,
  consecutiveEnter = false,
  continueList = shift
): MarkdownTextEdit | null {
  if (key === 'Backspace') {
    const shell =
      !shift &&
      start === end &&
      lineAt(text, start).text === '' &&
      emptyMarkdownFence(text, start, end)
    return shell
      ? {
          changes: [{ ...shell, text: '' }],
          selection: { start: shell.from, end: shell.from }
        }
      : null
  }
  if (!shift && start === end && (key === 'ArrowDown' || (key === 'Enter' && consecutiveEnter))) {
    const exit = exitCodeBody(text, start, key === 'Enter')
    if (exit) {
      return exit
    }
  }
  if (key === 'ArrowDown' || key === 'ArrowRight') {
    return exitTrailingCodeBlock(text, start, end, key, shift)
  }
  const block = codeBlockAt(text, start)
  let changes: MarkdownTextChange[] | null = null
  if (block) {
    changes =
      key === 'Tab'
        ? indentCode(text, start, end, block, shift)
        : codeLineBreak(text, start, end, block)
  } else if (start === end && (key === 'Tab' || (key === 'Enter' && continueList))) {
    changes = key === 'Tab' ? indentListItem(text, start, shift) : listLineBreak(text, start)
  }
  if (!changes?.length) {
    return null
  }
  changes.sort((a, b) => a.from - b.from)
  return { changes, selection: { start: mapOffset(changes, start), end: mapOffset(changes, end) } }
}

/** Applies an edit's sorted changes to the text it was made for. */
export function applyMarkdownTextEdit(text: string, { changes }: MarkdownTextEdit): string {
  let result = ''
  let copied = 0
  for (const change of changes) {
    result += text.slice(copied, change.from) + change.text
    copied = change.to
  }
  return result + text.slice(copied)
}

/** A phone field's Return: the field already holds `after`, `before` plus one newline. Returns the
 *  text Shift+Enter would have made instead, or null when the plain newline stands. The field may
 *  report the text before or after it moves the caret, so both `caret` and `caret - 1` are tried. */
export function markdownReturnEdit(
  before: string,
  after: string,
  caret: number
): { text: string; caret: number } | null {
  if (after.length !== before.length + 1) {
    return null
  }
  const at = [caret, caret - 1].find(
    (offset) =>
      after[offset] === '\n' && after === `${before.slice(0, offset)}\n${before.slice(offset)}`
  )
  const edit = at === undefined ? null : markdownKeyEdit(before, at, at, 'Enter', true)
  if (!edit) {
    return null
  }
  const text = applyMarkdownTextEdit(before, edit)
  return text === after ? null : { text, caret: edit.selection.end }
}
