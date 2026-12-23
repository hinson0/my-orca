import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync
} from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  MIGRATION_MODULES,
  MIGRATION_FAILURES,
  MIGRATION_CREDENTIALS
} from '../../shared/official-migration'
import {
  durableWriteTempPath,
  renameDurableSync,
  syncDirectoryDurablySync,
  writeFileDurableSync
} from '../filesystem/durable-file-write'
import { PENDING_FILE } from './protocol'
import { allowedFile } from './files'

const modulesSchema = lazyZodSchema(() =>
  z
    .array(z.enum(MIGRATION_MODULES))
    .min(1)
    .max(MIGRATION_MODULES.length)
    .refine((list) => new Set(list).size === list.length)
)
const idSchema = lazyZodSchema(() => z.string().regex(/^\d{13}-[0-9a-f-]{36}$/))
export const intentSchema = lazyZodSchema(() =>
  z.object({
    action: z.enum(['migrate', 'restore']),
    modules: modulesSchema,
    id: idSchema,
    backup: idSchema.optional(),
    applying: z.boolean().default(false)
  })
)
export const receiptSchema = lazyZodSchema(() =>
  z.object({
    action: z.enum(['migrate', 'restore']),
    modules: modulesSchema,
    success: z.boolean(),
    error: z.string().optional(),
    problem: z
      .object({ reason: z.enum(MIGRATION_FAILURES), detail: z.string().optional() })
      .optional(),
    signInHints: z.array(z.enum(MIGRATION_CREDENTIALS)).default([])
  })
)
export type Intent = z.infer<typeof intentSchema>
const manifestSchema = lazyZodSchema(() =>
  z.object({
    version: z.literal(1),
    createdAt: z.number().int(),
    modules: modulesSchema,
    files: z
      .array(
        z.object({
          name: z.string(),
          inventory: z
            .string()
            .regex(/^[a-f0-9]{64}$/)
            .nullable()
        })
      )
      .min(1)
  })
)
type Manifest = z.infer<typeof manifestSchema>

export function readJson(path: string): unknown {
  if (!lstatSync(path).isFile()) {
    throw new Error('Unsafe migration file')
  }
  return JSON.parse(readFileSync(path, 'utf8'))
}

export function save(path: string, value: unknown) {
  writeFileDurableSync(durableWriteTempPath(path), path, JSON.stringify(value), 0o600)
}

export function directory(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat && !stat.isDirectory()) {
    throw new Error(`Unsafe migration directory: ${path}`)
  }
  return !!stat
}

function checkParents(root: string, file: string) {
  let dir = root
  for (const part of file.split(sep).slice(0, -1)) {
    dir = join(dir, part)
    directory(dir)
  }
}

// Catch missing or truncated files inside directory snapshots before accepting a restore.
function inventory(path: string) {
  const hash = createHash('sha256')
  function visit(file: string) {
    const stat = lstatSync(file)
    if (stat.isDirectory()) {
      hash.update('[')
      for (const child of readdirSync(file).sort()) {
        hash.update(JSON.stringify(child))
        visit(join(file, child))
      }
      hash.update(']')
    } else if (stat.isFile()) {
      hash.update(`file:${stat.size}`)
    } else if (stat.isSymbolicLink()) {
      hash.update(`link:${readlinkSync(file)}`)
    } else {
      throw new Error(`Cannot snapshot a special file: ${file}`)
    }
  }
  visit(path)
  return hash.digest('hex')
}

export function newBackupId() {
  return `${Date.now()}-${randomUUID()}`
}

export function transactions(target: string) {
  const backups = join(target, 'migration-backups')
  const pending = join(target, PENDING_FILE)
  function paths(id: string) {
    const root = join(backups, idSchema.parse(id))
    directory(backups)
    directory(root)
    const old = join(root, 'files')
    directory(old)
    return { root, old, stage: join(root, 'stage'), manifest: join(root, 'manifest.json') }
  }
  function list() {
    if (!directory(backups)) {
      return []
    }
    return readdirSync(backups)
      .filter((name) => idSchema.safeParse(name).success)
      .sort()
      .toReversed()
  }
  function load(id: string, check: 'rollback' | 'restore') {
    const { old, manifest } = paths(id)
    const contents = manifestSchema.parse(readJson(manifest))
    if (
      !directory(old) ||
      new Set(contents.files.map((file) => file.name)).size !== contents.files.length
    ) {
      throw new Error('Incomplete migration backup')
    }
    for (const file of contents.files) {
      if (!allowedFile(file.name, contents.modules)) {
        throw new Error('Invalid migration backup path')
      }
      checkParents(old, file.name)
      if (check === 'rollback') {
        continue
      }
      const path = join(old, file.name)
      const stat = lstatSync(path, { throwIfNoEntry: false })
      if (
        stat?.isSymbolicLink() ||
        Boolean(stat) !== (file.inventory !== null) ||
        (stat && inventory(path) !== file.inventory)
      ) {
        throw new Error(`Incomplete migration backup: ${file.name}`)
      }
    }
    return contents
  }
  function* completeBackups() {
    for (const id of list()) {
      try {
        const { modules, createdAt } = load(id, 'restore')
        yield { id, modules, createdAt }
      } catch {
        continue
      }
    }
  }
  function latest() {
    return completeBackups().next().value ?? null
  }
  function move(from: string, to: string) {
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 })
    renameDurableSync(from, to)
    syncDirectoryDurablySync(dirname(from))
  }
  function publish(intent: Intent, names: string[], beforeReplace?: () => void) {
    const { old, stage, manifest } = paths(intent.id)
    const files = names.map((name) => {
      if (!allowedFile(name, intent.modules)) {
        throw new Error('Invalid migration path')
      }
      checkParents(target, name)
      const file = join(target, name)
      const stat = lstatSync(file, { throwIfNoEntry: false })
      if (stat?.isSymbolicLink()) {
        throw new Error(`Unsafe migration destination: ${name}`)
      }
      return { name, inventory: stat ? inventory(file) : null }
    })
    save(manifest, {
      version: 1,
      createdAt: Date.now(),
      modules: intent.modules,
      files
    } satisfies Manifest)
    save(pending, { ...intent, applying: true })
    intent.applying = true
    // First move all originals into the snapshot, then publish the staged replacements.
    for (const file of files) {
      if (file.inventory !== null) {
        move(join(target, file.name), join(old, file.name))
      }
    }
    beforeReplace?.()
    for (const name of names) {
      const staged = join(stage, name)
      if (existsSync(staged)) {
        move(staged, join(target, name))
      }
    }
  }
  function rollback(intent: Intent) {
    const { old } = paths(intent.id)
    const { files } = load(intent.id, 'rollback')
    for (const file of files) {
      checkParents(target, file.name)
      const original = join(old, file.name)
      const destination = join(target, file.name)
      // A missing original was never moved, or an interrupted rollback already restored it.
      if (file.inventory !== null && !existsSync(original)) {
        continue
      }
      rmSync(destination, { recursive: true, force: true })
      if (file.inventory !== null) {
        move(original, destination)
      }
    }
  }
  function prune() {
    for (const { id } of [...completeBackups()].slice(3)) {
      rmSync(paths(id).root, { recursive: true, force: true })
    }
  }
  return { paths, latest, load, publish, rollback, prune, pending }
}
