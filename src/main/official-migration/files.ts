import {
  symlinkSync,
  readlinkSync,
  realpathSync,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, resolve, join, sep } from 'node:path'
import type { MigrationModule } from '../../shared/official-migration'
import { JOURNAL_DOMAIN_SCHEMA_VERSION } from '../native-chat/agent-session-journal/database/journal-domain-migrations'
import { profileStateDatabaseFiles } from '../persistence/profile-state/database/profile-state-storage-classification'
import Database from '../sqlite/sync-database'
import { stageProfiles } from './profiles'
import type { MigrationRoots } from './engine'

const indexFile = 'orca-profile-index.json'
const rootsByModule: Record<MigrationModule, string[]> = {
  workspacesAndSettings: [indexFile, 'threads'],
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
const excluded =
  /^(?:Singleton.*|.*\.(?:sock|lock|tmp|enc|sealed)|daemon|daemon-host|provider-processes|Cache|Code Cache|GPUCache|Dawn.*|Graphite.*|Crashpad|logs|orca-secret-protection\.json|browser-passwords|browser-session-cookies|Cookies(?:-journal)?|Local State|bot-tool-credentials|antigravity-oauth-token.*|mcp_oauth_tokens\.json)$/i
const profileFile =
  /^profiles[/\\][a-zA-Z0-9][a-zA-Z0-9_-]{0,127}[/\\]profile-state\.db(?:-wal|-shm|-journal|\.authority)?$/

function family(file: string) {
  return database.test(file) ? profileStateDatabaseFiles(file) : [file]
}

export function allowedFile(file: string, modules: MigrationModule[]) {
  if (profileFile.test(file) && file.split(sep).length === 3) {
    return modules.some((m) => m !== 'sessions')
  }
  return (
    (modules.includes('sessions') && recovery.test(file)) ||
    modules.some((m) => rootsByModule[m].flatMap(family).includes(file))
  )
}

function rewriter({ source, shared, target }: MigrationRoots) {
  const prefixes = [
    [join(shared, 'bots'), join(target, 'bots')],
    [join(shared, 'threads'), join(target, 'threads')],
    [source, target]
  ]
  return (value: string) => {
    for (const [oldPath, newPath] of prefixes) {
      if (value === oldPath || value.startsWith(oldPath + sep)) {
        return newPath + value.slice(oldPath.length)
      }
    }
    return value
  }
}

function verifyDatabase(file: string) {
  const db = new Database(file, { fileMustExist: true })
  try {
    if (
      basename(file) === 'agent-session-domain.db' &&
      Number(db.pragma('user_version', { simple: true })) > JOURNAL_DOMAIN_SCHEMA_VERSION
    ) {
      throw new Error(
        'Newer agent-session-domain.db schema. Run pnpm update:my-orca before migrating.'
      )
    }
    if (db.pragma('integrity_check', { simple: true }) !== 'ok') {
      throw new Error(`SQLite integrity check failed: ${basename(file)}`)
    }
    db.pragma('wal_checkpoint(TRUNCATE)')
  } finally {
    db.close()
  }
}

function copyOfficial(
  from: string,
  to: string,
  rewrite: (value: string) => string,
  config: boolean,
  top = from
) {
  const stat = lstatSync(from)
  const name = basename(from)
  if (excluded.test(name) || /\.(db|sqlite|sqlite3)-(wal|shm|journal)$/i.test(name)) {
    return
  }
  if (stat.isSymbolicLink()) {
    const link = resolve(dirname(from), readlinkSync(from))
    if (link.startsWith(top + sep)) {
      symlinkSync(rewrite(link), to, process.platform === 'win32' ? 'junction' : undefined)
    } else if (basename(top) === 'bot-linked-skills' && existsSync(link)) {
      const external = realpathSync(link)
      if (external === rewrite(external) && !external.split(sep).includes('.orca')) {
        symlinkSync(external, to, process.platform === 'win32' ? 'junction' : 'dir')
      }
    }
  } else if (stat.isDirectory()) {
    mkdirSync(to, { mode: 0o700 })
    for (const child of readdirSync(from)) {
      copyOfficial(join(from, child), join(to, child), rewrite, config, top)
    }
  } else if (stat.isFile()) {
    if (database.test(name) && basename(top) !== 'agent-session-attachments') {
      // Even a read-only SQLite open can create a shared-memory file beside the source.
      for (const file of family(from)) {
        if (file.endsWith('-shm') || !existsSync(file)) {
          continue
        }
        if (!lstatSync(file).isFile()) {
          throw new Error(`Invalid SQLite file: ${basename(file)}`)
        }
        copyFileSync(file, to + file.slice(from.length))
      }
      verifyDatabase(to)
      return
    }
    if (config && name.endsWith('.json')) {
      const text = readFileSync(from, 'utf8')
      let changed = false
      try {
        const parsed = JSON.parse(text, (_, value) => {
          if (typeof value !== 'string') {
            return value
          }
          const next = rewrite(value)
          if (next !== value) {
            changed = true
          }
          return next
        })
        if (changed) {
          writeFileSync(to, JSON.stringify(parsed), { mode: 0o600 })
          return
        }
      } catch (error) {
        if (!(error instanceof SyntaxError)) {
          throw error
        }
      }
    }
    copyFileSync(from, to)
  }
}

export function stageFiles(
  roots: MigrationRoots,
  stage: string,
  modules: MigrationModule[],
  restoreFiles?: string[]
) {
  const { source, target, shared } = roots
  const restore = restoreFiles !== undefined
  const rewrite = restore ? (value: string) => value : rewriter(roots)
  const profiles = stageProfiles({ source, target, stage, modules, rewrite, restore, restoreFiles })
  const files = new Set(restoreFiles)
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
  } else if (!restore && existsSync(join(source, 'agent-session-domain.db'))) {
    copyOfficial(
      join(source, 'agent-session-domain.db'),
      join(stage, 'agent-session-domain.db'),
      rewrite,
      false
    )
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
    if (!restore && !stat && name === indexFile) {
      continue
    }
    for (const path of family(name)) {
      files.add(path)
    }
    if (!stat) {
      continue
    }
    if (
      database.test(name) ? !stat.isFile() || !stat.size : !stat.isDirectory() && !stat.isFile()
    ) {
      throw new Error(`Unsafe migration source: ${name}`)
    }
    if (restore) {
      cpSync(from, to, { recursive: true, verbatimSymlinks: true })
      if (database.test(name)) {
        for (const file of family(name).slice(1)) {
          if (!file.endsWith('-shm') && existsSync(file)) {
            copyFileSync(file, to + file.slice(from.length))
          }
        }
        verifyDatabase(to)
      }
    } else {
      copyOfficial(
        from,
        to,
        rewrite,
        home ||
          name === 'bot-look-around.json' ||
          name === 'mcp-servers' ||
          name === 'skill-installs'
      )
    }
  }
  return [...files]
}
