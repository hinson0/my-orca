import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
  type RefObject
} from 'react'
import { clampRangeTo } from '#shared/native-chat/input/quotes/selection-edge-walker'
import { selectedTextEdges } from '#shared/native-chat/input/quotes/native-chat-quote-selection'
import { requestNativeChatMessageReveal } from '../composer/reply/native-chat-reply-context'
import { captureAnnotationAnchor } from './inline-annotation'
import type { AnnotationAnchor, InlineAnnotation } from '@/lib/annotations/inline-annotation'
import type { AnnotationSession } from './use-annotation-input'
import { useInlineAnnotations } from './use-inline-annotations'
import {
  AnnotationBubble,
  type AnnotationBubbleCloseOptions,
  type AnnotationBubbleMode
} from './AnnotationBubble'

export const ANNOTATION_SOURCE = '[data-native-chat-quote-source][data-native-chat-find-entry]'

export type AnnotationPinItem =
  | { readonly kind: 'saved'; readonly annotation: InlineAnnotation }
  | { readonly kind: 'draft'; readonly anchor: AnnotationAnchor }

export function readAnnotationAnchor(range: Range): AnnotationAnchor | null {
  const body =
    selectedTextEdges(range)?.first.parentElement?.closest<HTMLElement>(ANNOTATION_SOURCE)
  const id = body?.dataset.nativeChatFindEntry
  return body && id ? captureAnnotationAnchor(body, id, clampRangeTo(range, body)) : null
}

type Editor = {
  scopeKey: string
  pins: readonly AnnotationPinItem[]
  create: (anchor: AnnotationAnchor) => void
  openCard: (id: string, card: HTMLElement) => void
  openPin: (id: string) => void
}

const EditorContext = createContext<Editor | null>(null)

export function useAnnotationEditor(): Editor | null {
  return useContext(EditorContext)
}

type Request =
  | { readonly kind: 'create'; readonly anchor: AnnotationAnchor }
  | { readonly kind: 'edit'; readonly id: string; readonly card?: HTMLElement }

type BubbleState =
  | { readonly kind: 'closed'; readonly returnFocus: boolean }
  | { readonly kind: 'open'; readonly request: Request }

const CLOSED_BUBBLE: BubbleState = { kind: 'closed', returnFocus: false }

type AnnotationBubbleTarget =
  | { readonly kind: 'create'; readonly anchor: AnnotationAnchor }
  | { readonly kind: 'edit'; readonly annotation: InlineAnnotation }

const annotationPinRanges = new WeakMap<HTMLElement, Range>()

export function registerAnnotationPinRange(pin: HTMLElement, range: Range): void {
  annotationPinRanges.set(pin, range)
}

export function deleteAnnotationPinRange(pin: HTMLElement): void {
  annotationPinRanges.delete(pin)
}

function revealPin(pin: HTMLElement): void {
  const range = annotationPinRanges.get(pin)
  const code = range?.startContainer.parentElement?.closest<HTMLElement>(
    '[data-native-chat-code-content], [data-math-source]'
  )
  const line = range?.getClientRects()[0]
  if (code && line && code.scrollWidth > code.clientWidth) {
    const bounds = code.getBoundingClientRect()
    if (line.left < bounds.left || line.right > bounds.right) {
      code.scrollLeft += line.left - bounds.left - Math.max(0, (code.clientWidth - line.width) / 2)
    }
  }
  pin.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
}

