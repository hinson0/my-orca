import { describe, expect, it, vi } from 'vitest'
import { registerWindowsPathAccessEnvironments } from '@/lib/files/os-open/windows-path-access'
import { getComposerWorkspaceDirectory } from './native-chat-composer-workspace-directory'

describe('composer workspace directory', () => {
  it.each([
    ['/work/merrow', 'merrow'],
    ['/work/merrow/', 'merrow'],
    ['C:\\work\\merrow\\', 'merrow'],
    ['\\\\wsl.localhost\\Ubuntu\\home\\me\\merrow', 'merrow'],
    ['/', '/'],
    ['C:\\', 'C:\\']
  ])('keeps the real name and exact local target for %s', (path, name) => {
    expect(getComposerWorkspaceDirectory(path, 'Renamed', 'local', true)).toEqual({
      name,
      path,
      target: { path, hostId: 'local' }
    })
  })

  it('keeps the checkout label without a tooltip or action until a path exists', () => {
    for (const path of [undefined, '', '  ']) {
      expect(getComposerWorkspaceDirectory(path, 'Pending', 'local', true)).toEqual({
        name: 'Pending',
        path: undefined,
        target: null
      })
    }
  })

  it('keeps the path visible but inert without both a reachable owner and a desktop opener', () => {
    for (const owner of [
      'ssh:box',
      'runtime:remote',
      'runtime:unresolved-owner',
      undefined
    ] as const) {
      expect(getComposerWorkspaceDirectory('/work/repo', 'Renamed', owner, true)).toEqual({
        name: 'repo',
        path: '/work/repo',
        target: null
      })
    }
    expect(getComposerWorkspaceDirectory('/work/repo', undefined, 'local', false).target).toBeNull()
  })

  it('allows a known WSL host only on a Windows desktop', () => {
    registerWindowsPathAccessEnvironments(() => [
      {
        id: 'ubuntu',
        orcadDeployment: { kind: 'wsl', distro: 'Ubuntu', localPort: 1, remotePort: 2 }
      }
    ])
    try {
      const workspace = () =>
        getComposerWorkspaceDirectory('/repo', undefined, 'runtime:ubuntu', true)
      vi.stubGlobal('navigator', { userAgent: 'Mac' })
      expect(workspace().target).toBeNull()
      vi.stubGlobal('navigator', { userAgent: 'Windows' })
      expect(workspace().target).toEqual({ path: '/repo', hostId: 'runtime:ubuntu' })
    } finally {
      registerWindowsPathAccessEnvironments(() => [])
      vi.unstubAllGlobals()
    }
  })
})
