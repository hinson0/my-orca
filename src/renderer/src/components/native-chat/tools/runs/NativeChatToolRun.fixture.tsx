import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import type { NativeChatBlock } from '../../../../../../shared/native-chat/native-chat-types'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { NativeChatToolRun } from './NativeChatToolRun'

function buildCommandBlocks(count: number, keepLastRunning: boolean): NativeChatBlock[] {
  const blocks: NativeChatBlock[] = []
  for (let index = 1; index <= count; index++) {
    const callId = `fixture-cmd-${index}`
    const running = keepLastRunning && index === count
    blocks.push({
      type: 'tool-call',
      callId,
      name: 'Bash',
      state: running ? 'running' : 'completed',
      input: {
        command: `pnpm --filter app check:step-${index} --verbose --target=packages/step-${index}`
      }
    })
    if (!running) {
      blocks.push({
        type: 'tool-result',
        callId,
        output: `ok step ${index}`
      })
    }
  }
  return blocks
}

const liveBlocks = buildCommandBlocks(14, true)
const liveVirtualizedBlocks = buildCommandBlocks(55, true)
const settledBlocks = buildCommandBlocks(14, false)
const loneLiveCommand: NativeChatBlock[] = [
  {
    type: 'tool-call',
    callId: 'fixture-lone-cmd',
    name: 'Bash',
    state: 'running',
    input: {
      command:
        'cd app && pnpm build --mode=production --sourcemap && node scripts/verify-bundle.mjs --strict'
    }
  }
]

export const liveCommandsExpanded = defineFixture({
  width: 560,
  render: () => (
    <NativeChatToolRun
      blocks={liveBlocks}
      expandSignal={false}
      activeTurnIsWorking
      trailing
      disclosureId="fixture-live-commands"
    />
  )
})

export const liveCommandsVirtualized = defineFixture({
  width: 560,
  render: () => (
    <NativeChatToolRun
      blocks={liveVirtualizedBlocks}
      expandSignal={false}
      activeTurnIsWorking
      trailing
      disclosureId="fixture-live-commands-virtualized"
    />
  )
})

export const liveLoneCommandSummaryOnly = defineFixture({
  width: 560,
  render: () => (
    <NativeChatToolRun
      blocks={loneLiveCommand}
      expandSignal={false}
      activeTurnIsWorking
      trailing
      disclosureId="fixture-live-lone-command"
    />
  )
})

export const liveCommandsDisabled = defineFixture({
  ...liveCommandsExpanded,
  store: {
    settings: { ...getDefaultSettings('/home/fixture'), nativeChatShowLiveThinking: false }
  }
})

export const settledCommandsCollapsed = defineFixture({
  width: 560,
  render: () => (
    <NativeChatToolRun
      blocks={settledBlocks}
      expandSignal={false}
      activeTurnIsWorking={false}
      trailing={false}
      disclosureId="fixture-settled-commands"
    />
  )
})

export const settledCommandsManuallyOpened = defineFixture({
  width: 560,
  render: () => (
    <NativeChatToolRun
      blocks={settledBlocks}
      expandSignal={false}
      activeTurnIsWorking={false}
      trailing={false}
      disclosureId="fixture-settled-commands-open"
    />
  ),
  interact: (frame) => {
    frame.querySelector<HTMLButtonElement>('[data-native-chat-tool-run-state]')?.click()
  }
})
