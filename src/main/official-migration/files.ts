import { errorMessage } from '#shared/errors/error-message'
import { cpSync, lstatSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { copyOfficial } from './copy-official'
import { pathRelocation } from './path-relocation'
import type { MigrationMode, MigrationModule } from '#shared/official-migration'
import { profileStateDatabaseFiles } from '../persistence/profile-state/database/profile-state-storage-classification'
import { indexFile, stageProfiles } from './profiles'
import { MigrationError, migrationProblem } from './protocol'
import { mergeDatabase } from './sqlite-merge'
import { copySqliteFamily, verifyDatabase } from './sqlite-copy'
import type { MigrationRoots } from './engine'

const rootsByModule: Record<MigrationModule, string[]> = {
  workspacesAndSettings: ['threads'],
  pluginsAndMcp: ['plugins', 'plugins-data', 'skill-installs', 'mcp-servers'],
  bots: [
    'bot-items.sqlite',
    'bot-work.sqlite',
    'bot-memory-history',
    'bot-linked-skills',
    'bot-look-around.json',
    'orchestration.db',
    'bots'
  ],
  sessions: [
    'agent-session-domain.db',
    'agent-session-journal.db',
    'agent-session-attachments',
    'agent-session-authority.key',
    'agy-sessions',
    'claude-agent-view',
    'codex-session-backfill',
    'codex-account-history',
    'codex-pane-accounts.json',
    'codex-hook-trust.json',
    'codex-project-trust-created.json',
    'codex-rollout-history-bases.json',
    'terminal-history',
    'chat-scratch',
    'ai-vault'
  ]
}
const recovery = /^agent-session-recovery[\w.-]*\.json$/
const database = /\.(?:db|sqlite|sqlite3)$/i
const profileFile =
  /^profiles[/\\][a-zA-Z0-9][a-zA-Z0-9_-]{0,127}[/\\]profile-state\.db(?:-wal|-shm|-journal|\.authority)?$/

function family(file: string) {
  return database.test(file) ? profileStateDatabaseFiles(file) : [file]
}

export function requiredFiles(modules: MigrationModule[], names: Set<string>) {
  const required = modules.flatMap((module) => rootsByModule[module].flatMap(family))
  for (const name of names) {
    if (profileFile.test(name)) {
      const path = join(dirname(name), 'profile-state.db')
      required.push(...family(path), `${path}.authority`)
    }
  }
  return required
}

export function allowedFile(file: string, modules: MigrationModule[]) {
  if (file === indexFile || (profileFile.test(file) && file.split(sep).length === 3)) {
    return modules.some((m) => m !== 'sessions')
  }
  return (
    (modules.includes('sessions') && recovery.test(file)) ||
    modules.some((m) => rootsByModule[m].flatMap(family).includes(file))
  )
}

export function stageFiles(
  roots: MigrationRoots,
  stage: string,
  modules: MigrationModule[],
  mode: MigrationMode,
  restoreFiles?: string[],
  addedProfiles: string[] = []
) {
  const { source, target, shared } = roots
  const restore = restoreFiles !== undefined
  const merge = !restore && mode === 'merge'
  const relocation = pathRelocation(roots)
  let staged
  try {
    staged = stageProfiles({
      source,
      target,
      stage,
      modules,
      mode,
      shared,
      botFolders: relocation.botFolders,
      skippedFolders: relocation.skippedFolders,
      rewrite: restore ? (value) => value : relocation.rewrite,
      sessionAliases: relocation.sessionAliases,
      restoreFiles,
      addedProfiles
    })
  } catch (error) {
    throw new MigrationError(migrationProblem(error, 'profile'), errorMessage(error), {
      cause: error
    })
  }
  const { files: profiles, includeIndex } = staged
  let foundSource = profiles.length > 0 || includeIndex
  const files = new Set(restoreFiles)
  if (includeIndex) {
    files.add(indexFile)
  }
  for (const file of profiles) {
    for (const name of family(file)) {
      files.add(name)
    }
    files.add(`${file}.authority`)
    writeFileSync(join(stage, `${file}.authority`), 'sqlite\n', { mode: 0o600 })
  }
  const names = modules.flatMap((module) => rootsByModule[module])
  if (modules.includes('sessions')) {
    names.push(
      ...readdirSync(source).filter((name) => recovery.test(name)),
      ...readdirSync(target).filter((name) => recovery.test(name))
    )
  } else if (
    !restore &&
    lstatSync(join(source, 'agent-session-domain.db'), { throwIfNoEntry: false })
  ) {
    // Check schema compatibility for every migration without publishing unselected sessions.
    const copy = join(stage, 'agent-session-domain.db')
    copySqliteFamily(join(source, 'agent-session-domain.db'), copy)
    verifyDatabase(copy)
  }
  for (const name of new Set(names)) {
    const home = !restore && (name === 'bots' || name === 'threads')
    const from = join(home ? shared : source, name)
    const to = join(stage, name)
    if (restoreFiles && !restoreFiles.includes(name)) {
      if (recovery.test(name) && existsSync(join(target, name))) {
        files.add(name)
      }
      continue
    }
    const stat = lstatSync(from, { throwIfNoEntry: false })
    for (const path of family(name)) {
      files.add(path)
    }
    const local = join(target, name)
    if (merge && name === 'ai-vault') {
      continue
    }
    foundSource ||= !!stat
    if (merge && database.test(name)) {
      const incoming = join(stage, 'input', name)
      if (stat) {
        copySqliteFamily(from, incoming)
        verifyDatabase(incoming, name.startsWith('agent-session-') ? relocation : undefined)
      }
      if (lstatSync(local, { throwIfNoEntry: false })) {
        copySqliteFamily(local, to)
        verifyDatabase(to)
        if (stat) {
          mergeDatabase(to, incoming)
          verifyDatabase(to)
        }
      } else if (stat) {
        copySqliteFamily(incoming, to)
      }
      continue
    }
    if (merge && lstatSync(local, { throwIfNoEntry: false })) {
      cpSync(local, to, { recursive: true, verbatimSymlinks: true })
    }
    if (!stat) {
      continue
    }
    if (
      database.test(name) ? !stat.isFile() || !stat.size : !stat.isDirectory() && !stat.isFile()
    ) {
      throw new MigrationError(
        { reason: 'invalid', detail: name },
        `Unsafe migration source: ${name}`
      )
    }
    if (!restore) {
      copyOfficial(
        from,
        to,
        relocation,
        home ||
          name === 'bot-look-around.json' ||
          name === 'mcp-servers' ||
          name === 'skill-installs',
        merge
      )
    } else if (database.test(name)) {
      copySqliteFamily(from, to)
      verifyDatabase(to)
    } else {
      cpSync(from, to, { recursive: true, verbatimSymlinks: true })
    }
  }
  return { names: [...files], addedProfiles, foundSource }
}
