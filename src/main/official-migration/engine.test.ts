import {
  readdirSync,
  renameSync,
  existsSync,
  symlinkSync,
  readlinkSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync
} from 'node:fs'
import Database from '../sqlite/sync-database'
import { join } from 'node:path'
import { expect, it, afterEach } from 'vitest'
import {
  root,
  source,
  target,
  shared,
  setup,
  profile,
  writeIndex,
  seedGroup,
  seedItem,
  removeMigrationMode,
  seedSession
} from './engine-fixture'
import { migrateJournalDomainSchema } from '../native-chat/agent-session-journal/database/journal-domain-migrations'
import { hasOfficialOrcaLock } from './official-orca-running'
import { OfficialOrcaRunningError } from './engine'

afterEach(() => rmSync(root, { recursive: true, force: true }))

it('blocks a running source at both queue time and startup', () => {
  let running = true
  const migration = setup(() => running)
  writeFileSync(join(target, 'bot-look-around.json'), 'old')
  expect(() => migration.queueMigration(['bots'])).toThrow(OfficialOrcaRunningError)
  running = false
  migration.queueMigration(['bots'])
  running = true
  migration.applyPending()
  expect(migration.status().receipt).toMatchObject({
    success: false,
    error: expect.stringContaining('Orca')
  })
  expect(readFileSync(join(target, 'bot-look-around.json'), 'utf8')).toBe('old')
  expect(migration.status().latestBackup).toBeNull()
})

it('moves bot state and roots in isolation, preserving source and unrelated preferences', () => {
  const migration = setup()
  const bot = join(shared, 'bots', 'a')
  mkdirSync(bot, { recursive: true })
  if (process.platform !== 'win32') {
    symlinkSync(join(bot, 'skills'), join(bot, 'linked'))
  }
  writeFileSync(join(bot, 'SOUL.md'), 'soul')
  writeFileSync(join(bot, 'config.json'), JSON.stringify({ root: bot }))
  writeFileSync(join(shared, 'keybindings.json'), 'shared')
  profile(source, {
    bots: [{ path: bot }],
    settings: { botsEnabled: true, theme: 'dark' },
    ui: { botSidebarView: 'list' },
    botsPermissionDefaultMigrated: true
  })
  profile(target, {
    settings: { botsEnabled: false, theme: 'light', disabledPlugins: ['a'] },
    ui: { other: 1 },
    repos: [1]
  })
  const path = join(source, 'profiles', 'local', 'profile-state.db')
  const before = readFileSync(path)
  migration.queueMigration(['bots'], 'overwrite')
  migration.applyPending()
  expect(migration.status().receipt?.success).toBe(true)
  const moved = join(target, 'bots', 'a')
  expect(profile(target)).toEqual({
    bots: [{ path: moved }],
    settings: { botsEnabled: true, theme: 'light', disabledPlugins: ['a'] },
    ui: { other: 1, botSidebarView: 'list' },
    repos: [1],
    botsPermissionDefaultMigrated: true
  })
  if (process.platform !== 'win32') {
    expect(readlinkSync(join(moved, 'linked'))).toBe(join(moved, 'skills'))
  }
  expect(readFileSync(join(moved, 'SOUL.md'), 'utf8')).toBe('soul')
  expect(JSON.parse(readFileSync(join(moved, 'config.json'), 'utf8'))).toEqual({ root: moved })
  expect(readFileSync(join(shared, 'keybindings.json'), 'utf8')).toBe('shared')
  const after = readFileSync(path)
  expect(after.length).toBe(before.length)
  expect(after.equals(before)).toBe(true)
})

