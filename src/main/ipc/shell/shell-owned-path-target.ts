import { resolveWindowsDirectoryTarget } from './windows-directory-target'
import { usesWindowsPaths } from '../../filesystem/windows-entry-name'
type PathPurpose = 'item' | 'directory'
import { isAbsolute, normalize, posix, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseRoutableExecutionHostId } from '../../../shared/execution-host/execution-host'
import { statWithoutArchiveLock } from '../../filesystem/asar-transparent-fs'
import type { ShellOpenLocalPathFailureReason } from '../../../shared/shell/opening/shell-open-types'
import { resolveWindowsPathAccess } from '../../windows/windows-path-access-host'
import { wslMountedDrivePath } from '../../wsl/filesystem/wsl-mounted-drive-path'
import {
  isDeviceNamespacePath,
  isNetworkSharePath
} from '../../filesystem/access/automatic-load-path-text'
import { isPermittedShellNetworkPath, type ShellCorePort } from './shell-core-port'

export async function pathExists(pathValue: string): Promise<boolean> {
  try {
    await statWithoutArchiveLock(pathValue)
    return true
  } catch {
    return false
  }
}

export async function validateLocalPathTarget(
  pathValue: string,
  // Injectable path rules allow checking Windows-only WSL UNC paths.
  pathApi: { normalize: (path: string) => string; isAbsolute: (path: string) => boolean },
  core: Pick<ShellCorePort, 'permitNetworkPaths'>,
  purpose: PathPurpose = 'item'
): Promise<
  | { ok: true; path: string; isDirectory: boolean }
  | { ok: false; reason: 'not-absolute' | 'not-found' }
> {
  const normalizedPath = pathApi.normalize(pathValue)
  if (!pathApi.isAbsolute(normalizedPath)) {
    return { ok: false, reason: 'not-absolute' }
  }
  const permitted = (candidate: string) => isPermittedShellNetworkPath(candidate, core)
  const path =
    purpose === 'directory' && pathApi === win32
      ? await resolveWindowsDirectoryTarget(normalizedPath, permitted)
      : normalizedPath
  if (!path || !(await permitted(path))) {
    return { ok: false, reason: 'not-found' }
  }
  try {
    const stats = await statWithoutArchiveLock(path)
    return { ok: true, path, isDirectory: stats.isDirectory() }
  } catch {
    return { ok: false, reason: 'not-found' }
  }
}

// Route by path owner, never the focused server; missing ownership must fail.
export function isLocallyOwned(ownerHostId: unknown): boolean {
  return (
    typeof ownerHostId === 'string' && parseRoutableExecutionHostId(ownerHostId)?.kind === 'local'
  )
}

/**
 * Resolve local paths or WSL-owner paths; refuse other owners. A WSL file on a mounted Windows drive
 * gets its drive path, since Windows can deny it through the share; `sharePath` is then its share form.
 */
export async function resolveOwnedPathTarget(
  pathValue: string,
  ownerHostId: unknown,
  core: Pick<ShellCorePort, 'permitNetworkPaths'>,
  drivePathOf = wslMountedDrivePath,
  purpose: PathPurpose = 'item'
): Promise<
  | { ok: true; path: string; isDirectory: boolean; sharePath?: string }
  | { ok: false; reason: ShellOpenLocalPathFailureReason }
> {
  if (isLocallyOwned(ownerHostId)) {
    return validateLocalPathTarget(
      pathValue,
      usesWindowsPaths() ? win32 : { normalize, isAbsolute },
      core,
      purpose
    )
  }
  const access = await resolveWindowsPathAccess(ownerHostId)
  if (!access) {
    return { ok: false, reason: 'remote-runtime-unsupported' }
  }
  const sharePath = access.toWindows(pathValue)
  if (!sharePath) {
    return { ok: false, reason: 'not-absolute' }
  }
  const drivePath = await drivePathOf(posix.normalize(pathValue), access.wslDistro)
  const drive = drivePath ? await validateLocalPathTarget(drivePath, win32, core, purpose) : null
  return drive?.ok
    ? { ...drive, sharePath }
    : validateLocalPathTarget(sharePath, win32, core, purpose)
}

/** The path of a `file:` URI on this computer; null for other schemes and remote hosts. */
export function localFileUriPath(rawUri: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(rawUri)
  } catch {
    return null
  }
  if (parsed.protocol !== 'file:' || (parsed.hostname && parsed.hostname !== 'localhost')) {
    return null
  }
  try {
    const filePath = fileURLToPath(parsed)
    // Four-slash URIs like `file:////host/share` have an empty URL hostname yet resolve to a UNC share.
    if (isDeviceNamespacePath(filePath) || isNetworkSharePath(filePath)) {
      return null
    }
    return filePath
  } catch {
    return null
  }
}
