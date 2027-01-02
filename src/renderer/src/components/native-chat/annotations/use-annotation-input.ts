import { useEditor, type Editor, type JSONContent } from '@tiptap/react'
import { Slice } from '@tiptap/pm/model'
import { useEffect, useId, useState, type KeyboardEvent } from 'react'
import type { AgentType } from '#shared/agent-status/contracts/agent-status-types'
import { applyPickerSuggestion } from '#shared/native-chat/input/composer/native-chat-picker-triggers'
import {
  resolveNativeChatSkillFilePath,
  type NativeChatPickerItem
} from '#shared/native-chat/input/composer/native-chat-picker-items'
import type { AnnotationSkill, InlineAnnotation } from '@/lib/annotations/inline-annotation'
import { toLfPastedText } from '@/lib/clipboard/clipboard-line-endings'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { NativeChatHardBreakParagraphs } from '../composer/editor/native-chat-hard-break-paragraphs'
import { NativeChatImeCommitSelection } from '../composer/editor/native-chat-ime-commit-selection'
import {
  NativeChatSkill,
  insertPromptSkill,
  promptText,
  promptLeafText
} from '../composer/editor/native-chat-prompt-document'
import { nativeChatPlainTextKit } from '../composer/editor/native-chat-prompt-extensions'
import { NativeChatPromptPillKeys } from '../composer/editor/native-chat-prompt-pill-keys'
import { useNativeChatPickedAgentCommands } from '../composer/pickers/use-native-chat-picked-agent-commands'
import { useNativeChatSkills } from '../composer/pickers/use-native-chat-skills'
import type { NativeChatStructuredComposerTransport } from '../composer/submit/native-chat-structured-composer-transport'
import { annotationParts, annotationSkillMenu, annotationSkillTrigger } from './annotation-skills'

export type AnnotationSession = {
  agent: AgentType
  terminalTabId: string
  transport?: Pick<
    NativeChatStructuredComposerTransport,
    | 'sessionId'
    | 'harnessSwitch'
    | 'worktreeId'
    | 'skillHostId'
    | 'skillRepoId'
    | 'launchExecutionHostId'
    | 'sessionCommands'
    | 'commandsChecking'
    | 'setCommandsMenuOpen'
    | 'refreshCommands'
  >
}

function annotationDocument(annotation: Pick<InlineAnnotation, 'comment' | 'skills'>): JSONContent {
  let line: JSONContent[] = []
  const lines = [line]
  for (const part of annotationParts(annotation)) {
    if (typeof part !== 'string') {
      line.push({ type: NativeChatSkill.name, attrs: part })
      continue
    }
    part.split('\n').forEach((text, index) => {
      if (index) {
        line = []
        lines.push(line)
      }
      if (text) {
        line.push({ type: 'text', text })
      }
    })
  }
  return { type: 'doc', content: lines.map((content) => ({ type: 'paragraph', content })) }
}

export function readAnnotationInput(editor: Editor) {
  const { doc } = editor.state
  const skills: AnnotationSkill[] = []
  let comment = ''
  doc.forEach((block, _, line) => {
    if (line) {
      comment += '\n'
    }
    block.forEach((node, _, index) => {
      if (node.type.name === NativeChatSkill.name) {
        const { token, path, filePath } = node.attrs
        skills.push({ offset: comment.length, token, path, filePath })
        comment += token
        // A saved trailing space is trimmed. Appending a word must not rename a picked skill.
        if (/^[\w:-]/.test(block.maybeChild(index + 1)?.text ?? '')) {
          comment += ' '
        }
      } else {
        comment += promptLeafText(node)
      }
    })
  })
  return { comment, skills }
}

function currentTrigger(editor: Editor, agent: AgentType) {
  const { empty, $from } = editor.state.selection
  if (!empty || !$from.parent.inlineContent) {
    return null
  }
  const before = $from.parent.textBetween(0, $from.parentOffset, '\n', ' ')
  const token = annotationSkillTrigger(before, agent)
  return token ? { token, from: $from.pos - token.length } : null
}

