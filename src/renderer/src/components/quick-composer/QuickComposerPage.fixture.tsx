import { defineFixture } from '../../component-fixtures/component-fixture'
import { updateNativeChatComposerDraft } from '../native-chat/drafts/native-chat-composer-draft-store'
import QuickComposerPage from './QuickComposerPage'
import { QUICK_COMPOSER_DRAFT_SCOPE_KEY } from './quick-composer-context'
import { useQuickComposerStore } from './quick-composer-store'

function installSeededQuickComposerRuntime() {
  Reflect.set(window.api, 'runtime', {
    ...window.api.runtime,
    call: async ({ method }: { method: string }) => {
      if (method === 'agentSession.modelCatalog') {
        return {
          ok: true,
          result: {
            origin: 'probe',
            models: [
              {
                id: 'gemini-neon',
                label: 'Gemini Neon',
                isDefault: true,
                efforts: [
                  { value: 'low', label: 'Low' },
                  { value: 'high', label: 'High' }
                ]
              }
            ]
          }
        }
      }
      if (method === 'agentSession.commands') {
        return {
          ok: true,
          result: {
            commands: [
              {
                name: 'goal',
                kind: 'command',
                description: 'Run until the specified goal is completely finished.',
                builtin: true
              },
              {
                name: 'grill-me',
                kind: 'command',
                description: 'Interview me to align on a plan.',
                builtin: true
              },
              {
                name: 'compact',
                kind: 'command',
                description:
                  'Compact the conversation now (summarize history to free up the context window).',
                builtin: true
              }
            ]
          }
        }
      }
      if (method === 'skills.discover') {
        return {
          ok: true,
          result: {
            scannedAt: 1,
            sources: [
              {
                id: 'shared-home',
                label: 'User skills',
                path: '/Users/demo/.agents/skills',
                sourceKind: 'home',
                providers: ['agent-skills'],
                owner: null,
                exists: true
              }
            ],
            skills: [
              {
                id: 'skill-my-interview',
                name: 'my-interview',
                description: 'Align intent one question at a time before writing specs or code',
                providers: ['agent-skills'],
                sourceKind: 'home',
                sourceLabel: 'User skills',
                rootPath: '/Users/demo/.agents/skills',
                directoryPath: '/Users/demo/.agents/skills/my-interview',
                skillFilePath: '/Users/demo/.agents/skills/my-interview/SKILL.md',
                installed: true,
                updatedAt: 1
              },
              {
                id: 'skill-archify',
                name: 'archify',
                description: 'Create validated architecture and workflow diagrams',
                providers: ['agent-skills'],
                sourceKind: 'home',
                sourceLabel: 'User skills',
                rootPath: '/Users/demo/.agents/skills',
                directoryPath: '/Users/demo/.agents/skills/archify',
                skillFilePath: '/Users/demo/.agents/skills/archify/SKILL.md',
                installed: true,
                updatedAt: 1
              }
            ]
          }
        }
      }
      return { ok: false, error: { code: 'runtime_unavailable', message: method } }
    }
  })
}

export const homeSlashMenu = defineFixture({
  width: 840,
  setup: () => {
    installSeededQuickComposerRuntime()
    useQuickComposerStore.setState({
      target: { kind: 'home', hostId: 'local' },
      agent: 'antigravity',
      sessionOptions: { model: 'gemini-neon', effort: 'high' },
      notice: null
    })
    updateNativeChatComposerDraft(QUICK_COMPOSER_DRAFT_SCOPE_KEY, { text: '/' }, 'immediate')
  },
  render: () => (
    <div className="relative flex h-[640px] w-full flex-col">
      <QuickComposerPage />
    </div>
  ),
  interact: async (frame) => {
    const doc = frame.ownerDocument
    for (let attempt = 0; attempt < 60; attempt += 1) {
      if (doc.querySelector('[role="listbox"]') && doc.body.textContent?.includes('my-interview')) {
        break
      }
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
  }
})

export const homeModelPickerFromSlash = defineFixture({
  width: 840,
  setup: () => {
    installSeededQuickComposerRuntime()
    useQuickComposerStore.setState({
      target: { kind: 'home', hostId: 'local' },
      agent: 'antigravity',
      sessionOptions: { model: 'gemini-neon', effort: 'high' },
      notice: null
    })
    updateNativeChatComposerDraft(QUICK_COMPOSER_DRAFT_SCOPE_KEY, { text: '/model' }, 'immediate')
  },
  render: () => (
    <div className="relative flex h-[640px] w-full flex-col">
      <QuickComposerPage />
    </div>
  ),
  interact: async (frame) => {
    const doc = frame.ownerDocument
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const editor = doc.querySelector<HTMLElement>('textarea, [contenteditable="true"]')
      if (editor && doc.querySelector('[role="listbox"]')) {
        editor.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
        )
        break
      }
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (doc.body.textContent?.includes('Gemini Neon') && !doc.querySelector('[role="listbox"]')) {
        break
      }
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
  }
})

export const claudePlanModeFromSlash = defineFixture({
  width: 840,
  setup: () => {
    installSeededQuickComposerRuntime()
    useQuickComposerStore.setState({
      target: { kind: 'home', hostId: 'local' },
      agent: 'claude',
      sessionOptions: {},
      notice: null
    })
    updateNativeChatComposerDraft(QUICK_COMPOSER_DRAFT_SCOPE_KEY, { text: '/plan' }, 'immediate')
  },
  render: () => (
    <div className="relative flex h-[640px] w-full flex-col">
      <QuickComposerPage />
    </div>
  ),
  interact: async (frame) => {
    const doc = frame.ownerDocument
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const editor = doc.querySelector<HTMLElement>('textarea, [contenteditable="true"]')
      if (editor && doc.querySelector('[role="listbox"]')) {
        editor.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
        )
        break
      }
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (
        useQuickComposerStore.getState().sessionOptions.interactionMode === 'plan' &&
        !doc.querySelector('[role="listbox"]')
      ) {
        break
      }
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
  }
})

export const sshRepoSlashMenu = defineFixture({
  width: 840,
  store: {
    repos: [
      {
        id: 'ssh-repo',
        path: '/home/dev/app',
        displayName: 'remote-app',
        badgeColor: '#2563eb',
        addedAt: 1,
        connectionId: 'dev-box',
        executionHostId: 'ssh:dev-box'
      }
    ],
    sshTargetLabels: new Map([['dev-box', 'dev-box']])
  },
  setup: () => {
    installSeededQuickComposerRuntime()
    useQuickComposerStore.setState({
      target: { kind: 'git', hostId: 'ssh:dev-box', repoId: 'ssh-repo', mode: 'new' },
      agent: 'claude',
      sessionOptions: {},
      notice: null
    })
    updateNativeChatComposerDraft(QUICK_COMPOSER_DRAFT_SCOPE_KEY, { text: '/' }, 'immediate')
  },
  render: () => (
    <div className="relative flex h-[640px] w-full flex-col">
      <QuickComposerPage />
    </div>
  ),
  interact: async (frame) => {
    const doc = frame.ownerDocument
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (doc.querySelector('[role="listbox"]')) {
        break
      }
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
  }
})
