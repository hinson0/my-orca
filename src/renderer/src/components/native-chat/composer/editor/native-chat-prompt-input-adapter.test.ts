// @vitest-environment happy-dom
import { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import StarterKit from '@tiptap/starter-kit'
import { expect, it } from 'vitest'
import { createNativeChatPromptInput } from './native-chat-prompt-input-adapter'
import { createPromptTextPositionTracking } from './native-chat-prompt-text-position'
import { nativeChatPromptExtensions } from './native-chat-prompt-extensions'

function promptInput(editor: Editor) {
  return createNativeChatPromptInput({
    editor,
    scopeKey: undefined,
    adopted: { current: undefined },
    applyPosition: () => {},
    textPositions: createPromptTextPositionTracking()
  })
}

it('keeps undo within the new draft after a held answer', ({ onTestFinished }) => {
  const editor = new Editor({ extensions: [StarterKit] })
  onTestFinished(() => editor.destroy())
  const input = promptInput(editor)
  editor.commands.insertContent('first answer')
  editor.view.dispatch(closeHistory(editor.state.tr))
  input.clearValueAndResetUndoHistory!()
  expect(input.value).toBe('')
  editor.commands.insertContent('second answer')
  editor.commands.undo()
  expect(input.value).toBe('')
  editor.commands.undo()
  expect(input.value).toBe('')
})

it('widens both fences with a nested paste, preserving the language and undoing only the paste', ({
  onTestFinished
}) => {
  const editor = new Editor({ extensions: nativeChatPromptExtensions() })
  onTestFinished(() => editor.destroy())
  const input = promptInput(editor)
  input.insertText!('a\n```md\nxy\n```\nb')
  input.setSelectionRange(9, 9)
  input.insertText!('\n````js\n  x()\n````\n')
  expect(input.value).toBe('a\n`````md\nx\n````js\n  x()\n````\ny\n`````\nb')
  expect(input.value.slice(input.selectionStart)).toBe('y\n`````\nb')
  editor.commands.undo()
  expect(input.value).toBe('a\n```md\nxy\n```\nb')
  expect(input.selectionStart).toBe(9)
})

it('replaces only the empty shell when staging a paste and restores it on undo', ({
  onTestFinished
}) => {
  const editor = new Editor({ extensions: nativeChatPromptExtensions() })
  onTestFinished(() => editor.destroy())
  const input = promptInput(editor)
  input.insertText!('a\n```ts\n\n```\nb')
  input.setSelectionRange(8, 8)
  input.stagePastedText!('[Pasted text](orca-paste:00000000-0000-0000-0000-000000000000)')
  expect(input.value).toBe('a\n[Pasted text](orca-paste:00000000-0000-0000-0000-000000000000)\nb')
  expect(editor.state.doc.child(1).firstChild?.type.name).toBe('nativeChatFileReference')
  editor.commands.undo()
  expect(input.value).toBe('a\n```ts\n\n```\nb')
  expect(input.selectionStart).toBe(8)
})
