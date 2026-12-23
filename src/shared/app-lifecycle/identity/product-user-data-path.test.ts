import { describe, expect, it } from 'vitest'
import { getPlatformUserDataPath, userDataOverride } from './product-user-data-path'

describe('product-user-data-path', () => {
  it('blocks inherited official Orca userData paths across platforms while preserving sibling paths', () => {
    const home = '/Users/test'
    expect(
      userDataOverride(
        { ORCA_USER_DATA_PATH: `${home}/Library/Application Support/Orca` },
        'darwin',
        home
      )
    ).toBeUndefined()
    expect(
      userDataOverride(
        { ORCA_USER_DATA_PATH: `${home}/Library/Application Support/Orca/profiles/p1` },
        'darwin',
        home
      )
    ).toBeUndefined()
    expect(
      userDataOverride(
        { ORCA_USER_DATA_PATH: `${home}/Library/Application Support/ORCA` },
        'darwin',
        home
      )
    ).toBeUndefined()
    expect(
      userDataOverride(
        { ORCA_USER_DATA_PATH: `${home}/Library/Application Support/MyOrca/../Orca` },
        'darwin',
        home
      )
    ).toBeUndefined()
    expect(
      userDataOverride(
        { ORCA_USER_DATA_PATH: `${home}/Library/Application Support/Orca-custom` },
        'darwin',
        home
      )
    ).toBe(`${home}/Library/Application Support/Orca-custom`)
    expect(userDataOverride({ ORCA_USER_DATA_PATH: '   ' }, 'darwin', home)).toBeUndefined()
    expect(userDataOverride({ ORCA_USER_DATA_PATH: '/tmp/my-profile' }, 'darwin', home)).toBe(
      '/tmp/my-profile'
    )
    expect(
      userDataOverride(
        { ORCA_USER_DATA_PATH: `${home}/.config/Orca/sub`, XDG_CONFIG_HOME: `${home}/.config` },
        'linux',
        home
      )
    ).toBeUndefined()
  })

  it('computes platform-specific MyOrca userData directories', () => {
    expect(getPlatformUserDataPath('darwin', '/Users/test', {})).toBe(
      '/Users/test/Library/Application Support/MyOrca'
    )
    expect(getPlatformUserDataPath('linux', '/home/test', {})).toBe('/home/test/.config/MyOrca')
    expect(getPlatformUserDataPath('linux', '/home/test', { XDG_CONFIG_HOME: '/xdg/config' })).toBe(
      '/xdg/config/MyOrca'
    )
    expect(getPlatformUserDataPath('win32', 'C:\\Users\\test', {})).toContain('MyOrca')
    expect(
      getPlatformUserDataPath('win32', 'C:\\Users\\test', { APPDATA: 'D:\\Roaming' })
    ).toContain('MyOrca')
  })
})
