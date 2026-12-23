import { expect, it } from 'vitest'
import { reasoningScrollFade, shouldFollowLiveThinking } from './live-thinking-scroll'

it('keeps following across a delayed scroll event, pauses on scroll up and resumes near the end', () => {
  const viewport = { clientHeight: 120, scrollHeight: 320 }
  expect(shouldFollowLiveThinking({ ...viewport, scrollTop: 200 }, null)).toBe(true)
  expect(shouldFollowLiveThinking({ ...viewport, scrollTop: 180 }, 180)).toBe(true)
  expect(shouldFollowLiveThinking({ ...viewport, scrollTop: 160 }, 180)).toBe(false)
  expect(shouldFollowLiveThinking({ ...viewport, scrollTop: 180 }, null)).toBe(false)
  expect(shouldFollowLiveThinking({ ...viewport, scrollTop: 196 }, null)).toBe(true)
})

it('marks only overflowing edges for fade gradients', () => {
  expect(reasoningScrollFade({ clientHeight: 240, scrollHeight: 200, scrollTop: 0 })).toBe('')
  expect(reasoningScrollFade({ clientHeight: 240, scrollHeight: 400, scrollTop: 0 })).toBe('bottom')
  expect(reasoningScrollFade({ clientHeight: 240, scrollHeight: 400, scrollTop: 1 })).toBe('bottom')
  expect(reasoningScrollFade({ clientHeight: 240, scrollHeight: 400, scrollTop: 80 })).toBe('both')
  expect(reasoningScrollFade({ clientHeight: 240, scrollHeight: 400, scrollTop: 159 })).toBe('top')
  expect(reasoningScrollFade({ clientHeight: 240, scrollHeight: 400, scrollTop: 160 })).toBe('top')
})
