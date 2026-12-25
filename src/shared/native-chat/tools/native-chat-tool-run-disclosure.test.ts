import { expect, it } from 'vitest'
import type { NativeChatToolCallBlock } from '../native-chat-types'
import { resolveNativeChatToolRunDisclosure } from './native-chat-tool-run-disclosure'

const loneCommandCall: NativeChatToolCallBlock = {
  type: 'tool-call',
  callId: 'bash-1',
  name: 'Bash',
  input: { command: 'pnpm build' }
}

it('auto-opens running tool runs without expanding a lone command detail and auto-collapses on settlement', () => {
  expect(
    resolveNativeChatToolRunDisclosure({
      disclosureId: 'msg-1',
      live: true,
      showLiveActivity: true,
      expandSignal: false,
      revealedDiffRequestId: undefined,
      loneCommandCall
    })
  ).toEqual({
    disclosureKey: 'run:live:msg-1',
    initialOpen: true,
    openedCommand: undefined,
    liveViewport: true
  })

  expect(
    resolveNativeChatToolRunDisclosure({
      disclosureId: 'msg-1',
      live: false,
      showLiveActivity: true,
      expandSignal: false,
      revealedDiffRequestId: undefined,
      loneCommandCall
    })
  ).toEqual({
    disclosureKey: 'run:msg-1:false:-',
    initialOpen: false,
    openedCommand: loneCommandCall,
    liveViewport: false
  })
})

it('keeps running tool runs collapsed under the settled key when live activity is disabled', () => {
  expect(
    resolveNativeChatToolRunDisclosure({
      disclosureId: 'msg-2',
      live: true,
      showLiveActivity: false,
      expandSignal: false,
      revealedDiffRequestId: undefined,
      loneCommandCall
    })
  ).toEqual({
    disclosureKey: 'run:msg-2:false:-',
    initialOpen: false,
    openedCommand: undefined,
    liveViewport: true
  })
})

it('lets a revealed diff force an uncapped open state even during a live run', () => {
  expect(
    resolveNativeChatToolRunDisclosure({
      disclosureId: 'msg-3',
      live: true,
      showLiveActivity: true,
      expandSignal: false,
      revealedDiffRequestId: 0,
      loneCommandCall
    })
  ).toEqual({
    disclosureKey: 'run:msg-3:false:0',
    initialOpen: true,
    openedCommand: undefined,
    liveViewport: false
  })
})

it('leaves legacy expandSignal runs unisolated from the live key', () => {
  expect(
    resolveNativeChatToolRunDisclosure({
      disclosureId: 'msg-4',
      live: true,
      showLiveActivity: true,
      expandSignal: true,
      revealedDiffRequestId: undefined,
      loneCommandCall
    })
  ).toEqual({
    disclosureKey: 'run:msg-4:true:-',
    initialOpen: true,
    openedCommand: undefined,
    liveViewport: true
  })
})

it('keeps disclosureKey undefined when no disclosureId is provided', () => {
  expect(
    resolveNativeChatToolRunDisclosure({
      disclosureId: undefined,
      live: true,
      showLiveActivity: true,
      expandSignal: false,
      revealedDiffRequestId: undefined,
      loneCommandCall: undefined
    })
  ).toEqual({
    disclosureKey: undefined,
    initialOpen: true,
    openedCommand: undefined,
    liveViewport: true
  })
})
