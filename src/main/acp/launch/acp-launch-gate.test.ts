import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../antigravity/antigravity-acp-launch-spec'
import { createAcpModelCatalogProbe } from '../discovery/acp-model-catalog-probe'
import { commandDiscoveryRig } from '../discovery/testing/acp-command-discovery.test-fixture'
import { ACP_PROTOCOL_VERSION } from '../generated/acp-protocol.generated'
import { FakeAcpChild } from '../process/testing/acp-scripted-connection.test-fixture'
import { AcpStructuredSessionAdapter } from '../session/acp-structured-session-adapter'
import type { AcpStructuredSessionAdapterDeps } from '../session/acp-structured-session-adapter-deps'
import { agentSessionRecordFixture } from '../../native-chat/testing/agent-session-record-test-fixture'
import { AgentModelCatalogStore } from '../../native-chat/agent-model-catalog/agent-model-catalog-store'
import { AcpLaunchGate, acpSpawnWindowKey } from './acp-launch-gate'
import type { AcpLaunchSpec } from './acp-launch-contract'

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const home = (path: string) => ({ variable: 'GEMINI_HOME', path })

describe('acpSpawnWindowKey', () => {
  it('normalizes trailing separators and Windows path casing', () => {
    expect(acpSpawnWindowKey(home('/home/alice/.gemini/'), 'linux')).toBe('/home/alice/.gemini')
    expect(acpSpawnWindowKey(home('/home/alice/.gemini'), 'linux')).toBe('/home/alice/.gemini')
    expect(acpSpawnWindowKey(home('C:\\Users\\Alice\\.gemini\\'), 'win32')).toBe(
      'c:\\users\\alice\\.gemini'
    )
    expect(acpSpawnWindowKey(home('c:/users/alice/.gemini'), 'win32')).toBe(
      'c:\\users\\alice\\.gemini'
    )
    expect(acpSpawnWindowKey(home('/home/alice/.gemini'), 'linux')).not.toBe(
      acpSpawnWindowKey(home('/home/alice/orca-home'), 'linux')
    )
  })
})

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
})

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
      environment: (_h, env) => env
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

