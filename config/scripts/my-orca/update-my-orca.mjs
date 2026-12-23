import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'

const DEFAULT_BRANCH = 'my-orca'
const DEFAULT_REF = 'upstream/main'
const APP_BUNDLE_ID = 'com.yzb.my-orca'
const APP_NAME = 'MyOrca.app'
const INSTALL_PATH = `/Applications/${APP_NAME}`
const QUIT_TIMEOUT_MS = 10_000
const QUIT_POLL_MS = 250

const USAGE = `Usage: pnpm update:my-orca [options]

Sync MyOrca with upstream stablyai/orca, rebuild locally, and replace ${INSTALL_PATH}.

Options:
  --ref <ref>       Upstream ref or release tag to sync onto (default: ${DEFAULT_REF})
  --merge           Use git merge instead of git rebase
  --no-sync         Skip git fetch, rebase/merge, and pnpm install
  --no-build        Skip pnpm run build:mac
  --no-install      Skip replacing ${INSTALL_PATH}
  --push            Push current branch to origin after syncing (--force-with-lease for rebase)
  --open            Launch ${INSTALL_PATH} after installing
  --allow-branch    Allow syncing when current branch is not ${DEFAULT_BRANCH}
  --dry-run         Print planned steps without making changes
  -h, --help        Show this help message

Examples:
  pnpm update:my-orca
  pnpm update:my-orca -- --ref v1.4.330
  pnpm update:my-orca -- --no-sync
  pnpm update:my-orca -- --push --open
  pnpm update:my-orca -- --dry-run
`

function fail(message) {
  console.error(`[update:my-orca] Error: ${message}`)
  process.exit(1)
}

function parseArgs(rawArgs) {
  const args = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs
  const options = {
    ref: DEFAULT_REF,
    merge: false,
    noSync: false,
    noBuild: false,
    noInstall: false,
    push: false,
    open: false,
    allowBranch: false,
    dryRun: false,
    help: false
  }

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    if (arg === '--ref') {
      const value = args[i + 1]
      if (!value || value.startsWith('-')) {
        fail('Missing value for --ref. Example: --ref v1.4.330')
      }
      options.ref = value
      i += 1
    } else if (arg.startsWith('--ref=')) {
      const value = arg.slice('--ref='.length).trim()
      if (!value) {
        fail('Missing value for --ref. Example: --ref v1.4.330')
      }
      options.ref = value
    } else if (arg === '--merge') {
      options.merge = true
    } else if (arg === '--no-sync') {
      options.noSync = true
    } else if (arg === '--no-build') {
      options.noBuild = true
    } else if (arg === '--no-install') {
      options.noInstall = true
    } else if (arg === '--push') {
      options.push = true
    } else if (arg === '--open') {
      options.open = true
    } else if (arg === '--allow-branch') {
      options.allowBranch = true
    } else if (arg === '--dry-run') {
      options.dryRun = true
    } else if (arg === '-h' || arg === '--help') {
      options.help = true
    } else {
      fail(`Unknown flag: ${arg}\nRun with --help to see supported options.`)
    }
  }

  return options
}

function formatCmd(cmd, args) {
  return [cmd, ...args].map((part) => (/\s/.test(part) ? JSON.stringify(part) : part)).join(' ')
}

function runInherited(cmd, args, dryRun) {
  const rendered = formatCmd(cmd, args)
  if (dryRun) {
    console.log(`[dry-run] ${rendered}`)
    return
  }
  console.log(`[update:my-orca] $ ${rendered}`)
  execFileSync(cmd, args, { stdio: 'inherit' })
}

function capture(cmd, args) {
  return spawnSync(cmd, args, { encoding: 'utf8' })
}

