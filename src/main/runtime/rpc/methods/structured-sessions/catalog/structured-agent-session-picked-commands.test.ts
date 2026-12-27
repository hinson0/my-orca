import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { CLAUDE_STRUCTURED_AGENT } from '../../../../../claude/structured/claude-structured-agent-definition'
import { claudeProviderHandle } from '../../../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { CommandsParams } from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import { AtRestCommandCatalog } from '../../../../../native-chat/agent-session-wire/options/at-rest-command-catalog'
import { StructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import {
  HOST_TEST_NOW,
  HOST_TEST_SESSION
} from '../../../../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { recordingStructuredAgentSessionLogger } from '../../../../../native-chat/agent-session-wire/host/testing/structured-agent-session-logger.test-fixture'
import { StructuredAgentRegistry } from '../../../../../native-chat/agent-session-wire/providers/structured-agent-registry'
import { StructuredAgentSessionAdapterRouter } from '../../../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-router'
import type { StructuredAgentSessionAdapter } from '../../../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { structuredAgentsDeclaringNothing } from '../../../../../native-chat/agent-session-wire/providers/testing/structured-agent-session-adapter-router.test-fixture'
import { closeTestJournalHostDatabases } from '../../../../../native-chat/agent-session-journal/store-lifecycle/journal-host-database-test-support'
import {
  openTestAgentSessionDatabase,
  openTestAgentSessionRecordStore
} from '../../../../agent-session/records/agent-session-record-store-test-harness'
import { readPreLaunchAgentCommands } from './structured-agent-session-picked-commands'

describe('session-less pre-launch agentSession.commands', () => {
  it('validates session-less CommandsParams only when pickedAgent is supplied', () => {
    expect(CommandsParams.safeParse({ pickedAgent: { agent: 'antigravity' } }).success).toBe(true)
    expect(
      CommandsParams.safeParse({
        pickedAgent: { agent: 'antigravity', permissionMode: 'auto' },
        worktree: 'repo-a::/tmp/repo-a'
      }).success
    ).toBe(true)
    expect(CommandsParams.safeParse({ sessionId: HOST_TEST_SESSION }).success).toBe(true)
    expect(CommandsParams.safeParse({}).success).toBe(false)
    expect(CommandsParams.safeParse({ worktree: 'repo-a::/tmp/repo-a' }).success).toBe(false)
  })

  it('probes at-rest commands for both Home (no worktree) and pre-selected workspace targets', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'orca-prelaunch-cmds-'))
    const storeDir = join(tempRoot, 'store')
    const homeDir = join(tempRoot, 'home')
    const repoDir = join(tempRoot, 'repo')
    const { mkdir } = await import('node:fs/promises')
    await Promise.all([
      mkdir(storeDir, { recursive: true }),
      mkdir(homeDir, { recursive: true }),
      mkdir(repoDir, { recursive: true })
    ])
    try {
      const seenCwds: string[] = []
      const catalog = new AtRestCommandCatalog({
        label: 'claude-test',
        accepts: (record) => record.provider === 'claude',
        resolveWorkspacePath: async () => repoDir,
        scan: async (_record, cwd) => {
          seenCwds.push(cwd)
          return {
            commands: [
              { name: 'review', kind: 'command', description: 'Review changes', builtin: true },
              { name: 'init', kind: 'command', description: 'Initialize CLAUDE.md', builtin: true }
            ],
            fromAgent: true
          }
        }
      })
      const adapterImpl: StructuredAgentSessionAdapter = {
        supportsLocation: () => true,
        supportsCreate: () => true,
        open: async () => ({ reportedOptions: {} }),
        acquire: vi.fn(async (input) => ({
          acquisitionGeneration: `gen-${input.fence}`,
          launchAccount: { kind: 'untracked' as const },
          process: {
            hostId: 'local',
            pid: 4001,
            processStartTimeMs: HOST_TEST_NOW,
            spawnToken: input.spawnToken
          },
          link: {
            linkId: `link-${input.fence}`,
            mintedAtFence: input.fence,
            observedAt: HOST_TEST_NOW,
            origin: 'created' as const,
            handle: claudeProviderHandle(HOST_TEST_SESSION, null)
          }
        })),
        atRestCommands: catalog,
        dispatch: vi.fn(async () => ({ state: 'unknown' as const, reason: 'test' })),
        cancelTurn: async () => ({ cancelled: true }),
        answerPrompt: async () => {},
        setOption: async () => {},
        releaseAcquisition: async () => true,
        closeSession: async () => true
      }
      const agents = new StructuredAgentRegistry(
        structuredAgentsDeclaringNothing([CLAUDE_STRUCTURED_AGENT])
          .definitions()
          .map((definition) => ({ definition, adapter: adapterImpl }))
      )
      const store = await openTestAgentSessionRecordStore(storeDir)
      const journalDatabase = await openTestAgentSessionDatabase(storeDir)
      const host = new StructuredAgentSessionHost({
        agents,
        store,
        adapter: new StructuredAgentSessionAdapterRouter(agents, async () => {}),
        journalDatabase,
        claimKeyId: 'key',
        logger: recordingStructuredAgentSessionLogger().logger,
        now: () => HOST_TEST_NOW,
        probeOwner: async () => ({ outcome: 'pid-absent' })
      })

      const runtime = {
        resolveStructuredAgentAccountHome: async () => ({
          variable: 'CLAUDE_CONFIG_DIR' as const,
          path: join(tempRoot, 'claude-account')
        }),
        resolvePreLaunchCommandTarget: async (worktree?: string) =>
          worktree
            ? {
                location: {
                  executionHostId: 'local' as const,
                  wslDistro: null,
                  workspaceId: worktree,
                  workspaceKind: 'git-worktree' as const
                }
              }
            : {
                location: {
                  executionHostId: 'local' as const,
                  wslDistro: null,
                  workspaceId: 'orca:thread-home',
                  workspaceKind: 'folder' as const
                },
                launchDirectory: homeDir
              }
      }

      const homeReply = await readPreLaunchAgentCommands(
        host,
        runtime,
        { agent: 'claude' },
        undefined
      )
      expect(homeReply.commands).toEqual([
        { name: 'review', kind: 'command', description: 'Review changes', builtin: true },
        { name: 'init', kind: 'command', description: 'Initialize CLAUDE.md', builtin: true }
      ])

      const repoReply = await readPreLaunchAgentCommands(
        host,
        runtime,
        { agent: 'claude' },
        'repo-a::/tmp/repo-a'
      )
      expect(repoReply.commands?.map((c) => c.name)).toEqual(['review', 'init'])
      expect(seenCwds).toEqual([homeDir, repoDir])

      catalog.dispose()
      await host.flushAllStreamedEvents()
      await closeTestJournalHostDatabases()
    } finally {
      await rm(tempRoot, { recursive: true, force: true })
    }
  })
})
