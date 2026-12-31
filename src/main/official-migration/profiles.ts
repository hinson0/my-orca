import { removeTreeKeepingLinkTargetsSync } from '#shared/file-write/windows-transient-lock-removal'
import { writeFileSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { MigrationMode, MigrationModule } from '#shared/official-migration'
import {
  createDefaultLocalOrcaProfile,
  ORCA_PROFILE_INDEX_SCHEMA_VERSION,
  type OrcaProfileIndex,
  type OrcaProfileSummary
} from '#shared/orca-profiles/orca-profiles'
import { PROFILE_STATE_DATABASE_FILE_NAME } from '#shared/orca-profiles/profile-state-storage-paths'
import { normalizeProfileIndex } from '../orca-profiles/profile-index-schema'
import { openWritableProfileStateDatabase } from '../persistence/profile-state/database/profile-state-database'
import { ProfileStateDatabaseOpenError } from '../persistence/profile-state/database/profile-state-database-errors'
import { MigrationError } from './protocol'
import { copySqliteFamily } from './sqlite-copy'
import { planBotFolders, directoryExists } from './path-relocation'
import { botRecords } from './mounts'
import { planWorkspaceAliases, type WorkspaceAliases } from './workspace-aliases'
import { mergeProfileState } from './profile-domains'
import {
  importProfileStateJson,
  readProfileStateParsedSnapshot,
  validateProfileStateSnapshot
} from '../persistence/profile-state/documents/profile-state-documents'

export type ProfileMigration = {
  botFolders: Map<string, string>
  skippedFolders: Set<string>
  shared: string
  mode: MigrationMode
  source: string
  target: string
  stage: string
  modules: MigrationModule[]
  rewrite: (value: string) => string
  sessionAliases: WorkspaceAliases
  restoreFiles?: string[]
  addedProfiles: string[]
}

export const indexFile = 'orca-profile-index.json'

function hasConflictingProfileIds(profiles: OrcaProfileSummary[]): boolean {
  return new Set(profiles.map((profile) => profile.id.toLowerCase())).size !== profiles.length
}

function readIndex(source: string) {
  const path = join(source, indexFile)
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
    hasConflictingProfileIds(index.profiles)
  ) {
    throw new Error('Invalid Orca profile index')
  }
  return index
}

function copyDatabase(path: string, copy: string): boolean {
  if (!directoryExists(dirname(path))) {
    return false
  }
  const marker = lstatSync(`${path}.authority`, { throwIfNoEntry: false })
  if (marker && !marker.isFile()) {
    throw new Error('Unsafe profile authority marker')
  }
  const exists = copySqliteFamily(path, copy, true)
  if (
    !exists &&
    (marker || lstatSync(join(dirname(path), 'orca-data.json'), { throwIfNoEntry: false }))
  ) {
    throw new Error(`Missing profile-state.db: ${path}`)
  }
  return exists
}

function openCopy(path: string, id: string) {
  try {
    return openWritableProfileStateDatabase(path, id).db
  } catch (error) {
    if (error instanceof ProfileStateDatabaseOpenError && error.code === 'newer-schema') {
      throw new MigrationError(
        { reason: 'schema', detail: PROFILE_STATE_DATABASE_FILE_NAME },
        'Newer profile-state.db schema. Run pnpm update:my-orca before migrating.',
        {
          cause: error
        }
      )
    }
    throw error
  }
}

function sourceIds(options: ProfileMigration, index: OrcaProfileIndex | null) {
  const { source, restoreFiles } = options
  const profiles = join(source, 'profiles')
  const hasProfiles = directoryExists(profiles)
  if (restoreFiles) {
    return restoreFiles
      .filter((name) => basename(name) === PROFILE_STATE_DATABASE_FILE_NAME)
      .map((name) => ({ id: basename(dirname(name)), active: false }))
  }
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
    removeTreeKeepingLinkTargetsSync(dirname(path))
  }
}