function getLockfileBlob() {
  const result = capture('git', ['rev-parse', '--verify', 'HEAD:pnpm-lock.yaml'])
  return result.status === 0 ? result.stdout.trim() : ''
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function isAppRunning() {
  const result = capture('pgrep', ['-f', `${INSTALL_PATH}/Contents/MacOS/`])
  return result.status === 0
}

function resolveBuiltAppPath() {
  const candidates = [
    resolve(`dist/mac-${process.arch}/${APP_NAME}`),
    resolve(`dist/mac/${APP_NAME}`)
  ]
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

function getInstalledVersion() {
  const result = capture('defaults', [
    'read',
    `${INSTALL_PATH}/Contents/Info.plist`,
    'CFBundleShortVersionString'
  ])
  return result.status === 0 ? result.stdout.trim() : ''
}

function fetchUpstream(ref, dryRun) {
  if (ref.startsWith('upstream/')) {
    const branch = ref.slice('upstream/'.length)
    const args =
      branch && !branch.includes('/') ? ['fetch', 'upstream', branch] : ['fetch', 'upstream']
    runInherited('git', args, dryRun)
    return
  }

  if (dryRun) {
    console.log(`[dry-run] git fetch upstream tag ${ref} (fallback: git fetch upstream --tags)`)
    return
  }

  console.log(`[update:my-orca] $ git fetch upstream tag ${ref}`)
  const tagFetch = spawnSync('git', ['fetch', 'upstream', 'tag', ref], { stdio: 'inherit' })
  if (tagFetch.status !== 0) {
    console.log('[update:my-orca] Retrying with: git fetch upstream --tags')
    execFileSync('git', ['fetch', 'upstream', '--tags'], { stdio: 'inherit' })
  }
}

function syncUpstream(options, currentBranch) {
  fetchUpstream(options.ref, options.dryRun)
  const lockBefore = getLockfileBlob()
  const syncVerb = options.merge ? 'merge' : 'rebase'

  if (options.dryRun) {
    console.log(`[dry-run] git ${syncVerb} ${options.ref}`)
    console.log('[dry-run] pnpm install (only if pnpm-lock.yaml changes)')
  } else {
    console.log(`[update:my-orca] $ git ${syncVerb} ${options.ref}`)
    const syncResult = spawnSync('git', [syncVerb, options.ref], { stdio: 'inherit' })
    if (syncResult.status !== 0) {
      const continueCmd = options.merge ? 'git merge --continue' : 'git rebase --continue'
      const abortCmd = options.merge ? 'git merge --abort' : 'git rebase --abort'
      fail(
        `git ${syncVerb} ${options.ref} stopped (likely conflicts).\n` +
          `Resolve conflicts and run '${continueCmd}', then finish with 'pnpm update:my-orca -- --no-sync'.\n` +
          `Or abort with '${abortCmd}'.`
      )
    }

    const lockAfter = getLockfileBlob()
    if (lockAfter !== lockBefore) {
      console.log('[update:my-orca] pnpm-lock.yaml changed; installing dependencies...')
      runInherited('pnpm', ['install'], false)
    } else {
      console.log('[update:my-orca] pnpm-lock.yaml unchanged; skipping pnpm install.')
    }
  }

  if (options.push) {
    const pushArgs = options.merge
      ? ['push', 'origin', currentBranch]
      : ['push', '--force-with-lease', 'origin', currentBranch]
    runInherited('git', pushArgs, options.dryRun)
  }
}

function quitRunningApp(dryRun) {
  if (!isAppRunning()) {
    return
  }
  if (dryRun) {
    console.log(`[dry-run] osascript -e 'tell application id "${APP_BUNDLE_ID}" to quit'`)
    console.log(`[dry-run] wait up to ${QUIT_TIMEOUT_MS / 1000}s for MyOrca to exit`)
    return
  }

  console.log('[update:my-orca] Requesting MyOrca to quit gracefully...')
  capture('osascript', ['-e', `tell application id "${APP_BUNDLE_ID}" to quit`])
  const deadline = Date.now() + QUIT_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (!isAppRunning()) {
      return
    }
    sleepMs(QUIT_POLL_MS)
  }
  fail(
    'MyOrca did not quit within 10s. Please quit it manually and rerun with --no-sync --no-build.'
  )
}

function replaceAppBundle(builtAppPath) {
  const stagingPath = `/Applications/.${APP_NAME}.staging.${process.pid}`
  const backupPath = `/Applications/.${APP_NAME}.backup.${process.pid}`
  const hadExisting = existsSync(INSTALL_PATH)

  rmSync(stagingPath, { recursive: true, force: true })
  rmSync(backupPath, { recursive: true, force: true })

  try {
    runInherited('ditto', [builtAppPath, stagingPath], false)
    if (hadExisting) {
      renameSync(INSTALL_PATH, backupPath)
    }
    renameSync(stagingPath, INSTALL_PATH)
    if (hadExisting) {
      rmSync(backupPath, { recursive: true, force: true })
    }
  } catch (error) {
    rmSync(stagingPath, { recursive: true, force: true })
    if (hadExisting && existsSync(backupPath) && !existsSync(INSTALL_PATH)) {
      renameSync(backupPath, INSTALL_PATH)
    }
    throw error
  }
}

function installApp(options) {
  const builtAppPath = resolveBuiltAppPath()
  if (!builtAppPath && !options.dryRun) {
    fail(
      `Built app not found in dist/mac-${process.arch}/${APP_NAME} or dist/mac/${APP_NAME}. Run without --no-build first.`
    )
  }

  const displaySource = builtAppPath ?? resolve(`dist/mac-${process.arch}/${APP_NAME}`)
  quitRunningApp(options.dryRun)

  if (options.dryRun) {
    console.log(
      `[dry-run] ditto ${displaySource} /Applications/.${APP_NAME}.staging.${process.pid}`
    )
    console.log(`[dry-run] swap staging bundle into ${INSTALL_PATH} with backup rollback`)
  } else {
    replaceAppBundle(displaySource)
    const version = getInstalledVersion()
    console.log(
      `[update:my-orca] Installed ${INSTALL_PATH}${version ? ` (version ${version})` : ''}.`
    )
  }

  if (options.open) {
    runInherited('open', ['-a', INSTALL_PATH], options.dryRun)
  }
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    process.stdout.write(USAGE)
    return
  }

  if (!options.noInstall && process.platform !== 'darwin') {
    fail('Installing MyOrca.app is only supported on macOS. Re-run with --no-install.')
  }

  let currentBranch = DEFAULT_BRANCH
  if (!options.noSync) {
    const branchResult = capture('git', ['rev-parse', '--abbrev-ref', 'HEAD'])
    if (branchResult.status !== 0) {
      fail('Failed to detect current git branch.')
    }
    currentBranch = branchResult.stdout.trim()
    if (currentBranch !== DEFAULT_BRANCH && !options.allowBranch) {
      fail(
        `Current branch is '${currentBranch}', expected '${DEFAULT_BRANCH}'. Switch branches or pass --allow-branch.`
      )
    }

    const statusResult = capture('git', ['status', '--porcelain'])
    if (statusResult.status !== 0) {
      fail('Failed to check git working tree status.')
    }
    if (statusResult.stdout.trim().length > 0) {
      if (options.dryRun) {
        console.warn(
          '[dry-run] Warning: working tree is dirty; a real run will abort before syncing.'
        )
      } else {
        fail('Working tree is not clean. Commit or stash your changes before syncing.')
      }
    }

    const upstreamResult = capture('git', ['remote', 'get-url', 'upstream'])
    if (upstreamResult.status !== 0) {
      fail("Missing 'upstream' git remote. Expected stablyai/orca.")
    }

    syncUpstream(options, currentBranch)
  }

  if (!options.noBuild) {
    runInherited('pnpm', ['run', 'build:mac'], options.dryRun)
  }

  if (!options.noInstall) {
    installApp(options)
  }

  if (options.dryRun) {
    console.log('[dry-run] Completed preview without making any changes.')
  }
}

main()
