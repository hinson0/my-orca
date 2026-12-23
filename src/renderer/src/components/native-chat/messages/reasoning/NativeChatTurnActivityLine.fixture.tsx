import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import type { NativeChatLiveLine } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-live-line'
import { NativeChatTurnActivityLine } from './NativeChatTurnActivityLine'

const awaited: NativeChatLiveLine = {
  thinking: false,
  stopping: false,
  activityText: null,
  waitingFor: 'Claude',
  reasoning: null
}

export const sending = defineFixture({
  width: 360,
  render: () => <NativeChatTurnActivityLine line={{ ...awaited, delivering: true }} />
})

export const waiting = defineFixture({
  width: 360,
  render: () => <NativeChatTurnActivityLine line={awaited} />
})

const markdown = Array.from(
  { length: 16 },
  (_, index) => `Step ${index + 1} of 16 · Checking the sample output.`
).join('  \n')

const thinking: NativeChatLiveLine = {
  ...awaited,
  waitingFor: null,
  thinking: true,
  reasoning: {
    message: {
      id: 'fixture-thinking',
      role: 'reasoning',
      source: 'transcript',
      state: 'running',
      timestamp: 0,
      blocks: [{ type: 'text', text: markdown }]
    },
    markdown
  }
}

export const liveThinking = defineFixture({
  width: 360,
  render: () => <NativeChatTurnActivityLine line={thinking} />
})

export const liveThinkingDisabled = defineFixture({
  ...liveThinking,
  store: { settings: { ...getDefaultSettings('/home/fixture'), nativeChatShowLiveThinking: false } }
})
