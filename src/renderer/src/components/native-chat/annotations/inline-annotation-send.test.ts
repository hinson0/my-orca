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
import { useNativeChatSideChatCommand } from '../composer/pickers/use-native-chat-side-chat-command'
import { useNativeChatSideChat } from '../messages/actions/use-native-chat-side-chat'
import type { NativeChatForkRowAction } from '../messages/actions/use-native-chat-fork'
import type { NativeChatForkOutcome } from '../messages/actions/native-chat-fork-launch'
import { structuredAgentSessionDraftScopeKey } from '@/store/native-chat/drafts/native-chat-draft-scope'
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
  removeInlineAnnotation,
  takeSubmittedAnnotations
} from './use-inline-annotations'

afterEach(() => {
  cleanup()
  clearNativeChatComposerDraftsForTests()
  localStorage.clear()
})

async function sideQuestion(
  text: string,
  comments: string[],
  state: 'ready' | 'refused' | 'switching' = 'ready',
  selectionQuote?: string
) {
  await hydrateNativeChatComposerDrafts()
  const sessionId = 'side-question'
  const scope = structuredAgentSessionDraftScopeKey(sessionId)
  updateNativeChatComposerDraft(
    scope,
    {
      text,
      selectionQuote,
      document: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
      }
    },
    'immediate'
  )
  const anchor = { messageId: 'reply', startOffset: 0, endOffset: 3, quote: 'A\nB' }
  for (const comment of comments) {
    addInlineAnnotation(scope, anchor, comment)
  }
  const submitted = readNativeChatComposerDraft(scope)
  const questions: (string | undefined)[] = []
  const errors: (string | null)[] = []
  const delivery = Promise.withResolvers<NativeChatForkOutcome>()
  const rowAction: NativeChatForkRowAction = {
    support: { kind: 'known', fork: 'checkpoint' },
    pendingItemId: null,
    request: (_, side) => {
      questions.push(side?.question)
      return delivery.promise
    }
  }
  const { result } = renderHook(() => {
    const sideChat = useNativeChatSideChat({
      ...rowAction,
      rowAction,
      contextFloorSequence: 0,
      forkableItemIds: new Set(['reply'])
    })
    const command = useNativeChatSideChatCommand({
      structuredTransport: {
        sessionId,
        sideChat,
        harnessSwitch:
          state === 'switching'
            ? {
                activeAgent: 'codex',
                selectedAgent: 'claude',
                pendingSwitch: null,
                switching: false,
                pickedTargetSelection: { agent: 'claude' },
                switchTo: async () => false
              }
            : undefined,
        capturePresentation: () => () => true,
        optionSnapshot: [],
        onError: (error) => errors.push(error)
      },
      picker: {
        isPickedSkill: () => false,
        completeItem: () => {},
        autocomplete: { mode: 'slash' }
      },
      editor: { setCaret: () => {} }
    })
    return { sideChat, command }
  })
  if (state !== 'refused') {
    act(() => result.current.sideChat!.reportForkPoint({ kind: 'ready', throughItemId: 'reply' }))
  }
  await act(async () => {
    expect(result.current.command.consume(text)).toBe(true)
  })
  return {
    questions,
    errors,
    scope,
    submitted,
    anchor,
    finish: (question: NativeChatForkOutcome['question'] | 'rejected') =>
      act(async () => {
        if (question === 'rejected') {
          delivery.reject(new Error('fork unavailable'))
        } else {
          delivery.resolve({ chat: { sessionId: 'fork', executionHostId: 'local' }, question })
        }
      })
  }
}

it('sends an annotation-only /btw as the first side question and clears the accepted draft', async () => {
  const { questions, scope, finish } = await sideQuestion('/btw', ['explain'])
  expect(questions).toEqual(['::: Inline annotation 1\n> A\n> B\n\nexplain'])
  expect(readNativeChatComposerDraft(scope)).toMatchObject({
    text: '/btw',
    annotations: [{ comment: 'explain' }]
  })
  await finish('sent')
  expect(readNativeChatComposerDraft(scope).text).toBe('')
  expect(readNativeChatComposerDraft(scope).annotations).toBeUndefined()
})

