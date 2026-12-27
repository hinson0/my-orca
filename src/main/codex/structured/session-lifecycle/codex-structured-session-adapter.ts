import * as codexGoneRun from '../threads/codex-gone-run-catch-up'
import { CodexAtRestPrewarmTracker } from './codex-at-rest-prewarm'
import { createCodexMcpApps } from '../mcp-apps/codex-mcp-apps'
import { copyCodexConversation } from '../../codex-conversation-copy'
import { readCodexSessionAccountUsage } from './codex-session-account-usage'
import { manageCodexSessionMcp } from './codex-session-mcp'
import * as permission from '../turns/codex-structured-turn-permission'
import { projectCodexSessionOptions } from '../catalog/codex-structured-service-tier'
import type { AgentSessionBackgroundTaskState } from '../../../../shared/agent-session/background-tasks/agent-session-background-task-wire'
import type { StructuredAgentSessionAdapter as SessionAdapter } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { CodexJournalTranslationAdmission } from '../journal/codex-structured-journal-contracts'
import { dispatchCodexTurn } from '../turns/codex-structured-turn-start'
import { isCodexTurnOptionKey } from '../turns/codex-turn-option-keys'
import { isNativeLocalLocation as supportsCodexStructuredLocation } from '../../../../shared/execution-host/execution-host'
import { CodexStructuredSessionTeardown } from './codex-structured-session-teardown'
import * as opt from '../catalog/codex-structured-session-options'
import { CODEX_SKILLS_CHANGED_METHOD } from '../catalog/codex-skill-list'
import * as messageOptions from '../turns/codex-structured-message-options'
import {
  CodexAcquisitionRegistry,
  requireLiveCodexSession,
  type CodexAcquisitionAttempt,
  type CodexSession,
  type CodexStructuredSessionAdapterDeps,
  type CodexStructuredSessionEvent
} from './codex-structured-session-state'
import * as ev from './codex-structured-provider-events'
import { createCodexStructuredNotificationRetry } from './codex-structured-notification-retry'
import { acquireCodexStructuredSession } from '../acquisition/codex-structured-session-acquire'
import * as requestEndWait from '../turns/codex-request-end-wait'
import { changeCodexThreadGoalWithSettings } from '../threads/codex-structured-thread-goal'
import { runCodexBackgroundWorkProbes } from '../background-work/codex-background-terminals'
import * as backgroundStops from '../background-work/codex-background-task-stops'
import * as prompts from '../prompts/codex-structured-prompt-ownership'
import { renameCodexProviderSession } from './codex-provider-session-rename'
import { approveCodexAutoReviewDenial } from './codex-auto-review-approval'
import * as codexRewind from '../threads/codex-structured-rewind'
import * as turnEnd from '../turns/codex-structured-turn-end-settlement'
import { codexAcquireFailure } from '../../app-server/codex-startup-outcome'
import { codexSessionLaunchOutgrown } from '../launch/codex-background-compaction'
import { openCodexStart, recoverCodexRewindAtStart } from './codex-structured-start-verdict'
import { CodexComposerPredictions } from '../turns/codex-composer-predictions'
import { codexHoldsLiveProviderProcess } from './codex-live-provider-process'
import { prepareCodexSessionDelete } from './codex-structured-session-close'
import * as cliFreshness from '../launch/codex-launched-cli-freshness'
import { isCodexSessionAuthRetired } from '../launch/codex-auth-retirement'

export class CodexStructuredSessionAdapter implements SessionAdapter {
  private readonly sessions = new Map<string, CodexSession>()
  private readonly acquisitions = new CodexAcquisitionRegistry()
  private readonly prewarms = new CodexAtRestPrewarmTracker(
    () => this.deps,
    this.sessions,
    this.acquisitions
  )
  private readonly notificationRetries: ReturnType<typeof createCodexStructuredNotificationRetry>
  private readonly teardown: CodexStructuredSessionTeardown
  private readonly predictions = new CodexComposerPredictions(this.sessions, () => this.deps)

