import { sendRuntimePtyInputVerified } from '@/runtime/hosted-terminals/input/runtime-terminal-verified-input'
import { enqueueNativeChatPtySend } from './native-chat-pty-send-queue'
import {
  clearConfirmDurationMs,
  clearThenWrite,
  clearUnsubmittedAgentInput,
  type NativeChatSendOptions
} from './native-chat-input-clear'
import { afterNativeChatPasteLands, readNativeChatInputLine } from './native-chat-paste-landed'

/** `afterPasteOf`: hold this write (Enter) until the input line shows that pasted message. */
export type NativeChatObservedWrite = {
  data: string
  delayBeforeMs: number
  afterPasteOf?: string
}

export function sendNativeChatObservedWrites(
  ptyId: string,
  initial: readonly NativeChatObservedWrite[],
  options: NativeChatSendOptions & { stopOnUnconfirmed?: boolean; settleDelayMs?: number },
  prepare?: () => Promise<readonly NativeChatObservedWrite[]>
) {
  // Dismiss answer cards only after provider acknowledgment.
  const writeOptions = {
    owner: options.owner,
    requireWriteSettlement: options.onDeliverySettled ? (true as const) : undefined
  }
  // A cancelled paste is still recoverable until its Enter starts. Raw key sequences can submit immediately.
  const submitIndex = Math.max(
    0,
    initial.findIndex((write) => write.afterPasteOf !== undefined)
  )
  let started = false
  return enqueueNativeChatPtySend(
    ptyId,
    initial.reduce((total, write) => total + write.delayBeforeMs, 0) +
      clearConfirmDurationMs(options) +
      (options.settleDelayMs ?? 0),
    ({ isCancelled, delay, markSubmitted, markWriteStarted }) => {
      let writes = initial
      let reportedUnconfirmed = false
      let acknowledged = true
      let lineWasEmpty = false
      const whenReady = (write: NativeChatObservedWrite, send: () => void): void =>
        write.afterPasteOf !== undefined
          ? afterNativeChatPasteLands({
              readInputLine: options.readInputLine,
              lineWasEmpty,
              text: write.afterPasteOf,
              delay,
              submit: send
            })
          : send()
      const writeAt = (index: number): void => {
        if (isCancelled()) {
          return
        }
        const write = writes[index]
        if (!write) {
          const finish = (): void => {
            options.onDeliverySettled?.(acknowledged)
            markSubmitted(acknowledged ? 'submitted' : 'uncertain')
          }
          if (options.settleDelayMs) {
            delay(options.settleDelayMs, finish)
          } else {
            finish()
          }
          return
        }
        const send = (): void => {
          if (isCancelled()) {
            return
          }
          if (index === submitIndex) {
            markWriteStarted()
          }
          void sendRuntimePtyInputVerified(ptyId, write.data, 'driving', {
            ...writeOptions,
            isCancelled,
            onAdmitted: write.afterPasteOf !== undefined ? options.onSubmit : undefined
          })
            .then((accepted) => {
              if (isCancelled()) {
                return
              }
              if (!accepted) {
                options.onWriteRejected?.()
                options.onDeliverySettled?.(false)
                markSubmitted(index === 0 ? 'not-submitted' : 'uncertain')
                return
              }
              writeAt(index + 1)
            })
            // Lost acknowledgments must not replay bytes; submit the possibly delivered body as on the unobserved path.
            .catch(() => {
              if (isCancelled()) {
                return
              }
              acknowledged = false
              if (!reportedUnconfirmed) {
                reportedUnconfirmed = true
                options.onWriteUnconfirmed?.()
              }
              if (options.stopOnUnconfirmed) {
                options.onDeliverySettled?.(false)
                markSubmitted('uncertain')
                return
              }
              writeAt(index + 1)
            })
        }
        if (write.delayBeforeMs > 0) {
          delay(write.delayBeforeMs, () => whenReady(write, send))
        } else {
          whenReady(write, send)
        }
      }
      const begin = (prepared: readonly NativeChatObservedWrite[]) => {
        if (isCancelled()) {
          return
        }
        started = true
        writes = prepared
        clearThenWrite(
          ptyId,
          options,
          delay,
          () => {
            lineWasEmpty = readNativeChatInputLine(options.readInputLine) === ''
            writeAt(0)
          },
          () => markSubmitted('not-submitted'),
          isCancelled
        )
      }
      if (prepare) {
        void prepare().then(begin, () => {
          if (!isCancelled()) {
            options.onWriteRejected?.()
            markSubmitted('not-submitted')
          }
        })
      } else {
        begin(initial)
      }
    },
    {
      onCancelUnsubmitted: () => {
        if (started) {
          clearUnsubmittedAgentInput(ptyId, options)
        }
      }
    }
  )
}
