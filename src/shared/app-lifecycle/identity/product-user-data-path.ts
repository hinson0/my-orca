import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { IS_OFFICIAL_ORCA_DISTRIBUTION, PRODUCT_NAME } from './product-identity'

function platformUserDataPath(
  appName: string,
  platform: NodeJS.Platform,
  homeDir: string,
  env: NodeJS.ProcessEnv
): string {
  if (platform === 'darwin') {
    return join(homeDir, 'Library', 'Application Support', appName)
  }
  if (platform === 'win32') {
    return join(env.APPDATA?.trim() || join(homeDir, 'AppData', 'Roaming'), appName)
  }
  return join(env.XDG_CONFIG_HOME?.trim() || join(homeDir, '.config'), appName)
}

export function getPlatformUserDataPath(
  platform: NodeJS.Platform = process.platform,
  homeDir = homedir(),
  env: NodeJS.ProcessEnv = process.env
): string {
  return platformUserDataPath(PRODUCT_NAME, platform, homeDir, env)
}

/** Ignore an official Orca userData path inherited from an official Orca shell. */
export function userDataOverride(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
  homeDir = homedir()
): string | undefined {
  const path = env.ORCA_USER_DATA_PATH?.trim()
  if (!path) {
    return undefined
  }
  if (!IS_OFFICIAL_ORCA_DISTRIBUTION) {
    const rawOfficial = platformUserDataPath('Orca', platform, homeDir, env)
    const caseInsensitive = platform === 'darwin' || platform === 'win32'
    const official = caseInsensitive ? rawOfficial.toLowerCase() : rawOfficial
    const normalized = resolve(path)
    const actual = caseInsensitive ? normalized.toLowerCase() : normalized
    const prefix = official.endsWith(sep) ? official : `${official}${sep}`
    if (actual === official || actual.startsWith(prefix)) {
      return undefined
    }
  }
  return path
}
