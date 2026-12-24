import { win32 } from 'node:path'
import { parseWslUncPath } from '../../../shared/file-access/wsl-paths'
import { lstat, readlink, realpath } from '../../filesystem/asar-transparent-fs'
import {
  readWslDistroDriveMountsAsync,
  wslUncPathIsWindowsDriveFolder
} from '../../wsl/filesystem/wsl-drive-unc-mounts'
import { wslUncDriveFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'

async function verifiedDrivePath(path: string): Promise<string> {
  const drive = wslUncDriveFsPath(path, 'win32')
  const wsl = drive && parseWslUncPath(path)
  if (!drive || !wsl) {
    return path
  }
  const mounts = await readWslDistroDriveMountsAsync(wsl.distro)
  return mounts && wslUncPathIsWindowsDriveFolder(path, wsl.distro, drive, mounts) ? drive : path
}

function hasExplicitRoot(path: string): boolean {
  const root = win32.parse(path).root
  return /^[a-z]:\\/i.test(root) || root.startsWith('\\\\')
}

// realpath and stat follow intermediate junctions, which can authenticate to SMB before returning.
export async function resolveWindowsDirectoryTarget(
  path: string,
  permitted: (candidate: string) => Promise<boolean>
): Promise<string | null> {
  let candidate = path
  for (let hop = 0; hop <= 32; hop++) {
    if (!hasExplicitRoot(candidate) || !(await permitted(candidate))) {
      return null
    }
    candidate = await verifiedDrivePath(candidate)
    const root = win32.parse(candidate).root
    const parts = candidate.slice(root.length).split('\\').filter(Boolean)
    let current = root
    let redirected = false
    for (const [index, part] of parts.entries()) {
      current = win32.join(current, part)
      if (!(await lstat(current)).isSymbolicLink()) {
        continue
      }
      const link = await readlink(current)
      if (!link || (win32.parse(link).root && !win32.isAbsolute(link))) {
        return null
      }
      const destination = win32.isAbsolute(link) ? link : win32.join(win32.dirname(current), link)
      candidate = win32.join(destination, ...parts.slice(index + 1))
      redirected = true
      break
    }
    if (!redirected) {
      const resolved = win32.normalize(await realpath(candidate))
      return hasExplicitRoot(resolved) && (await permitted(resolved)) ? resolved : null
    }
  }
  return null
}
