import { isWindowsDeviceNamespacePath } from '#shared/file-access/unc-host'
import { parseWslUncPath } from '#shared/file-access/wsl-paths'
import { usesWindowsPaths } from '../windows-entry-name'

function toBackslashes(filePath: string): string {
  return filePath.replace(/\//g, '\\')
}

/** A Windows device-namespace path (`\\?\`, `\\.\`), which can name devices and shares alike. */
export function isDeviceNamespacePath(filePath: string, windows = usesWindowsPaths()): boolean {
  return windows && isWindowsDeviceNamespacePath(filePath)
}

/** WSL UNC paths stay on this machine and are excluded from network shares. */
export function isNetworkSharePath(filePath: string, windows = usesWindowsPaths()): boolean {
  if (!windows || isDeviceNamespacePath(filePath, windows)) {
    return false
  }
  const normalized = toBackslashes(filePath)
  return normalized.startsWith('\\\\') && parseWslUncPath(normalized) === null
}