  constructor(private readonly deps: CodexStructuredSessionAdapterDeps) {
    this.atRestCommands = deps.atRestCommands
    this.notificationRetries = createCodexStructuredNotificationRetry({
      sessionFor: (id) => this.sessions.get(id),
      translate: (sessionId, session, method, params, observedAt, dispatchSequenceAtReceipt) =>
        ev.translateCodexNotification({
          sessionId,
          session,
          method,
          params,
          observedAt,
          dispatchSequenceAtReceipt,
          emit: (c, e) => this.emit(c, e)
        })
    })
    this.teardown = new CodexStructuredSessionTeardown({
      sessions: this.sessions,
      acquisitions: this.acquisitions,
      ...(deps.onEvent ? { onEvent: deps.onEvent } : {}),
      ...(deps.logger ? { logger: deps.logger } : {}),
      forgetNotificationRetries: (sessionId) => this.notificationRetries.clear(sessionId, null),
      forgetMcpSignIn: (sessionId) => this.manageMcp.forget(sessionId)
    })
  }

  copyConversation: NonNullable<SessionAdapter['copyConversation']> = (input) =>
    copyCodexConversation(input, this.deps.providerInvocation)
  readAccountUsage = readCodexSessionAccountUsage(this.sessions, () => this.deps.providerInvocation)
  manageMcp = manageCodexSessionMcp(
    this.sessions,
    () => this.deps.providerInvocation,
    (id) => this.acquisitions.get(id) !== undefined
  )
  approveAutoReviewDenial = approveCodexAutoReviewDenial(this.sessions)
  readonly mcpApps = createCodexMcpApps(this.sessions)

  supportsLocation = supportsCodexStructuredLocation
  catchUpGoneRun = codexGoneRun.catchUpCodexGoneRun
  proveGoneRunUsageLimit = codexGoneRun.proveCodexGoneRunUsageLimit

  readCommands = (id: string) => this.sessions.get(id)?.skillReport?.read()

  commandsPending = (id: string, includeRecovery?: boolean) =>
    this.sessions.get(id)?.skillReport?.pending(includeRecovery)
  refreshCommands = async (id: string) => this.sessions.get(id)?.skillReport?.refreshMenu()

  readonly atRestCommands: CodexStructuredSessionAdapterDeps['atRestCommands']

  renameProviderSession: NonNullable<SessionAdapter['renameProviderSession']> = (input) =>
    renameCodexProviderSession({
      ...input,
      session: this.sessions.get(input.record.sessionId),
      invocation: this.deps.providerInvocation
    })

  permissionModeRequiresAcquisition = permission.codexNativeResumeRequirement(this.sessions)
  runningPermissionMode = permission.codexRunningPermissionMode(this.sessions)

  settlePermissionTransition = permission.createCodexPermissionTransition(this.sessions, this)

  acquire: SessionAdapter['acquire'] = (input) => {
    this.releaseAtRestPrewarm(input.identity.sessionId)
    return acquireCodexStructuredSession({
      input,
      deps: this.deps,
      sessions: this.sessions,
      acquisitions: this.acquisitions,
      notificationRetries: this.notificationRetries,
      deliver: (acquisition, sessionId, event, retainedBytes) =>
        this.deliver(acquisition, sessionId, event, retainedBytes),
      handleServerRequest: (id, req) =>
        ev.deliverCodexServerRequest(id, this.sessions.get(id), req, (s, e) => this.emit(s, e)),
      handleUnhandledFrame: (id, kind, payload) =>
        ev.deliverCodexUnhandledFrame(id, this.sessions.get(id), kind, payload, (s, e) =>
          this.emit(s, e)
        ),
      forceCloseUnexpected: (sessionId, fence, acquisitionGeneration, reason) =>
        this.teardown.forceCloseUnexpected(sessionId, fence, acquisitionGeneration, reason)
    }).catch((error: unknown) => {
      throw codexAcquireFailure(error)
    })
  }

  open: SessionAdapter['open'] = (input) => openCodexStart(this.acquisitions, input)
  promptSuggestionInterestChanged = this.predictions.interestChanged
  prewarmAtRestSession = this.prewarms.start
  releaseAtRestPrewarm = this.prewarms.release

  /** Buffers pre-publication events and drops events from superseded children. */
  private deliver(
    acquisition: CodexAcquisitionAttempt['window'],
    sessionId: string,
    event: () => unknown,
    retainedBytes?: number
  ): void {
    if (acquisition.buffer(event, retainedBytes)) {
      return
    }
    if (this.sessions.get(sessionId)?.connection === acquisition.connection) {
      event()
    } else if (acquisition.isOverflowed) {
      // Overflow fails acquisition; close the child so callers can retry. A kept run rebuilt from
      // Codex goes on as it was instead, for the next open: closing it would stop its work.
      const relay = acquisition.connection?.relay
      void (relay?.rebuilt === true && relay.keep ? relay.keep() : acquisition.connection?.close())
    }
  }