function stageIndex(
  options: ProfileMigration,
  incoming: OrcaProfileIndex | null,
  files: string[],
  ids: string[]
) {
  const { stage, target, modules, restoreFiles } = options
  const restore = !!restoreFiles
  const workspaceIndex = modules.includes('workspacesAndSettings') && (restore || !!incoming)
  const replaceProfiles = workspaceIndex && (restore || options.mode === 'overwrite')
  const includeIndex = restoreFiles
    ? restoreFiles.includes(indexFile)
    : workspaceIndex || files.length > 0
  if (!includeIndex) {
    return false
  }
  const current = readIndex(target)
  const staged = new Set(files.map((file) => basename(dirname(file))))
  const existing = new Map(current?.profiles.map((p) => [p.id, p]))
  const candidates =
    incoming?.profiles ??
    (restore
      ? []
      : [...staged].map((id) => ({
          ...createDefaultLocalOrcaProfile(Date.now()),
          id,
          name: id
        })))
  const candidateIds = new Set(candidates.map((p) => p.id))
  const retained = [...existing.values()].filter(({ id }) => {
    if (candidateIds.has(id)) {
      return !replaceProfiles
    }
    if (restore && options.addedProfiles.includes(id) && !ids.includes(id)) {
      const dir = join(target, 'profiles', id)
      return directoryExists(dir) && readdirSync(dir).length > 0
    }
    return !restore || !ids.includes(id) || staged.has(id)
  })
  const imported: OrcaProfileSummary[] = []
  for (const profile of candidates) {
    const local = existing.get(profile.id)
    if (!replaceProfiles && local) {
      continue
    }
    if (!restore && !workspaceIndex && !staged.has(profile.id)) {
      continue
    }
    // Cloud linkage belongs to the local account session, never the official installation.
    if (!restore && !local) {
      options.addedProfiles.push(profile.id)
    }
    imported.push(
      restore ? profile : { ...profile, kind: local?.kind ?? 'local', cloud: local?.cloud }
    )
  }
  if (!restore && !imported.length) {
    return false
  }
  const profiles = replaceProfiles ? [...imported, ...retained] : [...retained, ...imported]
  if (profiles.length) {
    if (hasConflictingProfileIds(profiles)) {
      throw new Error('Conflicting Orca profile IDs')
    }
    const preferred = replaceProfiles
      ? incoming?.activeProfileId
      : (current?.activeProfileId ?? incoming?.activeProfileId)
    const activeProfileId = profiles.find((p) => p.id === preferred)?.id ?? profiles[0].id
    writeFileSync(
      join(stage, indexFile),
      JSON.stringify({
        schemaVersion: ORCA_PROFILE_INDEX_SCHEMA_VERSION,
        activeProfileId,
        profiles
      } satisfies OrcaProfileIndex),
      { mode: 0o600 }
    )
  }
  return true
}

function* localBots(options: ProfileMigration) {
  const { stage, target } = options
  for (const { id } of sourceIds({ ...options, source: target }, null)) {
    const file = join('profiles', id, PROFILE_STATE_DATABASE_FILE_NAME)
    const copy = join(stage, 'input', file)
    if (!copyDatabase(join(target, file), copy)) {
      continue
    }
    yield* botRecords(readCopy(copy, id))
  }
}

export function stageProfiles(options: ProfileMigration) {
  const { source, target, stage, modules } = options
  const restore = !!options.restoreFiles
  const merge = !restore && options.mode === 'merge'
  const files: string[] = []
  directoryExists(join(target, 'profiles'))
  const index = readIndex(source)
  const entries = sourceIds(options, index)
  const inputs: { id: string; file: string; state: Record<string, unknown>; exists: boolean }[] = []
  for (const { id, active } of entries) {
    const file = join('profiles', id, PROFILE_STATE_DATABASE_FILE_NAME)
    const incoming = join(stage, 'input', file)
    const exists = copyDatabase(join(source, file), incoming)
    if (!exists && active) {
      throw new Error('Missing active profile-state.db')
    }
    if (!exists && !restore) {
      continue
    }
    const state = exists ? readCopy(incoming, id) : {}
    inputs.push({ id, file, state, exists })
  }
  if (merge) {
    planBotFolders(
      options,
      localBots(options),
      inputs.map((input) => input.state)
    )
  }
  if (modules.every((module) => module === 'sessions')) {
    if (merge) {
      for (const { id, file, state } of inputs) {
        const copy = join(stage, 'input', file)
        const current = copyDatabase(join(target, file), copy) ? readCopy(copy, id) : {}
        planWorkspaceAliases(state, current, options)
      }
    }
    return { files, includeIndex: false }
  }
  for (const { id, file, state, exists } of inputs) {
    const output = join(stage, file)
    const hasTarget = copyDatabase(join(target, file), output)
    if (!exists && !hasTarget) {
      continue
    }
    const destination = openCopy(output, id)
    try {
      const current = readProfileStateParsedSnapshot(destination).state
      const next = mergeProfileState(state, current, options)
      if (!next) {
        continue
      }
      const keepEmpty =
        exists && (restore || hasTarget || modules.includes('workspacesAndSettings'))
      if (!keepEmpty && Object.keys(next).length === 0) {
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
      if (!files.includes(file)) {
        removeTreeKeepingLinkTargetsSync(dirname(output))
      }
    }
  }
  return {
    files,
    includeIndex: stageIndex(
      options,
      index,
      files,
      entries.map((p) => p.id)
    )
  }
}
