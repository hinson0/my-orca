import { useState } from 'react'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { nativeChatAppearanceStyle } from '../appearance/native-chat-appearance-style'
import { AnnotationBubble, type AnnotationBubbleMode } from './AnnotationBubble'
import type {
  AnnotationAnchor,
  InlineAnnotation
} from '@/lib/agent-session/messaging/inline-annotation'

const anchor: AnnotationAnchor = {
  messageId: 'fixture-msg',
  startOffset: 0,
  endOffset: 19,
  quote: 'Retry after timeout'
}

const savedAnnotation: InlineAnnotation = {
  ...anchor,
  id: 'fixture-annotation',
  comment: '第一行说明重试条件\n第二行补充退避间隔\n第三行写清最大次数'
}

function BubbleScene({
  mode,
  height = 240
}: {
  mode: AnnotationBubbleMode
  height?: number
}): React.JSX.Element {
  const [target, setTarget] = useState<HTMLElement | null>(null)
  return (
    <div
      className="native-chat-appearance flex flex-col justify-end bg-chat-canvas p-6"
      style={{ ...nativeChatAppearanceStyle(null), height }}
    >
      <div className="flex items-center justify-center pt-4">
        <span
          ref={setTarget}
          className="rounded-sm bg-accent px-2 py-0.5 text-sm text-chat-foreground"
        >
          Retry after timeout
        </span>
      </div>
      {target && (
        <AnnotationBubble scopeKey="fixture-scope" mode={mode} target={target} close={() => {}} />
      )}
    </div>
  )
}

function setTextareaValue(frame: HTMLElement, value: string): void {
  const textarea = frame.ownerDocument.querySelector<HTMLTextAreaElement>(
    '[data-annotation-bubble] textarea'
  )
  if (!textarea) {
    throw new Error('Expected AnnotationBubble textarea to be mounted')
  }
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  if (!setter) {
    throw new Error('Missing native HTMLTextAreaElement value setter')
  }
  setter.call(textarea, value)
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
}

function nextFrames(): Promise<void> {
  return new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  )
}

export const createSingle = defineFixture({
  width: 420,
  render: () => <BubbleScene mode={{ kind: 'create', anchor }} height={170} />
})

export const createMultiline = defineFixture({
  width: 420,
  render: () => <BubbleScene mode={{ kind: 'create', anchor }} height={220} />,
  interact: async (frame) => {
    setTextareaValue(frame, '1231\n12312\n123')
    await nextFrames()
  }
})

export const createOverflow = defineFixture({
  width: 420,
  render: () => <BubbleScene mode={{ kind: 'create', anchor }} height={250} />,
  interact: async (frame) => {
    setTextareaValue(
      frame,
      '第 1 行：检查超时重连逻辑\n第 2 行：避免并发重复请求\n第 3 行：保留幂等键\n第 4 行：失败时上报上下文\n第 5 行：补充退避抖动\n第 6 行：区分可重试状态码\n第 7 行：超出上限后内部滚动\n第 8 行：确认提示文案准确'
    )
    await nextFrames()
  }
})

export const edit = defineFixture({
  width: 420,
  render: () => (
    <BubbleScene
      mode={{ kind: 'edit', annotation: savedAnnotation, fallback: false }}
      height={220}
    />
  )
})

export const editFallback = defineFixture({
  width: 420,
  render: () => (
    <BubbleScene
      mode={{ kind: 'edit', annotation: savedAnnotation, fallback: true }}
      height={240}
    />
  )
})