  /** Journal first so observers never see an event ahead of its durable row. */
  private emit(
    session: CodexSession,
    event: CodexStructuredSessionEvent
  ): CodexJournalTranslationAdmission {
    if (event.type === 'notification') {
      turnEnd.noteCodexTurnOpened(session, event.method, event.params)
      if (event.method === CODEX_SKILLS_CHANGED_METHOD) {
        session.skillReport?.invalidate()
      }
      cliFreshness.observeCodexNotificationModelNotFound(session, event.method, event.params)
    }
    const admission = session.translator?.handle(event) ?? { accepted: true }
    if (!admission.accepted) {
      return admission
    }
    if (event.type === 'notification') {
      turnEnd.publishCodexTurnOpened(session, event, this.sessions)
      // Only an admitted turn end settles; a refused one settles on the retry that lands.
      turnEnd.settleCodexSendsInEndedTurn(session, event)
      // Child records observe refused frames only after a retry reaches the journal.
      session.backgroundTasks.observe(event, session.prompts.takeAbandonedCommands())
      // After the journal and the parent's republished row, never ahead of either.
      session.backgroundTasks.publishChildWork()
      runCodexBackgroundWorkProbes(this.sessions, event.sessionId, session, this.deps)
      this.predictions.observe(session, event)
    }
    requestEndWait.settleCodexRequestEndWaiters(session)
    this.deps.onEvent?.(event)
    return admission
  }

  /** Test-only compatibility roster; host decisions use durable child records. */
  backgroundTaskState = (sessionId: string): AgentSessionBackgroundTaskState | null | undefined =>
    this.sessions.get(sessionId)?.backgroundTasks.state

  relayOpenWork = backgroundStops.codexRelayOpenWork(this.sessions)
  keptLaunchOutgrown: NonNullable<SessionAdapter['keptLaunchOutgrown']> = (id, out, owes) =>
    codexSessionLaunchOutgrown(this.sessions.get(id), out, owes, this.deps.backgroundCompaction)
  heldSends = (id: string) => this.sessions.get(id)?.dispatchEchoes.heldSends()
  holdsLiveProviderProcess = codexHoldsLiveProviderProcess(this.sessions, this.acquisitions)
  requiresCliUpgradeRestart = cliFreshness.codexCliUpgradeRestart(this.sessions)
  launchAuthRetired: NonNullable<SessionAdapter['launchAuthRetired']> = (id) =>
    isCodexSessionAuthRetired(this.sessions.get(id))
  backgroundTaskStops: NonNullable<SessionAdapter['backgroundTaskStops']> = (id) =>
    backgroundStops.codexBackgroundTaskStops(this.sessions.get(id))
  stopBackgroundTasks: NonNullable<SessionAdapter['stopBackgroundTasks']> = (i) =>
    backgroundStops.stopCodexBackgroundTasks(this.sessions, i, this.deps.requestTimeoutMs)
  bindPromptItemId = (id: string, itemId: string, key: string, turn?: string | null, th?: string) =>
    this.sessions
      .get(id)
      ?.prompts.bindJournalItemId(itemId, th ?? this.session(id).threadId, key, turn)

  async dispatch(
    i: Parameters<SessionAdapter['dispatch']>[0]
  ): ReturnType<SessionAdapter['dispatch']> {
    const s = this.session(i.sessionId)
    s.dispatchPending = true
    try {
      const prepared = await messageOptions.prepareCodexMessageDispatch(
        s,
        i,
        () => this.sessions.get(i.sessionId) === s
      )
      const outcome = await dispatchCodexTurn(s, prepared, this.deps.requestTimeoutMs)
      const reportedOptions = {
        model: '',
        reportedPermissionMode: s.reportedOptions.reportedPermissionMode
      }
      this.deps.onEvent?.({
        type: 'options-reported',
        sessionId: i.sessionId,
        fence: s.fence,
        acquisitionGeneration: s.acquisitionGeneration,
        reportedOptions
      })
      return outcome
    } finally {
      s.dispatchPending = false
      requestEndWait.settleCodexRequestEndWaiters(s)
    }
  }