it('keeps the side quote on refusal and consumes only the sent quote after /btw', async () => {
  const first = await sideQuestion('/btw explain', [], 'ready', 'first')
  expect(first.questions).toEqual(['::: Side question\n> first\n\nexplain'])
  await first.finish('failed')
  expect(readNativeChatComposerDraft(first.scope)).toEqual(first.submitted)

  // Unchanged side quote is cleared after delivery succeeds.
  const delivered = await sideQuestion('/btw explain', [], 'ready', 'first')
  await delivered.finish('sent')
  expect(readNativeChatComposerDraft(delivered.scope).text).toBe('')
  expect(readNativeChatComposerDraft(delivered.scope).selectionQuote).toBeUndefined()

  // Concurrent text edit keeps new text while still clearing the unchanged sent quote.
  const editedText = await sideQuestion('/btw explain', [], 'ready', 'first')
  updateNativeChatComposerDraft(editedText.scope, { text: 'next' }, 'immediate')
  await editedText.finish('sent')
  expect(readNativeChatComposerDraft(editedText.scope).text).toBe('next')
  expect(readNativeChatComposerDraft(editedText.scope).selectionQuote).toBeUndefined()

  // Replaced side quote is preserved after the earlier quote sends.
  const second = await sideQuestion('/btw explain', [], 'ready', 'first')
  updateNativeChatComposerDraft(
    second.scope,
    { text: 'next', selectionQuote: 'second' },
    'immediate'
  )
  await second.finish('sent')
  expect(readNativeChatComposerDraft(second.scope)).toMatchObject({
    text: 'next',
    selectionQuote: 'second'
  })

  // Bare /btw with annotations does not emit a blank Side question or consume the quote.
  const bare = await sideQuestion('/btw', ['note'], 'ready', 'first')
  expect(bare.questions).toEqual(['::: Inline annotation 1\n> A\n> B\n\nnote'])
  await bare.finish('sent')
  expect(readNativeChatComposerDraft(bare.scope).selectionQuote).toBe('first')
})

it('sends /side in order and removes only unchanged annotations when the fork accepts', async () => {
  const { questions, scope, submitted, anchor, finish } = await sideQuestion(
    '> context\n\n/side why?',
    ['one', 'two', 'three']
  )
  expect(questions).toEqual([
    '::: Inline annotation 1\n> A\n> B\n\none\n\n::: Inline annotation 2\n> A\n> B\n\ntwo\n\n::: Inline annotation 3\n> A\n> B\n\nthree\n\n::: Additional message\n> context\n\nwhy?'
  ])
  const [, edited, deleted] = submitted.annotations!
  editInlineAnnotation(scope, edited.id, 'changed')
  removeInlineAnnotation(scope, deleted.id)
  addInlineAnnotation(scope, anchor, 'one')
  const added = readNativeChatComposerDraft(scope).annotations!.at(-1)
  await finish('sent')
  const current = readNativeChatComposerDraft(scope)
  expect(current.text).toBe('')
  expect(current.document).toBeUndefined()
  expect(current.annotations).toEqual([{ ...edited, comment: 'changed' }, added])
})

it('removes unchanged sent annotations even when the user edits the draft text mid-fork', async () => {
  const { scope, submitted, anchor, finish } = await sideQuestion('/btw', ['one', 'two'])
  const [, edited] = submitted.annotations!
  updateNativeChatComposerDraft(scope, { text: 'next main prompt' }, 'immediate')
  editInlineAnnotation(scope, edited.id, 'updated')
  addInlineAnnotation(scope, anchor, 'brand new')
  const added = readNativeChatComposerDraft(scope).annotations!.at(-1)
  await finish('sent')
  const current = readNativeChatComposerDraft(scope)
  expect(current.text).toBe('next main prompt')
  expect(current.annotations).toEqual([{ ...edited, comment: 'updated' }, added])
})

it.each(['failed', 'unconfirmed', 'rejected'] as const)(
  'preserves the /btw draft and annotations when side delivery is %s',
  async (outcome) => {
    const { scope, questions, errors, submitted, finish } = await sideQuestion('/btw', ['retry'])
    await finish(outcome)
    expect(questions).toEqual(['::: Inline annotation 1\n> A\n> B\n\nretry'])
    expect(readNativeChatComposerDraft(scope)).toEqual(submitted)
    if (outcome === 'rejected') {
      expect(errors).toHaveLength(1)
      expect(errors[0]).toBeTruthy()
    } else {
      expect(errors).toEqual([])
    }
  }
)

