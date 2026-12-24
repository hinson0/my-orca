import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { migrateJournalDomainSchema } from '../native-chat/agent-session-journal/database/journal-domain-migrations'
import { ensureJournalOutcomeTables } from '../native-chat/agent-session-journal/outcomes/journal-outcome-format'
import {
  root,
  source,
  target,
  shared,
  setup,
  profile,
  seedSession,
  seedItem
} from './engine-fixture'

afterEach(() => rmSync(root, { recursive: true, force: true }))

it('merges session rows, tab positions and PR references idempotently and restores the search snapshot', () => {
  const migration = setup()
  const name = 'agent-session-domain.db'
  const upload = join('agent-session-attachments', 'aaaaaaaa-0000-0000-0000-000000000001')
  const incomingPath = join(target, upload, 'new')
  for (const [dir, id] of [
    [target, 'local'],
    [source, 'new']
  ]) {
    const session = new Database(join(dir, name))
    migrateJournalDomainSchema(session)
    seedSession(session, id)
    mkdirSync(join(dir, upload), { recursive: true })
    writeFileSync(join(dir, upload, id), id)
    writeFileSync(join(dir, upload, 'shared'), id)
    const insert =
      session.prepare(`INSERT INTO journal_items(session_id,epoch,item_id,ordinal,revision,sequence,sequence_index,owner_fence,payload_json)
      VALUES (?,'e',?,1,1,1,0,1,?)`)
    insert.run(id, id, JSON.stringify({ path: join(dir, upload, id) }))
    insert.run('local', 'shared', JSON.stringify({ text: id }))
    session.close()
    mkdirSync(join(dir, 'ai-vault'))
    writeFileSync(join(dir, 'ai-vault', 'index'), id)
  }
  for (let i = 0; i < 2; i++) {
    migration.queueMigration(['sessions'])
    migration.applyPending()
    expect(migration.readReceipt()?.success).toBe(true)
    const db = new Database(join(target, name))
    try {
      expect(
        db
          .prepare(
            'SELECT session_id,position FROM agent_session_tabs JOIN agent_session_records USING(session_id) ORDER BY position'
          )
          .all()
      ).toEqual([
        { session_id: 'local', position: 0 },
        { session_id: 'new', position: 1 }
      ])
      expect(
        db
          .prepare(
            'SELECT chat_id,pr_key FROM pr_event_deliveries JOIN pr_check_events ON event_id=id ORDER BY id'
          )
          .all()
      ).toEqual([
        { chat_id: 'local', pr_key: 'local' },
        { chat_id: 'new', pr_key: 'new' }
      ])
      expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
      expect(db.prepare('SELECT payload_json FROM journal_items ORDER BY item_id').all()).toEqual([
        { payload_json: JSON.stringify({ path: join(target, upload, 'local') }) },
        { payload_json: JSON.stringify({ path: incomingPath }) },
        { payload_json: '{"text":"local"}' }
      ])
      expect(readFileSync(incomingPath, 'utf8')).toBe('new')
      expect(readFileSync(join(target, upload, 'shared'), 'utf8')).toBe('local')
    } finally {
      db.close()
    }
    expect(existsSync(join(target, 'ai-vault'))).toBe(false)
    if (i === 0) {
      migration.queueRestore(migration.status().latestBackup!.id)
      migration.applyPending()
      expect(readFileSync(join(target, 'ai-vault', 'index'), 'utf8')).toBe('local')
      expect(existsSync(incomingPath)).toBe(false)
      expect(readFileSync(join(target, upload, 'local'), 'utf8')).toBe('local')
      const restored = new Database(join(target, name))
      expect(restored.prepare('SELECT session_id FROM agent_session_records').all()).toEqual([
        { session_id: 'local' }
      ])
      expect(restored.prepare('SELECT count(*) n FROM journal_items').get()?.n).toBe(2)
      restored.close()
      migration.queueMigration(['sessions'])
      migration.applyPending()
    }
  }
})

