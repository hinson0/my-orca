import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from '../../filesystem/asar-transparent-fs'
import { openPathWithSystemDefault } from '../../system-default-open-path'
import { openDirectoryInFileManager } from './shell-open-directory'

vi.mock('electron', () => ({ app: { getPath: () => '' } }))
vi.mock('../../system-default-open-path', () => ({ openPathWithSystemDefault: vi.fn() }))
vi.mock('../../wsl/host-lifecycle/wsl-host-service-instance', () => ({
  getWslHostService: () => ({
    recordForEnvironment: async (id: string) => (id === 'wsl-ubuntu' ? { distro: 'Ubuntu' } : null)
  })
}))

const platform = process.platform
const launch = vi.mocked(openPathWithSystemDefault)
let directory: string

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'orca-directory-'))
  launch.mockReset().mockResolvedValue('')
})

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform })
  vi.restoreAllMocks()
  rmSync(directory, { recursive: true, force: true })
})

describe('openDirectoryInFileManager', () => {
  it('opens the owned directory itself', async () => {
    await expect(openDirectoryInFileManager(directory, 'local')).resolves.toEqual({ ok: true })
    expect(launch).toHaveBeenCalledWith(directory)
  })

  it('checks and opens the Windows share of the registered WSL owner', async () => {
    const stats = statSync(directory)
    Object.defineProperty(process, 'platform', { value: 'win32' })
    const unc = '\\\\wsl.localhost\\Ubuntu\\home\\me\\repo'
    const readShare = async (path: string) => {
      if (path !== unc) {
        throw new Error('Not mounted')
      }
      return stats
    }
    vi.spyOn(fs, 'statWithoutArchiveLock').mockImplementation(readShare)
    vi.spyOn(fs, 'stat').mockImplementation(readShare)
    await expect(
      openDirectoryInFileManager('/home/me/repo', 'runtime:wsl-ubuntu')
    ).resolves.toEqual({ ok: true })
    expect(launch).toHaveBeenCalledWith(unc)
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

  it('refuses a macOS app bundle even though stat reports a directory', async () => {
    const bundle = join(directory, 'Example.app')
    mkdirSync(bundle)
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    await expect(openDirectoryInFileManager(bundle, 'local')).resolves.toEqual({
      ok: false,
      reason: 'not-directory'
    })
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
      expect(launch).toHaveBeenCalledWith(repo)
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

  it('fails closed when the system opener reports or throws an error', async () => {
    launch.mockResolvedValueOnce('Failed').mockRejectedValueOnce(new Error('Failed'))
    const failure = { ok: false, reason: 'launch-failed' }
    await expect(openDirectoryInFileManager(directory, 'local')).resolves.toEqual(failure)
    await expect(openDirectoryInFileManager(directory, 'local')).resolves.toEqual(failure)
  })
})