export function AnnotationProvider({
  rootRef,
  focusComposer,
  scopeKey,
  session,
  isVisible,
  children
}: {
  rootRef: RefObject<HTMLElement | null>
  focusComposer?: () => void
  scopeKey: string
  session: AnnotationSession
  isVisible: boolean
  children: ReactNode
}): React.JSX.Element {
  const saved = useInlineAnnotations(scopeKey)
  const [bubbleState, setBubbleState] = useState<BubbleState>(CLOSED_BUBBLE)
  const request = bubbleState.kind === 'open' ? bubbleState.request : null
  const close = useCallback((options?: AnnotationBubbleCloseOptions) => {
    const returnFocus = options?.returnFocus === true
    setBubbleState((prev) => (prev.kind === 'open' ? { kind: 'closed', returnFocus } : prev))
  }, [])
  useLayoutEffect(() => {
    return () => {
      setBubbleState((prev) => (prev.kind === 'open' || prev.returnFocus ? CLOSED_BUBBLE : prev))
    }
  }, [scopeKey, isVisible])
  useLayoutEffect(() => {
    // Focus after unmount; AnnotationBubble suppresses Radix FocusScope's deferred restore via onCloseAutoFocus.
    if (bubbleState.kind !== 'closed' || !bubbleState.returnFocus) {
      return
    }
    setBubbleState(CLOSED_BUBBLE)
    focusComposer?.()
  }, [bubbleState, focusComposer])
  const editor = useMemo<Editor>(() => {
    const savedPins: AnnotationPinItem[] = saved.map((annotation) => ({
      kind: 'saved',
      annotation
    }))
    return {
      scopeKey,
      pins:
        request?.kind === 'create'
          ? [...savedPins, { kind: 'draft', anchor: request.anchor }]
          : savedPins,
      create: (anchor) => {
        rootRef.current?.ownerDocument.getSelection()?.removeAllRanges()
        setBubbleState({ kind: 'open', request: { kind: 'create', anchor } })
      },
      openPin: (id) => setBubbleState({ kind: 'open', request: { kind: 'edit', id } }),
      openCard: (id, card) => setBubbleState({ kind: 'open', request: { kind: 'edit', id, card } })
    }
  }, [scopeKey, saved, request, rootRef])
  const editedAnnotation =
    request?.kind === 'edit' ? saved.find((item) => item.id === request.id) : undefined
  const targetBubble: AnnotationBubbleTarget | undefined =
    request?.kind === 'create'
      ? { kind: 'create', anchor: request.anchor }
      : editedAnnotation
        ? { kind: 'edit', annotation: editedAnnotation }
        : undefined
  return (
    <EditorContext value={editor}>
      {children}
      {isVisible && targetBubble && request && (
        <RevealAnnotation
          key={request.kind === 'edit' ? request.id : 'draft'}
          rootRef={rootRef}
          scopeKey={scopeKey}
          session={session}
          bubble={targetBubble}
          card={request.kind === 'edit' ? request.card : undefined}
          close={close}
        />
      )}
    </EditorContext>
  )
}

function RevealAnnotation({
  rootRef,
  scopeKey,
  session,
  bubble,
  card,
  close
}: {
  rootRef: RefObject<HTMLElement | null>
  scopeKey: string
  session: AnnotationSession
  bubble: AnnotationBubbleTarget
  card?: HTMLElement
  close: (options?: AnnotationBubbleCloseOptions) => void
}): React.JSX.Element | null {
  const [target, setTarget] = useState<HTMLElement | null>(null)
  const messageId = bubble.kind === 'create' ? bubble.anchor.messageId : bubble.annotation.messageId
  const selector =
    bubble.kind === 'create'
      ? '[data-annotation-draft]:not([hidden])'
      : `[data-annotation-id="${CSS.escape(bubble.annotation.id)}"]:not([hidden])`
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) {
      close()
      return
    }
    const findPin = () => root.querySelector<HTMLElement>(selector)
    let active = true
    let frame = 0
    const land = (remaining = 60): void => {
      const pin = findPin()
      if (!pin && remaining > 1) {
        frame = requestAnimationFrame(() => land(remaining - 1))
        return
      }
      if (pin) {
        revealPin(pin)
        setTarget(pin)
      } else if (card?.isConnected) {
        setTarget(card)
      } else {
        close()
      }
    }
    if (!card || findPin()) {
      land()
    } else {
      const onHistorySettled = (landed: boolean): void => {
        if (!active) {
          return
        }
        if (landed) {
          frame = requestAnimationFrame(() => land())
        } else {
          setTarget(card)
        }
      }
      if (
        !requestNativeChatMessageReveal(card, { messageId, onHistorySettled }, { probe: false })
      ) {
        setTarget(card)
      }
    }
    return () => {
      active = false
      cancelAnimationFrame(frame)
    }
  }, [rootRef, card, selector, messageId, close])

  useLayoutEffect(() => {
    if (!target) {
      return
    }
    // A detached anchor leaves a hidden, focused popover swallowing typing.
    const observer = new IntersectionObserver(() => {
      if (!target.isConnected || target.hidden) {
        if (target !== card && card?.isConnected) {
          setTarget(card)
        } else {
          close()
        }
      }
    })
    observer.observe(target)
    return () => observer.disconnect()
  }, [target, card, close])
  if (!target) {
    return null
  }
  const mode: AnnotationBubbleMode =
    bubble.kind === 'create'
      ? bubble
      : { kind: 'edit', annotation: bubble.annotation, fallback: target === card }
  return (
    <AnnotationBubble
      scopeKey={scopeKey}
      session={session}
      mode={mode}
      target={target}
      close={close}
    />
  )
}
