// A launch prompt names its images by path: they draw as thumbnails, other files stay cards.
import { NativeChatReplyQuoteChip } from '../../composer/reply/NativeChatReplyQuoteChip'
import {
  nativeChatReplyQuoteOf,
  withNativeChatReplyContext
} from '@/store/native-chat/replies/native-chat-reply-quote'
import { withInlineAnnotations } from '@/lib/annotations/selection-message'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { AGENT_SESSION_ATTACHMENTS_DIR_NAME } from '#shared/agent-session/agent-session-attachments'
import { nativeChatAppearanceStyle } from '../../appearance/native-chat-appearance-style'
import { NativeChatUserBubble } from './NativeChatUserBubble'
import { NativeChatUserMessageBody } from './NativeChatUserMessageBody'

const STORE = `/tmp/fixture files/${AGENT_SESSION_ATTACHMENTS_DIR_NAME}/0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f`

function makePng(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D) => void
): string {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (context) {
    draw(context)
  }
  return canvas.toDataURL('image/png').split(',')[1]
}

function picture(): string {
  return makePng(640, 400, (context) => {
    context.fillStyle = '#2563eb'
    context.fillRect(0, 0, 640, 400)
  })
}

function message(markdown: string, readable = true, imagePart?: string) {
  const reply = nativeChatReplyQuoteOf(markdown)
  return defineFixture({
    width: 640,
    setup: () => {
      window.api.fs.readFile = () =>
        readable
          ? Promise.resolve({
              content: picture(),
              isBinary: true,
              isImage: true,
              mimeType: 'image/png'
            })
          : Promise.reject(new Error('fixture: unreadable'))
    },
    render: () => (
      <div
        className="native-chat-appearance flex flex-col items-end bg-chat-canvas p-3"
        style={nativeChatAppearanceStyle({})}
      >
        <NativeChatUserBubble className="select-text">
          <NativeChatUserMessageBody
            messageId="fixture"
            markdown={reply?.rest ?? markdown}
            replyQuote={reply && <NativeChatReplyQuoteChip quote={reply} />}
            prose={imagePart ? [{ type: 'image-ref', path: imagePart }] : undefined}
            structuredAttachments
            runtimeContext={{
              target: { kind: 'local' },
              worktreeId: 'fixture',
              worktreePath: '/fixture'
            }}
          />
        </NativeChatUserBubble>
      </div>
    ),
    interact: () => new Promise((resolve) => setTimeout(resolve, 500))
  })
}

const IMAGE = `@"${STORE}/orca-paste-1798330061077-7b4f7178-6c0f-46e5-8747-ce1b175f9e9c.png"`

export const images = message(
  `${IMAGE} new chat from @"${STORE}/dropdown.png" this dropdown doesn't use my settings`
)
export const imageAndFile = message(`Compare ${IMAGE} with @"${STORE}/notes.md"`)
export const imageOnly = message(IMAGE)
export const unreadable = message(`@"${STORE}/missing.png" what is this?`, false)
export const mixedSources = message(
  `@"${STORE}/dropdown.png" compare with ${IMAGE}`,
  true,
  `${STORE}/dropdown.png`
)

export const stripThumbnails = defineFixture({
  width: 640,
  setup: () => {
    window.api.fs.readFile = ({ filePath }) => {
      const content = filePath.endsWith('wide-strip.png')
        ? makePng(260, 28, (ctx) => {
            ctx.fillStyle = '#2a2a2a'
            ctx.fillRect(0, 0, 260, 28)
            ctx.fillStyle = '#e5e5e5'
            ctx.font = 'bold 14px sans-serif'
            ctx.fillText('✓ Done', 10, 19)
          })
        : filePath.endsWith('tall-strip.png')
          ? makePng(28, 260, (ctx) => {
              ctx.fillStyle = '#2a2a2a'
              ctx.fillRect(0, 0, 28, 260)
              ctx.fillStyle = '#38bdf8'
              ctx.fillRect(6, 12, 16, 40)
            })
          : makePng(640, 360, (ctx) => {
              ctx.fillStyle = '#1d4ed8'
              ctx.fillRect(0, 0, 640, 360)
              ctx.fillStyle = '#ffffff'
              ctx.font = 'bold 56px sans-serif'
              ctx.fillText('16:9', 260, 200)
            })
      return Promise.resolve({
        content,
        isBinary: true,
        isImage: true,
        mimeType: 'image/png'
      })
    }
  },
  render: () => (
    <div
      className="native-chat-appearance flex flex-col items-end bg-chat-canvas p-3"
      style={nativeChatAppearanceStyle({})}
    >
      <NativeChatUserBubble className="select-text">
        <NativeChatUserMessageBody
          messageId="fixture"
          markdown={`@"${STORE}/wide-strip.png" @"${STORE}/tall-strip.png" @"${STORE}/normal.png" check mark in front of the Done section`}
          structuredAttachments
          runtimeContext={{
            target: { kind: 'local' },
            worktreeId: 'fixture',
            worktreePath: '/fixture'
          }}
        />
      </NativeChatUserBubble>
    </div>
  ),
  interact: () => new Promise((resolve) => setTimeout(resolve, 600))
})

const passage = [
  '正确改法：',
  '全链路使用同一个会话标识，切换标签页后草稿仍然可用。',
  '消息发送前先保留原始草稿，直到服务端确认。',
  '',
  '1. 提交成功，清空草稿。',
  '2. 服务端拒收，恢复草稿。',
  '3. 等待期间新输入的文字也会保留。'
].join('\n')
const note = { quote: passage, comment: '这里的**确认**具体指哪一步？' }
const annotated = withInlineAnnotations('', [note])

function toggleQuote(frame: HTMLElement): void {
  frame.querySelector<HTMLButtonElement>('[data-selection-quote]')!.click()
}

export const annotation = message(annotated)
export const selectionQuestion = defineFixture({
  ...message(withInlineAnnotations('断线重连后，怎么避免重复提交？', [], passage)),
  width: 390
})
export const multipleAnnotations = message(
  withInlineAnnotations('最后，请用 **时序图** 标出两次提交的先后顺序。', [
    note,
    {
      quote: '服务端拒收，恢复草稿。',
      comment: '如果用户已经输入了下一条消息，  \n会覆盖掉新内容吗？'
    }
  ])
)
export const selectionWithReplyAndImage = message(
  withNativeChatReplyContext(
    withInlineAnnotations('请对照截图说明这一点。', [], passage),
    { author: 'agent', excerpt: '我们讨论一下失败恢复。' },
    'Codex'
  ),
  true,
  `${STORE}/dropdown.png`
)
export const expandedAnnotation = defineFixture({
  ...message(annotated),
  interact: toggleQuote
})
export const collapsedAgain = defineFixture({
  ...message(annotated),
  interact: async (frame) => {
    toggleQuote(frame)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    toggleQuote(frame)
  }
})
export const legacyAnnotation = message('1.\n> 原文第一行\n> 原文第二行\n这两段可以合并吗？')
export const shortMultilineExpanded = defineFixture({
  ...legacyAnnotation,
  interact: toggleQuote
})
export const singleLineExpanded = defineFixture({
  ...message(withInlineAnnotations('何时清空草稿？', [], passage.replaceAll('\n', ' '))),
  width: 390,
  interact: toggleQuote
})
export const manualQuote = message('> 手动引用\n\n这是我自己写的回复。')
export const foldedAnnotations = defineFixture({
  ...message(withInlineAnnotations('请逐条说明。', [note, note, note, note])),
  width: 320,
  interact: toggleQuote
})