function chatAdapter(
  spec: AcpLaunchSpec,
  dataDirectory: string,
  accountPath: string,
  connect: NonNullable<AcpStructuredSessionAdapterDeps['connect']>
): AcpStructuredSessionAdapter {
  const launch = async () => ({
    spec,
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
  return new AcpStructuredSessionAdapter({
    spec,
    dataDirectory,
    resolveLaunch: launch,
    readLaunch: launch,
    connect,
    readProcessStartTime: async () => 1
  })
}

const acquireChat = (adapter: AcpStructuredSessionAdapter, sessionId: string) =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a scripted acquire reads only these fields
  adapter.acquire({
    identity: { sessionId },
    fence: 1,
    spawnToken: `tok-${sessionId}`,
    events: { tryAppendTransition: () => ({ accepted: true }) }
  } as never)

describe('ACP startup window across real session, listing, and command paths', () => {
  it('holds the startup window from chat acquire through open session/new against a concurrent model listing', async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'orca-acp-window-'))
    const accountPath = join(dataDirectory, '.gemini')
    dirs.push(dataDirectory)

    const gate = new AcpLaunchGate('Antigravity')
    const spec = testSpec(gate, accountPath)
    const events: string[] = []
    const sessionNewGate = Promise.withResolvers<void>()
    let chatChild: FakeAcpChild | undefined
    let listingSpawned = false

    const adapter = chatAdapter(spec, dataDirectory, accountPath, (spawn, options) => {
      events.push('chat:spawn')
      chatChild = new FakeAcpChild(spawn, options)
      chatChild.agent.on('initialize', (frame) => {
        events.push('chat:initialize')
        chatChild!.agent.reply(frame, {
          protocolVersion: ACP_PROTOCOL_VERSION,
          agentCapabilities: {}
        })
      })
      chatChild.agent.on('session/new', (frame) => {
        events.push('chat:session/new:start')
        void sessionNewGate.promise.then(() => {
          events.push('chat:session/new:done')
          chatChild!.agent.reply(frame, {
            sessionId: 'agy-chat-1',
            models: {
              currentModelId: 'gemini-3-pro',
              availableModels: [{ modelId: 'gemini-3-pro', name: 'Gemini 3 Pro' }]
            }
          })
        })
      })
      chatChild.agent.on('session/set_config_option', (frame) =>
        chatChild!.agent.reply(frame, {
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
      return chatChild
    })

    const probe = createAcpModelCatalogProbe(spec, {
      dataDirectory,
      homePath: dataDirectory,
      resolveEnvironment: async () => ({ HOME: dataDirectory }),
      resolveCommand: () => '/usr/local/bin/agy',
      probeVersion: async () => ({ version: '1.5.16' }),
      connectSession: (spawn, options) => {
        listingSpawned = true
        events.push('listing:spawn')
        const child = new FakeAcpChild(spawn, options)
        child.agent.on('initialize', (frame) =>
          child.agent.reply(frame, {
            protocolVersion: ACP_PROTOCOL_VERSION,
            agentCapabilities: { sessionCapabilities: { delete: {} } }
          })
        )
        child.agent.on('session/new', (frame) => {
          events.push('listing:session/new')
          child.agent.reply(frame, {
            sessionId: 'agy-list-1',
            models: {
              currentModelId: 'gemini-3-pro',
              availableModels: [{ modelId: 'gemini-3-pro', name: 'Gemini 3 Pro' }]
            }
          })
        })
        child.agent.on('session/delete', (frame) => child.agent.reply(frame, {}))
        return child
      }
    })

    const acquired = await acquireChat(adapter, 'chat-1')

    // Start the model listing while chat-1 has spawned but has not finished open() yet.
    const listingPromise = probe(home(accountPath))
    await flush()
    expect(listingSpawned).toBe(false)

    // Start chat-1's open(); listing must still wait while initialize and session/new are in flight.
    const openPromise = adapter.open({
      sessionId: 'chat-1',
      fence: 1,
      acquisitionGeneration: acquired.acquisitionGeneration,
      signal: new AbortController().signal,
      permissionMode: () => null
    })
    await flush()
    expect(events).toEqual(['chat:spawn', 'chat:initialize', 'chat:session/new:start'])
    expect(listingSpawned).toBe(false)

    // Completing chat-1's session/new immediately frees the window for the listing while chat-1 stays live.
    sessionNewGate.resolve()
    await openPromise
    const catalog = await listingPromise
    expect(catalog.models.map((m) => m.id)).toEqual(['gemini-3-pro'])
    expect(events).toEqual([
      'chat:spawn',
      'chat:initialize',
      'chat:session/new:start',
      'chat:session/new:done',
      'listing:spawn',
      'listing:session/new'
    ])

    await adapter.closeAll()
  })

  it('keeps a second chat waiting until a failed first chat closes its connection', async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'orca-acp-fail-'))
    const accountPath = join(dataDirectory, '.gemini')
    dirs.push(dataDirectory)

    const gate = new AcpLaunchGate('Antigravity')
    const spec = testSpec(gate, accountPath)
    const spawned: string[] = []
    let firstChild: FakeAcpChild | undefined
    let closeGate: PromiseWithResolvers<void> | undefined
    let failFirstClose = true

    const adapter = chatAdapter(spec, dataDirectory, accountPath, (spawn, options) => {
      const index = spawned.length + 1
      spawned.push(`chat-${index}`)
      const child = new FakeAcpChild(spawn, options)
      child.agent.on('initialize', (frame) =>
        child.agent.reply(frame, {
          protocolVersion: ACP_PROTOCOL_VERSION,
          agentCapabilities: {}
        })
      )
      if (index === 1) {
        firstChild = child
        child.agent.on('session/new', (frame) =>
          child.agent.fail(frame, -32000, 'Authentication required')
        )
        closeGate = Promise.withResolvers<void>()
        child.proveClose = async () => {
          await closeGate!.promise
          if (failFirstClose) {
            failFirstClose = false
            return false
          }
          child.exit()
          return true
        }
      } else {
        child.agent.on('session/new', (frame) =>
          child.agent.reply(frame, {
            sessionId: 'agy-chat-2',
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
      }
      return child
    })

    const first = await acquireChat(adapter, 'chat-1')

    const secondAcquire = acquireChat(adapter, 'chat-2')

    await expect(
      adapter.open({
        sessionId: 'chat-1',
        fence: 1,
        acquisitionGeneration: first.acquisitionGeneration,
        signal: new AbortController().signal,
        permissionMode: () => null
      })
    ).rejects.toThrow()

    // Retiring startup while the child is still closing must not release the window early.
    adapter.retireStartup('chat-1', first.acquisitionGeneration)
    const firstClose = adapter.closeSession('chat-1')
    await flush()
    expect(spawned).toEqual(['chat-1'])

    // Unproven close keeps the window held while the child is still alive.
    closeGate!.resolve()
    expect(await firstClose).toBe(false)
    await flush()
    expect(spawned).toEqual(['chat-1'])

    // Proven exit frees the window so chat-2 can spawn and open.
    firstChild!.exit()
    const second = await secondAcquire
    expect(spawned).toEqual(['chat-1', 'chat-2'])
    await adapter.open({
      sessionId: 'chat-2',
      fence: 1,
      acquisitionGeneration: second.acquisitionGeneration,
      signal: new AbortController().signal,
      permissionMode: () => null
    })

    await adapter.closeAll()
  })

  it('releases at-rest command discovery window as soon as session/new answers', async () => {
    const gate = new AcpLaunchGate('Antigravity')
    const accountPath = '/accounts/agy'
    const spec = testSpec(gate, accountPath)
    const sessionStarted = Promise.withResolvers<void>()

    const rig = await commandDiscoveryRig(
      (child) => {
        child.agent.on('initialize', (frame) =>
          child.agent.reply(frame, {
            protocolVersion: ACP_PROTOCOL_VERSION,
            agentCapabilities: { sessionCapabilities: { delete: {} } }
          })
        )
        // Reply to session/new without sending available_commands_update yet.
        child.agent.on('session/new', (frame) => {
          child.agent.reply(frame, { sessionId: 'cmd-1' })
          sessionStarted.resolve()
        })
        child.agent.on('session/delete', (frame) => child.agent.reply(frame, {}))
      },
      {
        resolveEnvironment: async () => ({ PATH: '/bin', HOME: '/accounts' }),
        resolveCommand: () => '/usr/local/bin/agy',
        probeVersion: async () => ({ version: '1.5.16' })
      },
      spec
    )
    try {
      const record = agentSessionRecordFixture({
        sessionId: 'chat-cmd-1',
        provider: 'antigravity',
        accountHome: home(accountPath),
        location: { workspaceId: 'workspace-1', workspaceKind: 'folder' }
      })
      const scanPromise = rig.catalog.settled(record, 5_000, true)
      await sessionStarted.promise
      await flush()

      // Even while command discovery still waits for available_commands_update, the startup window is free.
      const release = await gate.enterSpawnWindow(acpSpawnWindowKey(home(accountPath)))
      release()

      await rig.dispose()
      await scanPromise.catch(() => undefined)
    } finally {
      await rig.dispose().catch(() => undefined)
    }
  })

  it('times out copyConversation when the same-account startup window stays held past 60s', async () => {
    vi.useFakeTimers()
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
      const controller = new AbortController()
      setTimeout(
        () =>
          controller.abort(
            new DOMException('The operation was aborted due to timeout', 'TimeoutError')
          ),
        ms
      )
      return controller.signal
    })
    try {
      const gate = new AcpLaunchGate('Antigravity')
      const accountPath = '/accounts/agy'
      const spec = testSpec(gate, accountPath)
      let spawned = false
      const adapter = chatAdapter(
        spec,
        '/tmp/orca-acp-copy-timeout',
        accountPath,
        (spawn, options) => {
          spawned = true
          return new FakeAcpChild(spawn, options)
        }
      )
      const releaseHeld = await gate.enterSpawnWindow(acpSpawnWindowKey(home(accountPath)))

      let settledError: unknown
      const copyPromise = adapter
        .copyConversation({
          identity: {
            sessionId: 'chat-copy-1',
            workspaceId: 'w1',
            hostId: 'local',
            agent: 'antigravity',
            providerHandle: null
          },
          providerSessionId: 'sess-orig',
          accountHome: home(accountPath)
        })
        .catch((error: unknown) => {
          settledError = error
        })

      await vi.advanceTimersByTimeAsync(60_000)

      expect(settledError).toBeInstanceOf(Error)
      const cause = settledError instanceof Error ? settledError.cause : undefined
      expect(cause).toBeInstanceOf(Error)
      expect(cause instanceof Error ? cause.name : undefined).toBe('TimeoutError')
      expect(spawned).toBe(false)

      releaseHeld()
      await copyPromise
      expect(spawned).toBe(false)
      const releaseNext = await gate.enterSpawnWindow(acpSpawnWindowKey(home(accountPath)))
      releaseNext()
      await adapter.closeAll()
    } finally {
      timeoutSpy.mockRestore()
      vi.useRealTimers()
    }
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

    // 1. Model catalog listing via AgentModelCatalogStore is preempted with zero negative failure cached.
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
    const rig = await commandDiscoveryRig(
      (child) => {
        child.agent.on('initialize', (frame) =>
          child.agent.reply(frame, {
            protocolVersion: ACP_PROTOCOL_VERSION,
            agentCapabilities: { sessionCapabilities: { delete: {} } }
          })
        )
        child.agent.on('session/new', () => {
          cmdEntered.resolve()
        })
      },
      {
        resolveEnvironment: async () => ({ PATH: '/bin', HOME: dataDirectory }),
        resolveCommand: () => '/usr/local/bin/agy',
        probeVersion: async () => ({ version: '1.6.4' })
      },
      spec
    )
    try {
      const cmdRecord = agentSessionRecordFixture({
        sessionId: 'chat-cmd-preempt',
        provider: 'antigravity',
        accountHome: home(accountPath),
        location: { workspaceId: 'workspace-1', workspaceKind: 'folder' }
      })
      const scanPromise = rig.catalog.settled(cmdRecord, 5_000, true)
      await cmdEntered.promise

      const chat2 = await acquireChat(adapter, 'chat-2')
      await scanPromise
      expect(rig.catalog.snapshot(cmdRecord).retryableFailure).toBe(false)

      const chat3Promise = acquireChat(adapter, 'chat-3')
      await flush()
      pendingExternalDirectRev = 2
      await openChat('chat-2', chat2.acquisitionGeneration)
      const chat3 = await chat3Promise
      expect(spawnedArgsBySession.get('chat-2')).toEqual(['acp', '--app-data-dir', 'chat-2-rev-1'])
      expect(spawnedArgsBySession.get('chat-3')).toEqual(['acp', '--app-data-dir', 'chat-3-rev-2'])
      await openChat('chat-3', chat3.acquisitionGeneration)
    } finally {
      await rig.dispose().catch(() => undefined)
      await adapter.closeAll()
    }
  })
})
