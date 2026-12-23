import {
  isNearBottom,
  NATIVE_CHAT_FOLLOW_REARM_PX,
  type ScrollGeometry
} from '../../viewport/scroll/native-chat-autoscroll'

export type ReasoningScrollFade = '' | 'top' | 'bottom' | 'both'

export function shouldFollowLiveThinking(
  geometry: ScrollGeometry,
  followedTop: number | null
): boolean {
  // Another reveal can move the bottom before our own scroll event arrives.
  return geometry.scrollTop === followedTop || isNearBottom(geometry, NATIVE_CHAT_FOLLOW_REARM_PX)
}

export function reasoningScrollFade(geometry: ScrollGeometry): ReasoningScrollFade {
  const above = geometry.scrollTop > 1
  const below = geometry.scrollTop + geometry.clientHeight < geometry.scrollHeight - 1
  if (above && below) {
    return 'both'
  }
  if (above) {
    return 'top'
  }
  if (below) {
    return 'bottom'
  }
  return ''
}
