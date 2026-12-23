import { copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { MigrationModule } from '../../shared/official-migration'
import { ORCA_PROFILE_INDEX_SCHEMA_VERSION } from '../../shared/orca-profiles/orca-profiles'
import { PROFILE_STATE_DATABASE_FILE_NAME } from '../../shared/orca-profiles/profile-state-storage-paths'
import { normalizeProfileIndex } from '../orca-profiles/profile-index-schema'
import { openWritableProfileStateDatabase } from '../persistence/profile-state/database/profile-state-database'
import { ProfileStateDatabaseOpenError } from '../persistence/profile-state/database/profile-state-database-errors'
import { profileStateDatabaseFiles } from '../persistence/profile-state/database/profile-state-storage-classification'
import { mergeProfileState } from './profile-domains'
import {
  importProfileStateJson,
  readProfileStateParsedSnapshot,
  validateProfileStateSnapshot
} from '../persistence/profile-state/documents/profile-state-documents'

type ProfileMigration = {
  source: string
  target: string
  stage: string
  modules: MigrationModule[]
  rewrite: (value: string) => string
  restore: boolean
  restoreFiles?: string[]
}

function directoryExists(path: string): boolean {
  const entry = lstatSync(path, { throwIfNoEntry: false })
  if (entry && !entry.isDirectory()) {
    throw new Error(`Unsafe profile directory: ${path}`)
  }
  return !!entry
}

function readIndex(source: string) {
  const path = join(source, 'orca-profile-index.json')
  const entry = lstatSync(path, { throwIfNoEntry: false })
  if (!entry) {
    return null
  }
  if (!entry.isFile()) {
    throw new Error('Unsafe Orca profile index')
  }
  const raw = JSON.parse(readFileSync(path, 'utf8'))
  const index = normalizeProfileIndex(raw)
  if (
    !index ||
    raw.schemaVersion !== ORCA_PROFILE_INDEX_SCHEMA_VERSION ||
    index.activeProfileId !== raw.activeProfileId ||
    index.profiles.length !== raw.profiles.length ||
    new Set(index.profiles.map((p) => p.id.toLowerCase())).size !== index.profiles.length
  ) {
    throw new Error('Invalid Orca profile index')
  }
  return index
}

// SQLite may create shared memory and replay WAL even during a read. Open private copies only.
function copyDatabase(path: string, copy: string): boolean {
  if (!directoryExists(dirname(path))) {
    return false
  }
  const files = [...profileStateDatabaseFiles(path), `${path}.authority`].filter((file) => {
    const entry = lstatSync(file, { throwIfNoEntry: false })
    if (entry && !entry.isFile()) {
      throw new Error(`Unsafe Orca profile file: ${file}`)
    }
    if (file === path && entry?.size === 0) {
      throw new Error(`Empty profile-state.db: ${path}`)
    }
    return !!entry
  })
  if (!files.includes(path)) {
    if (
      files.length ||
      lstatSync(join(dirname(path), 'orca-data.json'), { throwIfNoEntry: false })
    ) {
      throw new Error(`Missing profile-state.db: ${path}`)
    }
    return false
  }
  mkdirSync(dirname(copy), { recursive: true, mode: 0o700 })
  for (const file of files) {
    if (!file.endsWith('-shm') && !file.endsWith('.authority')) {
      copyFileSync(file, copy + file.slice(path.length))
    }
  }
  return true
}

function openCopy(path: string, id: string) {
  try {
    return openWritableProfileStateDatabase(path, id).db
  } catch (error) {
    if (error instanceof ProfileStateDatabaseOpenError && error.code === 'newer-schema') {
      throw new Error('Newer profile-state.db schema. Run pnpm update:my-orca before migrating.', {
        cause: error
      })
    }
    throw error
  }
}

function sourceIds(options: ProfileMigration) {
  const { source, restoreFiles } = options
  const profiles = join(source, 'profiles')
  const hasProfiles = directoryExists(profiles)
  if (restoreFiles) {
    if (restoreFiles.includes('orca-profile-index.json')) {
      readIndex(source)
    }
    return restoreFiles
      .filter((name) => basename(name) === PROFILE_STATE_DATABASE_FILE_NAME)
      .map((name) => ({ id: basename(dirname(name)), active: false }))
  }
  const index = readIndex(source)
  if (index) {
    return index.profiles.map(({ id }) => ({ id, active: id === index.activeProfileId }))
  }
  return hasProfiles
    ? readdirSync(profiles)
        .filter((id) => /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(id))
        .map((id) => ({ id, active: false }))
    : []
}

function readCopy(path: string, id: string) {
  const db = openCopy(path, id)
  try {
    return readProfileStateParsedSnapshot(db).state
  } finally {
    db.close()
    rmSync(dirname(path), { recursive: true, force: true })
  }
}

export function stageProfiles(options: ProfileMigration): string[] {
  const { source, target, stage, modules, restore } = options
  const files: string[] = []
  directoryExists(join(target, 'profiles'))
  for (const { id, active } of sourceIds(options)) {
    const file = join('profiles', id, PROFILE_STATE_DATABASE_FILE_NAME)
    const incoming = join(stage, 'input', file)
    const exists = copyDatabase(join(source, file), incoming)
    if (!exists && active) {
      throw new Error('Missing active profile-state.db')
    }
    if (!exists && (!restore || modules.includes('workspacesAndSettings'))) {
      continue
    }
    const state = exists ? readCopy(incoming, id) : {}
    if (modules.every((module) => module === 'sessions')) {
      continue
    }
    const output = join(stage, file)
    const hasTarget = copyDatabase(join(target, file), output)
    if (!exists && !hasTarget) {
      continue
    }
    const destination = openCopy(output, id)
    try {
      const current = readProfileStateParsedSnapshot(destination).state
      const next = mergeProfileState(state, current, options)
      if (!exists && Object.keys(next).length === 0) {
        continue
      }
      importProfileStateJson(destination, JSON.stringify(next))
      validateProfileStateSnapshot(destination)
      if (destination.pragma('integrity_check', { simple: true }) !== 'ok') {
        throw new Error(`SQLite integrity check failed: ${file}`)
      }
      destination.pragma('wal_checkpoint(TRUNCATE)')
      files.push(file)
    } finally {
      destination.close()
      if (!exists && !files.includes(file)) {
        rmSync(dirname(output), { recursive: true, force: true })
      }
    }
  }
  return files
}
