import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { PRODUCT_NAME } from './product-identity'

export function getPlatformUserDataPath(
  platform: NodeJS.Platform = process.platform,
  homeDir = homedir()
): string {
  if (platform === 'darwin') {
    return join(homeDir, 'Library', 'Application Support', PRODUCT_NAME)
  }
  if (platform === 'win32') {
    return join(process.env.APPDATA?.trim() || join(homeDir, 'AppData', 'Roaming'), PRODUCT_NAME)
  }
  return join(process.env.XDG_CONFIG_HOME?.trim() || join(homeDir, '.config'), PRODUCT_NAME)
}

export function userDataOverride(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
  homeDir = homedir()
): string | undefined {
  const path = env.ORCA_USER_DATA_PATH
  if (path && platform === 'darwin') {
    const official = join(homeDir, 'Library', 'Application Support', 'Orca').toLowerCase()
    const actual = resolve(path).toLowerCase()
    if (actual === official || actual.startsWith(`${official}/`)) {
      return undefined
    }
  }
  return path || undefined
}
