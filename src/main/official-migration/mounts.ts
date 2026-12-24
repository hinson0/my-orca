import { normalizeRuntimePathForComparison } from '../../shared/file-access/cross-platform-path'
import { join } from 'node:path'
import { isRecord } from '../persistence/profile-state/documents/profile-state-document-validation'
import type { ProfileMigration } from './profiles'
type State = Record<string, unknown>
function records(value: unknown): State[] {
  if (value === undefined) {
    return []
  }
  if (!Array.isArray(value) || !value.every(isRecord)) {
    throw new Error('Invalid workspace or group collection')
  }
  return value.slice()
}

const botLists = ['bots', 'botsNewerAgents']
export function botRecords(state: State) {
  return botLists.flatMap((key) => {
    const list = state[key]
    if (list !== undefined && !Array.isArray(list)) {
      throw new Error('Invalid bot collection')
    }
    return list?.filter(isRecord) ?? []
  })
}

export function isRemote(row: State) {
  const host = row.executionHostId ?? row.sourceHostId ?? row.hostId
  return Boolean(row.connectionId || (host && host !== 'local'))
}

export function location(row: State, path: unknown) {
  if (typeof path !== 'string') {
    return undefined
  }
  const connection = typeof row.connectionId === 'string' ? row.connectionId : undefined
  return JSON.stringify([
    row.executionHostId ?? (connection ? `ssh:${connection}` : 'local'),
    normalizeRuntimePathForComparison(path)
  ])
}

function botHomes(state: State, options: ProfileMigration) {
  const ids = new Set<unknown>()
  const paths = new Set<string>()
  for (const bot of botRecords(state)) {
    if (bot.folderWorkspaceId) {
      ids.add(bot.folderWorkspaceId)
    }
    if (typeof bot.folder === 'string') {
      paths.add(join(options.target, 'bots', options.botFolders.get(bot.folder) ?? bot.folder))
    }
  }
  return records(state.folderWorkspaces).filter(
    (w) =>
      !isRemote(w) &&
      (ids.has(w.id) ||
        (typeof w.folderPath === 'string' && paths.has(options.rewrite(w.folderPath))))
  )
}

export function mergeMounts(source: State, target: State, options: ProfileMigration) {
  const { botFolders, modules, restoreFiles, rewrite } = options
  const incoming = { ...source }
  const botsOnly = modules.includes('bots') && !modules.includes('workspacesAndSettings')
  if (restoreFiles) {
    if (botsOnly) {
      const homes = botHomes(target, options)
      const homeIds = new Set(homes.map((w) => w.id))
      const groups = new Set(homes.map((w) => w.projectGroupId))
      for (const key of ['folderWorkspaces', 'projectGroups']) {
        const ids = key === 'folderWorkspaces' ? homeIds : groups
        const before = records(source[key])
        const kept = records(target[key]).filter(
          (row) => !ids.has(row.id) || before.some((old) => old.id === row.id)
        )
        if (kept.length || source[key]) {
          target[key] = kept
        } else {
          delete target[key]
        }
      }
    }
    return incoming
  }
  const known = new Set(botRecords(target).map((bot) => bot.id))
  for (const key of botLists) {
    const list = source[key]
    if (!Array.isArray(list)) {
      continue
    }
    incoming[key] = list.flatMap((bot) => {
      if (!isRecord(bot) || typeof bot.id !== 'string') {
        return [bot]
      }
      if (known.has(bot.id)) {
        return []
      }
      known.add(bot.id)
      return [
        typeof bot.folder === 'string'
          ? { ...bot, folder: botFolders.get(bot.folder) ?? bot.folder }
          : bot
      ]
    })
  }
  records(target.folderWorkspaces)
  const mounts = records(source.folderWorkspaces)
  const homes = botHomes(source, options)
  const selected = botsOnly ? homes : mounts
  const groups = records(source.projectGroups).filter(
    (g) => !botsOnly || homes.some((w) => w.projectGroupId === g.id)
  )
  const aliases = new Map<string, string>()
  const groupKind = (g: State) => {
    if (isRemote(g)) {
      return undefined
    }
    if (g.createdFrom === 'thread-home' || String(g.id).startsWith('thread-home-')) {
      return 'thread-home'
    }
    if (
      location(g, g.parentPath) === location({}, join(options.target, 'bots')) ||
      (g.name === 'Bots' && !g.parentPath)
    ) {
      return 'bots'
    }
    return undefined
  }
  const available = records(target.projectGroups)
  const added = groups.filter((group) => {
    const relocated = {
      ...group,
      parentPath: typeof group.parentPath === 'string' ? rewrite(group.parentPath) : null
    }
    const kind = groupKind(relocated)
    const match = available.find((g) => g.id === group.id || (kind && kind === groupKind(g)))
    if (match) {
      if (typeof group.id !== 'string' || typeof match.id !== 'string') {
        throw new Error('Invalid project group ID')
      }
      aliases.set(group.id, match.id)
      return false
    }
    available.push(relocated)
    return true
  })
  function remapGroup(row: State) {
    const result = { ...row }
    for (const key of ['projectGroupId', 'parentGroupId']) {
      const id = row[key]
      if (typeof id === 'string') {
        result[key] = aliases.get(id) ?? id
      }
    }
    return result
  }
  if (!botsOnly && Array.isArray(source.repos)) {
    incoming.repos = source.repos.map((repo) => (isRecord(repo) ? remapGroup(repo) : repo))
  }
  if (added.length || (!botsOnly && source.projectGroups)) {
    incoming.projectGroups = added.map(remapGroup)
  } else {
    delete incoming.projectGroups
  }
  if (selected.length || (!botsOnly && source.folderWorkspaces)) {
    incoming.folderWorkspaces = selected.map(remapGroup)
  } else {
    delete incoming.folderWorkspaces
  }
  return incoming
}
