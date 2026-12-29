import Database from '../sqlite/sync-database'
import { BotGroupDb } from '../runtime/orchestration/db/bot-groups/bot-group-store-db'
import { ensurePRWatchTables } from '../github/pr-watch/pr-watch-tables'
import { ensureOpenChatItems } from '../bots/items/bot-items-open-chat-read'
import { ensureKeptWaitingAsks } from '../bots/items/bot-item-waiting-ask-keep'
import { migrateBotItems } from '../bots/items/bot-items-schema'
import { openWritableProfileStateDatabase } from '../persistence/profile-state/database/profile-state-database'
import {
  readProfileStateParsedSnapshot,
  importProfileStateJson
} from '../persistence/profile-state/documents/profile-state-documents'

import { join } from 'node:path'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createMigration } from './engine'
export const root = mkdtempSync(join(tmpdir(), 'official-migration-'))
export const source = join(root, 'Orca')
export const target = join(root, 'MyOrca')
export const shared = join(root, '.orca')
export function setup(running = () => false) {
  for (const dir of [source, target, shared]) {
    mkdirSync(dir, { recursive: true })
  }
  return createMigration({ source, target, shared, running })
}

export function profile(dir: string, state?: unknown, id = 'local') {
  const { db } = openWritableProfileStateDatabase(join(dir, 'profiles', id, 'profile-state.db'), id)
  try {
    if (state) {
      importProfileStateJson(db, JSON.stringify(state))
    }
    return readProfileStateParsedSnapshot(db).state
  } finally {
    db.close()
  }
}

export function writeIndex(dir: string, ids: string[], activeProfileId: string) {
  const index = {
    schemaVersion: 1,
    activeProfileId,
    profiles: ids.map((id) => ({
      id,
      name: id,
      kind: 'local',
      createdAt: 1,
      updatedAt: 1,
      lastOpenedAt: 1,
      avatar: { kind: 'initials', initials: 'A', color: 'neutral' }
    }))
  }
  writeFileSync(join(dir, 'orca-profile-index.json'), JSON.stringify(index))
  return index
}

export function seedSession(db: Database.Database, id: string) {
  ensurePRWatchTables(db)
  db.prepare('INSERT INTO agent_session_records(session_id,record_json) VALUES (?,?)').run(id, '{}')
  db.prepare('INSERT INTO agent_session_tabs VALUES (?,?,0)').run(id, id)
  db.exec(`INSERT INTO pr_check_events VALUES(1,'${id}','sha',1,'passed',1,1,1);
      INSERT INTO pr_event_deliveries VALUES('${id}',1,'pending',NULL)`)
}

export function seedItem(dir: string, name: string, uid: string) {
  const db = new Database(join(dir, name))
  migrateBotItems(db)
  if (dir === source) {
    ensureOpenChatItems(db, true)
    ensureKeptWaitingAsks(db)
    db.exec("INSERT INTO item_waiting_asks VALUES('theirs',1,1,'rules')")
  }
  db.exec(`INSERT INTO items(uid,number,owner_bot_id,chat_id,source,title,status,version,last_event_id,last_activity_at,created_at,updated_at)
 VALUES('${uid}',1,'b','c','{}','test','planned',1,1,1,1,1);
 INSERT INTO item_events(item_uid,kind,actor,data,action,created_at) VALUES('${uid}','made','{}','{}',1,1);
 INSERT INTO item_links VALUES('${uid}','url','${uid}',1)`)
  if (dir === source) {
    db.exec(`INSERT INTO item_events(item_uid,kind,actor,data,action,created_at)
      VALUES('theirs','commented','{}','{"answers":"e1"}',2,2);
      INSERT INTO bot_pr_watches VALUES('b','repo#1','theirs',NULL,1,'{"ownerEventId":1,"scannedEventId":2}')`)
  }
  db.close()
}

export function seedGroup(dir: string, name: string, id: string) {
  const db = new Database(join(dir, name))
  new BotGroupDb(db).ensureBotGroupTables()
  db.exec(`INSERT INTO bot_group_messages VALUES(1,'${id}','g','{}');
 INSERT INTO bot_group_posted_replies(operation_id,message_id,group_id,thread_id,after_sequence,reply_order)
 VALUES('${id}','${id}','g','t',1,1)`)
  db.close()
}

export function removeMigrationMode(backupId: string) {
  for (const path of [
    join(target, 'migration-receipt.json'),
    join(target, 'migration-backups', backupId, 'manifest.json')
  ]) {
    const legacy = JSON.parse(readFileSync(path, 'utf8'))
    delete legacy.mode
    writeFileSync(path, JSON.stringify(legacy))
  }
}
