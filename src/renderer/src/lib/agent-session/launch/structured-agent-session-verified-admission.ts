import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

const VERIFIED_HOST_ADMISSION_TTL_MS = 2_000

const verifiedHostAdmissions = new Map<
  string,
  { seedOptions: Readonly<Record<string, string>> | undefined; expiresAt: number }
>()

function verifiedHostAdmissionKey(
  target: RuntimeClientTarget,
  worktree: string,
  agent: string,
  resumeProviderSessionId?: string
): string {
  const hostKey = target.kind === 'local' ? 'local' : `env:${target.environmentId}`
  return JSON.stringify([hostKey, worktree, agent, resumeProviderSessionId ?? ''])
}

export function recordVerifiedHostLaunchAdmission(
  target: RuntimeClientTarget,
  worktree: string,
  agent: string,
  resumeProviderSessionId: string | undefined,
  seedOptions: Readonly<Record<string, string>> | undefined
): void {
  verifiedHostAdmissions.set(
    verifiedHostAdmissionKey(target, worktree, agent, resumeProviderSessionId),
    { seedOptions, expiresAt: Date.now() + VERIFIED_HOST_ADMISSION_TTL_MS }
  )
}

export function takeVerifiedHostLaunchAdmission(
  target: RuntimeClientTarget,
  worktree: string,
  agent: string,
  resumeProviderSessionId?: string
): { seedOptions: Readonly<Record<string, string>> | undefined } | null {
  const key = verifiedHostAdmissionKey(target, worktree, agent, resumeProviderSessionId)
  const existing = verifiedHostAdmissions.get(key)
  if (!existing) {
    return null
  }
  verifiedHostAdmissions.delete(key)
  return Date.now() < existing.expiresAt ? { seedOptions: existing.seedOptions } : null
}
