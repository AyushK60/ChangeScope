import type { RepositoryGraph } from '../graph/types'

// Wire format only. Consumers must validate unknown JSON before treating it as a history.
export const HISTORY_FORMAT = 'changescope.history.v1' as const
export const MAX_HISTORY_BYTES = 32 * 1024 * 1024
export const MAX_HISTORY_FRAMES = 20

export interface FrameMeta {
  revision: string
  committedAt: string | null
}

export type HistoryFrame = FrameMeta & (
  | { status: 'ready'; graph: RepositoryGraph }
  | { status: 'missing'; reason: 'unavailable' | 'limit' | 'cancelled' }
)

export interface HistoryBundle {
  format: typeof HISTORY_FORMAT
  origin: 'git' | 'github' | 'synthetic'
  identity: string
  frames: HistoryFrame[]
}
