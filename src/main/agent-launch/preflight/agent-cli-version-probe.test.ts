import { chmod, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { requireSupportedCodexCli } from '../../codex/structured/launch/codex-cli-installation-error'
import { checkAgentCliVersion, readAgentCliVersion } from './agent-cli-version-probe'
import { parseCliVersion } from '../../../shared/app-lifecycle/identity/app-version'
import { OPENCODE_MINIMUM_VERSIONS } from '../../acp/launch/acp-minimum-versions'
import { CURSOR_LAUNCH_SPEC } from '../../cursor/cursor-acp-launch-spec'

// Root and Windows ignore POSIX mode bits.
const modeBitsEnforced = process.platform !== 'win32' && process.getuid?.() !== 0

describe.runIf(modeBitsEnforced)('checkAgentCliVersion in a denied folder', () => {
  let root: string

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    root = await mkdtemp(join(tmpdir(), 'orca-cli-version-'))
    await mkdir(join(root, 'locked'), 0o000)
    await mkdir(join(root, 'unlistable'), 0o311)
    await writeFile(join(root, 'not-executable'), '#!/bin/sh\necho 1.0.0\n', { mode: 0o644 })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(['locked', 'unlistable'].map((name) => chmod(join(root, name), 0o755)))
    await rm(root, { recursive: true, force: true })
  })

  it('blames the folder only when the probe cannot enter it', async () => {
    const program = process.execPath
    expect(await checkAgentCliVersion({ program, cwd: join(root, 'locked') }, [])).toEqual({
      status: 'cwdAccessDenied',
      version: null
    })
    // Entering needs search permission alone, so here the non-executable agent is at fault.
    const unlistable = join(root, 'unlistable')
    expect(
      await checkAgentCliVersion({ program: join(root, 'not-executable'), cwd: unlistable }, [])
    ).toEqual({
      status: 'missing',
      version: null
    })
  })
})

describe.runIf(process.platform !== 'win32')('readAgentCliVersion for an agent off PATH', () => {
  let root: string
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(async () => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    root = await mkdtemp(join(tmpdir(), 'orca-cli-path-'))
    await writeFile(join(root, 'fake-agent'), '#!/bin/sh\necho fake-agent 1.2.3\n', { mode: 0o755 })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(root, { recursive: true, force: true })
  })

  it('reports a bare name missing from PATH as missing, with no warning', async () => {
    const env = { ...process.env, PATH: join(root, 'empty') }
    expect(await readAgentCliVersion({ program: 'fake-agent', cwd: root, env })).toEqual({
      version: null,
      started: false
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it('still reads a bare name on PATH', async () => {
    const env = { ...process.env, PATH: root }
    expect(await readAgentCliVersion({ program: 'fake-agent', cwd: root, env })).toEqual({
      version: '1.2.3'
    })
  })

  it('reads a bare name on a relative PATH entry under the launch cwd', async () => {
    await mkdir(join(root, 'bin'))
    await writeFile(join(root, 'bin', 'local-agent'), '#!/bin/sh\necho local-agent 2.0.0\n', {
      mode: 0o755
    })
    const env = { ...process.env, PATH: 'bin' }
    expect(await readAgentCliVersion({ program: 'local-agent', cwd: root, env })).toEqual({
      version: '2.0.0'
    })
  })

  it('reads a bare name in the launch cwd through an empty PATH entry', async () => {
    const env = { ...process.env, PATH: `${join(root, 'empty')}:` }
    expect(await readAgentCliVersion({ program: 'fake-agent', cwd: root, env })).toEqual({
      version: '1.2.3'
    })
  })

  it('still warns when an explicit path does not start', async () => {
    const program = join(root, 'gone')
    expect(await readAgentCliVersion({ program, cwd: root })).toEqual({
      version: null,
      started: false
    })
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(`${program} --version: did not start`)
    )
  })
})

describe('checkAgentCliVersion release-line policies', () => {
  it('enforces Cursor unified 2.x+ and legacy calendar floors independently', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      const probe = (
        rawOutput: string,
        minimumVersions = CURSOR_LAUNCH_SPEC.minimumVersions ?? []
      ) =>
        checkAgentCliVersion({ program: 'cursor-agent' }, minimumVersions, async () => ({
          version: parseCliVersion(rawOutput)
        }))

      expect(await probe('2025.12.31-abc123')).toEqual({
        status: 'tooOld',
        version: '2025.12.31-abc123',
        minimumVersion: '2026.10.21'
      })
      expect(await probe('2026.10.20-abc123')).toEqual({
        status: 'tooOld',
        version: '2026.10.20-abc123',
        minimumVersion: '2026.10.21'
      })
      expect(await probe('grok 0.1.7567 (abc123) [unified]')).toEqual({
        status: 'tooOld',
        version: '0.1.7567',
        minimumVersion: '2026.10.21'
      })
      expect(await probe('grok 2.0.12 (abc123, public 1.0.103) [unified]')).toEqual({
        status: 'tooOld',
        version: '2.0.12',
        minimumVersion: '2.0.13'
      })
      expect(await probe('grok 2.0.13 (c886b8920efa, public 1.0.104) [unified]')).toEqual({
        status: 'ready',
        version: '2.0.13'
      })
      expect(await probe('grok 2.0.15 (f5c6f2a85b5a, public 1.0.106) [unified]')).toEqual({
        status: 'ready',
        version: '2.0.15'
      })
      expect(await probe('grok 3.0.0 (abc123) [unified]')).toEqual({
        status: 'ready',
        version: '3.0.0'
      })
      expect(await probe('2026.10.22-27dcf5f')).toEqual({
        status: 'ready',
        version: '2026.10.22-27dcf5f'
      })

      for (const [version, status] of [
        ['1.18.30', 'tooOld'],
        ['1.18.31', 'ready'],
        ['2.0.13', 'tooOld'],
        ['2.0.14', 'ready'],
        ['3.0.0', 'ready']
      ]) {
        expect(await probe(version, OPENCODE_MINIMUM_VERSIONS)).toMatchObject({ status })
      }
    } finally {
      warn.mockRestore()
      info.mockRestore()
    }
  })
})