it('assigns distinct bot item numbers and preserves event references across repeated imports', () => {
  const migration = setup()
  const name = 'bot-items.sqlite'
  for (const [dir, uid] of [
    [target, 'mine'],
    [source, 'theirs']
  ]) {
    seedItem(dir, name, uid)
  }
  for (let i = 0; i < 2; i++) {
    migration.queueMigration(['bots'])
    migration.applyPending()
    expect(migration.readReceipt()?.success).toBe(true)
    const db = new Database(join(target, name))
    try {
      expect(
        db
          .prepare(
            'SELECT uid,number,id,action FROM items JOIN item_events ON last_event_id=id AND item_events.item_uid=uid JOIN item_links l ON l.item_uid=uid AND l.added_event=id ORDER BY number'
          )
          .all()
      ).toEqual([
        { uid: 'mine', number: 1, id: 1, action: 1 },
        { uid: 'theirs', number: 2, id: 2, action: 2 }
      ])
      expect(db.prepare('SELECT ask,at FROM item_waiting_asks').get()).toEqual({ ask: 2, at: 2 })
      expect(db.prepare('SELECT count(*) AS n FROM item_events').get()?.n).toBe(3)
      expect(db.prepare('SELECT uid,number FROM open_chat_items ORDER BY number').all()).toEqual([
        { uid: 'mine', number: 1 },
        { uid: 'theirs', number: 2 }
      ])
      expect(db.prepare('SELECT data FROM item_events WHERE id=3').get()?.data).toBe(
        '{"answers":"e2"}'
      )
      expect(db.prepare('SELECT data FROM bot_pr_watches').get()?.data).toBe(
        '{"ownerEventId":2,"scannedEventId":3}'
      )
    } finally {
      db.close()
    }
  }
})

it('keeps legacy outcome generations separate and stable across repeated imports', () => {
  const migration = setup()
  const name = 'agent-session-journal.db'
  for (const [dir, id] of [
    [target, 'mine'],
    [source, 'theirs']
  ]) {
    const db = new Database(join(dir, name))
    ensureJournalOutcomeTables(db)
    db.prepare("INSERT INTO journal_outcome_generations VALUES(1,?,'epoch')").run(id)
    db.prepare("INSERT INTO journal_outcome_epochs VALUES(?,'epoch',1,3,1,0)").run(id)
    db.prepare("INSERT INTO journal_outcomes VALUES(1,1,'field','key',3,'1',?,0)").run(
      JSON.stringify(id)
    )
    db.close()
  }
  for (let pass = 0; pass < 2; pass++) {
    migration.queueMigration(['sessions'])
    migration.applyPending()
    expect(migration.readReceipt()?.success).toBe(true)
    const db = new Database(join(target, name))
    try {
      expect(db.prepare('SELECT count(*) n FROM journal_outcome_generations').get()?.n).toBe(2)
      expect(
        db
          .prepare(`SELECT session_id, value_json FROM journal_outcome_generations
        JOIN journal_outcome_epochs USING(generation, session_id, epoch)
        JOIN journal_outcomes USING(generation) ORDER BY generation`)
          .all()
      ).toEqual([
        { session_id: 'mine', value_json: '"mine"' },
        { session_id: 'theirs', value_json: '"theirs"' }
      ])
    } finally {
      db.close()
    }
  }
})

it('reuses local workspace and group identities in bot, repo and session references', () => {
  const migration = setup()
  const name = 'agent-session-domain.db'
  const mine = { id: 'home', folderPath: join(target, 'bots', 'bot'), projectGroupId: 'g' }
  profile(target, {
    repos: [{ id: 'r', path: '/repo' }],
    folderWorkspaces: [mine],
    projectGroups: [{ id: 'g', parentPath: join(target, 'bots') }]
  })
  profile(source, {
    repos: [
      { id: 'old', path: '/repo/' },
      { id: 'new', path: '/new', projectGroupId: 'original' }
    ],
    projectGroups: [
      { id: 'original', parentPath: join(shared, 'bots') },
      { id: 'nested', parentGroupId: 'original' }
    ],
    folderWorkspaces: [
      { id: 'old-home', folderPath: join(shared, 'bots', 'bot'), projectGroupId: 'original' }
    ],
    bots: [{ id: 'b', folder: 'bot', folderWorkspaceId: 'old-home' }]
  })
  const db = new Database(join(source, name))
  migrateJournalDomainSchema(db)
  db.prepare('INSERT INTO agent_session_records VALUES(?,?)').run(
    's',
    JSON.stringify({
      executionLocation: { workspaceId: 'folder:old-home' },
      worktreeId: 'old::/repo',
      text: 'folder:old-home'
    })
  )
  db.exec("INSERT INTO journal_chat_state(session_id,workspace_id) VALUES('s','folder:old-home')")
  db.close()
  for (const sessionsOnly of [true, false]) {
    migration.queueMigration(
      sessionsOnly ? ['sessions'] : ['bots', 'workspacesAndSettings', 'sessions']
    )
    migration.applyPending()
    expect(migration.readReceipt()?.success).toBe(true)
    const copy = new Database(join(target, name))
    try {
      expect(copy.prepare('SELECT record_json FROM agent_session_records').get()?.record_json).toBe(
        JSON.stringify({
          executionLocation: { workspaceId: 'folder:home' },
          worktreeId: 'r::/repo',
          text: 'folder:old-home'
        })
      )
      expect(copy.prepare('SELECT workspace_id FROM journal_chat_state').get()?.workspace_id).toBe(
        'folder:home'
      )
    } finally {
      copy.close()
    }
    if (sessionsOnly) {
      migration.queueRestore(migration.status().latestBackup!.id)
      migration.applyPending()
      expect(existsSync(join(target, name))).toBe(false)
    }
  }
  expect(profile(target)).toMatchObject({
    bots: [{ id: 'b', folderWorkspaceId: 'home' }],
    folderWorkspaces: [mine],
    repos: [{ id: 'r' }, { id: 'new', projectGroupId: 'g' }],
    projectGroups: [{ id: 'g' }, { id: 'nested', parentGroupId: 'g' }]
  })
})

