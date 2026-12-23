import { useState } from 'react'
import { Check, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import type { AnnotationAnchor, InlineAnnotation } from './inline-annotation'
import {
  addInlineAnnotation,
  editInlineAnnotation,
  removeInlineAnnotation
} from './use-inline-annotations'

export function AnnotationBubble({
  scopeKey,
  annotation,
  target,
  fallback,
  close
}: {
  scopeKey: string
  annotation: InlineAnnotation | AnnotationAnchor
  target: HTMLElement
  fallback: boolean
  close: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const editing = 'id' in annotation
  const [comment, setComment] = useState(editing ? annotation.comment : '')
  const save = t('components.native-chat.annotation.save', 'Save')
  const remove = t('components.native-chat.annotation.delete', 'Delete annotation')
  const prompt = t('components.native-chat.annotation.prompt', 'Add a comment…')
  const submit = (): void => {
    if (!comment.trim()) {
      return
    }
    if (editing) {
      editInlineAnnotation(scopeKey, annotation.id, comment)
    } else {
      addInlineAnnotation(scopeKey, annotation, comment)
    }
    close()
  }
  return (
    <Popover open onOpenChange={(open) => !open && close()}>
      <PopoverAnchor virtualRef={{ current: target }} />
      <PopoverContent
        data-annotation-bubble={editing ? 'edit' : 'create'}
        data-annotation-fallback={fallback ? '' : undefined}
        side="top"
        sideOffset={6}
        collisionPadding={8}
        hideWhenDetached
        aria-label={prompt}
        className="w-72 max-w-[calc(100vw-1rem)] p-2"
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        {fallback && (
          <p className="mb-2 text-xs text-muted-foreground">
            {t('components.native-chat.annotation.unavailable', 'Original text unavailable')}
          </p>
        )}
        <form
          className={editing ? 'space-y-2' : 'flex items-end gap-2'}
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <Textarea
            aria-label={prompt}
            placeholder={prompt}
            className="min-h-8 max-h-40 resize-none py-1 md:text-sm"
            rows={editing ? 2 : 1}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                event.stopPropagation()
                submit()
              }
            }}
          />
          {editing ? (
            <div className="flex items-center gap-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost-destructive"
                    size="icon-sm"
                    className="mr-auto"
                    aria-label={remove}
                    data-annotation-delete=""
                    onClick={() => {
                      removeInlineAnnotation(scopeKey, annotation.id)
                      close()
                    }}
                  >
                    <Trash2 />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">{remove}</TooltipContent>
              </Tooltip>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-annotation-cancel=""
                onClick={close}
              >
                {t('components.native-chat.annotation.cancel', 'Cancel')}
              </Button>
              <Button size="sm" type="submit" disabled={!comment.trim()}>
                {save}
              </Button>
            </div>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="icon-sm" aria-label={save} type="submit" disabled={!comment.trim()}>
                  <Check />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">{save}</TooltipContent>
            </Tooltip>
          )}
        </form>
      </PopoverContent>
    </Popover>
  )
}
