import { MessageSquareText } from 'lucide-react'
import {
  NATIVE_CHAT_UNKERNED_CSS,
  nativeChatTextHasUnkernedRun
} from '@/components/native-chat/composer/editor/native-chat-unkerned-runs'
import { parseSelectionMessage, selectionMessageItems } from '@/lib/annotations/selection-message'
import {
  NativeChatReplyQuoteFull,
  type NativeChatReplyQuote
} from '../composer/reply/NativeChatReplyQuoteChip'

function PlainQueuedParagraph({ text }: { text: string }): React.JSX.Element {
  return (
    <p
      className="whitespace-pre-wrap break-words text-sm text-foreground"
      style={nativeChatTextHasUnkernedRun(text) ? NATIVE_CHAT_UNKERNED_CSS : undefined}
    >
      {text}
    </p>
  )
}

/** An opened queued card: the user's words first, then any selection or reply quote, muted. */
export function QueuedMessageFullText({
  id,
  text,
  quote
}: {
  id: string
  text: string
  quote: NativeChatReplyQuote | null
}): React.JSX.Element {
  const selection = text ? parseSelectionMessage(text) : null
  return (
    <div id={id} className="scrollbar-sleek mt-1 max-h-60 overflow-y-auto">
      {selection ? (
        <div className="space-y-2">
          {selectionMessageItems(selection).map((item) => (
            <div key={item.key} className="flex min-w-0 items-start gap-2">
              <MessageSquareText
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              />
              <div className="min-w-0 flex-1">
                <PlainQueuedParagraph text={item.comment} />
                <p className="mt-0.5 whitespace-pre-wrap break-words text-xs text-muted-foreground">
                  “{item.quote}”
                </p>
              </div>
            </div>
          ))}
          {selection.kind === 'annotations' && selection.text ? (
            <div className="border-t border-border/60 pt-1.5">
              <PlainQueuedParagraph text={selection.text} />
            </div>
          ) : null}
        </div>
      ) : text ? (
        <PlainQueuedParagraph text={text} />
      ) : null}
      {quote ? <NativeChatReplyQuoteFull quote={quote} /> : null}
    </div>
  )
}
