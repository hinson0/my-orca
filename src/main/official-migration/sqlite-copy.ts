import { copyFileSync, lstatSync, mkdirSync } from 'node:fs'
import { basename, dirname } from 'node:path'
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
