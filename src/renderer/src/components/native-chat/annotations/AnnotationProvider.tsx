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
import { clampRangeTo } from '../../../../../shared/native-chat/input/quotes/selection-edge-walker'
import { selectedTextEdges } from '../../../../../shared/native-chat/input/quotes/native-chat-quote-selection'
import { requestNativeChatMessageReveal } from '../composer/reply/native-chat-reply-context'
import {
  captureAnnotationAnchor,
  type AnnotationAnchor,
  type InlineAnnotation
} from './inline-annotation'
import { useInlineAnnotations } from './use-inline-annotations'
import { AnnotationBubble } from './AnnotationBubble'

export const ANNOTATION_SOURCE = '[data-native-chat-quote-source][data-native-chat-find-entry]'

export function readAnnotationAnchor(range: Range): AnnotationAnchor | null {
  const body =
    selectedTextEdges(range)?.first.parentElement?.closest<HTMLElement>(ANNOTATION_SOURCE)
  const id = body?.dataset.nativeChatFindEntry
  return body && id ? captureAnnotationAnchor(body, id, clampRangeTo(range, body)) : null
}

type Editor = {
  scopeKey: string
  pins: readonly (AnnotationAnchor & { id?: string })[]
  create: (anchor: AnnotationAnchor) => void
  openCard: (id: string, card: HTMLElement) => void
  openPin: (id: string) => void
}

const EditorContext = createContext<Editor | null>(null)

export function useAnnotationEditor(): Editor | null {
  return useContext(EditorContext)
}

type Request = { anchor: AnnotationAnchor } | { id: string; card?: HTMLElement }
export const annotationPinRanges = new WeakMap<HTMLElement, Range>()

function revealPin(pin: HTMLElement): void {
  const range = annotationPinRanges.get(pin)
  const code = range?.startContainer.parentElement?.closest<HTMLElement>(
    '[data-native-chat-code-content]'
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
  scopeKey,
  isVisible,
  children
}: {
  rootRef: RefObject<HTMLElement | null>
  scopeKey: string
  isVisible: boolean
  children: ReactNode
}): React.JSX.Element {
  const saved = useInlineAnnotations(scopeKey)
  const [request, setRequest] = useState<Request | null>(null)
  const close = useCallback(() => setRequest(null), [])
  useLayoutEffect(close, [close, scopeKey, isVisible])
  const editor = useMemo<Editor>(
    () => ({
      scopeKey,
      pins: request && 'anchor' in request ? [...saved, request.anchor] : saved,
      create: (anchor) => {
        rootRef.current?.ownerDocument.getSelection()?.removeAllRanges()
        setRequest({ anchor })
      },
      openPin: (id) => setRequest({ id }),
      openCard: (id, card) => setRequest({ id, card })
    }),
    [scopeKey, saved, request, rootRef]
  )
  const selected =
    request && ('anchor' in request ? request.anchor : saved.find((item) => item.id === request.id))
  return (
    <EditorContext value={editor}>
      {children}
      {isVisible && selected && request && (
        <RevealAnnotation
          key={'id' in request ? request.id : ''}
          rootRef={rootRef}
          scopeKey={scopeKey}
          annotation={selected}
          card={'card' in request ? request.card : undefined}
          close={close}
        />
      )}
    </EditorContext>
  )
}

function RevealAnnotation({
  rootRef,
  scopeKey,
  annotation,
  card,
  close
}: {
  rootRef: RefObject<HTMLElement | null>
  scopeKey: string
  annotation: InlineAnnotation | AnnotationAnchor
  card?: HTMLElement
  close: () => void
}): React.JSX.Element | null {
  const [target, setTarget] = useState<HTMLElement | null>(null)
  const { messageId } = annotation
  const id = 'id' in annotation ? annotation.id : ''
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) {
      close()
      return
    }
    const findPin = () =>
      root.querySelector<HTMLElement>(`[data-annotation-id="${CSS.escape(id)}"]:not([hidden])`)
    let active = true
    let frame = 0
    let remaining = 60
    const land = (): void => {
      const pin = findPin()
      if (!pin && --remaining > 0) {
        frame = requestAnimationFrame(land)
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
          frame = requestAnimationFrame(land)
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
  }, [rootRef, card, id, messageId, close])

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
  return target ? (
    <AnnotationBubble
      scopeKey={scopeKey}
      annotation={annotation}
      target={target}
      fallback={target === card}
      close={close}
    />
  ) : null
}
