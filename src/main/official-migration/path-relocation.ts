import { join, sep } from 'node:path'
import { lstatSync, readdirSync } from 'node:fs'
import type { MigrationRoots } from './engine'
import { botRecords } from './mounts'
import { workspaceAliases } from './workspace-aliases'
import type { ProfileMigration } from './profiles'
export function directoryExists(path: string): boolean {
  const entry = lstatSync(path, { throwIfNoEntry: false })
  if (entry && !entry.isDirectory()) {
    throw new Error(`Unsafe migration directory: ${path}`)
  }
  return !!entry
}

export function pathRelocation({ source, shared, target }: MigrationRoots) {
  const botFolders = new Map<string, string>()
  const skippedFolders = new Set<string>()
  const prefixes = [
    [join(shared, 'bots'), join(target, 'bots')],
    [join(shared, 'threads'), join(target, 'threads')],
    [source, target]
  ]
  function rewritePath(value: string) {
    const bots = join(shared, 'bots') + sep
    if (value.startsWith(bots)) {
      const folder = value.slice(bots.length).split(sep)[0]
      const mapped = botFolders.get(folder)
      if (mapped) {
        return join(target, 'bots', mapped) + value.slice(bots.length + folder.length)
      }
    }
    for (const [oldPath, newPath] of prefixes) {
      if (value === oldPath || value.startsWith(oldPath + sep)) {
        return newPath + value.slice(oldPath.length)
      }
    }
    return value
  }
  return {
    botFolders,
    skippedFolders,
    sessionAliases: workspaceAliases(),
    rewrite(value: string) {
      const separator = value.indexOf('::')
      if (separator > 0) {
        return value.slice(0, separator + 2) + rewritePath(value.slice(separator + 2))
      }
      return rewritePath(value)
    },
    sources: [source, shared].map((path) => JSON.stringify(path).slice(1, -1))
  }
}

export function planBotFolders(
  options: ProfileMigration,
  localBots: Iterable<Record<string, unknown>>,
  sources: Record<string, unknown>[]
) {
  const { target, shared, botFolders, skippedFolders } = options
  const existing = new Map<string, string>()
  const root = join(target, 'bots')
  const occupied = new Set(
    directoryExists(root) ? readdirSync(root).map((name) => name.toLowerCase()) : []
  )
  for (const bot of localBots) {
    if (typeof bot.id === 'string' && typeof bot.folder === 'string') {
      existing.set(bot.id, bot.folder)
      occupied.add(bot.folder)
    }
  }
  const incoming = sources.flatMap(botRecords)
  const sharedBots = join(shared, 'bots')
  const reserved = new Set(
    directoryExists(sharedBots) ? readdirSync(sharedBots).map((name) => name.toLowerCase()) : []
  )
  for (const { folder } of incoming) {
    if (typeof folder === 'string') {
      reserved.add(folder)
    }
  }
  const owners = new Map<string, string>()
  for (const { id, folder } of incoming) {
    if (typeof id !== 'string' || typeof folder !== 'string') {
      continue
    }
    if (owners.has(folder)) {
      if (owners.get(folder) !== id) {
        throw new Error('Conflicting bot folder owners')
      }
      continue
    }
    owners.set(folder, id)
    const local = existing.get(id)
    if (
      !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(folder) ||
      (local && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(local))
    ) {
      throw new Error('Invalid bot folder')
    }
    if (local) {
      botFolders.set(folder, local)
      skippedFolders.add(folder)
      continue
    }
    let next = folder
    if (occupied.has(next)) {
      let n = 2
      do {
        next = `${folder}-${n++}`
      } while (occupied.has(next) || reserved.has(next))
    }
    occupied.add(next)
    botFolders.set(folder, next)
  }
}
