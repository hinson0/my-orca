// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { clearNativeChatComposerDraftsForTests } from '../drafts/native-chat-draft-reset'
import { hydrateNativeChatComposerDrafts } from '../drafts/native-chat-composer-draft-load'
import { readNativeChatComposerDraft } from '../drafts/native-chat-composer-draft-store'
import { useNativeChatDraft } from '../drafts/use-native-chat-draft'
import { useNativeChatStructuredComposerSend } from '../composer/submit/use-native-chat-structured-composer-send'
import type { NativeChatStructuredComposerTransport } from '../composer/submit/native-chat-structured-composer-transport'
import { useNativeChatPtyComposerSend } from '../composer/submit/use-native-chat-pty-composer-send'
import { addInlineAnnotation } from './use-inline-annotations'

afterEach(() => {
  cleanup()
  clearNativeChatComposerDraftsForTests()
  localStorage.clear()
})

it('restores an annotation-only send refused after hand-off, keeping newer feedback for the retry', async () => {
  await hydrateNativeChatComposerDrafts()
  const scope = 'review'
  const anchor = { messageId: 'one', quote: 'A\nB', startOffset: 0, endOffset: 3 }
  addInlineAnnotation(scope, anchor, 'revise')
  const sent: string[] = []
  const admission = Promise.withResolvers<boolean>()
  const transport: NativeChatStructuredComposerTransport = {
    runtime: 'local',
    sessionId: scope,
    runtimeEnvironmentId: null,
    optionSnapshot: [],
    optionsSurface: {
      getSnapshot: () => [],
      setOption: vi.fn(),
      invokeAction: vi.fn(),
      subscribe: () => () => {}
    },
    capturePresentation: () => () => true,
    onError: vi.fn(),
    dispatchCommand: async () => ({ handled: false, accepted: false, error: null }),
    send(text) {
      sent.push(text)
      return sent.length === 1 ? admission.promise : true
    }
  }
  const { result } = renderHook(() => {
    const { setDraft } = useNativeChatDraft(scope, () => false)
    const send = useNativeChatStructuredComposerSend({
      agent: 'codex',
      draftScopeKey: scope,
      imageAttachments: [],
      structuredTransport: transport,
      isComposing: () => false,
      classifySend: () => 'chat',
      setDraft,
      setCaret: () => {},
      clearSkillOrigin: () => {}
    })
    return { send, setDraft }
  })
  let pending!: Promise<boolean>
  await act(async () => {
    pending = result.current.send('')
  })
  expect(sent).toEqual(['1.\n> A\n> B\nrevise'])
  expect(readNativeChatComposerDraft(scope).annotations).toBeUndefined()
  await act(async () => {
    addInlineAnnotation(scope, { ...anchor, messageId: 'two', quote: 'XYZ' }, 'simplify')
    result.current.setDraft('  please\nnow  ')
    admission.resolve(false)
    expect(await pending).toBe(false)
  })
  expect(readNativeChatComposerDraft(scope).annotations?.map((item) => item.comment)).toEqual([
    'revise',
    'simplify'
  ])
  await act(async () => {
    expect(await result.current.send('  please\nnow  ')).toBe(true)
  })
  expect(sent[1]).toBe('1.\n> A\n> B\nrevise\n\n2.\n> XYZ\nsimplify\n\n  please\nnow  ')
  expect(readNativeChatComposerDraft(scope).annotations).toBeUndefined()
  expect(readNativeChatComposerDraft(scope).text).toBe('')
})

vi.mock('@/runtime/hosted-terminals/input/runtime-terminal-verified-input', () => ({
  sendRuntimePtyInputVerified: async () => false
}))
vi.mock('@/runtime/hosted-terminals/input/runtime-terminal-input-send', () => ({
  sendRuntimePtyInput: () => {}
}))

it('puts annotations back after the terminal refuses a write', async () => {
  await hydrateNativeChatComposerDrafts()
  const scope = 'pane:review'
  addInlineAnnotation(scope, { messageId: 'a', startOffset: 0, endOffset: 1, quote: 'A' }, 'check')
  let settled: Promise<void> | undefined
  const { result } = renderHook(() =>
    useNativeChatPtyComposerSend({
      agent: 'codex',
      draft: '',
      draftScopeKey: scope,
      imageAttachments: [],
      disabled: false,
      isDispatchingSessionOption: false,
      launchDraftResolved: true,
      resolveTarget: () => ({ ptyId: 'test-pty' }),
      readTerminalDraft: () => '',
      classifySend: () => 'chat',
      sessionOptionsSurface: null,
      terminalTabId: 'test',
      trackPendingSend: (handle) => {
        settled = handle.settled
      },
      setDraft: () => {},
      setCaret: () => {},
      clearSkillOrigin: () => {},
      clearImageAttachments: () => {},
      setNotice: () => {}
    })
  )
  await act(async () => {
    expect(result.current()).toBe(true)
    expect(readNativeChatComposerDraft(scope).annotations).toBeUndefined()
    await settled
  })
  expect(readNativeChatComposerDraft(scope).annotations?.[0].comment).toBe('check')
})
