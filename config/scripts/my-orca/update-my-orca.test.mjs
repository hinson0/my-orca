import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'vitest'

const SCRIPT = resolve('config/scripts/my-orca/update-my-orca.mjs')

function makeRepo(branch = 'main') {
  const dir = mkdtempSync(join(tmpdir(), 'my-orca-update-test-'))
  execFileSync('git', ['init', '-b', branch], { cwd: dir })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
  writeFileSync(join(dir, 'README.md'), 'hi\n')
  execFileSync('git', ['add', 'README.md'], { cwd: dir })
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
  execFileSync('git', ['remote', 'add', 'upstream', 'https://example.com/upstream.git'], {
    cwd: dir
  })
  return dir
}

function runScript(cwd, args, envOverrides = {}) {
  const env = { ...process.env }
  for (const [key, value] of Object.entries(envOverrides)) {
    if (value === undefined) {
      delete env[key]
    } else {
      env[key] = value
    }
  }
  return spawnSync(process.env.ORCA_TEST_NODE_EXECUTABLE ?? process.execPath, [SCRIPT, ...args], {
    cwd,
    encoding: 'utf8',
    env
  })
}

test('rejects invalid flags, --ref injection, and conflicting --no-sync --push', () => {
  const dir = makeRepo()
  try {
    for (const args of [
      ['--ref'],
      ['--ref', '-bad'],
      ['--ref=--exec=echo'],
      ['--ref=upstream/main bad'],
      ['--unknown-flag'],
      ['--no-sync', '--push']
    ]) {
      const res = runScript(dir, args)
      assert.notEqual(res.status, 0, `expected failure for ${args.join(' ')}`)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('guards branch name and dirty working tree', () => {
  const other = makeRepo('feature/x')
  try {
    assert.notEqual(runScript(other, ['--no-build', '--no-install']).status, 0)
  } finally {
    rmSync(other, { recursive: true, force: true })
  }

  const dirty = makeRepo('main')
  try {
    writeFileSync(join(dirty, 'README.md'), 'dirty\n')
    assert.notEqual(runScript(dirty, ['--no-build', '--no-install']).status, 0)
  } finally {
    rmSync(dirty, { recursive: true, force: true })
  }
})

test('dry-run distinguishes rebase --force-with-lease vs merge push without mutating repo', () => {
  const dir = makeRepo('main')
  try {
    const rebaseRun = runScript(dir, ['--dry-run', '--push', '--no-build', '--no-install'])
    assert.equal(rebaseRun.status, 0, rebaseRun.stderr)
    assert.match(rebaseRun.stdout, /git push --force-with-lease origin main/)

    const mergeRun = runScript(dir, [
      '--dry-run',
      '--merge',
      '--push',
      '--no-build',
      '--no-install'
    ])
    assert.equal(mergeRun.status, 0, mergeRun.stderr)
    assert.match(mergeRun.stdout, /git push origin main/)
    assert.doesNotMatch(mergeRun.stdout, /--force-with-lease/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('defaults to dir-only local build with CSC_IDENTITY_AUTO_DISCOVERY=false fallback', () => {
  const dir = makeRepo('main')
  const clearedEnv = {
    CSC_IDENTITY_AUTO_DISCOVERY: undefined,
    CSC_LINK: undefined,
    CSC_NAME: undefined
  }
  try {
    const fastRun = runScript(dir, ['--dry-run', '--no-sync', '--no-install'], clearedEnv)
    assert.equal(fastRun.status, 0, fastRun.stderr)
    assert.match(fastRun.stdout, /pnpm run build:desktop/)
    assert.match(fastRun.stdout, /pnpm run build:native --single-arch/)
    assert.match(fastRun.stdout, /pnpm run ensure:electron-runtime/)
    assert.match(
      fastRun.stdout,
      new RegExp(
        `CSC_IDENTITY_AUTO_DISCOVERY=false pnpm exec electron-builder --config config/electron-builder\\.config\\.cjs --mac dir --${process.arch}`
      )
    )
    assert.doesNotMatch(fastRun.stdout, /pnpm run build:mac/)

    for (const override of [
      { CSC_LINK: 'file:///tmp/cert.p12' },
      { CSC_NAME: 'Developer ID Application: Test' },
      { CSC_IDENTITY_AUTO_DISCOVERY: 'true' }
    ]) {
      const signedRun = runScript(dir, ['--dry-run', '--no-sync', '--no-install'], {
        ...clearedEnv,
        ...override
      })
      assert.equal(signedRun.status, 0, signedRun.stderr)
      assert.doesNotMatch(signedRun.stdout, /CSC_IDENTITY_AUTO_DISCOVERY=false/)
    }

    const pkgRun = runScript(
      dir,
      ['--dry-run', '--no-sync', '--no-install', '--package'],
      clearedEnv
    )
    assert.equal(pkgRun.status, 0, pkgRun.stderr)
    assert.match(pkgRun.stdout, /CSC_IDENTITY_AUTO_DISCOVERY=false pnpm run build:mac/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('installs mobile dependencies before build when mobile lockfile is missing marker or newer', () => {
  const dir = makeRepo('main')
  try {
    mkdirSync(join(dir, 'mobile'), { recursive: true })
    const lockPath = join(dir, 'mobile/pnpm-lock.yaml')
    writeFileSync(lockPath, 'lockfileVersion: 9.0\n')

    const missingMarkerRun = runScript(dir, ['--dry-run', '--no-sync', '--no-install'])
    assert.equal(missingMarkerRun.status, 0, missingMarkerRun.stderr)
    assert.match(missingMarkerRun.stdout, /pnpm --dir mobile install --frozen-lockfile/)

    const markerPath = join(dir, 'mobile/node_modules/.pnpm/lock.yaml')
    mkdirSync(join(dir, 'mobile/node_modules/.pnpm'), { recursive: true })
    writeFileSync(markerPath, 'lockfileVersion: 9.0\n')
    const older = new Date(Date.now() - 10_000)
    const newer = new Date(Date.now() + 10_000)
    utimesSync(lockPath, older, older)
    utimesSync(markerPath, newer, newer)

    const freshMarkerRun = runScript(dir, ['--dry-run', '--no-sync', '--no-install'])
    assert.equal(freshMarkerRun.status, 0, freshMarkerRun.stderr)
    assert.doesNotMatch(freshMarkerRun.stdout, /pnpm --dir mobile install --frozen-lockfile/)

    utimesSync(lockPath, newer, newer)
    utimesSync(markerPath, older, older)

    const staleMarkerRun = runScript(dir, ['--dry-run', '--no-sync', '--no-install'])
    assert.equal(staleMarkerRun.status, 0, staleMarkerRun.stderr)
    assert.match(staleMarkerRun.stdout, /pnpm --dir mobile install --frozen-lockfile/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
