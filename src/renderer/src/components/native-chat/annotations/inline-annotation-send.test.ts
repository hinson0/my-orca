// @vitest-environment happy-dom
import type { sendRuntimePtyInputVerified } from '@/runtime/hosted-terminals/input/runtime-terminal-verified-input'
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { clearNativeChatComposerDraftsForTests } from '@/store/native-chat/drafts/native-chat-draft-reset'
import { hydrateNativeChatComposerDrafts } from '@/store/native-chat/drafts/native-chat-composer-draft-load'
import {
  readNativeChatComposerDraft,
  updateNativeChatComposerDraft
} from '@/store/native-chat/drafts/native-chat-composer-draft-store'
import { useNativeChatDraft } from '../drafts/use-native-chat-draft'
import { useNativeChatStructuredComposerSend } from '../composer/submit/use-native-chat-structured-composer-send'
import type { NativeChatStructuredComposerTransport } from '../composer/submit/native-chat-structured-composer-transport'
import type { NativeChatSendHandle } from '../session/terminal/send/native-chat-runtime-send'
import { useNativeChatPtyComposerSend } from '../composer/submit/use-native-chat-pty-composer-send'
import { takeStructuredAgentSessionSendSlot } from '@/lib/agent-session/messaging/structured-delivery/structured-agent-session-send-slot'
import { handBackRefused } from '@/lib/agent-session/messaging/structured-delivery/structured-agent-session-send-runtime'
import { captureNativeChatComposerSubmission } from '@/store/native-chat/drafts/native-chat-composer-draft-memory'
import {
  addInlineAnnotation,
  editInlineAnnotation,
  takeSubmittedAnnotations
} from './use-inline-annotations'

afterEach(() => {
  cleanup()
  clearNativeChatComposerDraftsForTests()
  localStorage.clear()
})

