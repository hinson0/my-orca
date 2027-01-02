import { Quote, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { updateNativeChatComposerDraft } from '@/store/native-chat/drafts/native-chat-composer-draft-store'
import { SelectionQuotePreview } from './SelectionQuotePreview'

export function SelectionQuoteCard({
  scopeKey,
  quote,
  onRemoved
}: {
  scopeKey: string
  quote: string
  onRemoved: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const remove = t('components.native-chat.sideChat.removeSelection', 'Remove selected quote')
  return (
    <div
      data-native-chat-composer-selection-quote=""
      className="mb-1.5 flex min-w-0 items-center gap-1.5 rounded-lg border border-border bg-card py-1 pr-1 pl-2 text-xs text-muted-foreground"
    >
      <Quote aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1">
        <SelectionQuotePreview quote={quote} />
      </span>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost-muted-inset"
            size="icon-xs"
            aria-label={remove}
            onClick={() => {
              updateNativeChatComposerDraft(scopeKey, { selectionQuote: undefined }, 'immediate')
              onRemoved()
            }}
          >
            <X />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {remove}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}
