import { join } from 'node:path'
import { isRecord } from '../persistence/profile-state/documents/profile-state-document-validation'
import type { ProfileMigration } from './profiles'
type State = Record<string, unknown>
export function records(value: unknown): State[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

export function mergeMounts(source: State, target: State, options: ProfileMigration) {
  const { botFolders, modules, restore, rewrite } = options
  const incoming = { ...source }
  const botsOnly = modules.includes('bots') && !modules.includes('workspacesAndSettings')
  if (restore) {
    if (botsOnly) {
      const homeIds = new Set(records(target.bots).map((bot) => bot.folderWorkspaceId))
      const homes = records(target.folderWorkspaces).filter((w) => homeIds.has(w.id))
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
  const bots = records(source.bots)
  if (Array.isArray(source.bots)) {
    incoming.bots = source.bots.map((bot) =>
      isRecord(bot) && typeof bot.folder === 'string'
        ? { ...bot, folder: botFolders.get(bot.folder) ?? bot.folder }
        : bot
    )
  }
  const mounts = records(source.folderWorkspaces)
  const homes = mounts.filter((w) =>
    bots.some(
      (bot) =>
        bot.folderWorkspaceId === w.id ||
        (typeof bot.folder === 'string' &&
          typeof w.folderPath === 'string' &&
          rewrite(w.folderPath) ===
            join(options.target, 'bots', botFolders.get(bot.folder) ?? bot.folder))
    )
  )
  const selected = botsOnly ? homes : mounts
  const groups = records(source.projectGroups).filter(
    (g) => !botsOnly || homes.some((w) => w.projectGroupId === g.id)
  )
  const aliases = new Map<unknown, unknown>()
  const groupKind = (g: State) => {
    if (g.connectionId) {
      return undefined
    }
    if (g.createdFrom === 'thread-home' || String(g.id).startsWith('thread-home-')) {
      return 'thread-home'
    }
    if (g.parentPath === join(options.target, 'bots') || (g.name === 'Bots' && !g.parentPath)) {
      return 'bots'
    }
    return undefined
  }
  const available = records(target.projectGroups)
  const added = groups.filter((group) => {
    const kind = groupKind({
      ...group,
      parentPath: typeof group.parentPath === 'string' ? rewrite(group.parentPath) : null
    })
    const match = available.find((g) => g.id === group.id || (kind && kind === groupKind(g)))
    if (match) {
      aliases.set(group.id, match.id)
      return false
    }
    available.push(group)
    return true
  })
  if (added.length || (!botsOnly && source.projectGroups)) {
    incoming.projectGroups = added
  } else {
    delete incoming.projectGroups
  }
  if (selected.length || (!botsOnly && source.folderWorkspaces)) {
    incoming.folderWorkspaces = selected.map((w) =>
      aliases.has(w.projectGroupId) ? { ...w, projectGroupId: aliases.get(w.projectGroupId) } : w
    )
  } else {
    delete incoming.folderWorkspaces
  }
  return incoming
}
