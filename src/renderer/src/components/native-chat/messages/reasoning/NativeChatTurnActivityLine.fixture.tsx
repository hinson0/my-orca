import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import type { NativeChatLiveLine } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-live-line'
import { NativeChatReasoningBody } from './NativeChatReasoningDisclosure'
import { useNativeChatStartingActivity } from '../../session/status/use-native-chat-starting-activity'
import { NativeChatTurnActivityLine } from './NativeChatTurnActivityLine'

const STARTING_SERVERS = ['github', 'linear', 'postgres']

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

const buildSteps = (count: number) =>
  Array.from(
    { length: count },
    (_, index) => `Step ${index + 1} of ${count} · Checking the sample output.`
  ).join('  \n')

const markdown = buildSteps(24)
const shortMarkdown = buildSteps(4)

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

const shortThinking: NativeChatLiveLine = {
  ...thinking,
  reasoning: {
    message: {
      ...thinking.reasoning!.message,
      id: 'fixture-thinking-short',
      blocks: [{ type: 'text', text: shortMarkdown }]
    },
    markdown: shortMarkdown
  }
}

export const liveThinking = defineFixture({
  width: 360,
  render: () => <NativeChatTurnActivityLine line={thinking} />
})

export const liveThinkingMidScroll = defineFixture({
  width: 360,
  render: () => <NativeChatTurnActivityLine line={thinking} />,
  interact: async (frame) => {
    const viewport = frame.querySelector<HTMLElement>('[data-native-chat-message-tone="faint"]')
    if (viewport) {
      viewport.scrollTop = Math.round((viewport.scrollHeight - viewport.clientHeight) / 2)
      viewport.dispatchEvent(new Event('scroll'))
    }
    await new Promise((resolve) => requestAnimationFrame(resolve))
  }
})

export const liveThinkingShort = defineFixture({
  width: 360,
  render: () => <NativeChatTurnActivityLine line={shortThinking} />
})

export const historicalReasoning = defineFixture({
  width: 360,
  render: () => <NativeChatReasoningBody markdown={markdown} />
})

export const liveThinkingDisabled = defineFixture({
  ...liveThinking,
  store: { settings: { ...getDefaultSettings('/home/fixture'), nativeChatShowLiveThinking: false } }
})

function StartingWithMcpServersLine(): React.JSX.Element {
  const activity = useNativeChatStartingActivity(STARTING_SERVERS, 'OpenCode')
  return (
    <NativeChatTurnActivityLine
      line={{ ...awaited, delivering: true, activityText: activity?.text ?? null }}
    />
  )
}

export const startingWithMcpServers = defineFixture({
  width: 560,
  render: () => <StartingWithMcpServersLine />
})
