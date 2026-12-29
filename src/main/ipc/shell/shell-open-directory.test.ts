import {
  mkdirSync,
  realpathSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from '../../filesystem/asar-transparent-fs'
import * as windows from '../../filesystem/windows-entry-name'
import * as mounts from '../../wsl/filesystem/wsl-drive-unc-mounts'
import {
  LINUX_OPEN_PATH_UNCONFIRMED,
  openPathWithSystemDefault
} from '../../system-default-open-path'
import { openDirectoryInFileManager as openOwnedDirectory } from './shell-open-directory'

vi.mock('electron', () => ({ app: { getPath: () => '' } }))
const packageQuery = vi.hoisted(() => vi.fn())
vi.mock('@orca/process-host', async (original) => ({
  ...(await original<object>()),
  runProcess: packageQuery
}))
vi.mock('../../system-default-open-path', async (original) => ({
  ...(await original<object>()),
  openPathWithSystemDefault: vi.fn()
}))
vi.mock('../../wsl/host-lifecycle/wsl-host-service-instance', () => ({
  getWslHostService: () => ({
    recordForEnvironment: async (id: string) => (id === 'wsl-ubuntu' ? { distro: 'Ubuntu' } : null)
  })
}))

const openDirectoryInFileManager = (path: unknown, owner: unknown) =>
  openOwnedDirectory(path, owner, { permitNetworkPaths: async (paths) => paths.map(() => false) })
const platform = process.platform
const launch = vi.mocked(openPathWithSystemDefault)
let directory: string

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'orca-directory-'))
  packageQuery.mockReset().mockResolvedValue({ code: 0, stdout: 'false' })
  launch.mockReset().mockResolvedValue('')
})

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform })
  vi.restoreAllMocks()
  rmSync(directory, { recursive: true, force: true })
})

function windowsDirectory() {
  const directoryStats = statSync(directory)
  Object.defineProperty(process, 'platform', { value: 'win32' })
  vi.spyOn(windows, 'usesWindowsPaths').mockReturnValue(true)
  return {
    lstat: vi.spyOn(fs, 'lstat').mockResolvedValue(directoryStats),
    readlink: vi.spyOn(fs, 'readlink').mockRejectedValue(new Error('Unexpected link')),
    realpath: vi.spyOn(fs, 'realpath').mockImplementation(async (path) => path),
    exists: vi.spyOn(fs, 'statWithoutArchiveLock').mockResolvedValue(directoryStats),
    stat: vi.spyOn(fs, 'stat').mockResolvedValue(directoryStats),
    mounts: vi.spyOn(mounts, 'readWslDistroDriveMounts').mockResolvedValue(null)
  }
}

