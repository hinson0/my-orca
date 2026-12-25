import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'

export function getChatBehaviorTranscriptEntries() {
  return {
    scrollToLatestOnSend: {
      targetSectionId: 'chat-scroll-to-latest-on-send',
      title: translate(
        'components.settings.nativeChat.scrollToLatestOnSendTitle',
        'Scroll to latest when sending'
      ),
      description: translate(
        'components.settings.nativeChat.scrollToLatestOnSendCopy',
        'Follow the reply when you send a message, even if you’ve scrolled up.'
      ),
      keywords: [
        ...translateSearchKeyword(
          'components.settings.nativeChat.scrollToLatestOnSendSearchPosition',
          'position'
        )
      ]
    },
    showLiveThinking: {
      targetSectionId: 'chat-show-live-thinking',
      title: translate(
        'components.settings.nativeChat.showLiveThinkingTitle',
        'Show live thinking and tool runs'
      ),
      description: translate(
        'components.settings.nativeChat.showLiveThinkingCopy',
        'Expand thinking and running tool groups as they arrive, and collapse them when the agent moves on.'
      ),
      keywords: [
        ...translateSearchKeyword(
          'components.settings.nativeChat.showLiveThinkingSearch',
          'reasoning',
          {
            aliases: ['thinking', 'tools', 'command', 'commands', '思考', '推理', '命令', '工具']
          }
        )
      ]
    },
    markNewMessages: {
      targetSectionId: 'chat-mark-new-messages',
      title: translate('components.settings.nativeChat.markNewMessagesTitle', 'Mark new messages'),
      description: translate(
        'components.settings.nativeChat.markNewMessagesCopy',
        'Mark where new messages start when you return. If you were at the latest message, scroll to the marker.'
      ),
      keywords: [
        ...translateSearchKeyword(
          'components.settings.nativeChat.markNewMessagesSearchUnread',
          'unread'
        )
      ]
    },
    linkPreviews: {
      targetSectionId: 'chat-link-previews',
      title: translate('components.settings.nativeChat.linkPreviewsTitle', 'Link previews'),
      description: translate(
        'components.settings.nativeChat.linkPreviewsCopy',
        'Hover over web links in chat or the terminal to preview them. The site can see Orca’s request.'
      ),
      keywords: [
        ...translateSearchKeyword(
          'components.settings.nativeChat.linkPreviewsSearchUnfurl',
          'unfurl'
        ),
        ...translateSearchKeyword(
          'components.settings.nativeChat.linkPreviewsSearchHover',
          'hover card'
        )
      ]
    }
  }
}
