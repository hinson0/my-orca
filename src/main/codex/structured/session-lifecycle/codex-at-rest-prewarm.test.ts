import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { SessionMcpTools } from '../../../mcp-servers/session-mcp-tools'
import { NO_LINKED_SKILLS } from '../../../native-chat/native-chat-skill-roots'
import { agentSessionRecordFixture } from '../../../native-chat/testing/agent-session-record-test-fixture'
import {
  sealStructuredLaunchChildAsync,
  STRUCTURED_CHILD_ENV_TO_DELETE
} from '../../../runtime/agent-session/environment/structured-session-child-env'
import { codexAccountMatches } from '../../app-server/shared-servers/codex-shared-server-kept-runs'
import { codexSharedServerSpec } from '../../app-server/shared-servers/codex-shared-server-key'
import { CODEX_STRUCTURED_AGENT } from '../launch/codex-structured-agent-definition'
import { codexStructuredLaunchPart } from '../launch/codex-structured-launch-resolution'
import { codexSkillRoots } from '../launch/codex-structured-skill-roots'
import {
  CodexAtRestPrewarmTracker,
  createCodexPrewarmLaunchResolver
} from './codex-at-rest-prewarm'
import { CodexAcquisitionRegistry } from './codex-structured-session-state'

describe('Codex empty-tab prewarm launch equivalence and cancellation', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'orca-codex-prewarm-'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('produces the exact same shared-server spec key and account binding as real session launch while skipping bots', async () => {
    const codexHome = join(root, 'codex-home')
    const workspaceDir = join(root, 'workspace')
    const home = agentSessionAccountHome(CODEX_STRUCTURED_AGENT, codexHome)
    const preparedAccount = { home, route: 'managed' as const, accountId: 'acct-1' }
    const baseEnv = { PATH: '/usr/bin:/bin', USER: 'tester' }
    const launchEnv = { CUSTOM_VAR: '1' }
    const sessionEnv = { PROJECT_KEY: 'abc' }
    const logger = { warn: () => {}, error: () => {} }
    const resolveCodexCommand = () => ({ command: '/usr/local/bin/codex', prefixArgs: [] })

    const prewarmResolver = createCodexPrewarmLaunchResolver({
      deps: {
        stateDirectory: root,
        teammateHomeBots: () => [],
        hostId: 'local',
        claimKeyId: 'k1',
        logger,
        resolveWorkspacePath: async () => workspaceDir,
        resolveLaunchArgs: () => ['--profile', 'fast'],
        resolveClaudeAuthPolicy: () => ({ account: 'system' }),
        resolveCodexCommand,
        prepareLaunchAccountHome: async () => preparedAccount,
        resolveAgentLaunchEnv: () => launchEnv,
        resolveSessionEnv: async () => sessionEnv,
        readCodexInstallation: async () => ({ version: '0.167.0' }),
        isBotHome: (workspaceId) => workspaceId === 'bot-workspace'
      },
      environment: {
        resolveBaseEnvironment: async () => baseEnv,
        resolveAgentEnvironment: async () => ({ ...baseEnv, ...launchEnv }),
        refreshAfterMissingProgram: async () => {},
        bindCatalogSources: () => () => {}
      }
    })

    const record = agentSessionRecordFixture({
      sessionId: 'chat-codex-1',
      provider: 'codex',
      accountHome: home,
      location: { workspaceId: 'workspace-1', workspaceKind: 'folder' }
    })

    const prewarmed = await prewarmResolver(record, new AbortController().signal)
    expect(prewarmed).not.toBeNull()

    const part = await codexStructuredLaunchPart({
      resolveLaunchArgs: () => ['--profile', 'fast'],
      savedSession: { hasProviderTurn: async () => false, hasRecordedItem: async () => false },
      prepareLaunchAccountHome: async () => preparedAccount,
      resolveCommand: resolveCodexCommand,
      sharedServers: () => true
    })(
      {
        record,
        launchDirectory: async () => workspaceDir,
        baseEnvironment: async () => baseEnv,
        launchEnv: () => launchEnv,
        environment: async () => ({ ...baseEnv, ...launchEnv }),
        visuals: async () => null,
        instructions: async () => null,
        toolServers: async () => SessionMcpTools.none,
        linkedSkills: async () => NO_LINKED_SKILLS,
        ownSkills: async () => [],
        linkedSkillsRefused: () => {},
        commandSettings: () => ({}),
        readOnly: null,
        toolFree: false
      },
      {
        sessionId: record.sessionId,
        workspaceId: record.location.workspaceId,
        hostId: 'local',
        agent: 'codex',
        providerHandle: null
      }
    )
    const sealedReal = await sealStructuredLaunchChildAsync({
      agent: 'codex',
      sessionId: record.sessionId,
      spawnToken: 'real-spawn',
      env: part.env,
      inheritedEnvToDelete: [
        ...STRUCTURED_CHILD_ENV_TO_DELETE,
        ...(part.inheritedEnvToDelete ?? [])
      ],
      explicitLaunchEnv: launchEnv,
      sessionEnv,
      cliRuntimeCommand: part.cliRuntimeCommand ?? part.launch.command,
      logger
    })

    const prewarmSpec = await codexSharedServerSpec(
      prewarmed!,
      prewarmed!.skillRoots,
      prewarmed!.codexVersion,
      prewarmed!.launchAccount
    )
    const acquireSpec = await codexSharedServerSpec(
      {
        command: part.launch.command,
        args: part.launch.args,
        cwd: workspaceDir,
        env: sealedReal.env,
        envToDelete: sealedReal.envToDelete
      },
      codexSkillRoots({}),
      '0.167.0',
      part.launch.launchAccount
    )
    expect(prewarmSpec.key).toBe(acquireSpec.key)
    expect(codexAccountMatches(acquireSpec, prewarmSpec)).toBe(true)

    const botRecord = agentSessionRecordFixture({
      sessionId: 'chat-bot',
      provider: 'codex',
      accountHome: home,
      location: { workspaceId: 'bot-workspace', workspaceKind: 'folder' }
    })
    expect(await prewarmResolver(botRecord, new AbortController().signal)).toBeNull()
  })

  it('aborts an in-flight prewarm resolution cleanly when the session closes or acquires', async () => {
    const signals: AbortSignal[] = []
    const pending = Promise.withResolvers<null>()
    const tracker = new CodexAtRestPrewarmTracker(
      () => ({
        resolveLaunch: async () => {
          throw new Error('unused')
        },
        sharedServers: () => true,
        resolvePrewarmLaunch: (_record, signal) => {
          signals.push(signal)
          return pending.promise
        }
      }),
      new Map(),
      new CodexAcquisitionRegistry()
    )
    const record = agentSessionRecordFixture({
      sessionId: 'chat-codex-cancel',
      provider: 'codex',
      location: { workspaceId: 'workspace-1', workspaceKind: 'folder' }
    })
    tracker.start(record)
    expect(signals).toHaveLength(1)
    expect(signals[0]!.aborted).toBe(false)

    tracker.release(record.sessionId)
    expect(signals[0]!.aborted).toBe(true)
    pending.resolve(null)
    await pending.promise
  })
})
