import { useLayoutEffect, useRef, useState } from 'react'
import { Check, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import { focusAtEnd } from '@/lib/text-input/focus/editable-target'
import { ImeTextarea } from '@/lib/text-input/ime/ime-text-field'
import { useTranslate } from '@/i18n/use-translate'
import type {
  AnnotationAnchor,
  InlineAnnotation
} from '@/lib/agent-session/messaging/inline-annotation'
import {
  addInlineAnnotation,
  editInlineAnnotation,
  removeInlineAnnotation
} from './use-inline-annotations'

export type AnnotationBubbleCloseOptions = { readonly returnFocus?: boolean }

export type AnnotationBubbleMode =
  | { readonly kind: 'create'; readonly anchor: AnnotationAnchor }
  | { readonly kind: 'edit'; readonly annotation: InlineAnnotation; readonly fallback: boolean }

export function AnnotationBubble({
  scopeKey,
  mode,
  target,
  close
}: {
  scopeKey: string
  mode: AnnotationBubbleMode
  target: HTMLElement
  close: (options?: AnnotationBubbleCloseOptions) => void
}): React.JSX.Element {
  const t = useTranslate()
  const editing = mode.kind === 'edit'
  const fallback = mode.kind === 'edit' && mode.fallback
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [comment, setComment] = useState(mode.kind === 'edit' ? mode.annotation.comment : '')
  const save = t('components.native-chat.annotation.save', 'Save')
  const remove = t('components.native-chat.annotation.delete', 'Delete annotation')
  const prompt = t('components.native-chat.annotation.prompt', 'Add a comment…')
  useLayoutEffect(() => {
    if (editing) {
      focusAtEnd(inputRef.current, { preventScroll: true })
    }
  }, [editing])
  const submit = (): void => {
    if (!comment.trim()) {
      return
    }
    if (mode.kind === 'edit') {
      editInlineAnnotation(scopeKey, mode.annotation.id, comment)
    } else {
      addInlineAnnotation(scopeKey, mode.anchor, comment)
    }
    close({ returnFocus: true })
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
        wheelScroll
        tone="panel"
        aria-label={prompt}
        className="w-80 max-w-[calc(100vw-1rem)]"
        // Suppress Radix's deferred restore so close({ returnFocus: true }) can focus the composer.
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        {fallback && (
          <p className="px-3 pt-2.5 text-xs text-muted-foreground">
            {t('components.native-chat.annotation.unavailable', 'Original text unavailable')}
          </p>
        )}
        <form
          className={cn('flex flex-col px-3 pb-2', fallback ? 'pt-1.5' : 'pt-2.5')}
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <ImeTextarea
            ref={inputRef}
            dir="auto"
            rows={1}
            aria-label={prompt}
            placeholder={prompt}
            className="scrollbar-sleek block max-h-[6lh] min-h-[1lh] w-full resize-none overflow-y-auto bg-transparent text-sm text-popover-foreground outline-none [field-sizing:content] placeholder:text-muted-foreground"
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                event.stopPropagation()
                if (!event.repeat) {
                  submit()
                }
              }
            }}
          />
          <div className="mt-2 flex items-center justify-end gap-1.5">
            {mode.kind === 'edit' && (
              <>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost-muted-destructive"
                      size="icon-xs"
                      className="mr-auto -ml-1.25"
                      aria-label={remove}
                      data-annotation-delete=""
                      onClick={() => {
                        removeInlineAnnotation(scopeKey, mode.annotation.id)
                        close({ returnFocus: true })
                      }}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top" sideOffset={4}>
                    {remove}
                  </TooltipContent>
                </Tooltip>
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="xs"
                  data-annotation-cancel=""
                  onClick={() => close()}
                >
                  {t('components.native-chat.annotation.cancel', 'Cancel')}
                </Button>
              </>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="composer-primary"
                  size="icon-round-compact"
                  aria-label={save}
                  type="submit"
                  disabled={!comment.trim()}
                >
                  <Check className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {save}
              </TooltipContent>
            </Tooltip>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}
