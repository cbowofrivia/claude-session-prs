export type PrState = 'open' | 'merged' | 'closed'
export type ReviewState = 'approved' | 'pending' | 'changes_requested' | 'draft' | 'none'
export type ChecksState = 'passing' | 'failing' | 'running' | 'none'

export type TrackedPr = {
  url: string
  repo: string
  number: number
  title: string
  state: PrState
  review: ReviewState
  checks: ChecksState
}

declare module 'claude-code' {
  interface PluginState {
    'session-prs': { prs: TrackedPr[] }
  }
}