it('rolls back every file and database after a destination write conflict', () => {
  const file = join(target, 'plugins-data', 'theme.json')
  const migration = setup(() => {
    if (!existsSync(join(target, 'plugins-data'))) {
      writeFileSync(join(target, 'plugins-data'), 'conflicting regular file')
    }
    return false
  })
  for (const [dir, value] of [
    [source, 'new'],
    [target, 'old']
  ]) {
    mkdirSync(join(dir, 'plugins-data'))
    writeFileSync(join(dir, 'plugins-data', 'theme.json'), value)
    profile(dir, { settings: { pluginIconTheme: value } })
  }
  const db = join(target, 'profiles', 'local', 'profile-state.db')
  const before = readFileSync(db)
  migration.queueMigration(['pluginsAndMcp'])
  migration.applyPending()
  expect(migration.status().receipt).toMatchObject({ success: false })
  expect(readFileSync(file, 'utf8')).toBe('old')
  expect(readFileSync(db).equals(before)).toBe(true)
})

it('restores only migrated settings and files even after unrelated edits and source removal', () => {
  const migration = setup()
  const plugin = join(source, 'plugins-data', 'theme')
  mkdirSync(plugin, { recursive: true })
  for (const name of [
    'state.json',
    'secrets.json.enc',
    'account-session.json.enc',
    'SingletonLock',
    'Cache',
    'orcad.lock',
    'Local State',
    'browser-passwords',
    'daemon',
    'bridge.sock'
  ]) {
    writeFileSync(join(plugin, name), 'data')
  }
  profile(source, {
    settings: { theme: 'dark', disabledPlugins: ['x'], pluginConsents: { x: 'v1' } }
  })
  profile(target, { settings: { theme: 'light', disabledPlugins: ['y'] } })
  migration.queueMigration(['pluginsAndMcp'], 'overwrite')
  migration.applyPending()
  removeMigrationMode(migration.status().latestBackup!.id)
  const { receipt, latestBackup } = migration.status()
  expect(latestBackup?.mode).toBe('overwrite')
  expect(receipt?.mode).toBe('overwrite')
  expect(receipt?.success).toBe(true)
  expect(receipt?.signInHints).toContain('cloud')
  expect(latestBackup?.modules).toEqual(['pluginsAndMcp'])
  expect(readdirSync(join(target, 'plugins-data', 'theme'))).toEqual(['state.json'])
  expect(profile(target)).toEqual({
    settings: { theme: 'light', disabledPlugins: ['x'], pluginConsents: { x: 'v1' } }
  })
  profile(target, { settings: { theme: 'system', disabledPlugins: ['x'] } })
  rmSync(source, { recursive: true })
  migration.queueRestore(migration.status().latestBackup!.id)
  migration.applyPending()
  expect(migration.status().receipt).toMatchObject({ action: 'restore', success: true })
  expect(profile(target)).toEqual({ settings: { theme: 'system', disabledPlugins: ['y'] } })
  expect(existsSync(join(target, 'plugins-data'))).toBe(false)
})

it('rejects a future SQLite schema before replacement without writing to official databases', () => {
  const migration = setup()
  const file = join(source, 'agent-session-domain.db')
  const db = new Database(file)
  db.pragma('user_version=99')
  db.close()
  writeFileSync(join(target, 'agent-session-domain.db'), 'previous')
  const before = readFileSync(file)
  migration.queueMigration(['sessions'])
  migration.applyPending()
  expect(migration.status().receipt).toMatchObject({
    success: false,
    problem: { reason: 'schema', detail: 'agent-session-domain.db' },
    error: expect.stringContaining('pnpm update:my-orca')
  })
  expect(readFileSync(join(target, 'agent-session-domain.db'), 'utf8')).toBe('previous')
  expect(readFileSync(file).equals(before)).toBe(true)
  expect(migration.status().latestBackup).toBeNull()
})

