import { useEffect, useEffectEvent, useMemo, useRef, useState, type RefObject } from 'react'
import { PanelRightOpen, Quote } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Button } from '@/components/ui/button'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { addViewportSizeChangeListener } from '@/lib/window-activity/viewport-size-change-listener'
import { useTranslate } from '@/i18n/use-translate'
import { isSelectionChangeFromCopyClamp } from '../../../../../shared/native-chat/input/quotes/native-chat-quote-selection'
import { isSameSelection, readSelectionEnds } from './selection-ends'

// Why: shown at once, a double-click's action would sit under the pointer and take the third click.
const DOUBLE_CLICK_SETTLE_MS = 500

type QuoteRequest = QuotableSelection & {
  anchor: { getBoundingClientRect: () => DOMRect; contextElement?: Element }
}

export type QuotableSelectionRange = {
  readonly text: string
  readonly range: Range
}

export type SelectionAddAction =
  | { readonly kind: 'default' }
  | { readonly kind: 'custom'; readonly run: () => void }
  | { readonly kind: 'hidden' }

export type QuotableSelection = QuotableSelectionRange & {
  /** Defaults to `onAdd`; `custom` replaces it and `hidden` omits Add (hiding the bar without Side Chat). */
  readonly addAction?: SelectionAddAction
}

export type SelectionSideChatAction =
  | { readonly enabled: true; readonly onAsk: (selection: QuotableSelectionRange) => void }
  | { readonly enabled: false; readonly disabledReason: string }