export function useAnnotationInput(
  session: AnnotationSession,
  prompt: string,
  annotation?: InlineAnnotation
) {
  const { terminalTabId, transport } = session
  const harness = transport?.harnessSwitch
  const pick = harness?.pickedTargetSelection
  const agent = pick?.agent ?? session.agent
  const listboxId = useId()
  const [content] = useState(() => annotationDocument(annotation ?? { comment: '' }))
  const [empty, setEmpty] = useState(!annotation)
  const [trigger, setTrigger] = useState<ReturnType<typeof currentTrigger>>(null)
  const [active, setActive] = useState(0)
  const open = trigger !== null
  const queried = useNativeChatPickedAgentCommands(
    harness?.target,
    transport?.sessionId,
    pick,
    open
  )
  const setOpen = pick ? queried.setOpen : transport?.setCommandsMenuOpen
  const refresh = transport?.refreshCommands
  useEffect(() => {
    if (!open) {
      return
    }
    if (!setOpen) {
      refresh?.()
      return
    }
    setOpen(true)
    return () => setOpen(false)
  }, [open, setOpen, refresh])
  const host = transport?.skillHostId ?? transport?.launchExecutionHostId
  const discovery = useNativeChatSkills(
    agent,
    terminalTabId,
    open,
    host ? transport?.worktreeId : undefined,
    host,
    transport?.skillRepoId
  )
  const menu =
    trigger &&
    annotationSkillMenu(
      trigger.token,
      agent,
      discovery,
      pick ? queried.commands : transport?.sessionCommands
    )
  const count = menu?.items.length ?? 0
  const activeIndex = active < count ? active : 0

  const editor = useEditor({
    extensions: [
      nativeChatPlainTextKit,
      NativeChatSkill,
      NativeChatPromptPillKeys,
      NativeChatHardBreakParagraphs,
      NativeChatImeCommitSelection
    ],
    content,
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-label': prompt,
        'aria-multiline': 'true',
        'aria-autocomplete': 'list',
        ...(menu ? { 'aria-controls': listboxId } : {}),
        ...(count ? { 'aria-activedescendant': `${listboxId}-option-${activeIndex}` } : {}),
        class:
          'scrollbar-sleek max-h-[6lh] min-h-[1lh] overflow-y-auto text-sm whitespace-pre-wrap break-words text-popover-foreground outline-none'
      },
      clipboardTextSerializer: ({ content }) =>
        content.textBetween(0, content.size, '\n', promptLeafText),
      handlePaste: (view, event) => {
        const text = event.clipboardData?.getData('text/plain')
        if (text) {
          const pasted = view.state.schema.nodeFromJSON(
            annotationDocument({ comment: toLfPastedText(text) })
          )
          view.dispatch(
            view.state.tr
              .replaceSelection(new Slice(pasted.content, 1, 1))
              .scrollIntoView()
              .setMeta('uiEvent', 'paste')
          )
        }
        return true
      }
    },
    onTransaction: ({ editor, transaction }) => {
      if (transaction.docChanged || transaction.selectionSet) {
        setEmpty(!promptText(editor.state.doc).trim())
        setTrigger(currentTrigger(editor, agent))
        setActive(0)
      }
    }
  })

  const choose = (item: NativeChatPickerItem): void => {
    if (!editor || editor.view.composing || item.kind !== 'skill' || item.unavailableReason) {
      return
    }
    const live = currentTrigger(editor, agent)
    if (!live || live.from !== trigger?.from || live.token !== trigger.token) {
      return
    }
    const after = editor.state.selection.$from.nodeAfter?.text ?? ''
    const result = applyPickerSuggestion(live.token + after, live.token.length, item)
    insertPromptSkill(
      editor,
      { from: live.from, to: live.from + result.replacedEnd },
      {
        token: item.token,
        path: item.path ?? '',
        filePath: resolveNativeChatSkillFilePath(item) ?? ''
      }
    )
  }
  const handleKey = (event: KeyboardEvent, submit: () => void): void => {
    if (!editor || editor.view.composing || isImeOwnedKeyboardEvent(event)) {
      return
    }
    const { key } = event
    const enter = key === 'Enter' && !event.shiftKey
    const arrow = key === 'ArrowUp' || key === 'ArrowDown'
    const menuKey = menu && (arrow || key === 'Tab')
    if (!enter && !menuKey) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    if (!menu) {
      if (!event.repeat) {
        submit()
      }
      return
    }
    if (!count) {
      return
    }
    if (arrow) {
      setActive((activeIndex + (key === 'ArrowUp' ? -1 : 1) + count) % count)
    } else if (!event.repeat) {
      choose(menu.items[activeIndex])
    }
  }
  return {
    editor,
    empty,
    handleKey,
    dismiss: () => setTrigger(null),
    picker: menu && {
      listboxId,
      autocomplete: {
        ...menu,
        skillsChecking: pick ? queried.checking : transport?.commandsChecking
      },
      activeIndex,
      onChoose: choose,
      onRetry: discovery.retry
    }
  }
}
