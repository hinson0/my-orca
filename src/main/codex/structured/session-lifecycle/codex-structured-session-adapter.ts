import { withInputOffer } from '../../../native-chat/agent-session-wire/delivery/structured-agent-session-input-admission'
import { CodexSharedServerLease } from '../../app-server/shared-servers/codex-shared-server-lease'
import { mapSettledWithConcurrency } from '#shared/concurrency/map-with-concurrency'
import type { AgentSessionCloseObserver } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-stop'
import * as codexGoneRun from '../threads/codex-gone-run-catch-up'
import { CodexAtRestPrewarmTracker } from './codex-at-rest-prewarm'
import {
  deliverCodexAcquisitionEvent,
  emitCodexSessionEvent,
  runCodexSessionDispatch
} from './codex-structured-event-emission'
import { createCodexMcpApps } from '../mcp-apps/codex-mcp-apps'
import { copyCodexConversation } from '../../codex-conversation-copy'
import { readCodexSessionAccountUsage } from './codex-session-account-usage'
import { manageCodexSessionMcp } from './codex-session-mcp'
import * as permission from '../turns/codex-structured-turn-permission'
import { projectCodexSessionOptions } from '../catalog/codex-structured-service-tier'
import type { AgentSessionBackgroundTaskState } from '#shared/agent-session/background-tasks/agent-session-background-task-wire'
import type { StructuredAgentSessionAdapter as SessionAdapter } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { CodexJournalTranslationAdmission } from '../journal/codex-structured-journal-contracts'
import { isCodexTurnOptionKey } from '../turns/codex-turn-option-keys'
import { isNativeLocalLocation as supportsCodexStructuredLocation } from '#shared/execution-host/execution-host'
import { CodexStructuredSessionTeardown } from './codex-structured-session-teardown'
import * as opt from '../catalog/codex-structured-session-options'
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
import { listCodexThreadBackgroundTerminals } from '../background-work/codex-background-terminals'
import * as backgroundStops from '../background-work/codex-background-task-stops'
import * as prompts from '../prompts/codex-structured-prompt-ownership'
import { renameCodexProviderSession } from './codex-provider-session-rename'
import { approveCodexAutoReviewDenial } from './codex-auto-review-approval'
import * as codexRewind from '../threads/codex-structured-rewind'
import { codexQueueBoundaryState } from '../turns/codex-goal-turn'
import { codexAcquireFailure } from '../../app-server/codex-startup-outcome'
import { codexSessionLaunchOutgrown } from '../launch/codex-background-compaction'
import { openCodexStart, recoverCodexRewindAtStart } from './codex-structured-start-verdict'
import { CodexComposerPredictions } from '../turns/codex-composer-predictions'
import { codexHoldsLiveProviderProcess } from './codex-live-provider-process'
import { prepareCodexSessionDelete } from './codex-structured-session-close'
import * as cliFreshness from '../launch/codex-launched-cli-freshness'
import {
  isCodexSessionAuthRetired,
  isCodexSessionAuthSwitched
} from '../launch/codex-auth-retirement'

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
      sessionFor: (sessionId) => this.sessions.get(sessionId),
      translate: (sessionId, session, method, params, observedAt, dispatchSequenceAtReceipt) =>
        ev.translateCodexNotification({
          sessionId,
          session,
          method,
          params,
          observedAt,
          dispatchSequenceAtReceipt,
          emit: (current, event) => this.emit(current, event)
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
    (sessionId) => this.acquisitions.get(sessionId) !== undefined
  )
  approveAutoReviewDenial = approveCodexAutoReviewDenial(this.sessions)
  readonly mcpApps = createCodexMcpApps(this.sessions)

  supportsLocation = supportsCodexStructuredLocation
  catchUpGoneRun = codexGoneRun.catchUpCodexGoneRun
  proveGoneRunUsageLimit = codexGoneRun.proveCodexGoneRunUsageLimit

  readCommands = (sessionId: string) => this.sessions.get(sessionId)?.skillReport?.read()
  commandsPending = (sessionId: string, includeRecovery?: boolean) =>
    this.sessions.get(sessionId)?.skillReport?.pending(includeRecovery)
  refreshCommands = async (sessionId: string) =>
    this.sessions.get(sessionId)?.skillReport?.refreshMenu()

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
      handleServerRequest: (sessionId, request) =>
        ev.deliverCodexServerRequest(
          sessionId,
          this.sessions.get(sessionId),
          request,
          (current, event) => this.emit(current, event)
        ),
      handleUnhandledFrame: (sessionId, kind, payload) =>
        ev.deliverCodexUnhandledFrame(
          sessionId,
          this.sessions.get(sessionId),
          kind,
          payload,
          (current, event) => this.emit(current, event)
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

  private deliver(
    acquisition: CodexAcquisitionAttempt['window'],
    sessionId: string,
    event: () => unknown,
    retainedBytes?: number
  ): void {
    deliverCodexAcquisitionEvent(this.sessions, acquisition, sessionId, event, retainedBytes)
  }

  private emit(
    session: CodexSession,
    event: CodexStructuredSessionEvent
  ): CodexJournalTranslationAdmission {
    return emitCodexSessionEvent(this.sessions, this.deps, this.predictions, session, event)
  }

  /** Test-only compatibility roster; host decisions use durable child records. */
  backgroundTaskState = (sessionId: string): AgentSessionBackgroundTaskState | null | undefined =>
    this.sessions.get(sessionId)?.backgroundTasks.state

  relayOpenWork = backgroundStops.codexRelayOpenWork(this.sessions)
  keptLaunchOutgrown: NonNullable<SessionAdapter['keptLaunchOutgrown']> = (
    sessionId,
    outdated,
    owes
  ) =>
    codexSessionLaunchOutgrown(
      this.sessions.get(sessionId),
      outdated,
      owes,
      this.deps.backgroundCompaction
    )
  heldSends = (sessionId: string) => this.sessions.get(sessionId)?.dispatchEchoes.heldSends()
  queueBoundaryState = (sessionId: string) => codexQueueBoundaryState(this.sessions.get(sessionId))
  holdsLiveProviderProcess = codexHoldsLiveProviderProcess(this.sessions, this.acquisitions)
  requiresCliUpgradeRestart = cliFreshness.codexCliUpgradeRestart(this.sessions)
  launchAuthRetired = (id: string) => isCodexSessionAuthRetired(this.sessions.get(id))
  launchAuthSwitched = (id: string) => isCodexSessionAuthSwitched(this.sessions.get(id))

  backgroundTaskStops: NonNullable<SessionAdapter['backgroundTaskStops']> = (sessionId) =>
    backgroundStops.codexBackgroundTaskStops(this.sessions.get(sessionId))
  stopBackgroundTasks: NonNullable<SessionAdapter['stopBackgroundTasks']> = (input) =>
    backgroundStops.stopCodexBackgroundTasks(this.sessions, input, this.deps.requestTimeoutMs)

  bindPromptItemId = (
    sessionId: string,
    journalItemId: string,
    promptKey: string,
    turnId?: string | null,
    threadId?: string
  ): void =>
    this.sessions
      .get(sessionId)
      ?.prompts.bindJournalItemId(
        journalItemId,
        threadId ?? this.session(sessionId).threadId,
        promptKey,
        turnId
      )

  dispatch = withInputOffer((input) =>
    runCodexSessionDispatch(this.sessions, this.deps, this.session(input.sessionId), input)
  )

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
    this.teardown.hasLegacyHistory(sessionId)
      ? { supported: false, reason: 'history-not-paginated' }
      : { supported: true }
  prepareRewind: NonNullable<SessionAdapter['prepareRewind']> = (input) =>
    codexRewind.prepareCodexRewind(this.session(input.sessionId), input, this.deps.requestTimeoutMs)
  rewind: NonNullable<SessionAdapter['rewind']> = (input) =>
    codexRewind.rewindCodexSession(this.session(input.sessionId), input, this.deps.requestTimeoutMs)
  recoverRewind: NonNullable<SessionAdapter['recoverRewind']> = (input) =>
    recoverCodexRewindAtStart(this.sessions, input, this.deps.requestTimeoutMs)
  startupEnding = (sessionId: string, generation: string) =>
    this.acquisitions.endings.get(sessionId, generation)
  retireStartup = (sessionId: string, generation: string) =>
    this.acquisitions.endings.retire(sessionId, generation)
  compact: NonNullable<SessionAdapter['compact']> = (input) =>
    prompts.compactCodexStructuredSession(this.sessions, input, this.deps.requestTimeoutMs)

  changeThreadGoal: NonNullable<SessionAdapter['changeThreadGoal']> = (input) => {
    const session = this.session(input.sessionId)
    return changeCodexThreadGoalWithSettings(
      session,
      input,
      this.deps.requestTimeoutMs,
      () => this.sessions.get(input.sessionId) === session
    )
  }

  answerPrompt: SessionAdapter['answerPrompt'] = (request) =>
    prompts.answerCodexStructuredPrompt({ request, sessions: this.sessions })

  async setOption(
    input: Parameters<SessionAdapter['setOption']>[0]
  ): Promise<Readonly<Record<string, string>>> {
    // Legacy fastMode maps to a service tier before dispatch.
    if (!isCodexTurnOptionKey(input.key) && input.key !== 'fastMode') {
      throw new Error(`codex app-server has no thread option named ${input.key}`)
    }
    return opt.applyCodexStructuredSessionOption(
      this.session(input.sessionId),
      input.key,
      input.value
    )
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

  closeSession: NonNullable<SessionAdapter['closeSession']> = (id, observeClose, options) => {
    this.releaseAtRestPrewarm(id)
    return options?.forMove && process.platform === 'win32'
      ? this.closeForMoveOnWindows(id, observeClose)
      : this.teardown.close(id, observeClose)
  }

  /** A command can outlive its terminal here, and a shared server then stops listing it. An interrupted
   *  turn may also have started one Codex never reported, so only a chat at rest leaves none behind. */
  private async closeForMoveOnWindows(id: string, observeClose?: AgentSessionCloseObserver) {
    const session = this.sessions.get(id)
    const lease = session?.connection
    if (!session || !(lease instanceof CodexSharedServerLease)) {
      return this.teardown.close(id, observeClose)
    }
    const threads = [...lease.threads].filter((thread) => lease.liveThreads.has(thread))
    const lists = await mapSettledWithConcurrency(threads, 8, (thread) =>
      listCodexThreadBackgroundTerminals(lease, thread, this.deps.requestTimeoutMs)
    )
    const work = session.backgroundTasks.relayOpenWork(!!session.activeTurnIds?.size)
    const quiet =
      threads.includes(session.threadId) &&
      !session.dispatchPending &&
      !work.turn.length &&
      !work.command.length &&
      lists.every((list) => list.status === 'fulfilled' && list.value?.length === 0)
    return this.teardown.close(id, (evidence) =>
      observeClose?.(quiet ? evidence : { ...evidence, workload: 'unverifiable' })
    )
  }
  forceCloseSession: NonNullable<SessionAdapter['forceCloseSession']> = (
    sessionId,
    observeClose
  ) => {
    this.releaseAtRestPrewarm(sessionId)
    return this.teardown.forceClose(sessionId, observeClose)
  }
  disposeSession: NonNullable<SessionAdapter['disposeSession']> = this.closeSession
  closeAll = (): Promise<void> => {
    this.prewarms.releaseAll()
    return this.teardown.closeAll()
  }
  releaseAcquisition = (input: { sessionId: string }): Promise<boolean> =>
    this.closeSession(input.sessionId)
  acknowledgeSessionRelease = (sessionId: string): void => {
    this.releaseAtRestPrewarm(sessionId)
    this.teardown.acknowledgeRelease(sessionId)
  }
  hasOwnedAcquisition = (sessionId: string): boolean =>
    this.acquisitions.get(sessionId) !== undefined || this.sessions.has(sessionId)

  private session = (sessionId: string): CodexSession =>
    requireLiveCodexSession(this.sessions, sessionId)
}
