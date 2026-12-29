import type { RefObject } from 'react'
import { readAnnotationAnchor, useAnnotationEditor } from '../annotations/AnnotationProvider'
import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatPaneForks } from '../messages/actions/use-native-chat-fork'
import { copySelectedTextFromUserInput } from '@/lib/clipboard/copy-selected-text-from-user-input'
import { useAppStore } from '../../../store/index'
import type { NativeChatComposerHandle } from '@/store/native-chat/mounted-composers/native-chat-composer-handle'
import {
  formatNativeChatQuote,
  readNativeChatQuotableSelection,
  selectedTextEdges
} from '../../../../../shared/native-chat/input/quotes/native-chat-quote-selection'
import { readNativeChatTranscriptSelection } from './native-chat-transcript-selection'
import {
  SelectionAddToChatPopover,
  type SelectionSideChatAction
} from './SelectionAddToChatPopover'

function copyTranscriptSelectionOnSelect(root: HTMLElement): void {
  if (!useAppStore.getState().settings?.terminalClipboardOnSelect) {
    return
  }
  // Swallowed like the terminal's copy on select: a failed copy leaves the selection to retry.
  void copySelectedTextFromUserInput({
    text: readNativeChatTranscriptSelection(root),
    writeClipboardText: window.api.ui.writeClipboardText
  }).catch(() => {})
}

/** A box a selection is quoted into: chat's composer, or an item's comment box. */
export type NativeChatQuoteTarget = Pick<NativeChatComposerHandle, 'acceptsText' | 'appendText'>

/** The quote target of a box built on chat's composer. */
export function composerQuoteTarget(
  composer: RefObject<NativeChatComposerHandle | null>
): NativeChatQuoteTarget {
  return {
    acceptsText: () => composer.current?.acceptsText() === true,
    appendText: (text, options) => composer.current?.appendText(text, options)
  }
}

export type NativeChatSelectionSideChat = {
  working: boolean
  forks?: NativeChatPaneForks
}

export function NativeChatSelectionQuote({
  rootRef,
  composerRef,
  enabled,
  sideChat
}: {
  rootRef: RefObject<HTMLElement | null>
  composerRef: RefObject<NativeChatQuoteTarget | null>
  enabled: boolean
  sideChat?: NativeChatSelectionSideChat
}): React.JSX.Element {
  const t = useTranslate()
  const editor = useAnnotationEditor()
  const fork = sideChat?.forks?.fork
  const chat = sideChat?.forks?.sideChat
  const disabledReason =
    !fork || !chat
      ? t('components.native-chat.sideChat.unsupported', 'This chat does not support forks.')
      : sideChat?.working
        ? t('components.native-chat.sideChat.replyRunning', 'Available when this reply finishes.')
        : chat.notReadyReason
  let sideChatAction: SelectionSideChatAction | undefined
  if (sideChat) {
    sideChatAction =
      disabledReason !== null || !fork || !chat
        ? { enabled: false, disabledReason: disabledReason ?? '' }
        : {
            enabled: true,
            onAsk: ({ text, range }) => {
              const selected = selectedTextEdges(range)
                ?.first.parentElement?.closest('[data-native-chat-fork-item-id]')
                ?.getAttribute('data-native-chat-fork-item-id')
              const throughItemId =
                selected && fork.forkableItemIds.has(selected) ? selected : chat.finishedForkItemId
              if (throughItemId) {
                void fork.request(throughItemId, { draft: formatNativeChatQuote(text) })
              }
            }
          }
  }

  return (
    <SelectionAddToChatPopover
      key={editor?.scopeKey}
      rootRef={rootRef}
      enabled={enabled}
      readQuotable={(root) => {
        const selection = composerRef.current?.acceptsText()
          ? readNativeChatQuotableSelection(root)
          : null
        if (!selection || !editor) {
          return selection
        }
        const anchor = readAnnotationAnchor(selection.range)
        return {
          ...selection,
          addAction: anchor
            ? {
                kind: 'custom',
                run: () => {
                  if (composerRef.current?.acceptsText()) {
                    editor.create(anchor)
                  }
                }
              }
            : { kind: 'hidden' }
        }
      }}
      onSelectionSettled={copyTranscriptSelectionOnSelect}
      sideChat={sideChatAction}
      onAdd={(text) => composerRef.current?.appendText(formatNativeChatQuote(text))}
    />
  )
}
