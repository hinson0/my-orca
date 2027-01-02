import { Ellipsis, MessageSquare, Package, Trash2, X } from 'lucide-react'
import { useRef, type RefObject } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { InlineAnnotation } from '@/lib/annotations/inline-annotation'
import { skillLabel } from '../composer/editor/NativeChatSkillPill'
import { annotationParts } from './annotation-skills'
import { useAnnotationEditor } from './AnnotationProvider'
import {
  clearInlineAnnotations,
  removeInlineAnnotation,
  useInlineAnnotations
} from './use-inline-annotations'

export function useAnnotationCards(
  scopeKey: string,
  input: RefObject<{ focus: () => void } | null>
): { hasAnnotations: boolean; annotationCards: React.JSX.Element | null } {
  const editor = useAnnotationEditor()
  const annotations = useInlineAnnotations(scopeKey)
  const hasAnnotations = annotations.length > 0
  return {
    hasAnnotations,
    annotationCards:
      hasAnnotations && editor?.scopeKey === scopeKey ? (
        <AnnotationCards
          annotations={annotations}
          onOpen={editor.openCard}
          onRemove={(id) => {
            removeInlineAnnotation(scopeKey, id)
            input.current?.focus()
          }}
          onClear={() => clearInlineAnnotations(scopeKey)}
          onCleared={() => input.current?.focus()}
        />
      ) : null
  }
}

export function AnnotationCards({
  annotations,
  onOpen,
  onRemove,
  onClear,
  onCleared
}: {
  annotations: readonly Pick<InlineAnnotation, 'id' | 'comment' | 'quote' | 'skills'>[]
  onOpen: (id: string, card: HTMLElement) => void
  onRemove: (id: string) => void
  onClear: () => void
  onCleared?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const cleared = useRef(false)
  const menu = t('components.native-chat.annotation.actions', 'Annotation actions')
  return (
    <div
      data-native-chat-composer-attachments=""
      className="mb-1.5 flex items-center gap-1.5 pt-2.5"
    >
      <div className="scrollbar-sleek -mt-3 flex min-w-0 flex-1 gap-3 overflow-x-auto pt-3 pr-3">
        {annotations.map((annotation, index) => {
          const { id, quote } = annotation
          const number = index + 1
          const remove = t(
            'components.native-chat.annotation.deleteNumbered',
            'Delete annotation {{number}}',
            { number }
          )
          return (
            <div key={id} className="group/annotation relative w-44 max-w-full shrink-0">
              <Button
                type="button"
                variant="annotation-card"
                size="annotation-card"
                data-annotation-card={number}
                className="w-full scroll-mr-3"
                onClick={(event) => onOpen(id, event.currentTarget)}
              >
                <span className="flex flex-col items-center text-muted-foreground">
                  <MessageSquare className="my-0.5 size-4" />
                  <span className="text-2xs tabular-nums">{number}</span>
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm">
                    {annotationParts(annotation).map((part) =>
                      typeof part === 'string' ? (
                        part
                      ) : (
                        <Badge
                          key={part.offset}
                          variant="referenceLabel"
                          className="pointer-events-none max-w-full"
                        >
                          <Package aria-hidden className="size-3" />
                          <span className="truncate">{skillLabel(part.token)}</span>
                        </Badge>
                      )
                    )}
                  </span>
                  <span className="block truncate text-xs font-normal text-muted-foreground">
                    “{quote}”
                  </span>
                </span>
              </Button>
              <span className="absolute -top-2.5 -right-2.5 flex can-hover:pointer-events-none can-hover:opacity-0 group-hover/annotation:pointer-events-auto group-hover/annotation:opacity-100 group-focus-within/annotation:pointer-events-auto group-focus-within/annotation:opacity-100">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="annotation-card"
                      size="icon-xs-round"
                      aria-label={remove}
                      data-annotation-card-remove={number}
                      onClick={() => onRemove(id)}
                    >
                      <X />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top" sideOffset={4}>
                    {remove}
                  </TooltipContent>
                </Tooltip>
              </span>
            </div>
          )
        })}
      </div>
      <DropdownMenu modal={false}>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-toolbar"
                aria-label={menu}
                data-annotation-menu=""
              >
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {menu}
          </TooltipContent>
        </Tooltip>
        <DropdownMenuContent
          side="top"
          align="end"
          onCloseAutoFocus={(event) => {
            // Clearing unmounts the trigger Radix would normally focus.
            if (cleared.current) {
              event.preventDefault()
              onCleared?.()
            }
          }}
        >
          <DropdownMenuItem
            variant="destructive"
            data-annotation-clear=""
            onSelect={() => {
              cleared.current = true
              onClear()
            }}
          >
            <Trash2 />
            {t('components.native-chat.annotation.clearAll', 'Clear all annotations')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
