import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import Database from '../sqlite/sync-database'
import { runJournalTransaction } from '../native-chat/agent-session-journal/database/journal-database'
import { ensureOpenChatItems } from '../bots/bot-items-open-chat-read'
import { ensureKeptWaitingAsks } from '../bots/bot-item-waiting-ask-keep'
import { ensurePRWatchTables } from '../github/pr-watch/pr-watch-tables'
import { MigrationError } from './protocol'

const metadata = new Set([
  'schema_meta',
  'active_file_links_meta',
  'agent_session_store_meta',
  'journal_maintenance',
  'journal_prompt_backfill'
])

function identifier(value: unknown) {
  if (typeof value !== 'string' || !/^\w+$/.test(value)) {
    throw new Error('Invalid SQLite identifier')
  }
  return `"${value}"`
}

function mergeTabs(db: Database.Database) {
  db.exec(`
    WITH pending AS (
      SELECT s.*, EXISTS (
        SELECT 1 FROM main.agent_session_tabs t WHERE t.position = s.position
      ) AS collision
      FROM incoming.agent_session_tabs s
      WHERE NOT EXISTS (SELECT 1 FROM main.agent_session_tabs t WHERE t.tab_id = s.tab_id)
    ), numbered AS (
      SELECT *, row_number() OVER (PARTITION BY collision ORDER BY position, tab_id) AS offset
      FROM pending
    )
    INSERT OR IGNORE INTO main.agent_session_tabs(tab_id, session_id, position)
    SELECT tab_id, session_id, CASE WHEN collision THEN
      max((SELECT max(position) FROM main.agent_session_tabs), (SELECT max(position) FROM pending)) + offset
      ELSE position END
    FROM numbered
  `)
}

const eventReferences = new Set([
  'id',
  'action',
  'last_event_id',
  'others_last_event_id',
  'question_event',
  'wait_event',
  'reassign_event',
  'added_event',
  'ask',
  'at',
  'desired_event'
])

function planItems(db: Database.Database) {
  db.exec(`
    CREATE TEMP TABLE imported_items(uid TEXT PRIMARY KEY, number INTEGER UNIQUE);
    WITH pending AS (
      SELECT uid, number, EXISTS (SELECT 1 FROM main.items t WHERE t.number = s.number) AS collision
      FROM incoming.items s
      WHERE NOT EXISTS (SELECT 1 FROM main.items t WHERE t.uid = s.uid)
    )
    INSERT INTO imported_items
    SELECT uid, CASE WHEN collision THEN
      max((SELECT max(number) FROM main.items), (SELECT max(number) FROM pending))
        + row_number() OVER (PARTITION BY collision ORDER BY number)
      ELSE number END
    FROM pending
  `)
  return Number(db.prepare('SELECT coalesce(max(id),0) AS last FROM main.item_events').get()?.last)
}

function groupSequence(expression: string) {
  return `coalesce((
    SELECT t.sequence FROM incoming.bot_group_messages o
    JOIN main.bot_group_messages t USING(id)
    WHERE o.sequence = ${expression}
  ), 0)`
}

function mergeTable(db: Database.Database, table: string, eventOffset?: number) {
  const name = identifier(table)
  if (!db.prepare(`SELECT 1 FROM incoming.${name} LIMIT 1`).get()) {
    return
  }
  const schema = db
    .prepare("SELECT sql FROM main.sqlite_schema WHERE type='table' AND name=?")
    .get(table)
  const columns = (store: string) =>
    db.prepare('SELECT name,pk FROM pragma_table_info(?,?)').all(table, store)
  const source = columns('incoming')
  const target = columns('main')
  if (!schema || source.some((col) => !target.some((dest) => dest.name === col.name))) {
    throw new MigrationError(
      { reason: 'invalid', detail: table },
      `Incompatible SQLite table: ${table}`
    )
  }
  if (table === 'agent_session_tabs') {
    mergeTabs(db)
    return
  }
  const auto = /\bAUTOINCREMENT\b/i.test(String(schema.sql))
  let itemKey: string | undefined
  if (eventOffset !== undefined) {
    if (table === 'items' || table === 'open_chat_items') {
      itemKey = 'uid'
    } else if (source.some((col) => col.name === 'item_uid')) {
      itemKey = 'item_uid'
    }
  }
  const join = itemKey ? ` JOIN imported_items i ON i.uid=s.${itemKey}` : ''
  const fields = source
    .filter((col) => table === 'item_events' || !auto || !col.pk)
    .map((col) => identifier(col.name))
  const values = fields.map((field) => {
    const column = field.slice(1, -1)
    if (itemKey) {
      if (column === 'number') {
        return 'i.number'
      }
      if (eventReferences.has(column)) {
        return `CASE WHEN s.${field}>0 THEN s.${field}+${eventOffset} ELSE s.${field} END`
      }
    }
    if (table.startsWith('bot_group_')) {
      if (
        column === 'after_sequence' ||
        (table === 'bot_group_reply_anchor_frontier' && column === 'sequence')
      ) {
        return groupSequence(`s.${field}`)
      }
      if (table === 'bot_group_sidebar' && column === 'latest') {
        const sequence = groupSequence("json_extract(s.latest, '$.sequence')")
        return `CASE WHEN json_type(s.latest, '$.sequence') = 'integer'
          THEN json_set(s.latest, '$.sequence', ${sequence})
          ELSE s.latest END`
      }
    }
    if (table === 'pr_event_deliveries' && column === 'event_id') {
      return `(SELECT t.id FROM incoming.pr_check_events o
        JOIN main.pr_check_events t USING(pr_key, head_sha, occurrence)
        WHERE o.id = s.event_id)`
    }
    return `s.${field}`
  })
  db.exec(`
    INSERT INTO main.${name} (${fields.join()})
    SELECT ${values.join()} FROM incoming.${name} s${join}
    WHERE true ON CONFLICT DO NOTHING
  `)
}

export function mergeDatabase(file: string, incoming: string) {
  const db = new Database(file, { fileMustExist: true })
  try {
    db.prepare('ATTACH DATABASE ? AS incoming').run(`${pathToFileURL(incoming).href}?mode=ro`)
    const isBotItems = basename(file) === 'bot-items.sqlite'
    const missing = (table: string) =>
      db
        .prepare(`
          SELECT 1 FROM incoming.sqlite_schema WHERE type = 'table' AND name = ?
          EXCEPT
          SELECT 1 FROM main.sqlite_schema WHERE type = 'table' AND name = ?
        `)
        .get(table, table)
    if (isBotItems) {
      if (missing('item_waiting_asks')) {
        ensureKeptWaitingAsks(db)
      }
      if (missing('open_chat_items')) {
        ensureOpenChatItems(db, true)
      }
    }
    if (basename(file) === 'agent-session-domain.db' && missing('pr_check_events')) {
      ensurePRWatchTables(db)
    }
    runJournalTransaction(db, () => {
      db.exec('PRAGMA defer_foreign_keys=ON')
      const tables = db
        .prepare(`
          SELECT name FROM incoming.sqlite_schema
          WHERE type = 'table' AND name NOT GLOB 'sqlite_*'
          ORDER BY name IN ('items', 'bot_group_messages') DESC, name = 'pr_event_deliveries'
        `)
        .all()
      const eventOffset =
        isBotItems && tables.some((row) => row.name === 'items') ? planItems(db) : undefined
      for (const row of tables) {
        const table = String(row.name)
        if (!metadata.has(table)) {
          mergeTable(db, table, eventOffset)
        }
      }
    })
  } finally {
    db.close()
  }
}
