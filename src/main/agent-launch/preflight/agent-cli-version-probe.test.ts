import { chmod, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { requireSupportedCodexCli } from '../../codex/structured/launch/codex-cli-installation-error'
import { checkAgentCliVersion } from './agent-cli-version-probe'

const modeBitsEnforced = process.platform !== 'win32' && process.getuid?.() !== 0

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
      vi.restoreAllMocks()
      await chmod(join(root, 'locked'), 0o755).catch(() => {})
      await rm(root, { recursive: true, force: true })
    })

    it('isolates script prefixArgs, never caches tooOld or stale dynamic wrappers, and isolates cwdAccessDenied across concurrent callers', async () => {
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

      await writeFile(versionTxt, 'codex-cli 0.1.0\n')
      await expect(
        requireSupportedCodexCli({ program: dynamicWrapper, cwd: root })
      ).rejects.toThrow()
      await writeFile(versionTxt, 'codex-cli 0.167.0\n')
      expect(await requireSupportedCodexCli({ program: dynamicWrapper, cwd: root })).toBe('0.167.0')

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

        const concurrentCli = join(pkgDir, 'concurrent-cli')
        await writeFile(
          concurrentCli,
          `#!/bin/sh\nexec "${process.execPath}" "${entryJs}" "$@"\n`,
          { mode: 0o755 }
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
