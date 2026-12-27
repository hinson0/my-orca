import { withoutBlockedFullAccessWords } from '../../../../shared/agent-launch/permissions/agent-full-access-args'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { requireLegacyAgentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { mcpServerWorkspaceKeyOf } from '../../../../shared/mcp-servers/mcp-servers'
import { isFloatingWorkspaceId } from '../../../../shared/workspace/identity/floating-workspace-worktree'
import { mcpHostListFolder } from '../../../mcp-servers/mcp-host-list-folder'
import { mcpServersWithDigestsForLaunch } from '../../../mcp-servers/mcp-host-list-launch'
import {
  enabledNativeChatVisualsSkill,
  LEGACY_NATIVE_CHAT_VISUALS_DIR_ENV,
  NATIVE_CHAT_SCRATCH_DIR_ENV,
  withNativeChatVisualsEnv
} from '../../../native-chat/conversation-files/native-chat-visuals-delivery'
import { providerRelayFrontPinned } from '../../../provider-relay/provider-relay-front-pins'
import { providerRelayPlacedRunOf } from '../../../provider-relay/provider-relay-placed-records'
import { resolveProviderChildEnv } from '../../../provider-process/provider-process-launch'
import {
  sealStructuredLaunchChildAsync,
  STRUCTURED_CHILD_ENV_TO_DELETE
} from '../../../runtime/agent-session/environment/structured-session-child-env'
import type { StructuredAgentAdapterContext } from '../../../runtime/agent-session/installation/structured-agent-runtime-registration-types'
import { getSystemCodexHomePath } from '../../configuration/homes/codex-home-paths'
import { codexPooledRunOf } from '../../app-server/shared-servers/codex-shared-server-kept-runs'
import { sharedCodexServerPool } from '../../app-server/shared-servers/codex-shared-server-pool'
import { codexSystemHomeMissingCheck } from '../acquisition/codex-system-home-missing'
import { requireSupportedCodexCli } from '../launch/codex-cli-installation-error'
import { codexOrcaHooksOffArgs } from '../launch/codex-structured-orca-hooks-off'
import { codexStructuredLaunchArgs } from '../launch/codex-structured-launch-args'
import { verifyCodexLaunchAccountBinding } from '../launch/codex-structured-launch-account'
import {
  resolveCodexStructuredInvocation,
  withLaunchModel
} from '../launch/codex-structured-launch-resolution'
import { codexSkillRoots } from '../launch/codex-structured-skill-roots'
import type {
  CodexAcquisitionRegistry,
  CodexSession,
  CodexStructuredLaunch,
  CodexStructuredSessionAdapterDeps
} from './codex-structured-session-state'

export type CodexPrewarmLaunchResolver = (
  record: AgentSessionRecord,
  signal: AbortSignal
) => Promise<CodexStructuredLaunch | null>

/** Builds a pure, zero-side-effect prewarm launch resolver that skips bots and host MCP sessions. */
export function createCodexPrewarmLaunchResolver(
  context: Pick<StructuredAgentAdapterContext, 'deps' | 'environment'>
): CodexPrewarmLaunchResolver {
  const { deps, environment } = context
  return async (record, signal) => {
    if (
      deps.isBotHome?.(record.location.workspaceId) === true ||
      deps.readOnlySession?.(record.sessionId) != null
    ) {
      return null
    }
    const hostMcp = await mcpServersWithDigestsForLaunch(
      'codex',
      { key: mcpServerWorkspaceKeyOf(record.location.workspaceId) },
      mcpHostListFolder()
    ).catch(() => null)
    if (signal.aborted || !hostMcp || hostMcp.servers.length > 0) {
      return null
    }
    const cwd =
      record.launchDirectory ?? (await deps.resolveWorkspacePath(record.location.workspaceId))
    if (signal.aborted) {
      return null
    }
    const {
      command,
      prefixArgs: rawPrefixArgs,
      configuredProgram,
      environment: baseEnv
    } = await resolveCodexStructuredInvocation({
      ...(deps.resolveCodexCommand ? { resolveCommand: deps.resolveCodexCommand } : {}),
      refreshEnvironmentAfterMiss: environment.refreshAfterMissingProgram,
      resolveWorkingDirectory: () => cwd,
      resolveEnvironment: () => environment.resolveAgentEnvironment('codex'),
      signal
    })
    if (signal.aborted || configuredProgram) {
      return null
    }
    const agentEnv = baseEnv ?? (await environment.resolveAgentEnvironment('codex'))
    const selection = await deps.prepareLaunchAccountHome?.(record, cwd)
    const preparedAccount = selection && 'home' in selection ? selection : null
    const selectedHome = selection && 'home' in selection ? selection.home : selection
    const accountHome = requireLegacyAgentSessionAccountHome(selectedHome ?? record.accountHome)
    const codexHome = accountHome.path || agentEnv.CODEX_HOME || getSystemCodexHomePath()
    const launchAccount = verifyCodexLaunchAccountBinding(preparedAccount, codexHome)
    const prefixArgs = withoutBlockedFullAccessWords('codex', rawPrefixArgs, configuredProgram)
    const args = [
      ...prefixArgs,
      ...codexOrcaHooksOffArgs(codexHome),
      ...codexStructuredLaunchArgs(await deps.resolveLaunchArgs('codex')),
      'app-server'
    ]
    const visualsSkill = deps.nativeChatVisuals
      ? await enabledNativeChatVisualsSkill({ isEnabled: deps.nativeChatVisuals.isEnabled })
      : null
    const unsealedEnv = withNativeChatVisualsEnv(
      { ...agentEnv, ...(codexHome ? { CODEX_HOME: codexHome } : {}) },
      null
    )
    const sessionEnv = deps.resolveSessionEnv ? await deps.resolveSessionEnv(record) : null
    const sealed = await sealStructuredLaunchChildAsync({
      agent: 'codex',
      sessionId: record.sessionId,
      spawnToken: 'codex-prewarm',
      env: unsealedEnv,
      inheritedEnvToDelete: [
        ...STRUCTURED_CHILD_ENV_TO_DELETE,
        NATIVE_CHAT_SCRATCH_DIR_ENV,
        LEGACY_NATIVE_CHAT_VISUALS_DIR_ENV
      ],
      explicitLaunchEnv: deps.resolveAgentLaunchEnv?.('codex') ?? {},
      sessionEnv,
      cliRuntimeCommand: command,
      logger: deps.logger
    })
    const codexVersion = await requireSupportedCodexCli(
      {
        program: command,
        prefixArgs,
        cwd,
        env: resolveProviderChildEnv(
          { env: sealed.env, envToDelete: sealed.envToDelete },
          process.env
        )
      },
      deps.readCodexInstallation
    )
    if (!codexVersion || signal.aborted) {
      return null
    }
    return {
      command,
      prefixArgs,
      args,
      cwd,
      codexHome,
      launchAccount,
      codexVersion,
      resumeThreadId: null,
      env: sealed.env,
      envToDelete: sealed.envToDelete,
      commandEnv: sealed.commandEnv,
      ...(visualsSkill ? { visuals: { folder: '', skill: visualsSkill } } : {}),
      ...(deps.nativeChatBackgroundCompaction?.() === true
        ? { backgroundCompaction: true as const }
        : {})
    }
  }
}

export class CodexAtRestPrewarmTracker {
  private readonly prewarms = new Map<string, { abort: AbortController; release?: () => void }>()

  constructor(
    private readonly deps: () => CodexStructuredSessionAdapterDeps,
    private readonly sessions: ReadonlyMap<string, CodexSession>,
    private readonly acquisitions: CodexAcquisitionRegistry
  ) {}

  readonly start = (record: AgentSessionRecord): void => {
    void this.run(record).catch(() => {})
  }

  readonly release = (sessionId: string): void => {
    const entry = this.prewarms.get(sessionId)
    if (!entry) {
      return
    }
    this.prewarms.delete(sessionId)
    entry.abort.abort()
    entry.release?.()
  }

  readonly releaseAll = (): void => {
    for (const sessionId of this.prewarms.keys()) {
      this.release(sessionId)
    }
  }

  private async run(record: AgentSessionRecord): Promise<void> {
    const { sessionId } = record
    const deps = this.deps()
    if (
      !deps.resolvePrewarmLaunch ||
      deps.openConnection ||
      deps.sharedServers?.() !== true ||
      this.sessions.has(sessionId) ||
      this.acquisitions.get(sessionId) !== undefined ||
      (isFloatingWorkspaceId(record.location.workspaceId) && !record.launchDirectory) ||
      providerRelayFrontPinned(sessionId) ||
      providerRelayPlacedRunOf(sessionId) !== null ||
      codexPooledRunOf(sessionId) !== null
    ) {
      return
    }
    this.release(sessionId)
    const abort = new AbortController()
    const entry: { abort: AbortController; release?: () => void } = { abort }
    this.prewarms.set(sessionId, entry)
    try {
      const resolved = await deps.resolvePrewarmLaunch(record, abort.signal)
      if (!resolved || abort.signal.aborted || this.prewarms.get(sessionId) !== entry) {
        this.release(sessionId)
        return
      }
      const launch = withLaunchModel(resolved, record.options)
      if (
        !launch.codexVersion ||
        deps.sharedServers?.() !== true ||
        launch.customCommand ||
        launch.appBoundGrants ||
        launch.ephemeral
      ) {
        this.release(sessionId)
        return
      }
      const skillRoots = codexSkillRoots({
        ...(launch.visuals ? { visualsSkillsRoot: launch.visuals.skill.skillsRoot } : {}),
        ...(launch.linkedSkillsRoot ? { linkedSkillsRoot: launch.linkedSkillsRoot } : {})
      })
      const systemDefaultHomeSelected = deps.systemDefaultHomeSelected
      const freshStart = systemDefaultHomeSelected
        ? codexSystemHomeMissingCheck({
            platform: process.platform,
            codexVersion: launch.codexVersion,
            current: () =>
              !abort.signal.aborted &&
              deps.sharedServers?.() === true &&
              systemDefaultHomeSelected()
          })
        : undefined
      const release = await sharedCodexServerPool().prewarm(launch, {
        skillRoots,
        codexVersion: launch.codexVersion,
        ...(freshStart ? { freshStart } : {}),
        ...(launch.launchAccount ? { launchAccount: launch.launchAccount } : {}),
        keepable: true,
        signal: abort.signal
      })
      if (abort.signal.aborted || this.prewarms.get(sessionId) !== entry) {
        release()
        return
      }
      entry.release = release
    } catch {
      if (this.prewarms.get(sessionId) === entry) {
        this.prewarms.delete(sessionId)
      }
    }
  }
}
