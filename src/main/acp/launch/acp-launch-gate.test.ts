import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../antigravity/acp/antigravity-acp-launch-spec'
import { AcpAtRestCommandCatalog } from '../discovery/acp-at-rest-commands'
import { createAcpModelCatalogProbe } from '../discovery/acp-model-catalog-probe'
import { CommandDiscoveryChild } from '../discovery/testing/acp-command-discovery.test-fixture'
import { ACP_PROTOCOL_VERSION } from '../generated/acp-protocol.generated'
import { FakeAcpChild } from '../process/testing/acp-scripted-connection.test-fixture'
import { AcpStructuredSessionAdapter } from '../session/acp-structured-session-adapter'
import { agentSessionRecordFixture } from '../../native-chat/testing/agent-session-record-test-fixture'
import { AgentModelCatalogStore } from '../../native-chat/agent-model-catalog/agent-model-catalog-store'
import { AcpLaunchGate } from './acp-launch-gate'
import type { AcpLaunchSpec } from './acp-launch-contract'

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const home = (path: string) => ({ variable: 'GEMINI_HOME', path })

function testSpec(gate: AcpLaunchGate, accountHomePath: string): AcpLaunchSpec {
  return {
    ...ANTIGRAVITY_LAUNCH_SPEC,
    privateTempDirectory: undefined,
    launchGate: gate,
    launchAccount: undefined,
    hostBackend: undefined,
    account: {
      pin: { accountHomeVariable: 'GEMINI_HOME' },
      resolve: async () => home(accountHomePath),
      environment: (_home, env) => env
    },
    modelDiscovery: {
      kind: 'session',
      listingNamesConfiguredModel: false,
      inPrivateFolder: true,
      listsOnDemand: true,
      discardSession: async () => {},
      listsCommandsInChatFolder: true
    }
  }
}

const acquireChat = (adapter: AcpStructuredSessionAdapter, sessionId: string) =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a scripted acquire reads only these fields
  adapter.acquire({
    identity: { sessionId },
    fence: 1,
    spawnToken: `tok-${sessionId}`,
    events: { tryAppendTransition: () => ({ accepted: true }) }
  } as never)

