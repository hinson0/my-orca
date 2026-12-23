import {
  isNearBottom,
  NATIVE_CHAT_FOLLOW_REARM_PX,
  type ScrollGeometry
} from '../../viewport/scroll/native-chat-autoscroll'

export function shouldFollowLiveThinking(
  geometry: ScrollGeometry,
  followedTop: number | null
): boolean {
  // Another reveal can move the bottom before our own scroll event arrives.
  return geometry.scrollTop === followedTop || isNearBottom(geometry, NATIVE_CHAT_FOLLOW_REARM_PX)
}
