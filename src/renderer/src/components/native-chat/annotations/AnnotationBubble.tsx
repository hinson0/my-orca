import { EditorContent } from '@tiptap/react'
import { Check, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { AnnotationAnchor, InlineAnnotation } from '@/lib/annotations/inline-annotation'
import { NativeChatPickerMenu } from '../composer/pickers/NativeChatAutocompleteMenus'
import {
  useAnnotationInput,
  readAnnotationInput,
  type AnnotationSession
} from './use-annotation-input'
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
  session,
  mode,
  target,
  close
}: {
  scopeKey: string
  session: AnnotationSession
  mode: AnnotationBubbleMode
  target: HTMLElement
  close: (options?: AnnotationBubbleCloseOptions) => void
}): React.JSX.Element {
  const t = useTranslate()
  const editing = mode.kind === 'edit'
  const fallback = mode.kind === 'edit' && mode.fallback
  const save = t('components.native-chat.annotation.save', 'Save')
  const remove = t('components.native-chat.annotation.delete', 'Delete annotation')
  const prompt = t('components.native-chat.annotation.prompt', 'Add a comment…')
  const { editor, empty, handleKey, picker, dismiss } = useAnnotationInput(
    session,
    prompt,
    editing ? mode.annotation : undefined
  )
  const submit = (): void => {
    if (!editor || editor.view.composing) {
      return
    }
    const { comment, skills } = readAnnotationInput(editor)
    if (!comment.trim()) {
      return
    }
    if (mode.kind === 'edit') {
      editInlineAnnotation(scopeKey, mode.annotation.id, comment, skills)
    } else {
      addInlineAnnotation(scopeKey, mode.anchor, comment, skills)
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
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          editor?.commands.focus('end', { scrollIntoView: false })
        }}
        onEscapeKeyDown={(event) => {
          if (picker) {
            event.preventDefault()
            event.stopPropagation()
            dismiss()
          }
        }}
        onInteractOutside={(event) => {
          if (
            picker &&
            event.target instanceof Node &&
            target.ownerDocument.getElementById(picker.listboxId)?.contains(event.target)
          ) {
            event.preventDefault()
          }
        }}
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
          <div className="relative">
            {empty && (
              <span
                aria-hidden
                className="pointer-events-none absolute text-sm text-muted-foreground"
              >
                {prompt}
              </span>
            )}
            <EditorContent editor={editor} onKeyDownCapture={(event) => handleKey(event, submit)} />
          </div>
          {picker && <NativeChatPickerMenu {...picker} />}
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
                  disabled={empty}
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
