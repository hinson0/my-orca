import type { StructuredAgentSessionAdapter } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { runCodexBackgroundWorkProbes } from '../background-work/codex-background-terminals'
import { CODEX_SKILLS_CHANGED_METHOD } from '../catalog/codex-skill-list'
import type { CodexJournalTranslationAdmission } from '../journal/codex-structured-journal-contracts'
import * as cliFreshness from '../launch/codex-launched-cli-freshness'
import type { CodexComposerPredictions } from '../turns/codex-composer-predictions'
import * as requestEndWait from '../turns/codex-request-end-wait'
import * as messageOptions from '../turns/codex-structured-message-options'
import * as turnEnd from '../turns/codex-structured-turn-end-settlement'
import { dispatchCodexTurn } from '../turns/codex-structured-turn-start'
import type {
  CodexAcquisitionAttempt,
  CodexSession,
  CodexStructuredSessionAdapterDeps,
  CodexStructuredSessionEvent
} from './codex-structured-session-state'

/** Buffers pre-publication events and drops events from superseded children. */
export function deliverCodexAcquisitionEvent(
  sessions: ReadonlyMap<string, CodexSession>,
  acquisition: CodexAcquisitionAttempt['window'],
  sessionId: string,
  event: () => unknown,
  retainedBytes?: number
): void {
  if (acquisition.buffer(event, retainedBytes)) {
    return
  }
  if (sessions.get(sessionId)?.connection === acquisition.connection) {
    event()
  } else if (acquisition.isOverflowed) {
    // Overflow fails acquisition; close the child so callers can retry. A kept run rebuilt from
    // Codex goes on as it was instead, for the next open: closing it would stop its work.
    const relay = acquisition.connection?.relay
    void (relay?.rebuilt === true && relay.keep ? relay.keep() : acquisition.connection?.close())
  }
}

/** Journal first so observers never see an event ahead of its durable row. */
export function emitCodexSessionEvent(
  sessions: ReadonlyMap<string, CodexSession>,
  deps: CodexStructuredSessionAdapterDeps,
  predictions: CodexComposerPredictions,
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
    turnEnd.publishCodexTurnOpened(session, event, sessions)
    turnEnd.settleCodexSendsInEndedTurn(session, event)
    session.backgroundTasks.observe(event, session.prompts.takeAbandonedCommands())
    session.backgroundTasks.publishChildWork()
    runCodexBackgroundWorkProbes(sessions, event.sessionId, session, deps)
    predictions.observe(session, event)
  }
  requestEndWait.settleCodexRequestEndWaiters(session)
  deps.onEvent?.(event)
  return admission
}

export async function runCodexSessionDispatch(
  sessions: ReadonlyMap<string, CodexSession>,
  deps: CodexStructuredSessionAdapterDeps,
  session: CodexSession,
  input: Parameters<StructuredAgentSessionAdapter['dispatch']>[0]
): ReturnType<StructuredAgentSessionAdapter['dispatch']> {
  session.dispatchPending = true
  try {
    const outcome = await dispatchCodexTurn(
      session,
      await messageOptions.prepareCodexMessageDispatch(
        session,
        input,
        () => sessions.get(input.sessionId) === session
      ),
      deps.requestTimeoutMs
    )
    deps.onEvent?.({
      type: 'options-reported',
      sessionId: input.sessionId,
      fence: session.fence,
      acquisitionGeneration: session.acquisitionGeneration,
      reportedOptions: {
        model: '',
        reportedPermissionMode: session.reportedOptions.reportedPermissionMode
      }
    })
    return outcome
  } finally {
    session.dispatchPending = false
    requestEndWait.settleCodexRequestEndWaiters(session)
  }
}