it.each(['refused', 'switching'] as const)(
  'keeps an annotation-only /btw out of a fork that is %s',
  async (state) => {
    const { scope, questions, submitted, errors } = await sideQuestion('/btw', ['retry'], state)
    expect(questions).toEqual([])
    expect(errors[0]).toBeTruthy()
    expect(readNativeChatComposerDraft(scope)).toEqual(submitted)
  }
)

function structuredComposer(sessionId: string) {
  const scope = structuredAgentSessionDraftScopeKey(sessionId)
  let pendingSlot: ReturnType<typeof takeStructuredAgentSessionSendSlot>
  const sent: string[] = []
  const admission = Promise.withResolvers<boolean>()
  const transport: NativeChatStructuredComposerTransport = {
    runtime: 'local',
    sessionId,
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
      if (!request?.annotatedDraft) {
        return true
      }
      pendingSlot = takeStructuredAgentSessionSendSlot({ ...request, text, sessionId })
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
  return {
    result,
    sent,
    admission,
    pendingSlot: () => pendingSlot,
    refuse: () => handBackRefused(pendingSlot!, { kind: 'refused', code: 'agent_session_conflict' })
  }
}

it('restores an annotation-only send refused after hand-off, keeping newer feedback for the retry', async () => {
  await hydrateNativeChatComposerDrafts()
  const scope = 'agent-session:review'
  const anchor = { messageId: 'one', quote: 'A\nB', startOffset: 0, endOffset: 3 }
  const picked = { offset: 0, token: '$revise', path: '/revise', filePath: '/revise/SKILL.md' }
  addInlineAnnotation(scope, anchor, '$revise', [picked])
  const { result, sent, admission, pendingSlot, refuse } = structuredComposer('review')
  let pending!: Promise<boolean>
  await act(async () => {
    pending = result.current.send('')
  })
  expect(sent).toEqual(['::: Inline annotation 1\n> A\n> B\n\n$revise'])
  expect(readNativeChatComposerDraft(scope).annotations).toBeUndefined()
  await act(async () => {
    addInlineAnnotation(scope, { ...anchor, messageId: 'two', quote: 'XYZ' }, 'simplify')
    result.current.setDraft('  please\nnow  ')
    admission.resolve(false)
    expect(await pending).toBe(false)
  })
  expect(readNativeChatComposerDraft(scope).annotations?.map((item) => item.comment)).toEqual([
    '$revise',
    'simplify'
  ])
  await act(async () => {
    expect(await result.current.send('  please\nnow  ')).toBe(true)
  })
  expect(sent[1]).toBe(
    '::: Inline annotation 1\n> A\n> B\n\n$revise\n\n::: Inline annotation 2\n> XYZ\n\nsimplify\n\n::: Additional message\n  please\nnow  '
  )
  expect(readNativeChatComposerDraft(scope).annotations).toBeUndefined()
  expect(readNativeChatComposerDraft(scope).text).toBe('')
  await act(async () => {
    addInlineAnnotation(scope, { ...anchor, messageId: 'three' }, 'later')
    expect(pendingSlot()?.body.skills).toEqual([{ name: 'revise', path: '/revise' }])
    refuse()
  })
  expect(readNativeChatComposerDraft(scope)).toMatchObject({
    text: '  please\nnow  ',
    annotations: [
      { ...anchor, comment: '$revise', skills: [picked] },
      { messageId: 'two', comment: 'simplify' },
      { messageId: 'three', comment: 'later' }
    ]
  })
})

it('restores the original side question and card on refusal before and after hand-off', async () => {
  await hydrateNativeChatComposerDrafts()
  const scope = structuredAgentSessionDraftScopeKey('selection')
  updateNativeChatComposerDraft(scope, { selectionQuote: 'A\nB' }, 'immediate')
  const { result, sent, admission, refuse } = structuredComposer('selection')
  await act(async () => {
    expect(await result.current.send('')).toBe(false)
    result.current.setDraft('why?')
    admission.resolve(false)
    expect(await result.current.send('why?')).toBe(false)
  })
  expect(readNativeChatComposerDraft(scope)).toMatchObject({ text: 'why?', selectionQuote: 'A\nB' })
  await act(async () => {
    expect(await result.current.send('why?')).toBe(true)
  })
  expect(sent).toEqual([
    '::: Side question\n> A\n> B\n\nwhy?',
    '::: Side question\n> A\n> B\n\nwhy?'
  ])
  expect(readNativeChatComposerDraft(scope).text).toBe('')
  expect(readNativeChatComposerDraft(scope).selectionQuote).toBeUndefined()
  await act(async () => {
    result.current.setDraft('next')
    refuse()
  })
  expect(readNativeChatComposerDraft(scope)).toMatchObject({
    text: 'next\n\nwhy?',
    selectionQuote: 'A\nB'
  })
  await act(async () => {
    updateNativeChatComposerDraft(scope, { selectionQuote: undefined }, 'immediate')
    expect(await result.current.send('next\n\nwhy?')).toBe(true)
  })
  expect(sent.at(-1)).toBe('next\n\nwhy?')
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
        rejectUncertain: () => {},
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
      '\x1b[200~::: Inline annotation 1\r> A\r\rcheck\x1b[201~'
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
    '\x1b[200~::: Inline annotation 1\r> A\r\rcheck\r\r::: Inline annotation 2\r> B\r\rsecond\r\r::: Additional message\rbody\x1b[201~',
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

it('packs, blocks empty text, restores on refusal, and excludes retries for PTY selection quotes', async () => {
  const { scope, send } = await terminalComposer()
  act(() => {
    updateNativeChatComposerDraft(scope, { annotations: [], selectionQuote: 'A' }, 'immediate')
  })
  terminal.mockResolvedValueOnce(false)
  await act(async () => {
    expect(await send().catch(() => false)).toBe(false)
  })
  act(() => {
    updateNativeChatComposerDraft(scope, { text: 'why?' }, 'immediate')
  })
  await send()
  expect(readNativeChatComposerDraft(scope)).toMatchObject({ text: 'why?', selectionQuote: 'A' })
  expect(terminal.mock.calls.map(([, data]) => data)).toEqual([
    '\x1b[200~::: Side question\r> A\r\rwhy?\x1b[201~'
  ])
  terminal.mockClear()
  await send()
  expect(readNativeChatComposerDraft(scope).selectionQuote).toBeUndefined()
  expect(readNativeChatComposerDraft(scope).text).toBe('')
  act(() => {
    updateNativeChatComposerDraft(scope, { selectionQuote: 'later' }, 'immediate')
  })
  await send({ text: 'old' })
  expect(readNativeChatComposerDraft(scope).selectionQuote).toBe('later')
  expect(terminal.mock.calls.map(([, data]) => data)).toEqual([
    '\x1b[200~::: Side question\r> A\r\rwhy?\x1b[201~',
    '\r',
    'old',
    '\r'
  ])
})

it('keeps annotations out of slash commands and preserves concurrent edits across rejection', async () => {
  await hydrateNativeChatComposerDrafts()
  const scope = 'agent-session:command-check'
  const anchor = { messageId: 'm1', quote: 'keep', startOffset: 0, endOffset: 4 }
  const original = { offset: 0, token: '$review', path: '/old', filePath: '/old/SKILL.md' }
  addInlineAnnotation(scope, anchor, '$review', [original])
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
  expect(readNativeChatComposerDraft(scope).annotations?.[0].skills).toEqual([original])

  const originalSnapshot = readNativeChatComposerDraft(scope).annotations!
  const submission = captureNativeChatComposerSubmission(scope)
  const changed = { ...original, path: '/new', filePath: '/new/SKILL.md' }
  editInlineAnnotation(scope, firstId, '$review', [changed])
  takeSubmittedAnnotations(submission, originalSnapshot)
  expect(submission.draft?.annotations).toEqual([])
  expect(readNativeChatComposerDraft(scope).annotations).toEqual([
    expect.objectContaining({ id: firstId, comment: '$review', skills: [changed] })
  ])
})
