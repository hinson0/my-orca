import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, renameSync, rmSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { getLocalBuildIdentity } from '../desktop-distribution/macos/build-mac-local.mjs'

const DEFAULT_BRANCH = 'main'
const DEFAULT_REF = 'upstream/main'
const APP_BUNDLE_ID = 'com.yzb.my-orca'
const APP_EXECUTABLE = 'MyOrca'
const APP_NAME = `${APP_EXECUTABLE}.app`
const INSTALL_PATH = `/Applications/${APP_NAME}`
const MAIN_EXECUTABLE_PATH = `${INSTALL_PATH}/Contents/MacOS/${APP_EXECUTABLE}`
const MOBILE_LOCKFILE_PATH = 'mobile/pnpm-lock.yaml'
const MOBILE_INSTALLED_LOCK_MARKER = 'mobile/node_modules/.pnpm/lock.yaml'
const QUIT_TIMEOUT_MS = 10_000
const QUIT_POLL_MS = 250

const USAGE = `Usage: pnpm update:my-orca [options]

Sync MyOrca with upstream stablyai/orca, rebuild locally, and replace ${INSTALL_PATH}.

Options:
  --ref <ref>       Upstream branch ref (upstream/<branch>) or release tag to sync onto (default: ${DEFAULT_REF})
  --merge           Use git merge instead of git rebase
  --no-sync         Skip git fetch, rebase/merge, and pnpm install
  --no-build        Skip building MyOrca.app
  --package         Run full pnpm run build:mac (also generates .dmg/.zip artifacts)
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

function parseRefValue(raw) {
  const value = raw?.trim() ?? ''
  if (!value || value.startsWith('-') || /\s/.test(value)) {
    fail(`Invalid value for --ref: '${raw ?? ''}'. Example: --ref v1.4.330`)
  }
  return value
}

function parseArgs(rawArgs) {
  const args = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs
  const options = {
    ref: DEFAULT_REF,
    merge: false,
    noSync: false,
    noBuild: false,
    package: false,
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
      options.ref = parseRefValue(args[i + 1])
      i += 1
    } else if (arg.startsWith('--ref=')) {
      options.ref = parseRefValue(arg.slice('--ref='.length))
    } else if (arg === '--merge') {
      options.merge = true
    } else if (arg === '--no-sync') {
      options.noSync = true
    } else if (arg === '--no-build') {
      options.noBuild = true
    } else if (arg === '--package') {
      options.package = true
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

  if (options.noSync && options.push) {
    fail('--no-sync cannot be combined with --push. Remove one of the flags.')
  }

  return options
}

function formatCmd(cmd, args) {
  return [cmd, ...args].map((part) => (/\s/.test(part) ? JSON.stringify(part) : part)).join(' ')
}

function resolveBuildEnv(baseEnv = process.env) {
  if (
    baseEnv.CSC_IDENTITY_AUTO_DISCOVERY !== undefined ||
    baseEnv.CSC_LINK?.trim() ||
    baseEnv.CSC_NAME?.trim()
  ) {
    return { env: baseEnv, disabledAutoDiscovery: false }
  }
  return {
    env: { ...baseEnv, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
    disabledAutoDiscovery: true
  }
}

function runInherited(cmd, args, dryRun, { env, envPrefix } = {}) {
  const rendered = envPrefix ? `${envPrefix} ${formatCmd(cmd, args)}` : formatCmd(cmd, args)
  if (dryRun) {
    console.log(`[dry-run] ${rendered}`)
    return
  }
  console.log(`[update:my-orca] $ ${rendered}`)
  execFileSync(cmd, args, { stdio: 'inherit', ...(env ? { env } : {}) })
}

function ensureMobileBuildDeps(dryRun) {
  const lockPath = resolve(MOBILE_LOCKFILE_PATH)
  if (!existsSync(lockPath)) {
    return
  }
  const markerPath = resolve(MOBILE_INSTALLED_LOCK_MARKER)
  const needsInstall =
    !existsSync(markerPath) || statSync(lockPath).mtimeMs > statSync(markerPath).mtimeMs
  if (!needsInstall) {
    return
  }
  if (!dryRun) {
    console.log('[update:my-orca] mobile dependencies are missing or stale; installing...')
  }
  runInherited('pnpm', ['--dir', 'mobile', 'install', '--frozen-lockfile'], dryRun)
}

function buildApp(options) {
  ensureMobileBuildDeps(options.dryRun)
  const { env, disabledAutoDiscovery } = resolveBuildEnv()
  const envPrefix = disabledAutoDiscovery ? 'CSC_IDENTITY_AUTO_DISCOVERY=false' : undefined
  if (options.package) {
    runInherited('pnpm', ['run', 'build:mac'], options.dryRun, { env, envPrefix })
    return
  }
  runInherited('pnpm', ['run', 'build:desktop'], options.dryRun)
  runInherited('pnpm', ['run', 'build:native', '--single-arch'], options.dryRun)
  runInherited('pnpm', ['run', 'ensure:electron-runtime'], options.dryRun)
  const builderArgs = [
    'exec',
    'electron-builder',
    '--config',
    'config/electron-builder.config.cjs',
    '--mac',
    'dir',
    `--${process.arch}`
  ]
  if (options.dryRun) {
    runInherited('pnpm', builderArgs, true, { envPrefix })
    return
  }
  const identity = getLocalBuildIdentity()
  const version = env.ORCA_LOCAL_BUILD_VERSION?.trim() || identity.version
  console.log(`[update:my-orca] local update version ${version}`)
  runInherited('pnpm', builderArgs, false, {
    env: {
      ...env,
      ORCA_BUILD_COMMIT: env.ORCA_BUILD_COMMIT?.trim() || identity.commit,
      ORCA_LOCAL_BUILD_VERSION: version
    },
    envPrefix
  })
}

function capture(cmd, args) {
  return spawnSync(cmd, args, { encoding: 'utf8' })
}

function formatSpawnError(result) {
  return result.error?.message || result.stderr?.trim() || `exit ${result.status}`
}

function getLockfileBlob(lockfilePath = 'pnpm-lock.yaml') {
  const result = capture('git', ['rev-parse', '--verify', `HEAD:${lockfilePath}`])
  if (result.error || result.status !== 0) {
    console.warn(
      `[update:my-orca] Warning: could not read HEAD:${lockfilePath} (${formatSpawnError(result)}).`
    )
    return null
  }
  return result.stdout.trim()
}

function hasGitConflictState() {
  const gitDirResult = capture('git', ['rev-parse', '--git-dir'])
  if (gitDirResult.error || gitDirResult.status !== 0) {
    return false
  }
  const gitDir = resolve(gitDirResult.stdout.trim())
  return (
    existsSync(resolve(gitDir, 'rebase-merge')) ||
    existsSync(resolve(gitDir, 'rebase-apply')) ||
    existsSync(resolve(gitDir, 'MERGE_HEAD'))
  )
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isAppRunning() {
  // Anchor to the main GUI executable so persistent terminal daemons (--spawner-exec-path) and helpers do not trigger false positives.
  const pattern = `^${escapeRegex(MAIN_EXECUTABLE_PATH)}($| )`
  const result = capture('pgrep', ['-f', pattern])
  if (result.status === 0) {
    return true
  }
  if (!result.error && result.status === 1) {
    return false
  }
  fail(`Failed to check whether MyOrca is running: ${formatSpawnError(result)}`)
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
  if (result.error || result.status !== 0) {
    console.warn(
      `[update:my-orca] Warning: could not read installed version (${formatSpawnError(result)}).`
    )
    return ''
  }
  return result.stdout.trim()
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
  const lockBefore = getLockfileBlob('pnpm-lock.yaml')
  const hasMobileLockfile = existsSync(resolve(MOBILE_LOCKFILE_PATH))
  const mobileLockBefore = hasMobileLockfile ? getLockfileBlob(MOBILE_LOCKFILE_PATH) : null
  const syncVerb = options.merge ? 'merge' : 'rebase'

  if (options.dryRun) {
    console.log(`[dry-run] git ${syncVerb} ${options.ref}`)
    console.log('[dry-run] pnpm install (only if pnpm-lock.yaml changes)')
    console.log(
      '[dry-run] pnpm --dir mobile install --frozen-lockfile (only if mobile/pnpm-lock.yaml changes)'
    )
  } else {
    console.log(`[update:my-orca] $ git ${syncVerb} ${options.ref}`)
    const syncResult = spawnSync('git', [syncVerb, options.ref], { stdio: 'inherit' })
    if (syncResult.error || syncResult.status !== 0) {
      if (hasGitConflictState()) {
        const continueCmd = options.merge ? 'git merge --continue' : 'git rebase --continue'
        const abortCmd = options.merge ? 'git merge --abort' : 'git rebase --abort'
        fail(
          `git ${syncVerb} ${options.ref} stopped due to conflicts.\n` +
            `Resolve conflicts and run '${continueCmd}', then run 'pnpm install' (and 'pnpm --dir mobile install --frozen-lockfile' if mobile lockfile changed) and finish with 'pnpm update:my-orca -- --no-sync'.\n` +
            `Or abort with '${abortCmd}'.`
        )
      }
      fail(`git ${syncVerb} ${options.ref} failed (${formatSpawnError(syncResult)}).`)
    }

    const lockAfter = getLockfileBlob('pnpm-lock.yaml')
    if (lockBefore === null || lockAfter === null || lockAfter !== lockBefore) {
      console.log('[update:my-orca] pnpm-lock.yaml changed or unknown; installing dependencies...')
      runInherited('pnpm', ['install'], false)
    } else {
      console.log('[update:my-orca] pnpm-lock.yaml unchanged; skipping pnpm install.')
    }

    if (existsSync(resolve(MOBILE_LOCKFILE_PATH))) {
      const mobileLockAfter = getLockfileBlob(MOBILE_LOCKFILE_PATH)
      if (
        mobileLockBefore === null ||
        mobileLockAfter === null ||
        mobileLockAfter !== mobileLockBefore
      ) {
        console.log(
          '[update:my-orca] mobile/pnpm-lock.yaml changed or unknown; installing mobile dependencies...'
        )
        runInherited('pnpm', ['--dir', 'mobile', 'install', '--frozen-lockfile'], false)
      } else {
        console.log(
          '[update:my-orca] mobile/pnpm-lock.yaml unchanged; skipping mobile pnpm install.'
        )
      }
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
  const quitResult = capture('osascript', ['-e', `tell application id "${APP_BUNDLE_ID}" to quit`])
  if (quitResult.error || quitResult.status !== 0) {
    fail(
      `Failed to request MyOrca to quit via osascript (${formatSpawnError(quitResult)}). Please quit it manually and rerun with --no-sync --no-build.`
    )
  }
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

  let movedExisting = false
  try {
    runInherited('ditto', [builtAppPath, stagingPath], false)
    if (hadExisting) {
      renameSync(INSTALL_PATH, backupPath)
      movedExisting = true
    }
    renameSync(stagingPath, INSTALL_PATH)
  } catch (error) {
    if (movedExisting && existsSync(backupPath) && !existsSync(INSTALL_PATH)) {
      try {
        renameSync(backupPath, INSTALL_PATH)
      } catch (rollbackError) {
        console.error(
          `[update:my-orca] CRITICAL: failed to restore ${INSTALL_PATH} from backup at ${backupPath}: ${rollbackError.message}`
        )
      }
    }
    try {
      rmSync(stagingPath, { recursive: true, force: true })
    } catch (cleanupError) {
      console.warn(
        `[update:my-orca] Warning: failed to remove staging bundle at ${stagingPath}: ${cleanupError.message}`
      )
    }
    throw error
  }

  if (movedExisting) {
    try {
      rmSync(backupPath, { recursive: true, force: true })
    } catch (cleanupError) {
      console.warn(
        `[update:my-orca] Warning: installed successfully, but failed to remove backup at ${backupPath}: ${cleanupError.message}`
      )
    }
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
    buildApp(options)
  }

  if (!options.noInstall) {
    installApp(options)
  }

  if (options.dryRun) {
    console.log('[dry-run] Completed preview without making any changes.')
  }
}

main()