/** Offers the actions available for a settled selection. */
export function SelectionAddToChatPopover({
  rootRef,
  enabled,
  readQuotable,
  onSelectionSettled,
  onAdd,
  sideChat
}: {
  rootRef: RefObject<HTMLElement | null>
  enabled: boolean
  readQuotable: (root: HTMLElement) => QuotableSelection | null
  /** Runs once per changed selection, before the offer is read. */
  onSelectionSettled?: (root: HTMLElement) => void
  /** `button` is where the offer was clicked, for a surface that opens a menu from it. */
  onAdd: (text: string, button: DOMRect) => void
  sideChat?: SelectionSideChatAction
}): React.JSX.Element {
  const t = useTranslate()
  const hasSideChat = Boolean(sideChat)
  const [request, setRequest] = useState<QuoteRequest | null>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const virtualRef = useMemo(() => ({ current: request?.anchor ?? null }), [request])
  // Why: inline callbacks must not re-install the document listeners every render.
  const readLatestQuotable = useEffectEvent(readQuotable)
  const settleSelection = useEffectEvent((root: HTMLElement) => onSelectionSettled?.(root))

  useEffect(() => {
    const root = rootRef.current
    if (!enabled || !root) {
      return
    }
    // The selection last offered or left alone; an offer runs only once the selection has moved since.
    let baseline = readSelectionEnds()
    // Re-dragging the baseline range moves the selection away and back, which a compare alone misses.
    let movedSinceBaseline = false
    const resetBaseline = (ends = readSelectionEnds()): void => {
      baseline = ends
      movedSinceBaseline = false
    }
    let timer: number | undefined
    // The offered text, mirrored here so a selection change can compare it outside a state updater.
    let offered: string | null = null
    const show = (next: QuoteRequest | null): void => {
      offered = next?.text ?? null
      setRequest(next)
    }
    const close = (): void => {
      window.clearTimeout(timer)
      show(null)
    }
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && contentRef.current?.contains(event.target)) {
        return
      }
      close()
      resetBaseline()
    }
    // `point` is where the pointer was released; a keyboard selection is offered at its end.
    const offer = (point: { x: number; y: number } | null, delay = 0): void => {
      // A press or key that left the selection as it was (a scrollbar, a timestamp) selected nothing.
      const live = readSelectionEnds()
      if (!movedSinceBaseline && isSameSelection(baseline, live)) {
        return
      }
      resetBaseline(live)
      settleSelection(root)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const quotable = readLatestQuotable(root)
        if (!quotable || (quotable.addAction?.kind === 'hidden' && !hasSideChat)) {
          show(null)
          return
        }
        const { range } = quotable
        const held = range.getBoundingClientRect()
        const end = [...range.getClientRects()].at(-1) ?? held
        const dx = (point?.x ?? end.right) - held.left
        const dy = (point?.y ?? end.top) - held.top
        show({
          ...quotable,
          anchor: {
            getBoundingClientRect: () => {
              const now = range.getBoundingClientRect()
              // A zero-width anchor at a scroller edge is considered entirely clipped.
              const x = now.left + dx
              return new DOMRect(x - 8, now.top + dy, 16, 1)
            },
            // Why: lets the popover follow the text's scroller, and hide once it is clipped.
            contextElement: range.startContainer.parentElement ?? undefined
          }
        })
      }, delay)
    }
    const onMouseUp = (event: MouseEvent): void => {
      if (event.button === 0) {
        offer(
          { x: event.clientX, y: event.clientY },
          event.detail === 2 ? DOUBLE_CLICK_SETTLE_MS : 0
        )
      }
    }
    const onKeyUp = (): void => offer(null)
    const onSelectionChange = (event: Event): void => {
      if (isSelectionChangeFromCopyClamp(document, event)) {
        resetBaseline()
        return
      }
      if (!movedSinceBaseline && !isSameSelection(baseline, readSelectionEnds())) {
        movedSinceBaseline = true
      }
      if (offered !== null && readLatestQuotable(root)?.text !== offered) {
        show(null)
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('selectionchange', onSelectionChange)
    window.addEventListener('mouseup', onMouseUp)
    document.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', close)
    const removeResizeListener = addViewportSizeChangeListener(close)
    return () => {
      close()
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('selectionchange', onSelectionChange)
      window.removeEventListener('mouseup', onMouseUp)
      document.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', close)
      removeResizeListener()
    }
  }, [enabled, rootRef, hasSideChat])

  return (
    <Popover open={request !== null} onOpenChange={(open) => !open && setRequest(null)}>
      <PopoverAnchor virtualRef={virtualRef} />
      {request ? (
        <PopoverContent
          ref={contentRef}
          className={sideChat ? 'rounded-full' : undefined}
          align="start"
          side="top"
          sideOffset={6}
          collisionPadding={8}
          hideWhenDetached
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          // Keeps the selection, and the focus, where they are until the quote is taken.
          onMouseDown={(event) => event.preventDefault()}
          // Never takes focus itself, so it must not keep the composer from taking it.
          data-focus-behavior="page"
        >
          <div className={sideChat ? 'flex items-center gap-0.5 p-0.5' : 'p-0.5'}>
            {request.addAction?.kind !== 'hidden' && (
              <Button
                variant="ghost"
                className={sideChat ? 'rounded-full' : undefined}
                size="xs"
                onClick={(event) => {
                  // Taken or not (the composer may have locked since), the offer is spent.
                  setRequest(null)
                  if (request.addAction?.kind === 'custom') {
                    request.addAction.run()
                  } else {
                    onAdd(request.text, event.currentTarget.getBoundingClientRect())
                  }
                }}
              >
                <Quote />
                {sideChat
                  ? t('components.native-chat.sideChat.addSelection', 'Add to chat')
                  : t('components.native-chat.addSelectionToChat', 'Add to chat')}
              </Button>
            )}
            {sideChat && (
              <>
                {request.addAction?.kind !== 'hidden' && (
                  <span aria-hidden className="h-4 w-px bg-border" />
                )}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="xs"
                      className="rounded-full aria-disabled:cursor-default aria-disabled:hover:bg-transparent"
                      aria-disabled={!sideChat.enabled}
                      aria-description={sideChat.enabled ? undefined : sideChat.disabledReason}
                      onClick={() => {
                        if (sideChat.enabled) {
                          setRequest(null)
                          sideChat.onAsk({ text: request.text, range: request.range })
                        }
                      }}
                    >
                      <PanelRightOpen />
                      {t('components.native-chat.sideChat.ask', 'Ask in side chat')}
                    </Button>
                  </TooltipTrigger>
                  {!sideChat.enabled && (
                    <TooltipContent side="top" sideOffset={4}>
                      {sideChat.disabledReason}
                    </TooltipContent>
                  )}
                </Tooltip>
              </>
            )}
          </div>
        </PopoverContent>
      ) : null}
    </Popover>
  )
}
