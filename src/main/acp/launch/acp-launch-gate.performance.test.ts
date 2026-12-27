// Guards #35: unqueued ACP session startup reuses the initial direct-login snapshot once instead of running duplicate Keychain checks, while queued starts re-verify before spawn.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../antigravity/antigravity-acp-launch-spec'
import { ACP_PROTOCOL_VERSION } from '../generated/acp-protocol.generated'
import { FakeAcpChild } from '../process/testing/acp-scripted-connection.test-fixture'
import { AcpStructuredSessionAdapter } from '../session/acp-structured-session-adapter'
import { AcpLaunchGate } from './acp-launch-gate'
import type { AcpLaunchSpec } from './acp-launch-contract'

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('ACP direct-login launchAccount.atLaunch budget (#35)', () => {
  it('calls atLaunch once on an unqueued start and twice when queued behind another same-account start', async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'orca-acp-atlaunch-perf-'))
    const accountPath = join(dataDirectory, '.gemini')
    dirs.push(dataDirectory)

    const gate = new AcpLaunchGate('Antigravity')
    let atLaunchCalls = 0
    const spec: AcpLaunchSpec = {
      ...ANTIGRAVITY_LAUNCH_SPEC,
      privateTempDirectory: undefined,
      launchGate: gate,
      hostBackend: undefined,
      account: {
        pin: { accountHomeVariable: 'GEMINI_HOME' },
        resolve: async () => ({ variable: 'GEMINI_HOME', path: accountPath }),
        prepare: async () => ({ key: '', target: '' }),
        environment: (_h, env) => env
      },
      prepareSessionStore: async ({ sessionId }) => ({
        args: ['--app-data-dir', join(dataDirectory, sessionId)]
      }),
      launchAccount: {
        atLaunch: async () => {
          atLaunchCalls += 1
          return ''
        },
        current: () => '',
        target: () => '',
        directLoginRevision: () => 1
      }
    }

    const launchFor = async (request: { identity: { sessionId: string } }) => ({
      spec,
      sessionId: request.identity.sessionId,
      dataDirectory,
      accountHome: { variable: 'GEMINI_HOME', path: accountPath },
      command: 'agy',
      prefixArgs: [],
      args: ['acp'],
      cwd: dataDirectory,
      env: { HOME: dataDirectory },
      envToDelete: [],
      fullAccess: false,
      resume: null
    })
    const adapter = new AcpStructuredSessionAdapter({
      spec,
      dataDirectory,
      resolveLaunch: launchFor,
      readLaunch: (identity) => launchFor({ identity }),
      connect: (spawn, options) => {
        const child = new FakeAcpChild(spawn, options)
        child.agent.on('initialize', (frame) =>
          child.agent.reply(frame, { protocolVersion: ACP_PROTOCOL_VERSION, agentCapabilities: {} })
        )
        child.agent.on('session/new', (frame) =>
          child.agent.reply(frame, {
            sessionId: `agy-${spawn.args.at(-1)}`,
            models: {
              currentModelId: 'gemini-3-pro',
              availableModels: [{ modelId: 'gemini-3-pro', name: 'Gemini 3 Pro' }]
            }
          })
        )
        child.agent.on('session/set_config_option', (frame) =>
          child.agent.reply(frame, {
            configOptions: [
              {
                id: 'mode',
                name: 'Mode',
                type: 'select',
                category: 'mode',
                currentValue: 'default',
                options: []
              }
            ]
          })
        )
        return child
      },
      readProcessStartTime: async () => 1
    })

    const acquire = (sessionId: string) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: scripted acquire reads only these fields
      adapter.acquire({
        identity: { sessionId },
        fence: 1,
        spawnToken: `tok-${sessionId}`,
        events: { tryAppendTransition: () => ({ accepted: true }) }
      } as never)

    const chat1 = await acquire('chat-1')
    expect(atLaunchCalls).toBe(1)

    const chat2Promise = acquire('chat-2')
    await adapter.open({
      sessionId: 'chat-1',
      fence: 1,
      acquisitionGeneration: chat1.acquisitionGeneration,
      signal: new AbortController().signal,
      permissionMode: () => null
    })
    const chat2 = await chat2Promise
    expect(atLaunchCalls).toBe(3)

    await adapter.open({
      sessionId: 'chat-2',
      fence: 1,
      acquisitionGeneration: chat2.acquisitionGeneration,
      signal: new AbortController().signal,
      permissionMode: () => null
    })
    await adapter.closeAll()
  })
})
