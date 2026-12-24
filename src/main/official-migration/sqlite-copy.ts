import { copyFileSync, lstatSync, mkdirSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { JOURNAL_DOMAIN_SCHEMA_VERSION } from '../native-chat/agent-session-journal/database/journal-domain-schema-version'
import Database from '../sqlite/sync-database'
import { MigrationError } from './protocol'
import { runJournalTransaction } from '../native-chat/agent-session-journal/database/journal-database'
import { profileStateDatabaseFiles } from '../persistence/profile-state/database/profile-state-storage-classification'

// SQLite may create shared memory or replay WAL even on read. Only open the copy.
export function copySqliteFamily(from: string, to: string, optional = false): boolean {
  const files = profileStateDatabaseFiles(from).filter((file) => {
    const stat = lstatSync(file, { throwIfNoEntry: false })
    if (stat && (!stat.isFile() || (file === from && !stat.size))) {
      throw new Error(`Invalid SQLite file: ${basename(file)}`)
    }
    return !!stat
  })
  if (!files.includes(from)) {
    if (!optional || files.length) {
      throw new Error(`Missing SQLite file: ${basename(from)}`)
    }
    return false
  }
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 })
  for (const file of files) {
    if (!file.endsWith('-shm')) {
      copyFileSync(file, to + file.slice(from.length))
    }
  }
  return true
}

const pathFields = new Set([
  'path',
  'launchDirectory',
  'cwd',
  'workspacePath',
  'folderPath',
  'worktreePath',
  'worktreeId',
  'snapshotPath',
  'documentPath'
])
const pathLists = new Set(['attachments', 'outputImagePaths', 'paths'])

function relocateJson(json: string, rewrite: (value: string) => string) {
  let changed = false
  function relocate(value: unknown) {
    if (typeof value !== 'string') {
      return value
    }
    const next = rewrite(value)
    changed ||= next !== value
    return next
  }
  const parsed = JSON.parse(json, (key, value) => {
    if (pathLists.has(key) && Array.isArray(value)) {
      return value.map(relocate)
    }
    return pathFields.has(key) ? relocate(value) : value
  })
  return changed ? JSON.stringify(parsed) : null
}

type PathRelocation = { rewrite: (value: string) => string; sources: string[] }

function relocateSessionPaths(db: Database.Database, { rewrite, sources }: PathRelocation) {
  const documents = [
    ['agent_session_records', 'record_json'],
    ['agent_session_operations', 'row_json'],
    ['journal_items', 'payload_json'],
    ['journal_submission_attempts', 'payload_json'],
    ['journal_submission_attempts', 'admission_body_json'],
    ['journal_queue_cards', 'payload_json'],
    ['journal_events', 'changes_json']
  ] as const
  runJournalTransaction(db, () => {
    for (const [table, column] of documents) {
      const columns = new Set(
        db
          .prepare('SELECT name FROM pragma_table_info(?)')
          .all(table)
          .map((row) => row.name)
      )
      if (!columns.has(column)) {
        continue
      }
      // Updating payload_json drops streaming tails. Never touch text-only rows or reuse stale wire forms.
      const reset =
        table === 'journal_items'
          ? [
              'wire_version',
              'wire_bytes',
              'wire_json',
              'wire_blob',
              'detail_json',
              'outline_source_json'
            ]
              .filter((name) => columns.has(name))
              .map((name) => `, ${name}=NULL`)
              .join('')
          : ''
      const preserveTail =
        table === 'journal_items' &&
        db
          .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='journal_text_tail'")
          .get()
          ? ' AND NOT EXISTS (SELECT 1 FROM journal_text_tail t WHERE t.session_id=journal_items.session_id AND t.epoch=journal_items.epoch AND t.item_id=journal_items.item_id)'
          : ''
      const read = db.prepare(`SELECT rowid, ${column} AS json FROM ${table}
        WHERE rowid > ? AND (instr(${column}, ?) OR instr(${column}, ?))${preserveTail}
        ORDER BY rowid LIMIT 1`)
      const update = db.prepare(`UPDATE ${table} SET ${column}=?${reset} WHERE rowid=?`)
      let after = Number.MIN_SAFE_INTEGER
      for (let row = read.get(after, ...sources); row; row = read.get(after, ...sources)) {
        after = Number(row.rowid)
        const json = relocateJson(String(row.json), rewrite)
        if (json !== null) {
          update.run(json, after)
        }
      }
    }
  })
}

export function verifyDatabase(file: string, relocation?: PathRelocation) {
  const db = new Database(file, { fileMustExist: true })
  try {
    if (
      basename(file) === 'agent-session-domain.db' &&
      Number(db.pragma('user_version', { simple: true })) > JOURNAL_DOMAIN_SCHEMA_VERSION
    ) {
      throw new MigrationError(
        { reason: 'schema', detail: 'agent-session-domain.db' },
        'Newer agent-session-domain.db schema. Run pnpm update:my-orca before migrating.'
      )
    }
    if (relocation) {
      relocateSessionPaths(db, relocation)
    }
    if (db.pragma('integrity_check', { simple: true }) !== 'ok') {
      throw new MigrationError(
        { reason: 'invalid', detail: basename(file) },
        `SQLite integrity check failed: ${basename(file)}`
      )
    }
    db.pragma('wal_checkpoint(TRUNCATE)')
  } finally {
    db.close()
  }
}