it('copies committed WAL without connecting to the official files or inheriting target sidecars', () => {
  const migration = setup()
  const name = 'agent-session-domain.db'
  const live = join(root, 'live.db')
  const db = new Database(live)
  try {
    db.pragma('journal_mode=WAL')
    db.exec('PRAGMA user_version=2; CREATE TABLE messages(text); INSERT INTO messages VALUES (42)')
    for (const suffix of ['', '-wal']) {
      writeFileSync(join(source, name + suffix), readFileSync(live + suffix))
    }
  } finally {
    db.close()
  }
  const wal = readFileSync(join(source, `${name}-wal`))
  writeFileSync(join(target, `${name}-shm`), 'stale')
  writeFileSync(join(target, `${name}-wal`), 'stale')
  migration.queueMigration(['sessions'])
  migration.applyPending()
  expect(migration.status().receipt?.success).toBe(true)
  expect(readdirSync(source).sort()).toEqual([
    'agent-session-domain.db',
    'agent-session-domain.db-wal'
  ])
  expect(readFileSync(join(source, `${name}-wal`)).equals(wal)).toBe(true)
  expect(existsSync(join(target, `${name}-shm`))).toBe(false)
  expect(existsSync(join(target, `${name}-wal`))).toBe(false)
  const current = new Database(join(target, name))
  try {
    expect(current.prepare('SELECT text FROM messages').get()?.text).toBe(42)
  } finally {
    current.close()
  }
})

it('indexes only missing bot profiles as local and keeps the current MyOrca profile', () => {
  const migration = setup()
  const local = writeIndex(target, ['local'], 'local')
  const official = writeIndex(source, ['local', 'other'], 'other')
  official.profiles[0].name = 'Official'
  writeFileSync(
    join(source, 'orca-profile-index.json'),
    JSON.stringify({
      ...official,
      profiles: [
        official.profiles[0],
        { ...official.profiles[1], kind: 'cloud-linked', cloud: { userId: 'user' } }
      ]
    })
  )
  profile(source, { bots: [1], repos: [2] }, 'other')
  migration.queueMigration(['bots'])
  migration.applyPending()
  const index = join(target, 'orca-profile-index.json')
  expect(JSON.parse(readFileSync(index, 'utf8'))).toEqual({
    ...local,
    profiles: [local.profiles[0], official.profiles[1]]
  })
  expect(profile(target, undefined, 'other')).toEqual({ bots: [1] })
  migration.queueRestore(migration.status().latestBackup!.id)
  migration.applyPending()
  expect(JSON.parse(readFileSync(index, 'utf8'))).toEqual(local)
})

it('restores workspaces without orphaning new bots or plugin settings in imported profiles', () => {
  const migration = setup()
  writeIndex(target, ['local'], 'local')
  writeIndex(source, ['local', 'other', 'empty'], 'other')
  profile(source, { repos: ['new'] }, 'other')
  migration.queueMigration(['workspacesAndSettings'])
  migration.applyPending()
  const newData = { bots: [1], settings: { disabledPlugins: ['x'] } }
  profile(target, { repos: ['new'], ...newData }, 'other')
  migration.queueRestore(migration.status().latestBackup!.id)
  migration.applyPending()
  expect(migration.status().receipt).toMatchObject({ action: 'restore', success: true })
  expect(profile(target, undefined, 'other')).toEqual(newData)
  expect(JSON.parse(readFileSync(join(target, 'orca-profile-index.json'), 'utf8'))).toMatchObject({
    activeProfileId: 'local',
    profiles: [{ id: 'local' }, { id: 'other' }]
  })
})

it('imports indexed workspaces and threads without source credentials or other modules', () => {
  const migration = setup()
  const thread = join(shared, 'threads')
  mkdirSync(thread)
  writeFileSync(join(thread, 'note'), 'memory')
  writeIndex(source, ['local', 'other'], 'other')
  profile(source, {
    folderWorkspaces: [{ path: thread }],
    settings: { theme: 'dark', httpProxyUrl: 'encrypted', disabledPlugins: ['x'] },
    bots: [2]
  })
  profile(source, { repos: ['new'] }, 'other')
  profile(target, { bots: [1], settings: { pluginSystemEnabled: true } })
  migration.queueMigration(['workspacesAndSettings'])
  migration.applyPending()
  expect(migration.status().receipt?.success).toBe(true)
  expect(JSON.parse(readFileSync(join(target, 'orca-profile-index.json'), 'utf8'))).toMatchObject({
    activeProfileId: 'other'
  })
  expect(profile(target)).toEqual({
    bots: [1],
    settings: { theme: 'dark', pluginSystemEnabled: true },
    folderWorkspaces: [{ path: join(target, 'threads') }]
  })
  expect(profile(target, undefined, 'other')).toEqual({ repos: ['new'] })
  expect(readFileSync(join(target, 'threads', 'note'), 'utf8')).toBe('memory')
})

