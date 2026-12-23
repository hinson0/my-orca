import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const SCRIPT = resolve('config/scripts/my-orca/update-my-orca.mjs')

function makeRepo(branch = 'my-orca') {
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

function runScript(cwd, args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' })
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

  const dirty = makeRepo('my-orca')
  try {
    writeFileSync(join(dirty, 'README.md'), 'dirty\n')
    assert.notEqual(runScript(dirty, ['--no-build', '--no-install']).status, 0)
  } finally {
    rmSync(dirty, { recursive: true, force: true })
  }
})

test('dry-run distinguishes rebase --force-with-lease vs merge push without mutating repo', () => {
  const dir = makeRepo('my-orca')
  try {
    const rebaseRun = runScript(dir, ['--dry-run', '--push', '--no-build', '--no-install'])
    assert.equal(rebaseRun.status, 0, rebaseRun.stderr)
    assert.match(rebaseRun.stdout, /git push --force-with-lease origin my-orca/)

    const mergeRun = runScript(dir, [
      '--dry-run',
      '--merge',
      '--push',
      '--no-build',
      '--no-install'
    ])
    assert.equal(mergeRun.status, 0, mergeRun.stderr)
    assert.match(mergeRun.stdout, /git push origin my-orca/)
    assert.doesNotMatch(mergeRun.stdout, /--force-with-lease/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
