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
import { basename, dirname, resolve, join, sep } from 'node:path'
import { isRecord } from '../persistence/profile-state/documents/profile-state-document-validation'
import { parseAgentSessionAttachmentStorePath } from '../native-chat/agent-session-attachments/agent-session-attachment-references'
import { MigrationError } from './protocol'
import { copySqliteFamily, verifyDatabase } from './sqlite-copy'
import type { pathRelocation } from './path-relocation'
const excluded =
  /^(?:Singleton.*|.*\.(?:sock|lock|tmp|enc|sealed)|daemon|daemon-host|provider-processes|Cache|Code Cache|GPUCache|Dawn.*|Graphite.*|Crashpad|logs|orca-secret-protection\.json|browser-passwords|browser-session-cookies|Cookies(?:-journal)?|Local State|bot-tool-credentials|antigravity-oauth-token.*|mcp_oauth_tokens\.json)$/i
function mergeConfig(
  from: string,
  to: string,
  rewrite: (value: string) => string,
  plugins?: Set<string>
) {
  const incoming: unknown = JSON.parse(readFileSync(from, 'utf8'), (_, v) =>
    typeof v === 'string' ? rewrite(v) : v
  )
  const entry = lstatSync(to, { throwIfNoEntry: false })
  if (entry && !entry.isFile()) {
    throw new Error('Invalid configuration destination')
  }
  const current: unknown = entry ? JSON.parse(readFileSync(to, 'utf8')) : {}
  if (!isRecord(incoming) || !isRecord(current)) {
    throw new Error('Invalid migration configuration')
  }
  const merged = { ...incoming, ...current }
  if (isRecord(incoming.bots) && isRecord(current.bots)) {
    merged.bots = { ...incoming.bots, ...current.bots }
  }
  if (plugins) {
    if (!isRecord(incoming.plugins) || (entry && !isRecord(current.plugins))) {
      throw new Error('Invalid plugin lock')
    }
    const added = Object.entries(incoming.plugins).filter(([key]) => plugins.has(key))
    merged.plugins = {
      ...Object.fromEntries(added),
      ...(isRecord(current.plugins) ? current.plugins : {})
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
  const current = merge ? lstatSync(to, { throwIfNoEntry: false }) : undefined
  if (merge && from === top && name === 'bot-look-around.json' && stat.isFile()) {
    mergeConfig(from, to, rewrite)
    return
  }
  if (
    current &&
    (!current.isDirectory() ||
      !stat.isDirectory() ||
      (basename(top) === 'plugins' && dirname(from) === top))
  ) {
    return
  }
  if (basename(top) === 'agent-session-attachments' && !stat.isDirectory()) {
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
    } else if (basename(top) === 'bot-linked-skills' && existsSync(link)) {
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
      const bot = from === top && name === 'bots'
      if (bot && relocation.skippedFolders.has(child)) {
        continue
      }
      const destination = bot ? (relocation.botFolders.get(child) ?? child) : child
      copyOfficial(join(from, child), join(to, destination), relocation, config, merge, top)
    }
    if (plugins) {
      const lock = join(from, 'plugins.lock.json')
      if (lstatSync(lock, { throwIfNoEntry: false })?.isFile()) {
        mergeConfig(lock, join(to, 'plugins.lock.json'), rewrite, plugins)
      }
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
        if (['bots', 'threads'].includes(basename(top))) {
          console.warn('[migration] Preserving non-JSON user file without path changes', name)
        } else {
          throw new MigrationError(
            { reason: 'invalid', detail: name },
            'Invalid migration configuration',
            { cause: error }
          )
        }
      }
    }
    copyFileSync(from, to)
  }
}