it('keeps a local profile index if only shared threads are available', () => {
  const migration = setup()
  mkdirSync(join(shared, 'threads'))
  writeFileSync(join(target, 'orca-profile-index.json'), 'existing')
  migration.queueMigration(['workspacesAndSettings'])
  migration.applyPending()
  expect(migration.status().receipt?.success).toBe(true)
  expect(readFileSync(join(target, 'orca-profile-index.json'), 'utf8')).toBe('existing')
})

it('finishes a blocked rollback on the next startup before admitting profile readers', () => {
  const destination = join(target, 'bot-look-around.json')
  const backups = join(target, 'migration-backups')
  const unavailable = join(root, 'offline')
  const migration = setup(() => {
    if (existsSync(destination) && readFileSync(destination, 'utf8') === '{}') {
      renameSync(backups, unavailable)
      return true
    }
    return false
  })
  writeFileSync(join(source, 'bot-look-around.json'), '{}')
  writeFileSync(destination, 'original')
  migration.queueMigration(['bots'], 'overwrite')
  expect(() => migration.applyPending()).toThrow(
    expect.objectContaining({
      code: 'ENOENT',
      path: expect.stringMatching(/manifest\.json$/)
    })
  )
  renameSync(unavailable, backups)
  const restarted = setup()
  const original = join(backups, readdirSync(backups)[0], 'files', 'bot-look-around.json')
  renameSync(original, unavailable)
  expect(() => restarted.applyPending()).toThrow(/Incomplete migration backup/)
  expect(existsSync(join(target, 'migration-pending.json'))).toBe(true)
  renameSync(unavailable, original)
  restarted.applyPending()
  expect(readFileSync(destination, 'utf8')).toBe('original')
  expect(restarted.status().receipt).toMatchObject({
    success: false,
    error: expect.stringContaining('interrupted')
  })
})

it.skipIf(process.platform === 'win32')(
  'rejects profile destination symlinks pointing back to Orca',
  () => {
    const migration = setup()
    profile(source, { bots: [1] })
    const file = join(source, 'profiles', 'local', 'profile-state.db')
    const before = readFileSync(file)
    symlinkSync(join(source, 'profiles'), join(target, 'profiles'))
    migration.queueMigration(['bots'])
    migration.applyPending()
    expect(migration.status().receipt?.success).toBe(false)
    expect(readFileSync(file).equals(before)).toBe(true)
  }
)

it('offers the newest complete snapshot and never silently restores a different one', () => {
  const migration = setup()
  for (const dir of [source, target]) {
    mkdirSync(join(dir, 'plugins-data'))
    writeFileSync(join(dir, 'plugins-data', 'state'), dir === target ? 'first' : 'next')
  }
  function migrate() {
    migration.queueMigration(['pluginsAndMcp'])
    migration.applyPending()
    return migration.status().latestBackup!
  }
  const first = migrate()
  const second = migrate()
  const snapshot = join(target, 'migration-backups', second.id)
  const item = join(snapshot, 'files', 'plugins-data', 'state')
  writeFileSync(item, 'xxxx')
  expect(migration.status().latestBackup).toEqual(first)
  rmSync(item)
  expect(migration.status().latestBackup).toEqual(first)
  expect(() => migration.queueRestore(second.id)).toThrow(/backup changed/i)
  migration.queueRestore(first.id)
  migration.applyPending()
  expect(readFileSync(join(target, 'plugins-data', 'state'), 'utf8')).toBe('first')
})

it('completes rollback and releases staging even when the failure receipt cannot be written', () => {
  const migration = setup()
  const destination = join(target, 'bot-look-around.json')
  writeFileSync(destination, 'original')
  writeFileSync(join(source, 'bot-look-around.json'), '{}')
  mkdirSync(join(target, 'migration-receipt.json'))
  migration.queueMigration(['bots'], 'overwrite')
  expect(migration.applyPending()).toMatchObject({ success: false, action: 'migrate' })
  expect(readFileSync(destination, 'utf8')).toBe('original')
  expect(migration.status().receipt).toBeNull()
  expect(readdirSync(join(target, 'migration-backups'))).toEqual([])
  expect(existsSync(join(target, 'migration-pending.json'))).toBe(false)
})

