import type { StructuredLaunchAdmission } from './structured-agent-session-host-admission'

const VERIFIED_HOST_ADMISSION_TTL_MS = 2_000

declare const verifiedAdmissionBrand: unique symbol

/** Single-use capability token proving this exact launch attempt already passed host admission and permission gates. */
export class VerifiedHostLaunchAdmission {
  declare private readonly [verifiedAdmissionBrand]: true
  private consumed = false

  private constructor(
    readonly seedOptions: Readonly<Record<string, string>> | undefined,
    private readonly expiresAt: number
  ) {}

  static issue(input: {
    admission: Extract<StructuredLaunchAdmission, { kind: 'admitted' }>
    permission: { kind: 'allowed' }
    ttlMs?: number
  }): VerifiedHostLaunchAdmission {
    return new VerifiedHostLaunchAdmission(
      input.admission.seedOptions,
      Date.now() + (input.ttlMs ?? VERIFIED_HOST_ADMISSION_TTL_MS)
    )
  }

  take(now = Date.now()): { seedOptions: Readonly<Record<string, string>> | undefined } | null {
    if (this.consumed || now >= this.expiresAt) {
      this.consumed = true
      return null
    }
    this.consumed = true
    return { seedOptions: this.seedOptions }
  }
}