it('restores an annotation-only send refused after hand-off, keeping newer feedback for the retry', async () => {
  await hydrateNativeChatComposerDrafts()
  const scope = 'agent-session:review'
  let pendingSlot: ReturnType<typeof takeStructuredAgentSessionSendSlot>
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
    send(text, _, request) {
      sent.push(text)
      if (sent.length === 1) {
        return admission.promise
      }
      pendingSlot = takeStructuredAgentSessionSendSlot({ ...request, text, sessionId: 'review' })
      return !!pendingSlot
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
  await act(async () => {
    addInlineAnnotation(scope, { ...anchor, messageId: 'three' }, 'later')
    handBackRefused(pendingSlot!, { kind: 'refused', code: 'agent_session_conflict' })
  })
  expect(readNativeChatComposerDraft(scope)).toMatchObject({
    text: '  please\nnow  ',
    annotations: [
      { ...anchor, comment: 'revise' },
      { messageId: 'two', comment: 'simplify' },
      { messageId: 'three', comment: 'later' }
    ]
  })
})

const terminal = vi.hoisted(() =>
  vi.fn<typeof sendRuntimePtyInputVerified>(async (_pty, _data, _kind, options) => {
    options?.onAdmitted?.()
    return true
  })
)
vi.mock('@/runtime/hosted-terminals/input/runtime-terminal-verified-input', () => ({
  sendRuntimePtyInputVerified: terminal
}))
vi.mock('@/runtime/hosted-terminals/input/runtime-terminal-input-send', () => ({
  sendRuntimePtyInput: () => {}
}))

async function terminalComposer() {
  terminal.mockClear()
  await hydrateNativeChatComposerDrafts()
  const scope = 'pane:review'
  addInlineAnnotation(scope, { messageId: 'a', startOffset: 0, endOffset: 1, quote: 'A' }, 'check')
  let handle!: NativeChatSendHandle
  const echoes = new Set<string>()
  const notices: (string | null)[] = []
  const { result } = renderHook(() => {
    const { draft, setDraft } = useNativeChatDraft(scope, () => false)
    return useNativeChatPtyComposerSend({
      agent: 'claude',
      draft,
      onOptimisticSend: (text) => {
        echoes.add(text)
        return text
      },
      onCommandSent: () => {
        throw new Error('An annotated message is not a slash command')
      },
      optimisticSendOutcome: {
        cancel: (id) => echoes.delete(id),
        returnToComposer: () => {
          throw new Error('Annotated drafts retain their own recovery snapshot')
        },
        reject: () => {},
        holdUnconfirmed: () => {},
        holdUnanswered: () => {}
      },
      draftScopeKey: scope,
      imageAttachments: [],
      disabled: false,
      isDispatchingSessionOption: false,
      launchDraftResolved: true,
      resolveTarget: () => ({ ptyId: 'test-pty' }),
      readTerminalDraft: () =>
        !terminal.mock.calls.length || terminal.mock.calls.at(-1)?.[1] === '\r' ? '' : null,
      classifySend: () => 'chat',
      sessionOptionsSurface: null,
      terminalTabId: 'test',
      trackPendingSend: (pending) => {
        handle = pending
      },
      setDraft,
      setCaret: () => {},
      clearSkillOrigin: () => {},
      clearImageAttachments: () => {},
      setNotice: (notice) => notices.push(notice)
    })
  })
  return {
    echoes,
    notices,
    send: async (retry?: { text: string }, cancel = false) => {
      await act(async () => {
        expect(result.current(retry)).toBe(true)
        if (cancel) {
          handle.cancel()
        }
        await handle.settled
      })
    },
    scope
  }
}

it.each(['rejected', 'cancelled'] as const)(
  'returns only one retryable copy when %s before Enter',
  async (reason) => {
    const { scope, send, echoes, notices } = await terminalComposer()
    terminal.mockResolvedValueOnce(reason === 'cancelled')
    await send(undefined, reason === 'cancelled')
    expect(terminal.mock.calls.map(([, data]) => data)).toEqual([
      '\x1b[200~1.\r> A\rcheck\x1b[201~'
    ])
    expect(readNativeChatComposerDraft(scope).annotations?.[0].comment).toBe('check')
    expect(echoes.size).toBe(0)
    expect(notices.at(-1)).toBeTruthy()
  }
)

it('sends annotations in order and keeps new ones out of a retry', async () => {
  const { scope, send } = await terminalComposer()
  act(() => {
    addInlineAnnotation(
      scope,
      { messageId: 'b', quote: 'B', startOffset: 0, endOffset: 1 },
      'second'
    )
    updateNativeChatComposerDraft(scope, { text: 'body' }, 'immediate')
  })
  await send()
  expect(readNativeChatComposerDraft(scope).annotations).toBeUndefined()
  expect(readNativeChatComposerDraft(scope).text).toBe('')
  act(() =>
    addInlineAnnotation(
      scope,
      { messageId: 'c', quote: 'C', startOffset: 0, endOffset: 1 },
      'later'
    )
  )
  await send({ text: 'old' })
  expect(readNativeChatComposerDraft(scope).annotations?.[0].comment).toBe('later')
  expect(terminal.mock.calls.map(([, data]) => data)).toEqual([
    '\x1b[200~1.\r> A\rcheck\r\r2.\r> B\rsecond\r\rbody\x1b[201~',
    '\r',
    'old',
    '\r'
  ])
})

it('does not restore the draft after a lost Enter acknowledgment', async () => {
  const { scope, send } = await terminalComposer()
  terminal
    .mockResolvedValueOnce(true)
    .mockImplementationOnce(async (_pty, _data, _kind, options) => {
      options?.onAdmitted?.()
      throw new Error('lost reply')
    })
  await send()
  expect(readNativeChatComposerDraft(scope).annotations).toBeUndefined()
})

it('keeps annotations out of slash commands and preserves concurrent edits across rejection', async () => {
  await hydrateNativeChatComposerDrafts()
  const scope = 'agent-session:command-check'
  const anchor = { messageId: 'm1', quote: 'keep', startOffset: 0, endOffset: 4 }
  addInlineAnnotation(scope, anchor, 'original')
  const firstId = readNativeChatComposerDraft(scope).annotations![0].id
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
      return text === '/review' ? true : admission.promise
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
      classifySend: (value) => (value.startsWith('/') ? 'command' : 'chat'),
      setDraft,
      setCaret: () => {},
      clearSkillOrigin: () => {}
    })
    return { send, setDraft }
  })

  await act(async () => {
    expect(await result.current.send('/review')).toBe(true)
  })
  expect(sent).toEqual(['/review'])
  expect(readNativeChatComposerDraft(scope).annotations?.[0].comment).toBe('original')

  const originalSnapshot = readNativeChatComposerDraft(scope).annotations!
  const submission = captureNativeChatComposerSubmission(scope)
  editInlineAnnotation(scope, firstId, 'edited while pending')
  takeSubmittedAnnotations(submission, originalSnapshot)
  expect(submission.draft?.annotations).toEqual([])
  expect(readNativeChatComposerDraft(scope).annotations).toEqual([
    expect.objectContaining({ id: firstId, comment: 'edited while pending' })
  ])
})