it('rejects a newer profile schema and leaves both databases byte-identical', () => {
  const migration = setup()
  profile(source, { bots: [1] })
  profile(target, { bots: [2] })
  const file = (dir: string) => join(dir, 'profiles', 'local', 'profile-state.db')
  const db = new Database(file(source))
  db.pragma('user_version=99')
  db.close()
  const before = [source, target].map((dir) => readFileSync(file(dir)))
  migration.queueMigration(['bots'])
  migration.applyPending()
  expect(migration.status()).toMatchObject({
    latestBackup: null,
    receipt: {
      success: false,
      problem: { reason: 'schema', detail: 'profile-state.db' }
    }
  })
  expect(readFileSync(file(source)).equals(before[0])).toBe(true)
  expect(readFileSync(file(target)).equals(before[1])).toBe(true)
})

it('rolls a failed restore back to the edited target and keeps the original snapshot usable', () => {
  const migration = setup()
  const file = join(target, 'plugins-data', 'state')
  mkdirSync(join(target, 'plugins-data'))
  mkdirSync(join(source, 'plugins-data'))
  writeFileSync(file, 'before')
  migration.queueMigration(['pluginsAndMcp'])
  migration.applyPending()
  const id = migration.status().latestBackup!.id
  writeFileSync(file, 'edited')
  const receipt = join(target, 'migration-receipt.json')
  migration.queueRestore(id)
  mkdirSync(receipt)
  expect(migration.applyPending()).toMatchObject({ action: 'restore', success: false })
  expect(readFileSync(file, 'utf8')).toBe('edited')
  rmSync(receipt, { recursive: true })
  migration.queueRestore(id)
  migration.applyPending()
  expect(readFileSync(file, 'utf8')).toBe('before')
})

it('rejects a manifest with a missing module entry even if its other files are intact', () => {
  const migration = setup()
  mkdirSync(join(source, 'plugins-data'))
  migration.queueMigration(['pluginsAndMcp'])
  migration.applyPending()
  const id = migration.status().latestBackup!.id
  const manifest = join(target, 'migration-backups', id, 'manifest.json')
  const data = JSON.parse(readFileSync(manifest, 'utf8'))
  data.files = data.files.filter((file: { name: string }) => file.name !== 'plugins-data')
  writeFileSync(manifest, JSON.stringify(data))
  expect(() => migration.queueRestore(id)).toThrow(/backup changed/i)
  expect(existsSync(join(target, 'plugins-data'))).toBe(true)
})

it('blocks an ambiguous lock while keeping local restore available despite a corrupt receipt', () => {
  const migration = setup(() => hasOfficialOrcaLock(source))
  mkdirSync(join(source, 'plugins-data'))
  migration.queueMigration(['pluginsAndMcp'])
  migration.applyPending()
  const id = migration.status().latestBackup!.id
  writeFileSync(join(source, 'orca-runtime.json'), '{}')
  writeFileSync(join(target, 'migration-receipt.json'), '{')
  expect(migration.status()).toMatchObject({
    latestBackup: { id },
    sourceProblem: { reason: 'status' }
  })
  expect(() => migration.queueMigration(['sessions'])).toThrow(/lock/)
  migration.queueRestore(id)
  migration.applyPending()
  expect(migration.readReceipt()).toMatchObject({ action: 'restore', success: true })
})

