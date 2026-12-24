import { isRecord } from '../persistence/profile-state/documents/profile-state-document-validation'
import { isRemote, location } from './mounts'
import type { ProfileMigration } from './profiles'

type State = Record<string, unknown>
export type WorkspaceAliases = ReturnType<typeof workspaceAliases>

export function workspaceAliases() {
  const repos = new Map<string, string>()
  const folders = new Map<string, string>()
  const remoteRepos = new Set<string>()
  function register(
    kind: 'repos' | 'folderWorkspaces',
    id: string,
    destination: string,
    remote: boolean
  ) {
    const ids = kind === 'repos' ? repos : folders
    if (ids.has(id) && ids.get(id) !== destination) {
      throw new Error('Ambiguous migration workspace ID')
    }
    ids.set(id, destination)
    if (kind === 'repos' && remote) {
      remoteRepos.add(id)
    }
  }
  function rewrite(value: string, relocate: (path: string) => string, remote = false) {
    const prefix = value.startsWith('worktree:') ? 'worktree:' : ''
    const key = value.slice(prefix.length)
    if (key.startsWith('folder:')) {
      const id = key.slice('folder:'.length)
      return `${prefix}folder:${folders.get(id) ?? id}`
    }
    const separator = key.indexOf('::')
    if (separator > 0) {
      const repo = key.slice(0, separator)
      const path = key.slice(separator + 2)
      const destination = remote || remoteRepos.has(repo) ? path : relocate(path)
      return `${prefix}${repos.get(repo) ?? repo}::${destination}`
    }
    return remote ? value : relocate(value)
  }
  return { repos, folders, register, rewrite }
}

function identifiableRows(rows: unknown) {
  return Array.isArray(rows) ? rows.filter(isRecord) : []
}

export function planWorkspaceAliases(source: State, target: State, options: ProfileMigration) {
  const aliases = workspaceAliases()
  if (options.restoreFiles || options.mode !== 'merge') {
    return aliases
  }
  const sessions = options.modules.includes('sessions')
  const allWorkspaces = sessions || options.modules.includes('workspacesAndSettings')
  for (const kind of ['repos', 'folderWorkspaces'] as const) {
    const botHomes = kind === 'folderWorkspaces' && options.modules.includes('bots')
    if (!allWorkspaces && !botHomes) {
      continue
    }
    const field = kind === 'repos' ? 'path' : 'folderPath'
    const local = new Map<string, string>()
    for (const row of identifiableRows(target[kind])) {
      const key = location(row, row[field])
      if (key && typeof row.id === 'string') {
        local.set(key, row.id)
      }
    }
    for (const row of identifiableRows(source[kind])) {
      const path = row[field]
      if (typeof row.id !== 'string' || typeof path !== 'string') {
        continue
      }
      const remote = isRemote(row)
      const key = location(row, remote ? path : options.rewrite(path))
      if (!key) {
        continue
      }
      const destination = local.get(key) ?? row.id
      local.set(key, destination)
      aliases.register(kind, row.id, destination, remote)
      if (sessions) {
        options.sessionAliases.register(kind, row.id, destination, remote)
      }
    }
  }
  return aliases
}
