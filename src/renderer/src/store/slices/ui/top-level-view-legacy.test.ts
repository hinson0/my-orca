import { describe, expect, it } from 'vitest'
import { TopLevelViewSchema } from '../../../../../shared/rpc-contract/client-ui/client-ui-params'
import { sanitizeHydratedActiveView } from './ui-slice-hydration-sanitizers'

describe('legacy quick-composer activeView coercion', () => {
  it('coerces retired quick-composer view to terminal across RPC and hydration', () => {
    expect(TopLevelViewSchema.parse('quick-composer')).toBe('terminal')
    expect(sanitizeHydratedActiveView('quick-composer' as never, false)).toBe('terminal')
  })
})
