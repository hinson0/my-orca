import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { DecorationSet, type EditorView } from '@tiptap/pm/view'
import {
  readElementColorScheme,
  subscribeDocumentColorScheme,
  type SyntaxColorScheme
} from '@/lib/syntax-highlighting/syntax-color-scheme'
import { markdownFenceInput } from '../../../../../../../shared/native-chat/input/composer/native-chat-markdown-line-edits'
import { promptText, promptTextOffset } from '../native-chat-prompt-document'
import { createComposerCodeHighlights } from './native-chat-composer-code-highlights'
import { revealDecorations } from './native-chat-composer-markdown-decorations'
import {
  applyStyling,
  EMPTY_STYLING,
  readStylingMeta,
  type Styling
} from './native-chat-composer-markdown-state'
import { mountedEditorView } from '../native-chat-mounted-editor-view'
import './native-chat-composer-markdown.css'

/** A code block's language button, by the line of its opening fence. */
export type ComposerCodeLanguageRequest = {
  anchor: DOMRect
  line: number
  language: string
}

type ComposerMarkdownSettings = {
  enabled: boolean
  colorScheme?: SyntaxColorScheme
  onPickLanguage: ((request: ComposerCodeLanguageRequest) => void) | null
}

const stylingKey = new PluginKey<Styling>('nativeChatMarkdownStyling')
const revealKey = new PluginKey<DecorationSet>('nativeChatMarkdownReveal')
// Composer editors outlive the components that show them, so settings live by editor.
const settingsByEditor = new WeakMap<Editor, ComposerMarkdownSettings>()
const refreshByEditor = new WeakMap<Editor, () => void>()

/** Points an editor's Markdown styling at the setting and the mounted composer's language picker. */
export function configureComposerMarkdown(
  editor: Editor,
  settings: ComposerMarkdownSettings
): void {
  const previous = settingsByEditor.get(editor)
  settingsByEditor.set(editor, settings)
  const view = mountedEditorView(editor)
  if (
    view &&
    (stylingKey.getState(view.state)?.enabled !== settings.enabled ||
      previous?.colorScheme !== settings.colorScheme)
  ) {
    refreshByEditor.get(editor)?.()
  }
}

/** Rewrites a code block's language, as typing it after the fence would. The block is found
 *  again by its fence line, so edits made while the picker was open are respected. */
export function setComposerCodeLanguage(
  editor: Editor,
  request: Pick<ComposerCodeLanguageRequest, 'line' | 'language'>,
  language: string
): void {
  const view = mountedEditorView(editor)
  const styling = view && stylingKey.getState(view.state)
  // A block that moved or changed since the picker opened is left alone.
  const block = styling?.syntax?.code.find(
    (code) => code.open === request.line && code.language === request.language
  )
  if (view?.editable && !view.composing && styling?.index && block) {
    const { index } = styling
    const { tr } = view.state
    view.dispatch(
      tr.insertText(language, index.position(block.info.from), index.position(block.info.to))
    )
  }
}

/** Live Markdown styling drawn as decorations over the unchanged plain-text document, so drafts
 *  and what the agent receives stay exactly what was typed. */