describe('AcpLaunchGate startup windows', () => {
  it('serializes same-account starts in FIFO order while keeping other accounts and agents concurrent', async () => {
    const gate = new AcpLaunchGate('Antigravity')
    const otherGate = new AcpLaunchGate('Other')
    const order: string[] = []

    const releaseFirst = await gate.enterSpawnWindow('/home/agy')
    order.push('first')
    const releaseOtherAccount = await gate.enterSpawnWindow('/home/agy-work')
    const releaseOtherAgent = await otherGate.enterSpawnWindow('/home/agy')

    const second = gate.enterSpawnWindow('/home/agy').then((release) => {
      order.push('second')
      return release
    })
    const third = gate.enterSpawnWindow('/home/agy').then((release) => {
      order.push('third')
      return release
    })

    await flush()
    expect(order).toEqual(['first'])

    releaseFirst()
    const releaseSecond = await second
    expect(order).toEqual(['first', 'second'])

    releaseSecond()
    const releaseThird = await third
    expect(order).toEqual(['first', 'second', 'third'])

    releaseThird()
    releaseOtherAccount()
    releaseOtherAgent()
  })

  it('ejects an aborted waiter without waking later waiters or deadlocking the queue', async () => {
    const gate = new AcpLaunchGate('Antigravity')
    const releaseFirst = await gate.enterSpawnWindow('/home/agy')

    const aborted = new AbortController()
    const second = gate.enterSpawnWindow('/home/agy', aborted.signal)
    let thirdGranted = false
    const third = gate.enterSpawnWindow('/home/agy').then((release) => {
      thirdGranted = true
      return release
    })

    aborted.abort(new Error('cancelled'))
    await expect(second).rejects.toThrow('cancelled')
    await flush()
    expect(thirdGranted).toBe(false)

    releaseFirst()
    const releaseThird = await third
    expect(thirdGranted).toBe(true)
    releaseThird()
  })

  it('keeps a held window closed on abort until cleanup releases it', async () => {
    const gate = new AcpLaunchGate('Antigravity')
    const held = new AbortController()
    const releaseFirst = await gate.enterSpawnWindow('/home/agy', held.signal)

    let secondGranted = false
    const second = gate.enterSpawnWindow('/home/agy').then((release) => {
      secondGranted = true
      return release
    })

    held.abort(new Error('timeout'))
    await flush()
    // The aborted child may still be closing; the next start must wait for cleanup release.
    expect(secondGranted).toBe(false)

    releaseFirst()
    const releaseSecond = await second
    expect(secondGranted).toBe(true)
    releaseSecond()
  })

  it('does not deadlock gate.run() when a waiter is queued behind a retained open', async () => {
    const gate = new AcpLaunchGate('Antigravity')
    const releaseFirst = await gate.enterSpawnWindow('/home/agy')
    const exited = new Set<() => void>()
    const connection = {
      onExit: (listener: () => void) => {
        exited.add(listener)
        return () => exited.delete(listener)
      },
      close: async () => {
        exited.forEach((listener) => listener())
        releaseFirst()
        return true
      }
    }
    gate.retain(connection)

    const waiterGate = gate.enter(undefined)
    const waiter = gate
      .enterSpawnWindow('/home/agy', waiterGate.signal)
      .finally(() => waiterGate.leave())

    let workRan = false
    await gate.run(
      async () => {},
      async () => {
        workRan = true
      }
    )

    await expect(waiter).rejects.toThrow()
    expect(workRan).toBe(true)
  })

  it('queues sessions ahead of queued listings in FIFO order and handles synchronous onPreempt release', async () => {
    const gate = new AcpLaunchGate('Antigravity')
    const order: string[] = []
    const first = await gate.enterSpawnWindowDetailed('/home/agy')
    expect(first.waited).toBe(false)
    order.push('session-1')

    const listing1 = gate
      .enterSpawnWindowDetailed('/home/agy', undefined, { priority: 'listing' })
      .then((acquired) => (order.push('listing-1'), acquired))
    const listing2 = gate
      .enterSpawnWindowDetailed('/home/agy', undefined, { priority: 'listing' })
      .then((acquired) => (order.push('listing-2'), acquired))
    const abortSession2 = new AbortController()
    const session2 = gate.enterSpawnWindowDetailed('/home/agy', abortSession2.signal)
    const session3 = gate
      .enterSpawnWindowDetailed('/home/agy')
      .then((acquired) => (order.push('session-3'), acquired))

    abortSession2.abort(new Error('cancelled-session-2'))
    await expect(session2).rejects.toThrow('cancelled-session-2')

    first.release()
    const grantedSession3 = await session3
    expect(grantedSession3.waited).toBe(true)
    grantedSession3.release()
    const grantedListing1 = await listing1
    grantedListing1.release()
    const grantedListing2 = await listing2
    grantedListing2.release()
    expect(order).toEqual(['session-1', 'session-3', 'listing-1', 'listing-2'])

    let releaseSyncListing: (() => void) | undefined
    releaseSyncListing = await gate.enterSpawnWindow('/home/agy', undefined, {
      priority: 'listing',
      onPreempt: () => releaseSyncListing?.()
    })
    const syncPreempted = await gate.enterSpawnWindowDetailed('/home/agy')
    expect(syncPreempted.waited).toBe(true)
    syncPreempted.release()
  })

  it('preempts in-flight model and command listings without negative caches and refreshes queued session stores on login change', async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'orca-acp-preempt-'))
    const accountPath = join(dataDirectory, '.gemini')
    dirs.push(dataDirectory)

    const gate = new AcpLaunchGate('Antigravity')
    let observedDirectRev = 1
    let pendingExternalDirectRev = 1
    const spec: AcpLaunchSpec = {
      ...testSpec(gate, accountPath),
      account: {
        pin: { accountHomeVariable: 'GEMINI_HOME' },
        resolve: async () => home(accountPath),
        prepare: async () => ({ key: '', target: '' }),
        environment: (_home, env) => env
      },
      prepareSessionStore: async ({ sessionId }) => ({
        args: ['--app-data-dir', `${sessionId}-rev-${observedDirectRev}`]
      }),
      launchAccount: {
        atLaunch: async () => {
          observedDirectRev = pendingExternalDirectRev
          return ''
        },
        current: () => '',
        target: () => '',
        directLoginRevision: () => observedDirectRev
      }
    }

    const listingSessionEntered = Promise.withResolvers<void>()
    let listingExited = false
    let chatSpawnedBeforeListingExit = false
    const probe = createAcpModelCatalogProbe(spec, {
      dataDirectory,
      homePath: dataDirectory,
      resolveEnvironment: async () => ({ HOME: dataDirectory }),
      resolveCommand: () => '/usr/local/bin/agy',
      probeVersion: async () => ({ version: '1.6.4' }),
      connectSession: (spawn, options) => {
        const child = new FakeAcpChild(spawn, options)
        child.onExit(() => {
          listingExited = true
        })
        child.agent.on('initialize', (frame) =>
          child.agent.reply(frame, {
            protocolVersion: ACP_PROTOCOL_VERSION,
            agentCapabilities: { sessionCapabilities: { delete: {} } }
          })
        )
        child.agent.on('session/new', () => {
          listingSessionEntered.resolve()
        })
        return child
      }
    })

    const spawnedArgsBySession = new Map<string, readonly string[]>()
    const chat1OpenGate = Promise.withResolvers<void>()
    const launchFor = async (request: { identity: { sessionId: string } }) => ({
      spec,
      sessionId: request.identity.sessionId,
      dataDirectory,
      accountHome: home(accountPath),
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
        if (!listingExited) {
          chatSpawnedBeforeListingExit = true
        }
        const slotArg = spawn.args.at(-1) ?? ''
        const chatId = slotArg.split('-rev-')[0] ?? ''
        spawnedArgsBySession.set(chatId, spawn.args)
        const child = new FakeAcpChild(spawn, options)
        child.agent.on('initialize', (frame) =>
          child.agent.reply(frame, {
            protocolVersion: ACP_PROTOCOL_VERSION,
            agentCapabilities: {}
          })
        )
        child.agent.on('session/new', (frame) => {
          void chat1OpenGate.promise.then(() =>
            child.agent.reply(frame, {
              sessionId: `agy-${slotArg}`,
              models: {
                currentModelId: 'gemini-3-pro',
                availableModels: [{ modelId: 'gemini-3-pro', name: 'Gemini 3 Pro' }]
              }
            })
          )
        })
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

    const catalogStore = new AgentModelCatalogStore()
    const fingerprint = 'antigravity:direct-home'
    const refreshPromise = catalogStore.refresh(
      fingerprint,
      'antigravity',
      (selectedModels, owner, publish) =>
        probe(home(accountPath), {
          selectedModels,
          signal: owner.signal,
          operation: owner,
          publish
        })
    )
    await listingSessionEntered.promise

    const chat1AcquirePromise = acquireChat(adapter, 'chat-1')
    expect(await refreshPromise).toBeNull()
    expect(catalogStore.hasActiveFailure(fingerprint)).toBe(false)
    expect(catalogStore.failure(fingerprint)).toBeNull()

    const chat1 = await chat1AcquirePromise
    expect(listingExited).toBe(true)
    expect(chatSpawnedBeforeListingExit).toBe(false)
    expect(spawnedArgsBySession.get('chat-1')).toEqual(['acp', '--app-data-dir', 'chat-1-rev-1'])

    const openChat = (sessionId: string, acquisitionGeneration: string) =>
      adapter.open({
        sessionId,
        fence: 1,
        acquisitionGeneration,
        signal: new AbortController().signal,
        permissionMode: () => null
      })

    chat1OpenGate.resolve()
    await openChat('chat-1', chat1.acquisitionGeneration)

    const cmdEntered = Promise.withResolvers<void>()
    const commandCatalog = new AcpAtRestCommandCatalog(spec, {
      dataDirectory,
      homePath: dataDirectory,
      resolveWorkspacePath: async () => dataDirectory,
      resolveEnvironment: async () => ({ PATH: '/bin', HOME: dataDirectory }),
      resolveCommand: () => '/usr/local/bin/agy',
      probeVersion: async () => ({ version: '1.6.4' }),
      resolveVisualsSkill: async () => null,
      connect: (spawn, options) => {
        const child = new CommandDiscoveryChild(spawn, options)
        child.agent.on('initialize', (frame) =>
          child.agent.reply(frame, {
            protocolVersion: ACP_PROTOCOL_VERSION,
            agentCapabilities: { sessionCapabilities: { delete: {} } }
          })
        )
        child.agent.on('session/new', () => {
          cmdEntered.resolve()
        })
        return child
      }
    })
    try {
      const cmdRecord = agentSessionRecordFixture({
        sessionId: 'chat-cmd-preempt',
        provider: 'antigravity',
        accountHome: home(accountPath),
        location: { workspaceId: 'workspace-1', workspaceKind: 'folder' }
      })
      const scanPromise = commandCatalog.settled(cmdRecord, 5_000, true)
      await cmdEntered.promise

      const chat2 = await acquireChat(adapter, 'chat-2')
      await scanPromise
      expect(commandCatalog.snapshot(cmdRecord).retryableFailure).toBe(false)

      const chat3Promise = acquireChat(adapter, 'chat-3')
      await flush()
      pendingExternalDirectRev = 2
      await openChat('chat-2', chat2.acquisitionGeneration)
      const chat3 = await chat3Promise
      expect(spawnedArgsBySession.get('chat-2')).toEqual(['acp', '--app-data-dir', 'chat-2-rev-1'])
      expect(spawnedArgsBySession.get('chat-3')).toEqual(['acp', '--app-data-dir', 'chat-3-rev-2'])
      await openChat('chat-3', chat3.acquisitionGeneration)
    } finally {
      await commandCatalog.closeAll().catch(() => undefined)
      await adapter.closeAll()
    }
  })
})
