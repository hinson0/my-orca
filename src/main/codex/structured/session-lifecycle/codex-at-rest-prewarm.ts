import {
  AGENT_CHAT_PERMISSION_MODE_OPTION_ID,
  isAgentChatPermissionChoice
} from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { isFloatingWorkspaceId } from '../../../../shared/workspace/identity/floating-workspace-worktree'
import { codexPooledRunOf } from '../../app-server/shared-servers/codex-shared-server-kept-runs'
import { sharedCodexServerPool } from '../../app-server/shared-servers/codex-shared-server-pool'
import { providerRelayFrontPinned } from '../../../provider-relay/provider-relay-front-pins'
import { providerRelayPlacedRunOf } from '../../../provider-relay/provider-relay-placed-records'
import { codexSystemHomeMissingCheck } from '../acquisition/codex-system-home-missing'
import { withLaunchModel } from '../launch/codex-structured-launch-resolution'
import { codexSkillRoots } from '../launch/codex-structured-skill-roots'
import type {
  CodexAcquisitionRegistry,
  CodexSession,
  CodexStructuredSessionAdapterDeps
} from './codex-structured-session-state'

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
      const rawMode = record.options?.[AGENT_CHAT_PERMISSION_MODE_OPTION_ID]
      const permissionMode =
        rawMode !== undefined && isAgentChatPermissionChoice(rawMode) ? rawMode : undefined
      const resolved = await deps.resolvePrewarmLaunch({
        identity: {
          sessionId,
          workspaceId: record.location.workspaceId,
          hostId: record.location.executionHostId,
          agent: 'codex',
          providerHandle: null
        },
        spawnToken: 'codex-prewarm',
        ...(permissionMode ? { permissionMode } : {})
      })
      if (abort.signal.aborted || this.prewarms.get(sessionId) !== entry) {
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
      const pool = deps.sharedServerPool?.() ?? sharedCodexServerPool()
      const release = await pool.prewarm(launch, {
        skillRoots,
        codexVersion: launch.codexVersion ?? null,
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
