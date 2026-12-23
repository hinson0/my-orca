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
import { profileStateDatabaseFiles } from '../persistence/profile-state/database/profile-state-storage-classification'
import { indexFile, stageProfiles } from './profiles'
import { MigrationError, migrationProblem } from './protocol'
import { parseAgentSessionAttachmentStorePath } from '../native-chat/agent-session-attachments/agent-session-attachment-references'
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
const excluded =
  /^(?:Singleton.*|.*\.(?:sock|lock|tmp|enc|sealed)|daemon|daemon-host|provider-processes|Cache|Code Cache|GPUCache|Dawn.*|Graphite.*|Crashpad|logs|orca-secret-protection\.json|browser-passwords|browser-session-cookies|Cookies(?:-journal)?|Local State|bot-tool-credentials|antigravity-oauth-token.*|mcp_oauth_tokens\.json)$/i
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

function pathRelocation({ source, shared, target }: MigrationRoots) {
  const prefixes = [
    [join(shared, 'bots'), join(target, 'bots')],
    [join(shared, 'threads'), join(target, 'threads')],
    [source, target]
  ]
  function rewrite(value: string) {
    for (const [oldPath, newPath] of prefixes) {
      if (value === oldPath || value.startsWith(oldPath + sep)) {
        return newPath + value.slice(oldPath.length)
      }
    }
    return value
  }
  return {
    rewrite,
    sources: [source, shared].map((path) => JSON.stringify(path).slice(1, -1))
  }
}

function copyOfficial(
  from: string,
  to: string,
  relocation: ReturnType<typeof pathRelocation>,
  config: boolean,
  top = from
) {
  const { rewrite } = relocation
  const stat = lstatSync(from)
  const name = basename(from)
  if (basename(top) === 'agent-session-attachments' && !stat.isDirectory()) {
    if (stat.isFile() && parseAgentSessionAttachmentStorePath(top, from)) {
      copyFileSync(from, to)
    }
    return
  }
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
      copyOfficial(join(from, child), join(to, child), relocation, config, top)
    }
  } else if (stat.isFile()) {
    if (database.test(name)) {
      copySqliteFamily(from, to)
      verifyDatabase(
        to,
        from === top && name === 'agent-session-domain.db' ? relocation : undefined
      )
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
          changed ||= next !== value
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
        if (['bots', 'threads'].includes(basename(top))) {
          console.warn('[migration] Preserving non-JSON user file without path changes', name)
        } else {
          throw new MigrationError(
            { reason: 'invalid', detail: name },
            'Invalid migration configuration',
            { cause: error }
          )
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
  restoreFiles?: string[],
  addedProfiles: string[] = []
) {
  const { source, target, shared } = roots
  const restore = restoreFiles !== undefined
  const relocation = pathRelocation(roots)
  let staged
  try {
    staged = stageProfiles({
      source,
      target,
      stage,
      modules,
      rewrite: restore ? (value) => value : relocation.rewrite,
      restore,
      restoreFiles,
      addedProfiles
    })
  } catch (error) {
    throw new MigrationError(
      migrationProblem(error, 'profile'),
      error instanceof Error ? error.message : String(error),
      { cause: error }
    )
  }
  const { files: profiles, includeIndex } = staged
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
          name === 'skill-installs'
      )
    } else if (database.test(name)) {
      copySqliteFamily(from, to)
      verifyDatabase(to)
    } else {
      cpSync(from, to, { recursive: true, verbatimSymlinks: true })
    }
  }
  return { names: [...files], addedProfiles }
}
