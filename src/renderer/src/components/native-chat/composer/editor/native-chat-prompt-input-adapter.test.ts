// @vitest-environment happy-dom
import { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import StarterKit from '@tiptap/starter-kit'
import { expect, it } from 'vitest'
import { createNativeChatPromptInput } from './native-chat-prompt-input-adapter'
import { createPromptTextPositionTracking } from './native-chat-prompt-text-position'
import { nativeChatPromptExtensions } from './native-chat-prompt-extensions'
import { promptSkillRefs } from './native-chat-prompt-document'
import { openingPromptContent } from './native-chat-prompt-document-text'
import { resolveSkillPillOpenPath } from './NativeChatSkillPill'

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

it('keeps discovered filePath on the skill pill across reload without leaking it into promptSkillRefs', ({
  onTestFinished
}) => {
  const editor = new Editor({ extensions: nativeChatPromptExtensions() })
  onTestFinished(() => editor.destroy())
  const input = promptInput(editor)
  const globalSkillPath = '/Users/alice/.agents/skills/my-interview/SKILL.md'
  input.insertSkill!(0, 0, '/my-interview', undefined, globalSkillPath)

  const saved = editor.getJSON()
  expect(promptSkillRefs(saved)).toEqual([])

  const reloaded = new Editor({
    extensions: nativeChatPromptExtensions(),
    content: openingPromptContent(saved, input.value)
  })
  onTestFinished(() => reloaded.destroy())
  const node = reloaded.state.doc.child(0).firstChild
  expect(node?.type.name).toBe('nativeChatSkill')
  expect(node?.attrs.path).toBe('')
  expect(node?.attrs.filePath).toBe(globalSkillPath)
  expect(promptSkillRefs(reloaded.getJSON())).toEqual([])
})

it('preserves agent-reported path in promptSkillRefs alongside filePath', ({ onTestFinished }) => {
  const editor = new Editor({ extensions: nativeChatPromptExtensions() })
  onTestFinished(() => editor.destroy())
  const input = promptInput(editor)
  const repoSkillPath = '/repo/.claude/skills/foo/SKILL.md'
  input.insertSkill!(0, 0, '/foo', repoSkillPath, repoSkillPath)

  expect(promptSkillRefs(editor.getJSON())).toEqual([{ name: 'foo', path: repoSkillPath }])
})

it('resolves openable skill pill paths preferring filePath over path across POSIX and Windows', () => {
  expect(
    resolveSkillPillOpenPath({
      filePath: '/workspace/.agents/skills/demo/SKILL.md',
      path: '/global/.agents/skills/demo/SKILL.md'
    })
  ).toBe('/workspace/.agents/skills/demo/SKILL.md')
  expect(
    resolveSkillPillOpenPath({
      filePath: '',
      path: '/Users/alice/.claude/skills/review/SKILL.md'
    })
  ).toBe('/Users/alice/.claude/skills/review/SKILL.md')
  expect(
    resolveSkillPillOpenPath({
      filePath: 'C:\\Users\\alice\\.agents\\skills\\demo\\SKILL.md',
      path: ''
    })
  ).toBe('C:\\Users\\alice\\.agents\\skills\\demo\\SKILL.md')
  expect(
    resolveSkillPillOpenPath({
      filePath: '\\\\server\\share\\skills\\demo\\SKILL.md',
      path: ''
    })
  ).toBe('\\\\server\\share\\skills\\demo\\SKILL.md')
  expect(resolveSkillPillOpenPath({ filePath: 'relative/SKILL.md', path: '' })).toBeNull()
  expect(resolveSkillPillOpenPath({ filePath: '  ', path: '' })).toBeNull()
})
