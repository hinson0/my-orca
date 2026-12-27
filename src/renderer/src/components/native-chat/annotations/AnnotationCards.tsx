import { Ellipsis, MessageSquare, Trash2 } from 'lucide-react'
import { useRef, type RefObject } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { InlineAnnotation } from '@/lib/agent-session/messaging/inline-annotation'
import { useAnnotationEditor } from './AnnotationProvider'
import { clearInlineAnnotations, useInlineAnnotations } from './use-inline-annotations'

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
          onClear={() => clearInlineAnnotations(scopeKey)}
          onCleared={() => input.current?.focus()}
        />
      ) : null
  }
}

export function AnnotationCards({
  annotations,
  onOpen,
  onClear,
  onCleared
}: {
  annotations: readonly Pick<InlineAnnotation, 'id' | 'comment' | 'quote'>[]
  onOpen: (id: string, card: HTMLElement) => void
  onClear: () => void
  onCleared?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const cleared = useRef(false)
  const menu = t('components.native-chat.annotation.actions', 'Annotation actions')
  return (
    <div data-native-chat-composer-attachments="" className="mb-1.5 flex items-center gap-1.5">
      <div className="scrollbar-sleek flex min-w-0 flex-1 gap-1.5 overflow-x-auto">
        {annotations.map(({ id, comment, quote }, index) => (
          <Button
            key={id}
            type="button"
            variant="ghost-inset"
            data-annotation-card={index + 1}
            className="h-auto w-44 max-w-full shrink-0 items-start justify-start gap-1.5 border bg-card px-2 py-1 text-left text-card-foreground"
            onClick={(event) => onOpen(id, event.currentTarget)}
          >
            <span className="flex flex-col items-center text-muted-foreground">
              <MessageSquare className="my-0.5 size-4" />
              <span className="text-2xs tabular-nums">{index + 1}</span>
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm">{comment}</span>
              <span className="block truncate text-xs font-normal text-muted-foreground">
                “{quote}”
              </span>
            </span>
          </Button>
        ))}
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
