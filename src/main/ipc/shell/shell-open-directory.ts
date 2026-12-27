import type { ShellOpenDirectoryResult } from '../../../shared/shell/opening/shell-open-types'
import { stat } from '../../filesystem/asar-transparent-fs'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'
import {
  LINUX_OPEN_PATH_UNCONFIRMED,
  openPathWithSystemDefault
} from '../../system-default-open-path'
import { resolveBrowsableMacDirectory } from './linked-file-inspection'
import { resolveOwnedPathTarget } from './shell-owned-path-target'

const exceptionReason = {
  resolve: 'not-found',
  package: 'not-directory',
  stat: 'not-found',
  launch: 'launch-failed'
} as const

type Stage = 'input' | keyof typeof exceptionReason
type Failure = Extract<ShellOpenDirectoryResult, { ok: false }>

function failure(stage: Stage, reason: Failure['reason'], error?: unknown): Failure {
  const code =
    error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^E[A-Z0-9_]{1,40}$/.test(error.code)
      ? error.code
      : undefined
  const unexpected =
    (error !== undefined && code !== 'ENOENT' && code !== 'ENOTDIR') || reason === 'launch-failed'
  const log = unexpected ? console.warn : console.info
  log('[shell:openDirectoryInFileManager]', { stage, reason, code })
  return { ok: false, reason }
}

export async function openDirectoryInFileManager(
  pathValue: unknown,
  ownerHostId: unknown,
  store?: RuntimeStore
): Promise<ShellOpenDirectoryResult> {
  if (typeof pathValue !== 'string') {
    return failure('input', 'not-absolute')
  }
  let stage: Stage = 'resolve'
  try {
    const target = await resolveOwnedPathTarget(
      pathValue,
      ownerHostId,
      store,
      undefined,
      'directory'
    )
    if (!target.ok) {
      return failure(stage, target.reason)
    }
    let path = target.path
    if (process.platform === 'darwin') {
      stage = 'package'
      const resolved = await resolveBrowsableMacDirectory(path)
      if (!resolved) {
        return failure(stage, 'not-directory')
      }
      path = resolved
    }

    // Electron's patched stat can present an ASAR file as a directory.
    stage = 'stat'
    if (!(await stat(path)).isDirectory()) {
      return failure(stage, 'not-directory')
    }

    stage = 'launch'
    const error = await openPathWithSystemDefault(path)
    if (error === '') {
      return { ok: true }
    }
    return failure(
      stage,
      process.platform === 'linux' && error === LINUX_OPEN_PATH_UNCONFIRMED
        ? 'launch-unconfirmed'
        : 'launch-failed'
    )
  } catch (error) {
    return failure(stage, exceptionReason[stage], error)
  }
}
