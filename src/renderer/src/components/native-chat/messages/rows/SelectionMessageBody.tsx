import { MessageSquareText } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { selectionMessageItems, type SelectionMessage } from '@/lib/annotations/selection-message'
import { useNativeChatClippedLine } from '../../queue/use-native-chat-clipped-line'
import { SelectionQuotePreview } from '../../selection-quotes/SelectionQuotePreview'
import { useNativeChatDisclosure } from '../disclosure/native-chat-disclosure-store'

function SelectionExcerpt({
  id,
  messageId,
  quote,
  reveal
}: {
  id: string
  messageId: string
  quote: string
  reveal?: () => void
}): React.JSX.Element {
  const { open, setOpen } = useNativeChatDisclosure(`selection:${id}`, false)
  const [clipped, measure] = useNativeChatClippedLine(false)
  const expanded = open && !reveal
  const multiline = quote.includes('\n')
  const toggle = expanded || clipped || multiline
  return (
    <Button
      type="button"
      data-selection-quote=""
      data-native-chat-find-entry={messageId}
      variant="selection-quote"
      size="inlineText"
      disabled={!toggle}
      aria-expanded={toggle ? expanded : undefined}
      className="mt-0.5 block w-full min-w-0 text-left"
      onClick={() => {
        reveal?.()
        setOpen(!expanded)
      }}
    >
      {expanded ? (
        // Keep the preview's intrinsic width when the original line breaks return.
        <span
          data-preview={multiline ? `“${quote}”` : undefined}
          className="block whitespace-pre-wrap wrap-anywhere before:invisible before:block before:h-0 before:overflow-hidden before:whitespace-nowrap before:content-[attr(data-preview)]"
        >
          “{quote}”
        </span>
      ) : (
        <SelectionQuotePreview quote={quote} measure={measure} />
      )}
    </Button>
  )
}

export function SelectionMessageBody({
  messageId,
  selection,
  renderWords,
  reveal
}: {
  messageId: string
  selection: SelectionMessage
  renderWords: (text: string, rowKey: string) => ReactNode
  reveal?: () => void
}): React.JSX.Element {
  return (
    <div className="min-w-0 space-y-3">
      {selectionMessageItems(selection).map(({ key, quote, comment }) => {
        const id = `${messageId}:${key}`
        return (
          <div key={id} className="flex min-w-0 items-start gap-2">
            <MessageSquareText
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            />
            <div className="min-w-0 flex-1">
              {renderWords(comment, id)}
              <SelectionExcerpt id={id} messageId={messageId} quote={quote} reveal={reveal} />
            </div>
          </div>
        )
      })}
      {selection.kind === 'annotations' && selection.text ? (
        <div className="border-t border-chat-user-border pt-2">
          {renderWords(selection.text, messageId)}
        </div>
      ) : null}
    </div>
  )
}