it('relocates stored session references without editing prose, losing tails or filtering committed uploads', () => {
  const migration = setup()
  const upload = join('agent-session-attachments', 'aaaaaaaa-0000-0000-0000-000000000001')
  const file = join(upload, 'yarn.lock')
  const original = join(source, file)
  mkdirSync(join(source, upload), { recursive: true })
  writeFileSync(original, 'content')
  writeFileSync(join(source, upload, '.upload.part'), 'incomplete')
  const name = 'agent-session-domain.db'
  const db = new Database(join(source, name))
  try {
    migrateJournalDomainSchema(db)
    db.prepare('INSERT INTO agent_session_records(session_id, record_json) VALUES (?,?)').run(
      's',
      JSON.stringify({ launchDirectory: join(shared, 'threads', 'a') })
    )
    const insert =
      db.prepare(`INSERT INTO journal_items(session_id,epoch,item_id,ordinal,revision,sequence,sequence_index,owner_fence,payload_json,wire_json)
      VALUES ('s','e',?,1,1,1,0,1,?,?)`)
    insert.run(
      'file',
      JSON.stringify({ body: { blocks: [{ type: 'image-ref', path: original }] } }),
      'stale'
    )
    insert.run(
      'prose',
      JSON.stringify({ body: { blocks: [{ type: 'text', text: original }] } }),
      null
    )
    db.exec(`INSERT INTO journal_text_tail(session_id,epoch,item_id,seq,text,saved_chars,folded_chars,saved_hash,skeleton)
      VALUES ('s','e','prose',2,'tail',4,0,'','')`)
  } finally {
    db.close()
  }
  const before = readFileSync(join(source, name))
  migration.queueMigration(['sessions'])
  migration.applyPending()
  expect(migration.readReceipt()?.success).toBe(true)
  expect(readFileSync(join(source, name)).equals(before)).toBe(true)
  expect(readFileSync(join(target, file), 'utf8')).toBe('content')
  expect(readdirSync(join(target, upload))).toEqual(['yarn.lock'])
  const copy = new Database(join(target, name))
  try {
    expect(copy.prepare('SELECT record_json FROM agent_session_records').get()?.record_json).toBe(
      JSON.stringify({ launchDirectory: join(target, 'threads', 'a') })
    )
    const row = copy.prepare('SELECT payload_json, wire_json FROM journal_items WHERE item_id=?')
    expect(row.get('file')).toMatchObject({
      payload_json: JSON.stringify({
        body: { blocks: [{ type: 'image-ref', path: join(target, file) }] }
      }),
      wire_json: null
    })
    expect(row.get('prose')?.payload_json).toBe(
      JSON.stringify({ body: { blocks: [{ type: 'text', text: original }] } })
    )
    expect(copy.prepare('SELECT text FROM journal_text_tail').get()?.text).toBe('tail')
  } finally {
    copy.close()
  }
})

it('never interprets a migration as a restore when a pending record mixes the two', () => {
  const migration = setup()
  mkdirSync(join(source, 'plugins-data'))
  migration.queueMigration(['pluginsAndMcp'])
  migration.applyPending()
  const id = migration.status().latestBackup!.id
  migration.queueMigration(['pluginsAndMcp'])
  const pending = join(target, 'migration-pending.json')
  writeFileSync(
    pending,
    JSON.stringify({ ...JSON.parse(readFileSync(pending, 'utf8')), backup: id })
  )
  expect(() => migration.applyPending()).toThrow()
  expect(existsSync(join(target, 'plugins-data'))).toBe(true)
  expect(migration.status().latestBackup?.id).toBe(id)
})

