import {
  symlinkSync,
  readlinkSync,
  realpathSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, relative, resolve, join, sep } from 'node:path'
import { isPlainRecord } from '#shared/validation/plain-record'
import { parseAgentSessionAttachmentStorePath } from '../native-chat/agent-session-attachments/agent-session-attachment-references'
import { MigrationError } from './protocol'
import { copySqliteFamily, verifyDatabase } from './sqlite-copy'
import type { pathRelocation } from './path-relocation'
const excluded =
  /^(?:Singleton.*|.*\.(?:sock|lock|tmp|enc|sealed)|daemon|daemon-host|provider-processes|Cache|Code Cache|GPUCache|Dawn.*|Graphite.*|Crashpad|logs|orca-secret-protection\.json|browser-passwords|browser-session-cookies|Cookies(?:-journal)?|Local State|bot-tool-credentials|antigravity-oauth-token.*|mcp_oauth_tokens\.json)$/i
function invalidConfig(path: string, cause?: unknown) {
  return new MigrationError(
    { reason: 'invalid', detail: basename(path) },
    'Invalid migration configuration',
    { cause }
  )
}

function readConfig(path: string, rewrite?: (value: string) => string) {
  const entry = lstatSync(path, { throwIfNoEntry: false })
  if (!entry) {
    return undefined
  }
  if (!entry.isFile()) {
    throw invalidConfig(path)
  }
  try {
    const data: unknown = JSON.parse(readFileSync(path, 'utf8'), (_, value) =>
      rewrite && typeof value === 'string' ? rewrite(value) : value
    )
    if (
      !isPlainRecord(data) ||
      (basename(path) === 'plugins.lock.json' && !isPlainRecord(data.plugins))
    ) {
      throw invalidConfig(path)
    }
    return data
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw invalidConfig(path, error)
    }
    throw error
  }
}

function mergeConfig(
  from: string,
  to: string,
  rewrite: (value: string) => string,
  plugins?: Set<string>
) {
  const incoming = readConfig(from, rewrite)
  if (!incoming) {
    return
  }
  const current = readConfig(to) ?? {}
  const merged = { ...incoming, ...current }
  if (isPlainRecord(incoming.bots) && isPlainRecord(current.bots)) {
    merged.bots = { ...incoming.bots, ...current.bots }
  }
  if (plugins && isPlainRecord(incoming.plugins)) {
    const added = Object.entries(incoming.plugins).filter(([key]) => plugins.has(key))
    merged.plugins = {
      ...Object.fromEntries(added),
      ...(isPlainRecord(current.plugins) ? current.plugins : {})
    }
  }
  writeFileSync(to, JSON.stringify(merged), { mode: 0o600 })
}

export function copyOfficial(
  from: string,
  to: string,
  relocation: ReturnType<typeof pathRelocation>,
  config: boolean,
  merge = false,
  top = from
) {
  const { rewrite } = relocation
  const stat = lstatSync(from)
  const name = basename(from)
  const rootName = basename(top)
  const current = merge ? lstatSync(to, { throwIfNoEntry: false }) : undefined
  if (merge && from === top && name === 'bot-look-around.json' && stat.isFile()) {
    mergeConfig(from, to, rewrite)
    return
  }
  if (current && current.isDirectory() !== stat.isDirectory()) {
    const detail = relative(dirname(top), from)
    throw new MigrationError({ reason: 'invalid', detail }, 'Incompatible migration entry types')
  }
  if (current && (!stat.isDirectory() || (rootName === 'plugins' && dirname(from) === top))) {
    return
  }
  if (rootName === 'agent-session-attachments' && !stat.isDirectory()) {
    if (stat.isFile() && parseAgentSessionAttachmentStorePath(top, from)) {
      copyFileSync(from, to)
    }
    return
  }
  if (excluded.test(name) || /\.(db|sqlite|sqlite3)-(wal|shm|journal)$/i.test(name)) {
    return
  }
  if (stat.isSymbolicLink()) {
    const link = resolve(dirname(from), readlinkSync(from))
    if (link.startsWith(top + sep)) {
      symlinkSync(rewrite(link), to, process.platform === 'win32' ? 'junction' : undefined)
    } else if (rootName === 'bot-linked-skills' && existsSync(link)) {
      const external = realpathSync(link)
      if (external === rewrite(external) && !external.split(sep).includes('.orca')) {
        symlinkSync(external, to, process.platform === 'win32' ? 'junction' : 'dir')
      }
    }
  } else if (stat.isDirectory()) {
    if (!current) {
      mkdirSync(to, { mode: 0o700 })
    }
    const plugins = merge && from === top && name === 'plugins' ? new Set<string>() : undefined
    const bot = from === top && name === 'bots'
    for (const child of readdirSync(from)) {
      if (plugins) {
        if (child === 'plugins.lock.json') {
          continue
        }
        if (
          !lstatSync(join(to, child), { throwIfNoEntry: false }) &&
          lstatSync(join(from, child)).isDirectory()
        ) {
          plugins.add(child)
        }
      }
      if (bot && relocation.skippedFolders.has(child)) {
        continue
      }
      const destination = bot ? (relocation.botFolders.get(child) ?? child) : child
      copyOfficial(join(from, child), join(to, destination), relocation, config, merge, top)
    }
    if (plugins) {
      const lock = join(from, 'plugins.lock.json')
      mergeConfig(lock, join(to, 'plugins.lock.json'), rewrite, plugins)
    }
  } else if (stat.isFile()) {
    if (/\.(?:db|sqlite|sqlite3)$/i.test(name)) {
      copySqliteFamily(from, to)
      verifyDatabase(
        to,
        from === top && name === 'agent-session-domain.db' ? relocation : undefined
      )
      return
    }
    if (config && name.endsWith('.json')) {
      const text = readFileSync(from, 'utf8')
      let changed = false
      try {
        const parsed = JSON.parse(text, (_, value) => {
          if (typeof value !== 'string') {
            return value
          }
          const next = rewrite(value)
          changed ||= next !== value
          return next
        })
        if (changed) {
          writeFileSync(to, JSON.stringify(parsed), { mode: 0o600 })
          return
        }
      } catch (error) {
        if (!(error instanceof SyntaxError)) {
          throw error
        }
        if (['bots', 'threads'].includes(rootName)) {
          console.warn('[migration] Preserving non-JSON user file without path changes', name)
        } else {
          throw invalidConfig(from, error)
        }
      }
    }
    copyFileSync(from, to)
  }
}
