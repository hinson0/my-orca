import { openWritableProfileStateDatabase } from '../persistence/profile-state/database/profile-state-database'
import {
  readProfileStateParsedSnapshot,
  importProfileStateJson
} from '../persistence/profile-state/documents/profile-state-documents'

import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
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