it('defaults to merging workspace identities without replacing preferences or open tabs', () => {
  const migration = setup()
  writeIndex(target, ['local', 'mine'], 'mine')
  writeIndex(source, ['local', 'other'], 'local')
  profile(target, {
    repos: [{ id: 'mine', path: '/repo' }],
    projects: [{ id: 'home2' }],
    settings: { theme: 'dark' },
    ui: { zoom: 1 },
    workspaceSession: { tabs: ['mine'] }
  })
  profile(source, {
    repos: [
      { id: 'same', path: '/repo/' },
      { id: 'new', path: '/new' }
    ],
    projects: [{ id: 'home', sourceRepoIds: ['same'] }],
    projectHostSetups: [{ id: 'setup', repoId: 'same' }],
    automations: [{ id: 'a', runContext: { repoId: 'same', projectHostSetupId: 'setup' } }],
    folderWorkspaces: [
      { id: 'remote', connectionId: 'ssh', folderPath: join(shared, 'bots', 'bot') }
    ],
    settings: { theme: 'light', fontSize: 12, httpProxyUrl: 'secret' },
    ui: { zoom: 3 },
    workspaceSession: { tabs: ['foreign'] },
    workspaceSessionsByHostId: { a: {} }
  })
  for (let pass = 0; pass < 2; pass++) {
    migration.queueMigration(['workspacesAndSettings'])
    migration.applyPending()
    expect(migration.status()).toMatchObject({
      receipt: { success: true, mode: 'merge' },
      latestBackup: { mode: 'merge' }
    })
    expect(profile(target)).toEqual({
      repos: [
        { id: 'mine', path: '/repo' },
        { id: 'new', path: '/new' }
      ],
      projects: [{ id: 'home2' }, { id: 'home', sourceRepoIds: ['mine'] }],
      projectHostSetups: [{ id: 'setup', repoId: 'mine' }],
      automations: [{ id: 'a', runContext: { repoId: 'mine', projectHostSetupId: 'setup' } }],
      folderWorkspaces: [
        { id: 'remote', connectionId: 'ssh', folderPath: join(shared, 'bots', 'bot') }
      ],
      settings: { theme: 'dark', fontSize: 12 },
      ui: { zoom: 1 },
      workspaceSession: { tabs: ['mine'] }
    })
    expect(JSON.parse(readFileSync(join(target, 'orca-profile-index.json'), 'utf8'))).toMatchObject(
      { activeProfileId: 'mine', profiles: [{ id: 'local' }, { id: 'mine' }, { id: 'other' }] }
    )
  }
})

it('merges bot mounts alone, relocating collisions once across profile, files and sessions', () => {
  const migration = setup()
  const bot = join(shared, 'bots', 'bot')
  const local = join(target, 'bots', 'bot')
  const moved = join(target, 'bots', 'bot-3')
  for (const path of [bot, local, `${bot}-2`]) {
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'soul'), path)
  }
  writeFileSync(join(bot, 'config.json'), JSON.stringify({ root: bot }))
  const original = {
    bots: [{ id: 'mine', folder: 'bot' }],
    projectGroups: [{ id: 'g', parentPath: join(target, 'bots') }],
    folderWorkspaces: [{ id: 'w', folderPath: local, projectGroupId: 'g' }]
  }
  profile(target, original)
  profile(source, {
    bots: [
      { id: 'a', folder: 'bot', folderWorkspaceId: 'wa' },
      { id: 'b', folder: 'bot-2' }
    ],
    projectGroups: [{ id: 'src', parentPath: join(shared, 'bots') }],
    folderWorkspaces: [
      { id: 'wa', folderPath: bot, projectGroupId: 'src' },
      { id: 'other', folderPath: '/other' }
    ],
    worktreeMeta: { [bot]: { path: bot } }
  })
  const db = new Database(join(source, 'agent-session-domain.db'))
  migrateJournalDomainSchema(db)
  db.prepare('INSERT INTO agent_session_records VALUES (?,?)').run(
    'a',
    JSON.stringify({ launchDirectory: bot })
  )
  db.close()
  migration.queueMigration(['bots'])
  migration.applyPending()
  expect(profile(target)).toEqual({
    ...original,
    bots: [
      ...original.bots,
      { id: 'a', folder: 'bot-3', folderWorkspaceId: 'wa' },
      { id: 'b', folder: 'bot-2' }
    ],
    folderWorkspaces: [
      ...original.folderWorkspaces,
      { id: 'wa', folderPath: moved, projectGroupId: 'g' }
    ]
  })
  expect(readFileSync(join(local, 'soul'), 'utf8')).toBe(local)
  expect(readFileSync(join(moved, 'config.json'), 'utf8')).toBe(JSON.stringify({ root: moved }))
  migration.queueRestore(migration.status().latestBackup!.id)
  migration.applyPending()
  expect(profile(target)).toEqual(original)
  expect(readdirSync(join(target, 'bots'))).toEqual(['bot'])
  for (let i = 0; i < 2; i++) {
    migration.queueMigration(['bots', 'sessions', 'workspacesAndSettings'])
    migration.applyPending()
    expect(migration.readReceipt()?.success).toBe(true)
    expect(readdirSync(join(target, 'bots')).sort()).toEqual(['bot', 'bot-2', 'bot-3'])
    expect(profile(target).worktreeMeta).toEqual({ [moved]: { path: moved } })
    const copy = new Database(join(target, 'agent-session-domain.db'))
    expect(copy.prepare('SELECT record_json FROM agent_session_records').get()?.record_json).toBe(
      JSON.stringify({ launchDirectory: moved })
    )
    copy.close()
  }
})

