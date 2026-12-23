// @vitest-environment happy-dom
import { Editor } from '@tiptap/core'
import { afterEach, expect, it, vi } from 'vitest'
import { nativeChatPromptExtensions } from '../native-chat-prompt-extensions'
import { configureComposerMarkdown } from './native-chat-composer-markdown'

afterEach(() => {
  vi.useRealTimers()
})

it('holds Markdown styling still across back-to-back IME compositions, then redraws', async () => {
  vi.useFakeTimers()
  const element = document.createElement('div')
  document.body.appendChild(element)
  let redrawsWhileComposing = 0
  const editor = new Editor({
    element,
    extensions: nativeChatPromptExtensions(),
    onTransaction: ({ editor: current, transaction }) => {
      if (current.view.composing && transaction.getMeta('composition') === undefined) {
        redrawsWhileComposing++
      }
    }
  })
  configureComposerMarkdown(editor, { enabled: true, colorScheme: 'light', onPickLanguage: null })
  await vi.runAllTimersAsync()
  const { view } = editor
  const composing = async (text: string, at: number, id: number): Promise<void> => {
    view.dom.dispatchEvent(new CompositionEvent('compositionstart'))
    // A redraw queued by the previous compositionend runs mid-composition.
    await vi.advanceTimersByTimeAsync(0)
    view.dispatch(view.state.tr.insertText(text, at).setMeta('composition', id))
    view.dom.dispatchEvent(new CompositionEvent('compositionend', { data: text }))
  }

  await composing('**한', 1, 1)
  await composing('글**', 4, 2)
  await vi.advanceTimersByTimeAsync(0)

  expect(redrawsWhileComposing).toBe(0)
  expect(view.dom.querySelector('.nc-md-strong')).not.toBeNull()
  editor.destroy()
  element.remove()
})

it('undoes a typed fence with its closing line in one step, even across pauses', () => {
  vi.useFakeTimers()
  const editor = new Editor({ extensions: nativeChatPromptExtensions() })
  configureComposerMarkdown(editor, { enabled: true, onPickLanguage: null })
  const { view } = editor
  for (const tick of '```') {
    const { from, to } = view.state.selection
    const insert = () => view.state.tr.insertText(tick, from, to)
    if (!view.someProp('handleTextInput', (handle) => handle(view, from, to, tick, insert))) {
      view.dispatch(insert())
    }
    vi.advanceTimersByTime(1000)
  }
  expect(editor.getText({ blockSeparator: '\n' })).toBe('```\n\n```')
  expect(editor.state.selection.$from.index(0)).toBe(1)
  editor.commands.undo()
  expect(editor.getText()).toBe('')
  editor.destroy()
})