export const NativeChatComposerMarkdown = Extension.create({
  name: 'nativeChatComposerMarkdown',
  addProseMirrorPlugins() {
    const { editor } = this
    const settings = (): ComposerMarkdownSettings | undefined => settingsByEditor.get(editor)
    let view: EditorView | null = null
    let refreshQueued = false
    // A redraw due mid-composition waits for it to end, so the preedit keeps its layout.
    let refreshAfterComposition = false
    const scheduleRefresh = (): void => {
      if (!refreshQueued) {
        refreshQueued = true
        queueMicrotask(() => {
          refreshQueued = false
          if (view?.composing) {
            refreshAfterComposition = true
          } else if (view && !view.isDestroyed) {
            view.dispatch(view.state.tr.setMeta(stylingKey, true))
          }
        })
      }
    }
    const highlights = createComposerCodeHighlights(
      scheduleRefresh,
      () => settings()?.colorScheme ?? readElementColorScheme(view?.dom ?? null)
    )
    const setFocused = (target: EditorView, focused: boolean): boolean => {
      // Mid-composition focus waits for compositionend's redraw, which reconciles it.
      if (!target.composing && stylingKey.getState(target.state)?.focused !== focused) {
        target.dispatch(target.state.tr.setMeta(stylingKey, { focused }))
      }
      return false
    }
    return [
      new Plugin<Styling>({
        key: stylingKey,
        state: {
          init: () => EMPTY_STYLING,
          apply: (tr, previous, _old, state) =>
            applyStyling(
              tr,
              previous,
              readStylingMeta(tr.getMeta(stylingKey)),
              state,
              view?.composing ? previous.enabled : settings()?.enabled === true,
              highlights
            )
        },
        view: (editorView) => {
          view = editorView
          const bodyRules = editorView.dom.ownerDocument.createElement('style')
          refreshByEditor.set(editor, scheduleRefresh)
          const resolveScheme = (): SyntaxColorScheme =>
            settings()?.colorScheme ?? readElementColorScheme(editorView.dom)
          let lastScheme = resolveScheme()
          const onSchemeChange = (): void => {
            const next = resolveScheme()
            if (next !== lastScheme) {
              lastScheme = next
              scheduleRefresh()
            }
          }
          const unsubscribeDocumentScheme = subscribeDocumentColorScheme(onSchemeChange)
          // A composer shown again picks up any redraw its hidden time skipped.
          scheduleRefresh()
          return {
            // A composer switching drafts swaps in fresh plugin state, unstyled and unfocused.
            update: (current, previous) => {
              const styling = stylingKey.getState(current.state)
              const prior = stylingKey.getState(previous)
              if (
                styling?.syntax !== prior?.syntax ||
                bodyRules.ownerDocument !== current.dom.ownerDocument
              ) {
                syncCodeBodyRules(bodyRules, current.dom.ownerDocument, editor.instanceId, styling)
              }
              if (
                styling &&
                (styling.enabled !== (settings()?.enabled === true) ||
                  styling.focused !== current.hasFocus())
              ) {
                queueMicrotask(() => {
                  if (!current.isDestroyed && !current.composing) {
                    current.dispatch(
                      current.state.tr.setMeta(stylingKey, { focused: current.hasFocus() })
                    )
                  }
                })
              }
            },
            destroy: () => {
              bodyRules.remove()
              refreshByEditor.delete(editor)
              unsubscribeDocumentScheme()
              view = null
              highlights.keep(new Set())
            }
          }
        },
        props: {
          attributes: { 'data-nc-md-editor': editor.instanceId },
          decorations: (state) => stylingKey.getState(state)?.styles,
          handleTextInput(target, from, to, text, insert) {
            if (from !== to || !text.startsWith('`') || target.composing || !settings()?.enabled) {
              return false
            }
            const { doc } = target.state
            const action = markdownFenceInput(promptText(doc), promptTextOffset(doc, from), text)
            if (!action) {
              return false
            }
            const tr = insert()
            if (tr.getMeta('composition') !== undefined) {
              return false
            }
            if (action === 'expand') {
              const end = from + text.length
              tr.split(end)
                .split(end + 2)
                .insertText('```', end + 4)
              tr.setSelection(TextSelection.create(tr.doc, end + 2))
            }
            target.dispatch(tr.setMeta('uiEvent', 'fence').scrollIntoView())
            return true
          },
          handleDOMEvents: {
            focus: (target) => setFocused(target, true),
            blur: (target) => setFocused(target, false),
            mousedown: (target, event) => handleStylingClick(target, event, settings()),
            // Styling held still through the composition; redraw it for the committed text.
            compositionend: (target) => {
              // A composition started right after this one keeps its layout until it ends too.
              setTimeout(() => {
                if (!target.isDestroyed && !target.composing) {
                  target.dispatch(
                    target.state.tr.setMeta(stylingKey, refreshAfterComposition || 'edited')
                  )
                  refreshAfterComposition = false
                }
              })
              return false
            }
          }
        }
      }),
      new Plugin<DecorationSet>({
        key: revealKey,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, previous, _old, state) => {
            if (tr.getMeta('composition') !== undefined) {
              return previous.map(tr.mapping, tr.doc)
            }
            if (!tr.docChanged && !tr.selectionSet && tr.getMeta(stylingKey) === undefined) {
              return previous
            }
            const { index, syntax, focused } = stylingKey.getState(state)!
            if (!index || !syntax || !focused) {
              return DecorationSet.empty
            }
            const caret = {
              from: index.offset(state.selection.from),
              to: index.offset(state.selection.to)
            }
            return DecorationSet.create(state.doc, revealDecorations(index, syntax, caret))
          }
        },
        props: { decorations: (state) => revealKey.getState(state) }
      })
    ]
  }
})

// A range per block avoids ProseMirror's quadratic cost for thousands of paragraph decorations.
function syncCodeBodyRules(
  style: HTMLStyleElement,
  doc: Document,
  id: string,
  styling?: Styling
): void {
  if (styling?.lineStyles !== false || !styling.syntax?.code.length) {
    style.remove()
    return
  }
  const selectors = styling.syntax.code.map(
    ({ open, close }) =>
      `[data-nc-md-editor="${id}"] > p:nth-of-type(n+${open + 2}):nth-of-type(-n+${close})`
  )
  const css = `${selectors.join(',')} {
    border-inline: 1px solid var(--chat-code-border);
    background: var(--chat-fence-surface);
    padding-inline: calc(3 * var(--spacing));
    color: var(--chat-fence-text);
    font-family: var(--font-mono);
    font-size: var(--text-chat-code);
  }`
  if (css !== style.textContent) {
    style.textContent = css
  }
  if (style.ownerDocument !== doc || !style.isConnected) {
    doc.head.appendChild(style)
  }
}

function handleStylingClick(
  view: EditorView,
  event: MouseEvent,
  settings: ComposerMarkdownSettings | undefined
): boolean {
  const target = event.target instanceof Element ? event.target : null
  const index = stylingKey.getState(view.state)?.index
  // Mid-composition the drawn boxes and fences may not match the text yet.
  if (!target || !index || event.button !== 0 || view.composing) {
    return false
  }
  // Read from where the click landed: mapped decorations keep no offsets that could go stale.
  const offset = (element: Element): number => index.offset(view.posAtDOM(element, 0))
  const language = target.closest<HTMLElement>('[data-nc-md-language]')
  if (language && view.editable) {
    event.preventDefault()
    settings?.onPickLanguage?.({
      anchor: language.getBoundingClientRect(),
      line: index.line(offset(language)),
      language: language.dataset.ncMdLanguage ?? ''
    })
    return true
  }
  // A revealed box is raw text being edited, not a checkbox.
  const box = target.closest('.nc-md-task:not(.nc-md-revealed)')
  const at = box && offset(box)
  const task =
    at !== null && stylingKey.getState(view.state)?.syntax?.tasks.find((item) => item.from === at)
  if (task && view.editable) {
    event.preventDefault()
    view.dispatch(
      view.state.tr.insertText(
        task.checked ? ' ' : 'x',
        index.position(task.from + 1),
        index.position(task.from + 2)
      )
    )
    return true
  }
  return false
}