it('merges session rows, tab positions and PR references idempotently and restores the search snapshot', () => {
  const migration = setup()
  const name = 'agent-session-domain.db'
  for (const [dir, id] of [
    [target, 'local'],
    [source, 'new']
  ]) {
    const session = new Database(join(dir, name))
    migrateJournalDomainSchema(session)
    seedSession(session, id)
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
    } finally {
      db.close()
    }
    expect(existsSync(join(target, 'ai-vault'))).toBe(false)
    if (i === 0) {
      migration.queueRestore(migration.status().latestBackup!.id)
      migration.applyPending()
      expect(readFileSync(join(target, 'ai-vault', 'index'), 'utf8')).toBe('local')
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
      expect(db.prepare('SELECT count(*) AS n FROM item_events').get()?.n).toBe(2)
    } finally {
      db.close()
    }
  }
})

it('keeps installed plugins intact and adds only new lock records and missing data', () => {
  const migration = setup()
  for (const dir of [target, source]) {
    mkdirSync(join(dir, 'plugins', 'same'), { recursive: true })
    mkdirSync(join(dir, 'plugins-data'))
    writeFileSync(join(dir, 'plugins', 'same', dir === target ? 'mine' : 'foreign'), 'code')
    writeFileSync(join(dir, 'plugins-data', 'keep'), dir)
    writeFileSync(
      join(dir, 'plugins', 'plugins.lock.json'),
      JSON.stringify({
        version: 1,
        plugins: dir === target ? { same: 'mine' } : { same: 'foreign', extra: 'new' }
      })
    )
    writeFileSync(
      join(dir, 'bot-look-around.json'),
      JSON.stringify({ bots: dir === target ? { same: 1 } : { same: 2, extra: 3 } })
    )
  }
  mkdirSync(join(source, 'plugins', 'extra'))
  writeFileSync(join(source, 'plugins-data', 'extra'), 'ok')
  migration.queueMigration(['pluginsAndMcp', 'bots'])
  migration.applyPending()
  expect(migration.readReceipt()?.success).toBe(true)
  expect(readdirSync(join(target, 'plugins', 'same'))).toEqual(['mine'])
  expect(existsSync(join(target, 'plugins', 'extra'))).toBe(true)
  expect(
    JSON.parse(readFileSync(join(target, 'plugins', 'plugins.lock.json'), 'utf8')).plugins
  ).toEqual({ same: 'mine', extra: 'new' })
  expect(readFileSync(join(target, 'plugins-data', 'keep'), 'utf8')).toBe(target)
  expect(readFileSync(join(target, 'plugins-data', 'extra'), 'utf8')).toBe('ok')
  expect(JSON.parse(readFileSync(join(target, 'bot-look-around.json'), 'utf8')).bots).toEqual({
    same: 1,
    extra: 3
  })
})

it('keeps imported group replies attached to their own messages', () => {
  const migration = setup()
  const name = 'orchestration.db'
  for (const [dir, id] of [
    [target, 'mine'],
    [source, 'new']
  ]) {
    seedGroup(dir, name, id)
  }
  migration.queueMigration(['bots'])
  migration.applyPending()
  const db = new Database(join(target, name))
  try {
    expect(
      db
        .prepare(
          'SELECT m.id FROM bot_group_messages m JOIN bot_group_posted_replies r ON r.after_sequence=m.sequence AND r.message_id=m.id ORDER BY m.sequence'
        )
        .all()
    ).toEqual([{ id: 'mine' }, { id: 'new' }])
  } finally {
    db.close()
  }
})
