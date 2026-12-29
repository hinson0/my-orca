// Guards #35: repeat preflight, catalog, and launch checks against an unchanged static CLI must not spawn duplicate --version subprocesses.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notifyAgentCliUpdateFinished } from '../../agent-cli-update/agent-cli-update-events'
import { notifyAgentsRefreshedOnHost } from '../../preflight/agents-refreshed-on-host'
import { withSupportedCodexCli } from '../../codex/structured/launch/codex-cli-installation-error'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import { checkAgentCliVersion, readCachedAgentCliVersion } from './agent-cli-version-probe'

describe.runIf(process.platform !== 'win32')('CLI --version subprocess budget (#35)', () => {
  let root: string

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    root = await mkdtemp(join(tmpdir(), 'orca-cli-perf-'))
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(root, { recursive: true, force: true })
  })

  it('spawns at most 1 --version subprocess per parser bucket across static CLI preflight, catalog, and Codex launch checks until refresh or update', async () => {
    const countFile = join(root, 'spawns.log')
    const pkgDir = join(root, 'pkg')
    const binDir = join(pkgDir, 'bin')
    await mkdir(binDir, { recursive: true })
    await writeFile(join(pkgDir, 'package.json'), '{"name":"codex","version":"0.167.0"}\n')
    await writeFile(join(pkgDir, 'entry.js'), '// static target\n')
    const cli = join(binDir, 'codex')
    await writeFile(
      cli,
      [
        '#!/bin/sh',
        `echo x >> "${countFile}"`,
        'echo "codex-cli 0.167.0"',
        'exit 0',
        `exec node "${pkgDir}/entry.js" "$@"`
      ].join('\n'),
      { mode: 0o755 }
    )
    const spawnCount = async () =>
      (await readFile(countFile, 'utf8').catch(() => '')).split('\n').filter(Boolean).length

    expect(await checkAgentCliVersion({ program: cli, cwd: root }, ['0.136.0'])).toEqual({
      status: 'ready',
      version: '0.167.0'
    })
    expect(await checkAgentCliVersion({ program: cli, cwd: root }, ['0.136.0'])).toEqual({
      status: 'ready',
      version: '0.167.0'
    })
    expect(await readCachedAgentCliVersion({ program: cli, cwd: root, timeoutMs: null })).toEqual({
      version: '0.167.0'
    })
    expect(await spawnCount()).toBe(1)

    // Codex `withSupportedCodexCli` uses its own `parseCodexCliVersion` parser bucket once, then hits cache.
    const resolveLaunch = withSupportedCodexCli<ProviderProcessLaunch & { codexVersion?: string }>(
      async () => ({
        command: cli,
        args: ['app-server'],
        cwd: root,
        env: {},
        envToDelete: []
      })
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: resolver above ignores request fields
    const firstCodex = await resolveLaunch({} as never)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: resolver above ignores request fields
    const secondCodex = await resolveLaunch({} as never)
    expect(firstCodex.codexVersion).toBe('0.167.0')
    expect(secondCodex.codexVersion).toBe('0.167.0')
    expect(await spawnCount()).toBe(2)

    notifyAgentsRefreshedOnHost(true)
    expect(await checkAgentCliVersion({ program: cli, cwd: root }, ['0.136.0'])).toEqual({
      status: 'ready',
      version: '0.167.0'
    })
    expect(await spawnCount()).toBe(3)

    notifyAgentCliUpdateFinished('codex')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: resolver above ignores request fields
    await resolveLaunch({} as never)
    expect(await spawnCount()).toBe(4)
  })
})