describe('openDirectoryInFileManager', () => {
  it('opens the owned directory itself', async () => {
    await expect(openDirectoryInFileManager(directory, 'local')).resolves.toEqual({ ok: true })
    expect(launch).toHaveBeenCalledWith(platform === 'darwin' ? realpathSync(directory) : directory)
  })

  it('rejects malformed IPC input before path resolution', async () => {
    await expect(openDirectoryInFileManager({ path: directory }, 'local')).resolves.toEqual({
      ok: false,
      reason: 'not-absolute'
    })
    expect(launch).not.toHaveBeenCalled()
  })

  it('does not probe an unapproved share, directly or through an intermediate junction', async () => {
    const disk = windowsDirectory()
    const share = '\\\\unapproved.example\\share'
    const denied = { ok: false, reason: 'not-found' }
    await expect(openDirectoryInFileManager(share, 'local')).resolves.toEqual(denied)
    expect(disk.lstat).not.toHaveBeenCalled()

    const junction = Object.assign(statSync(directory), { isSymbolicLink: () => true })
    disk.lstat.mockResolvedValueOnce(junction)
    disk.readlink.mockResolvedValueOnce(share)
    await expect(openDirectoryInFileManager('C:\\link\\project', 'local')).resolves.toEqual(denied)
    expect(disk.lstat.mock.calls).toEqual([['C:\\link']])
    expect(disk.realpath).not.toHaveBeenCalled()
    expect(disk.exists).not.toHaveBeenCalled()
    expect(disk.stat).not.toHaveBeenCalled()
    expect(launch).not.toHaveBeenCalled()
  })

  it('reauthorizes the canonical target before both stat calls and opens only that target', async () => {
    const disk = windowsDirectory()
    disk.realpath
      .mockResolvedValueOnce('\\\\unapproved.example\\share\\repo')
      .mockRejectedValueOnce(new Error('Unresolved'))
      .mockResolvedValueOnce('D:\\verified')
    for (const path of ['C:\\remote', 'C:\\unknown']) {
      await expect(openDirectoryInFileManager(path, 'local')).resolves.toEqual({
        ok: false,
        reason: 'not-found'
      })
    }
    await expect(openDirectoryInFileManager('C:\\alias', 'local')).resolves.toEqual({ ok: true })
    expect(disk.exists.mock.calls).toEqual([['D:\\verified']])
    expect(disk.stat.mock.calls).toEqual([['D:\\verified']])
    expect(launch.mock.calls).toEqual([['D:\\verified']])
  })

  it('uses the WSL share unless mountinfo confirms the exact drive before the first probe', async () => {
    const disk = windowsDirectory()
    const host = 'runtime:wsl-ubuntu'
    const unc = '\\\\wsl.localhost\\Ubuntu\\home\\me\\repo'
    await expect(openDirectoryInFileManager('/home/me/repo', host)).resolves.toEqual({ ok: true })
    expect(launch).toHaveBeenCalledWith(unc)
    disk.mounts
      .mockResolvedValueOnce([{ mountPoint: '/mnt/c', windowsRoot: 'D:\\' }])
      .mockResolvedValueOnce([{ mountPoint: '/mnt/c', windowsRoot: 'C:\\' }])
    disk.lstat.mockClear().mockImplementation(async (path) => {
      if (path.startsWith('\\\\')) {
        throw Object.assign(new Error('UNC unavailable'), { code: 'EPERM' })
      }
      return statSync(directory)
    })
    await expect(openDirectoryInFileManager('/mnt/c/repo', host)).resolves.toEqual({
      ok: false,
      reason: 'not-found'
    })
    disk.lstat.mockClear()
    await expect(openDirectoryInFileManager('/mnt/c/repo', host)).resolves.toEqual({ ok: true })
    expect(disk.lstat.mock.calls).toEqual([['C:\\repo']])
    expect(disk.exists.mock.calls).toEqual([[unc], ['C:\\repo']])
    expect(disk.stat.mock.calls).toEqual([[unc], ['C:\\repo']])
    expect(launch.mock.calls).toEqual([[unc], ['C:\\repo']])
  })

  it('fails closed and only reports the stage and error code when native stat loses access', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(fs, 'stat').mockRejectedValueOnce(
      Object.assign(new Error(directory), { code: 'EACCES' })
    )
    await expect(openDirectoryInFileManager(directory, 'local')).resolves.toEqual({
      ok: false,
      reason: 'not-found'
    })
    expect(launch).not.toHaveBeenCalled()
    expect(warning).toHaveBeenCalledWith('[shell:openDirectoryInFileManager]', {
      stage: 'stat',
      reason: 'not-found',
      code: 'EACCES'
    })
  })

  it('never hands a script, missing path or relative path to the OS', async () => {
    const script = join(directory, 'run.sh')
    writeFileSync(script, '#!/bin/sh\n', { mode: 0o755 })
    for (const [path, reason] of [
      [script, 'not-directory'],
      [join(directory, 'missing'), 'not-found'],
      ['.', 'not-absolute']
    ] as const) {
      await expect(openDirectoryInFileManager(path, 'local')).resolves.toEqual({
        ok: false,
        reason
      })
    }
    expect(launch).not.toHaveBeenCalled()
  })

  it.each(['app', 'bundle', 'plugin', 'appex'])(
    'refuses a macOS .%s package even when stat reports a directory',
    async (extension) => {
      const bundle = join(directory, `Example.${extension}`)
      mkdirSync(bundle)
      Object.defineProperty(process, 'platform', { value: 'darwin' })
      await expect(openDirectoryInFileManager(bundle, 'local')).resolves.toEqual({
        ok: false,
        reason: 'not-directory'
      })
      expect(launch).not.toHaveBeenCalled()
    }
  )

  it('refuses custom macOS packages and unknown or timed-out package queries', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    for (const response of [
      { code: 0, stdout: 'true' },
      { code: 0, stdout: 'unknown' },
      { code: 0, stdout: 'false', timedOut: true }
    ]) {
      packageQuery.mockResolvedValueOnce(response)
      await expect(openDirectoryInFileManager(directory, 'local')).resolves.toEqual({
        ok: false,
        reason: 'not-directory'
      })
    }
    expect(launch).not.toHaveBeenCalled()
  })

  it.skipIf(platform === 'win32')(
    'refuses an alias to an app but opens a directory named like a script',
    async () => {
      const bundle = join(directory, 'Example.app')
      const alias = join(directory, 'workspace')
      const repo = join(directory, 'next.js')
      mkdirSync(bundle)
      mkdirSync(repo)
      symlinkSync(bundle, alias)
      Object.defineProperty(process, 'platform', { value: 'darwin' })
      await expect(openDirectoryInFileManager(alias, 'local')).resolves.toEqual({
        ok: false,
        reason: 'not-directory'
      })
      expect(launch).not.toHaveBeenCalled()
      await expect(openDirectoryInFileManager(repo, 'local')).resolves.toEqual({ ok: true })
      expect(launch).toHaveBeenCalledWith(realpathSync(repo))
    }
  )

  it('refuses remote or unknown owners even for an existing local directory', async () => {
    for (const owner of ['ssh:box', 'runtime:paired', 'runtime:unresolved-owner', undefined]) {
      await expect(openDirectoryInFileManager(directory, owner)).resolves.toEqual({
        ok: false,
        reason: 'remote-runtime-unsupported'
      })
    }
    expect(launch).not.toHaveBeenCalled()
  })

  it('distinguishes an unconfirmed Linux launch from an explicit failure', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux' })
    launch.mockResolvedValueOnce(LINUX_OPEN_PATH_UNCONFIRMED)
    await expect(openDirectoryInFileManager(directory, 'local')).resolves.toEqual({
      ok: false,
      reason: 'launch-unconfirmed'
    })
  })

  it('fails closed when the system opener reports or throws an error', async () => {
    launch.mockResolvedValueOnce('Failed').mockRejectedValueOnce(new Error('Failed'))
    const failure = { ok: false, reason: 'launch-failed' }
    await expect(openDirectoryInFileManager(directory, 'local')).resolves.toEqual(failure)
    await expect(openDirectoryInFileManager(directory, 'local')).resolves.toEqual(failure)
  })
})
