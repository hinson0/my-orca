export type NativeChatTranscriptAgent =
  | 'claude'
  | 'codex'
  | 'copilot'
  | 'grok'
  | 'muse'
  | 'omp'
  | 'opencode'

export function resolveNativeChatTranscriptAgent(
  agent: string | null | undefined
): NativeChatTranscriptAgent | null {
  // OpenClaude writes Claude transcripts but retains distinct launch/UI identity.
  if (agent === 'claude' || agent === 'openclaude') {
    return 'claude'
  }
  if (agent === 'opencode' || agent === 'opencode2' || agent === 'zcode') {
    return 'opencode'
  }
  if (
    agent === 'codex' ||
    agent === 'copilot' ||
    agent === 'grok' ||
    agent === 'muse' ||
    agent === 'omp'
  ) {
    return agent
  }
  return null
}
