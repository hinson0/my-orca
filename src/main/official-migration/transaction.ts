import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync,
  openSync,
  readSync,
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
import { MigrationError, PENDING_FILE } from './protocol'
import { allowedFile, requiredFiles } from './files'

const modulesSchema = lazyZodSchema(() =>
  z
    .array(z.enum(MIGRATION_MODULES))
    .min(1)
    .max(MIGRATION_MODULES.length)
    .refine((list) => new Set(list).size === list.length)
)
const idSchema = lazyZodSchema(() => z.string().regex(/^\d{13}-[0-9a-f-]{36}$/))
export const intentSchema = lazyZodSchema(() => {
  const common = { modules: modulesSchema, id: idSchema, applying: z.boolean().default(false) }
  return z
    .discriminatedUnion('action', [
      z.object({ ...common, action: z.literal('migrate'), backup: z.never().optional() }),
      z.object({ ...common, action: z.literal('restore'), backup: idSchema })
    ])
    .refine((intent) => intent.id !== intent.backup)
})
export const receiptSchema = lazyZodSchema(() => {
  const common = {
    action: z.enum(['migrate', 'restore']),
    modules: modulesSchema,
    signInHints: z.array(z.enum(MIGRATION_CREDENTIALS)).default([])
  }
  return z.discriminatedUnion('success', [
    z.object({
      ...common,
      success: z.literal(true),
      problem: z.never().optional(),
      error: z.never().optional()
    }),
    z.object({
      ...common,
      success: z.literal(false),
      error: z.string().optional(),
      problem: z.object({ reason: z.enum(MIGRATION_FAILURES), detail: z.string().optional() })
    })
  ])
})
export type Intent = z.infer<typeof intentSchema>
const manifestSchema = lazyZodSchema(() =>
  z.object({
    version: z.union([z.literal(1), z.literal(2)]),
    digest: z.string().optional(),
    addedProfiles: z.array(z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/)).default([]),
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

function manifestDigest({ modules, files, addedProfiles, createdAt }: Manifest) {
  return createHash('sha256')
    .update(JSON.stringify([modules, files, addedProfiles, createdAt]))
    .digest('hex')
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

// Version 1 recorded only names, links and sizes. New snapshots also cover file contents.
function inventory(path: string, version: Manifest['version'] = 2) {
  let buffer: Buffer | undefined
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
      if (version === 2) {
        buffer ??= Buffer.allocUnsafe(256 * 1024)
        const fd = openSync(file, 'r')
        try {
          let size
          while ((size = readSync(fd, buffer)) > 0) {
            hash.update(buffer.subarray(0, size))
          }
        } finally {
          closeSync(fd)
        }
      }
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
    const names = new Set(contents.files.map((file) => file.name))
    if (
      !directory(old) ||
      names.size !== contents.files.length ||
      (contents.version === 2 && contents.digest !== manifestDigest(contents)) ||
      requiredFiles(contents.modules, names).some((name) => !names.has(name))
    ) {
      throw new Error('Incomplete migration backup')
    }
    const inPlace = new Set<string>()
    for (const file of contents.files) {
      if (!allowedFile(file.name, contents.modules)) {
        throw new Error('Invalid migration backup path')
      }
      checkParents(old, file.name)
      let path = join(old, file.name)
      let stat = lstatSync(path, { throwIfNoEntry: false })
      if (check === 'rollback' && file.inventory !== null && !stat) {
        // Before the first move or after a partial rollback, only a verified original may stay.
        checkParents(target, file.name)
        inPlace.add(file.name)
        path = join(target, file.name)
        stat = lstatSync(path, { throwIfNoEntry: false })
      }
      if (
        stat?.isSymbolicLink() ||
        Boolean(stat) !== (file.inventory !== null) ||
        (stat && inventory(path, contents.version) !== file.inventory)
      ) {
        throw new Error(`Incomplete migration backup: ${file.name}`)
      }
    }
    return { ...contents, inPlace }
  }
  function* completeBackups() {
    for (const id of list()) {
      try {
        const { modules, createdAt } = load(id, 'restore')
        yield { id, modules, createdAt }
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code !== 'ENOENT') {
          throw error
        }
        console.warn('[migration] Skipping invalid backup', id, error)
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
  function publish(
    intent: Intent,
    names: string[],
    addedProfiles: string[],
    beforeReplace?: () => void
  ) {
    const { old, stage, manifest } = paths(intent.id)
    const files = names.map((name) => {
      if (!allowedFile(name, intent.modules)) {
        throw new Error('Invalid migration path')
      }
      checkParents(target, name)
      const file = join(target, name)
      const stat = lstatSync(file, { throwIfNoEntry: false })
      if (stat?.isSymbolicLink()) {
        throw new MigrationError(
          { reason: 'invalid', detail: name },
          `Unsafe migration destination: ${name}`
        )
      }
      return { name, inventory: stat ? inventory(file) : null }
    })
    const staged = names.filter((name) => lstatSync(join(stage, name), { throwIfNoEntry: false }))
    const snapshot: Manifest = {
      version: 2,
      addedProfiles,
      createdAt: Date.now(),
      modules: intent.modules,
      files
    }
    save(manifest, { ...snapshot, digest: manifestDigest(snapshot) })
    save(pending, { ...intent, applying: true })
    intent.applying = true
    // First move all originals into the snapshot, then publish the staged replacements.
    for (const file of files) {
      if (file.inventory !== null) {
        move(join(target, file.name), join(old, file.name))
      }
    }
    beforeReplace?.()
    for (const name of staged) {
      move(join(stage, name), join(target, name))
    }
  }
  function rollback(intent: Intent) {
    const { old } = paths(intent.id)
    const { files, modules, inPlace } = load(intent.id, 'rollback')
    if (modules.join() !== intent.modules.join()) {
      throw new Error('Rollback modules have changed')
    }
    for (const file of files) {
      checkParents(target, file.name)
      const original = join(old, file.name)
      const destination = join(target, file.name)
      if (inPlace.has(file.name)) {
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
