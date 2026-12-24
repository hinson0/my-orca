import type { ShellOpenDirectoryResult } from '../../../shared/shell/opening/shell-open-types'
import { stat } from '../../filesystem/asar-transparent-fs'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'
import { openPathWithSystemDefault } from '../../system-default-open-path'
import { isBrowsableMacDirectory } from './linked-file-inspection'
import { resolveOwnedPathTarget } from './shell-owned-path-target'

export async function openDirectoryInFileManager(
  pathValue: string,
  ownerHostId: unknown,
  store?: RuntimeStore
): Promise<ShellOpenDirectoryResult> {
  const target = await resolveOwnedPathTarget(pathValue, ownerHostId, store)
  if (!target.ok) {
    return target
  }

  // Electron's patched stat can present an ASAR file as a directory.
  const stats = await stat(target.path).catch(() => null)
  if (!stats) {
    return { ok: false, reason: 'not-found' }
  }
  if (!stats.isDirectory()) {
    return { ok: false, reason: 'not-directory' }
  }
  // macOS launches application bundles even though they are directories.
  if (process.platform === 'darwin' && !(await isBrowsableMacDirectory(target.path))) {
    return { ok: false, reason: 'not-directory' }
  }

  try {
    const error = await openPathWithSystemDefault(target.path)
    return error === '' ? { ok: true } : { ok: false, reason: 'launch-failed' }
  } catch {
    return { ok: false, reason: 'launch-failed' }
  }
}