it('plans newer-agent homes together with regular bots and restores their mounts', () => {
  const migration = setup()
  const local = { bots: [{ id: 'mine', folder: 'bot' }] }
  const original = join(shared, 'bots', 'bot')
  mkdirSync(original, { recursive: true })
  writeFileSync(join(original, 'note'), 'incoming')
  profile(target, local)
  profile(source, {
    botsNewerAgents: [
      { id: 'mine', folder: 'other' },
      { id: 'new', folder: 'bot', folderWorkspaceId: 'new-home' }
    ],
    folderWorkspaces: [{ id: 'new-home', folderPath: original, projectGroupId: 'g' }],
    projectGroups: [{ id: 'g', parentPath: join(shared, 'bots') }]
  })
  migration.queueMigration(['bots'])
  migration.applyPending()
  const moved = join(target, 'bots', 'bot-2')
  expect(profile(target)).toMatchObject({
    ...local,
    botsNewerAgents: [{ id: 'new', folder: 'bot-2' }],
    folderWorkspaces: [{ id: 'new-home', folderPath: moved, projectGroupId: 'g' }],
    projectGroups: [{ id: 'g' }]
  })
  expect(readFileSync(join(moved, 'note'), 'utf8')).toBe('incoming')
  migration.queueRestore(migration.status().latestBackup!.id)
  migration.applyPending()
  expect(profile(target)).toEqual(local)
  expect(existsSync(moved)).toBe(false)
})

it.skipIf(process.platform === 'win32')(
  'rejects nested SQLite sidecars that link outside staging',
  () => {
    const migration = setup()
    for (const dir of [source, target]) {
      mkdirSync(join(dir, 'plugins-data'))
    }
    const db = new Database(join(source, 'plugins-data', 'state.db'))
    db.exec('CREATE TABLE notes(value TEXT)')
    db.close()
    const outside = join(root, 'outside')
    writeFileSync(outside, 'untouched')
    symlinkSync(outside, join(target, 'plugins-data', 'state.db-journal'))
    migration.queueMigration(['pluginsAndMcp'])
    migration.applyPending()
    expect(migration.readReceipt()).toMatchObject({
      success: false,
      problem: { reason: 'invalid' }
    })
    expect(readFileSync(outside, 'utf8')).toBe('untouched')
    expect(existsSync(join(target, 'plugins-data', 'state.db'))).toBe(false)
  }
)

it('aborts incompatible directory merges and reports corrupt or unsafe plugin locks', () => {
  const migration = setup()
  const plugins = join(source, 'plugins')
  const lock = join(plugins, 'plugins.lock.json')
  mkdirSync(plugins)
  writeFileSync(join(target, 'plugins'), 'local')
  function rejected(detail: string) {
    migration.queueMigration(['pluginsAndMcp'])
    migration.applyPending()
    expect(migration.status()).toMatchObject({
      latestBackup: null,
      receipt: { success: false, problem: { reason: 'invalid', detail } }
    })
  }
  rejected('plugins')
  expect(readFileSync(join(target, 'plugins'), 'utf8')).toBe('local')
  rmSync(join(target, 'plugins'))
  writeFileSync(lock, '{')
  rejected('plugins.lock.json')
  rmSync(lock)
  mkdirSync(lock)
  rejected('plugins.lock.json')
})

it('refuses to discard unrecognized local mount rows on bot-only restore', () => {
  const migration = setup()
  profile(source, { bots: [{ id: 'theirs', folder: 'bot' }] })
  migration.queueMigration(['bots'])
  migration.applyPending()
  const edited = { folderWorkspaces: [null], bots: [{ id: 'theirs', folder: 'bot' }] }
  profile(target, edited)
  migration.queueRestore(migration.status().latestBackup!.id)
  migration.applyPending()
  expect(migration.readReceipt()).toMatchObject({ success: false, problem: { reason: 'profile' } })
  expect(profile(target)).toEqual(edited)
})