describe.runIf(process.platform !== 'win32')(
  'checkAgentCliVersion fingerprint cache invariants',
  () => {
    let root: string

    beforeEach(async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(console, 'info').mockImplementation(() => {})
      root = await mkdtemp(join(tmpdir(), 'orca-cli-cache-'))
    })

    afterEach(async () => {
      vi.useRealTimers()
      vi.restoreAllMocks()
      await chmod(join(root, 'locked'), 0o755).catch(() => {})
      await rm(root, { recursive: true, force: true })
    })

    it('isolates script prefixArgs, never caches tooOld or stale dynamic wrappers, and preserves cwdAccessDenied', async () => {
      // 1. Same interpreter (`node`) with distinct script prefixArgs never collides.
      const scriptA = join(root, 'cli-a.mjs')
      const scriptB = join(root, 'cli-b.mjs')
      await writeFile(scriptA, 'console.log("tool-a 1.1.0")\n')
      await writeFile(scriptB, 'console.log("tool-b 2.2.0")\n')
      expect(
        await checkAgentCliVersion(
          { program: process.execPath, prefixArgs: [scriptA], cwd: root },
          []
        )
      ).toEqual({ status: 'ready', version: '1.1.0' })
      expect(
        await checkAgentCliVersion(
          { program: process.execPath, prefixArgs: [scriptB], cwd: root },
          []
        )
      ).toEqual({ status: 'ready', version: '2.2.0' })

      // 2. Dynamic wrapper whose own file metadata never changes: initial `tooOld` is never cached,
      //    and a cached `ready` expires after the short dynamic-wrapper TTL when target changes.
      const versionTxt = join(root, 'current-version.txt')
      const dynamicWrapper = join(root, 'dynamic-wrapper')
      await writeFile(versionTxt, '1.5.0\n')
      await writeFile(dynamicWrapper, `#!/bin/sh\ncat "${versionTxt}"\n`, { mode: 0o755 })
      const fixedTime = new Date(1_700_000_000_000)
      await utimes(dynamicWrapper, fixedTime, fixedTime)

      expect(await checkAgentCliVersion({ program: dynamicWrapper, cwd: root }, ['2.0.0'])).toEqual(
        {
          status: 'tooOld',
          version: '1.5.0',
          minimumVersion: '2.0.0'
        }
      )
      // Upgrade underlying target without touching `dynamicWrapper` mtime/size: immediately ready.
      let nowMs = 1_700_000_000_000
      vi.spyOn(Date, 'now').mockImplementation(() => nowMs)
      await writeFile(versionTxt, '2.1.0\n')
      expect(await checkAgentCliVersion({ program: dynamicWrapper, cwd: root }, ['2.0.0'])).toEqual(
        {
          status: 'ready',
          version: '2.1.0'
        }
      )

      await writeFile(versionTxt, '2.2.0\n')
      expect(await checkAgentCliVersion({ program: dynamicWrapper, cwd: root }, ['2.0.0'])).toEqual(
        {
          status: 'ready',
          version: '2.1.0'
        }
      )
      const otherCwd = join(root, 'other-cwd')
      await mkdir(otherCwd, { recursive: true })
      expect(
        await checkAgentCliVersion({ program: dynamicWrapper, cwd: otherCwd }, ['2.0.0'])
      ).toEqual({
        status: 'ready',
        version: '2.2.0'
      })
      nowMs += 2_001
      expect(await checkAgentCliVersion({ program: dynamicWrapper, cwd: root }, ['2.0.0'])).toEqual(
        {
          status: 'ready',
          version: '2.2.0'
        }
      )

      // Codex launch check never caches `tooOld` versions either.
      await writeFile(versionTxt, 'codex-cli 0.1.0\n')
      await expect(
        requireSupportedCodexCli({ program: dynamicWrapper, cwd: root })
      ).rejects.toThrow()
      await writeFile(versionTxt, 'codex-cli 0.167.0\n')
      expect(await requireSupportedCodexCli({ program: dynamicWrapper, cwd: root })).toBe('0.167.0')

      // 3. Static wrapper (`exec node .../entry.mjs` + `package.json`) invalidates on mtime/size change
      //    and still checks `cwd` search permission (`X_OK`) on cache hits.
      const pkgDir = join(root, 'pkg')
      await mkdir(pkgDir, { recursive: true })
      const entryJs = join(pkgDir, 'entry.mjs')
      const staticCli = join(pkgDir, 'static-cli')
      await writeFile(join(pkgDir, 'package.json'), '{"name":"static-cli","version":"2.1.0"}\n')
      await writeFile(entryJs, 'console.log("static-cli 2.1.0")\n')
      await writeFile(staticCli, `#!/bin/sh\nexec "${process.execPath}" "${entryJs}" "$@"\n`, {
        mode: 0o755
      })
      expect(await checkAgentCliVersion({ program: staticCli, cwd: root }, ['2.0.0'])).toEqual({
        status: 'ready',
        version: '2.1.0'
      })

      if (modeBitsEnforced) {
        const locked = join(root, 'locked')
        await mkdir(locked, 0o000)
        expect(await checkAgentCliVersion({ program: staticCli, cwd: locked }, ['2.0.0'])).toEqual({
          status: 'cwdAccessDenied',
          version: null
        })

        // Concurrent cold probe starting in an unreadable cwd must not poison a healthy cwd caller.
        const concurrentCli = join(pkgDir, 'concurrent-cli')
        await writeFile(
          concurrentCli,
          `#!/bin/sh\nexec "${process.execPath}" "${entryJs}" "$@"\n`,
          {
            mode: 0o755
          }
        )
        const [fromLocked, fromHealthy] = await Promise.all([
          checkAgentCliVersion({ program: concurrentCli, cwd: locked }, ['2.0.0']),
          checkAgentCliVersion({ program: concurrentCli, cwd: root }, ['2.0.0'])
        ])
        expect(fromLocked).toEqual({ status: 'cwdAccessDenied', version: null })
        expect(fromHealthy).toEqual({ status: 'ready', version: '2.1.0' })
      }

      await writeFile(entryJs, 'console.log("static-cli 2.4.0")\n')
      await writeFile(join(pkgDir, 'package.json'), '{"name":"static-cli","version":"2.4.0"}\n')
      const bumped = new Date(Date.now() + 5_000)
      await utimes(entryJs, bumped, bumped)
      expect(await checkAgentCliVersion({ program: staticCli, cwd: root }, ['2.0.0'])).toEqual({
        status: 'ready',
        version: '2.4.0'
      })
    })
  }
)
