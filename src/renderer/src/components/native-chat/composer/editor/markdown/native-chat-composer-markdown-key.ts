import type { KeyboardEvent } from 'react'
import type { NativeChatComposerInput } from '../native-chat-composer-input'
import { markdownKeyEdit } from '../../../../../../../shared/native-chat/input/composer/native-chat-markdown-line-edits'

export function applyMarkdownKey(
  event: KeyboardEvent<HTMLElement>,
  input: NativeChatComposerInput,
  consecutiveEnter: boolean,
  enterAddsLine: boolean
) {
  const { key, shiftKey, altKey } = event
  if (
    (key !== 'Backspace' &&
      key !== 'Enter' &&
      key !== 'Tab' &&
      key !== 'ArrowDown' &&
      key !== 'ArrowRight') ||
    !input.applyTextEdit ||
    input.disabled
  ) {
    return false
  }
  if ((altKey && key !== 'Enter') || event.metaKey || event.ctrlKey) {
    return false
  }
  if (key === 'ArrowDown' && input.isCaretAtParagraphEnd && !input.isCaretAtParagraphEnd()) {
    return false
  }
  const edit = markdownKeyEdit(
    input.value,
    input.selectionStart,
    input.selectionEnd,
    key,
    shiftKey,
    consecutiveEnter,
    shiftKey || altKey || enterAddsLine
  )
  return edit !== null && input.applyTextEdit(edit)
}
