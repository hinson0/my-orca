import { isRevealOrEditorOpenBlocked } from '@/lib/files/os-open/local-path-open-guard'
import { basename } from '@/lib/path'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { isDriveRoot } from '../../../../../../shared/file-access/host-browse-paths'

export function getComposerWorkspaceDirectory(
  path: string | undefined,
  checkout: string | undefined,
  hostId: ExecutionHostId | undefined,
  desktopAvailable: boolean
) {
  if (!path?.trim()) {
    return { name: checkout, path: undefined, target: null }
  }
  return {
    name: isDriveRoot(path) ? path : basename(path) || path,
    path,
    target:
      desktopAvailable && hostId && !isRevealOrEditorOpenBlocked(hostId) ? { path, hostId } : null
  }
}
