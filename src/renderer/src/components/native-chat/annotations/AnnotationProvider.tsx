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
  annotations: readonly InlineAnnotation[]
  create: (anchor: AnnotationAnchor) => void
  openCard: (id: string, card: HTMLElement) => void
  openPin: (id: string) => void
}

const EditorContext = createContext<Editor | null>(null)

export function useAnnotationEditor(): Editor | null {
  return useContext(EditorContext)
}

type Request = { anchor: AnnotationAnchor } | { id: string; card?: HTMLElement }
const pendingId = 'pending'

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
      annotations:
        request && 'anchor' in request
          ? [...saved, { ...request.anchor, id: pendingId, comment: '' }]
          : saved,
      create: (anchor) => {
        rootRef.current?.ownerDocument.getSelection()?.removeAllRanges()
        setRequest({ anchor })
      },
      openPin: (id) => {
        if (id !== pendingId) {
          setRequest({ id })
        }
      },
      openCard: (id, card) => setRequest({ id, card })
    }),
    [scopeKey, saved, request, rootRef]
  )
  const selected =
    request &&
    editor.annotations.find((item) => item.id === ('id' in request ? request.id : pendingId))
  return (
    <EditorContext value={editor}>
      {children}
      {isVisible && selected && request && (
        <RevealAnnotation
          key={selected.id}
          rootRef={rootRef}
          scopeKey={scopeKey}
          annotation={selected}
          request={request}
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
  request,
  close
}: {
  rootRef: RefObject<HTMLElement | null>
  scopeKey: string
  annotation: InlineAnnotation
  request: Request
  close: () => void
}): React.JSX.Element | null {
  const [target, setTarget] = useState<HTMLElement | null>(null)
  const { id, messageId } = annotation
  const card = 'card' in request ? request.card : undefined
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) {
      close()
      return
    }
    const findPin = () =>
      root.querySelector<HTMLElement>(`[data-annotation-id="${CSS.escape(id)}"]:not([hidden])`)
    // The virtualizer may remount the row again after its first measurement.
    const jumping =
      card && !findPin() && requestNativeChatMessageReveal(card, { messageId }, { probe: false })
    let remaining = jumping ? 60 : 1
    let frame = 0
    const land = (): void => {
      const pin = findPin()
      if (!pin && --remaining > 0) {
        frame = requestAnimationFrame(land)
        return
      }
      if (card && pin) {
        pin.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
      }
      const destination = pin ?? card
      if (destination) {
        setTarget(destination)
      } else {
        close()
      }
    }
    if (jumping) {
      frame = requestAnimationFrame(land)
    } else {
      land()
    }
    return () => cancelAnimationFrame(frame)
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
      editing={'id' in request}
      target={target}
      fallback={target === card}
      close={close}
    />
  ) : null
}
