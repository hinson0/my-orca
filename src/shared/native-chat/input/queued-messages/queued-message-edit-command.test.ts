import { describe, expect, it } from 'vitest'
import {
  preparePendingSessionCommandAvailable,
  prepareQueuedMessageEditText
} from './queued-message-edit-command'

describe('pre-session and edit slash command availability', () => {
  it('keeps option and agent built-in commands in pending pre-session composers while dropping conversation-dependent commands', () => {
    const availableWithModelOptions = preparePendingSessionCommandAvailable(true)
    expect(
      [
        'model',
        'effort',
        'plan',
        'default',
        'goal',
        'grill-me',
        'browser',
        'boost',
        'clear',
        'new',
        'compact',
        'resume',
        'btw',
        'side',
        'mcp'
      ].filter(availableWithModelOptions)
    ).toEqual(['model', 'effort', 'plan', 'default', 'goal', 'grill-me', 'browser', 'boost'])

    const availableWithoutModelOptions = preparePendingSessionCommandAvailable(false)
    expect(['model', 'effort', 'goal', 'grill-me'].filter(availableWithoutModelOptions)).toEqual([
      'goal',
      'grill-me'
    ])
  })

  it('drops all host and conversation commands in bare launch or queued-edit boxes while allowing agent prompt commands', () => {
    const accepts = prepareQueuedMessageEditText('antigravity', undefined, false, false, false)
    expect(
      [
        '/goal',
        '/grill-me',
        '/plan',
        '/model',
        '/effort',
        '/clear',
        '/compact',
        '/new',
        '/resume',
        '/btw',
        '/side'
      ].filter(accepts)
    ).toEqual(['/goal', '/grill-me', '/plan'])
  })
})
