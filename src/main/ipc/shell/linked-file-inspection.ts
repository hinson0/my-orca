import { lstat, open, readlink, realpath, stat } from 'node:fs/promises'
import { runProcess } from '@orca/process-host'
import { dirname, resolve } from 'node:path'
import { classifyLinkedFile, isMacBundlePath, type LinkedFileAction } from './launchable-file-type'

const HEAD_BYTES = 4096
const MAX_SYMLINK_HOPS = 32

async function symlinkChain(pathValue: string): Promise<string[]> {
  const names = [pathValue]
  let current = pathValue
  for (let hop = 0; hop < MAX_SYMLINK_HOPS; hop++) {
    if (!(await lstat(current)).isSymbolicLink()) {
      break
    }
    current = resolve(dirname(current), await readlink(current))
    names.push(current)
  }
  return names
}

// Finder package associations also depend on installed apps. Query Foundation without Apple events.
const IS_PACKAGE_SCRIPT = `function run(argv) {
  ObjC.import('Foundation')
  const url = $.NSURL.fileURLWithPath(argv[0])
  const value = Ref()
  if (!url.getResourceValueForKeyError(value, $.NSURLIsPackageKey, null)) return 'unknown'
  return JSON.stringify(ObjC.unwrap(value[0]))
}`

export async function resolveBrowsableMacDirectory(pathValue: string): Promise<string | null> {
  const names = await symlinkChain(pathValue)
  const resolved = await realpath(pathValue)
  if (names.some(isMacBundlePath) || isMacBundlePath(resolved)) {
    return null
  }
  const result = await runProcess({
    program: '/usr/bin/osascript',
    args: ['-l', 'JavaScript', '-e', IS_PACKAGE_SCRIPT, resolved],
    timeoutMs: 1500,
    maxOutputBytes: 1024,
    killOnOutputLimit: true
  })
  const answer = result.stdout.trim()
  if (
    result.code !== 0 ||
    result.timedOut ||
    result.outputTruncated ||
    (answer !== 'true' && answer !== 'false')
  ) {
    throw new Error('Could not resolve macOS package status')
  }
  return answer === 'false' ? resolved : null
}

async function readHead(pathValue: string): Promise<Uint8Array> {
  const handle = await open(pathValue, 'r')
  try {
    const buffer = new Uint8Array(HEAD_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

/** Classify the file a link points at, following symlinks. Fails closed: what cannot be inspected is revealed. */
export async function inspectLinkedFile(pathValue: string): Promise<LinkedFileAction> {
  try {
    const names = await symlinkChain(pathValue)
    // Some Windows volumes (RAM disks, certain network drives) refuse realpath; the walked chain still names the target.
    const resolved = await realpath(pathValue).catch(() => names.at(-1) ?? pathValue)
    names.push(resolved)
    const stats = await stat(resolved)
    return classifyLinkedFile({
      names,
      isFile: stats.isFile(),
      isDirectory: stats.isDirectory(),
      mode: stats.mode,
      head: stats.isFile() ? await readHead(resolved) : new Uint8Array()
    })
  } catch {
    return 'reveal'
  }
}
