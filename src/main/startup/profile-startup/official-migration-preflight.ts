import { IS_OFFICIAL_ORCA_DISTRIBUTION } from '../../../shared/app-lifecycle/identity/product-identity'
import { applyPendingOfficialMigration } from '../../official-migration'
import type { ProfileStateRuntimeAdmission } from '../../persistence/profile-state/access/profile-state-access'
import { isOrcadSidecarLaunch } from '../../window/activation/foreground-activation-policy'
import { handleMainProcessPreflightFailure } from '../main-process-preflight-failure'
import { mainProcessState as state } from '../main-process-state'

/** Keep pre-ready JSON reads under admission. Defer cross-profile moves until migration has finished. */
export function prepareProfileStartup(
  admit: () => ProfileStateRuntimeAdmission,
  recoverMoves: () => void
): () => Promise<boolean> {
  if (IS_OFFICIAL_ORCA_DISTRIBUTION || state.isServeMode || isOrcadSidecarLaunch()) {
    recoverMoves()
    return async () => true
  }

  return async () => {
    try {
      const applied = await applyPendingOfficialMigration(() => {
        state.profileStateAdmission?.release()
        state.profileStateAdmission = undefined
      })
      if (state.isQuitting) {
        return false
      }
      if (applied) {
        state.profileStateAdmission = admit()
      }
      recoverMoves()
      return true
    } catch (error) {
      handleMainProcessPreflightFailure(error)
      return false
    }
  }
}