  cancelTurn: SessionAdapter['cancelTurn'] = (request) =>
    prompts.cancelCodexStructuredTurn({
      request,
      sessions: this.sessions,
      requestTimeoutMs: this.deps.requestTimeoutMs
    })
  interruptTurn: NonNullable<SessionAdapter['interruptTurn']> = (request) =>
    prompts.interruptCodexStructuredTurn(request, this.sessions, this.deps.requestTimeoutMs)
  awaitStoppedRequestEnd = requestEndWait.codexStoppedRequestEndWait(this.sessions)
  rewindSupport: NonNullable<SessionAdapter['rewindSupport']> = (sessionId) =>
    this.sessions.get(sessionId)?.historyMode === 'legacy'
      ? { supported: false, reason: 'history-not-paginated' }
      : { supported: true }
  prepareRewind: NonNullable<SessionAdapter['prepareRewind']> = (i) =>
    codexRewind.prepareCodexRewind(this.session(i.sessionId), i, this.deps.requestTimeoutMs)
  rewind: NonNullable<SessionAdapter['rewind']> = (i) =>
    codexRewind.rewindCodexSession(this.session(i.sessionId), i, this.deps.requestTimeoutMs)
  recoverRewind: NonNullable<SessionAdapter['recoverRewind']> = (i) =>
    recoverCodexRewindAtStart(this.sessions, i, this.deps.requestTimeoutMs)
  startupEnding = (id: string, generation: string) => this.acquisitions.endings.get(id, generation)
  retireStartup = (id: string, gen: string) => this.acquisitions.endings.retire(id, gen)
  compact: NonNullable<SessionAdapter['compact']> = (i) =>
    prompts.compactCodexStructuredSession(this.sessions, i, this.deps.requestTimeoutMs)
  changeThreadGoal: NonNullable<SessionAdapter['changeThreadGoal']> = (i) => {
    const s = this.session(i.sessionId)
    return changeCodexThreadGoalWithSettings(
      s,
      i,
      this.deps.requestTimeoutMs,
      () => this.sessions.get(i.sessionId) === s
    )
  }
  answerPrompt: SessionAdapter['answerPrompt'] = (request) =>
    prompts.answerCodexStructuredPrompt({ request, sessions: this.sessions })
  async setOption(
    i: Parameters<SessionAdapter['setOption']>[0]
  ): Promise<Readonly<Record<string, string>>> {
    if (!isCodexTurnOptionKey(i.key) && i.key !== 'fastMode') {
      throw new Error(`codex app-server has no thread option named ${i.key}`)
    }
    return opt.applyCodexStructuredSessionOption(this.session(i.sessionId), i.key, i.value)
  }

  readOptions = (input: { sessionId: string; fence: number }) =>
    opt.readLiveCodexSessionOptions(this.session(input.sessionId), this.deps.requestTimeoutMs)

  captureMessageSteeringInputs: NonNullable<SessionAdapter['captureMessageSteeringInputs']> = (
    input
  ) => messageOptions.readCodexMessageSteeringInputs(this.sessions.get(input.sessionId), input)

  projectOptions = (sessionId: string, options: Readonly<Record<string, string>>) =>
    projectCodexSessionOptions(this.sessions.get(sessionId), options)

  prepareChatDelete: NonNullable<SessionAdapter['prepareChatDelete']> = (id, roots) =>
    prepareCodexSessionDelete(this.sessions.get(id), roots, this.deps.requestTimeoutMs)

  closeSession: NonNullable<SessionAdapter['closeSession']> = (id, obs) => (
    this.releaseAtRestPrewarm(id),
    this.teardown.close(id, obs)
  )
  forceCloseSession: NonNullable<SessionAdapter['forceCloseSession']> = (id, obs) => (
    this.releaseAtRestPrewarm(id),
    this.teardown.forceClose(id, obs)
  )
  disposeSession: NonNullable<SessionAdapter['disposeSession']> = this.closeSession
  closeAll = (): Promise<void> => (this.prewarms.releaseAll(), this.teardown.closeAll())
  releaseAcquisition = (i: { sessionId: string }): Promise<boolean> =>
    this.closeSession(i.sessionId)
  acknowledgeSessionRelease = (id: string): void => this.releaseAtRestPrewarm(id)
  hasOwnedAcquisition = (sessionId: string): boolean =>
    this.acquisitions.get(sessionId) !== undefined || this.sessions.has(sessionId)

  private session = (id: string): CodexSession => requireLiveCodexSession(this.sessions, id)
}
