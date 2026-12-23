import type { AiVaultListResult } from '../ai-vault/contracts/ai-vault-types'
import { withTimeout } from '../concurrency/promise-timeout-fallback'

export function sessionMentionRows({ sessions, issues, cancelled }: AiVaultListResult) {
  if (cancelled || issues.length) {
    console.warn('[session-mention] incomplete history scan', {
      cancelled: !!cancelled,
      issues: issues.length
    })
  }
  return cancelled ? [] : sessions
}

// Paths, titles and IPC error messages can contain private session data.
export function warnSessionMentionFailure(stage: string, error: unknown) {
  console.warn('[session-mention]', stage, error instanceof Error ? error.name : typeof error)
}

export async function sessionMentionLookup<T>(
  stage: string,
  timeoutMs: number,
  load: () => Promise<T>
): Promise<T | undefined> {
  const result = await withTimeout(
    Promise.resolve()
      .then(load)
      .then(
        (value) => ({ value }),
        (error: unknown) => ({ error })
      ),
    timeoutMs,
    null
  )
  if (!result) {
    console.warn('[session-mention]', stage, 'timed out')
  } else if ('error' in result) {
    warnSessionMentionFailure(stage, result.error)
  } else {
    return result.value
  }
  return undefined
}
