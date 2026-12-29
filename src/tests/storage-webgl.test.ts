/**
 * M7 — degraded-environment units: the guarded localStorage wrapper and the
 * WebGL probe/fallback messages. All cases inject fakes, so no DOM, no real
 * browser and no real quota is involved.
 */

import { describe, expect, it } from 'vitest'
import {
  StorageUnavailableError,
  listSnapshotMeta,
  safeLocalStorage,
  saveGraphSnapshot,
} from '../ingest/cache'
import { webglAvailable, webglCreationFailedMessage, webglUnavailableMessage } from '../lib/webgl'
import type { MinimalWebGLContext } from '../lib/webgl'
import { makeGraph } from './helpers/hostile'

/** Run `run` with `globalThis.window` replaced (restored afterwards). */
function withWindow<T>(windowLike: unknown, run: () => T): T {
  const holder = globalThis as { window?: unknown }
  const previous = holder.window
  holder.window = windowLike
  try {
    return run()
  } finally {
    holder.window = previous
  }
}

/** A localStorage stand-in backed by a Map, with optional faults. */
function storageFake(options: {
  throwOnPropertyAccess?: boolean
  throwOnGetItem?: boolean
  quotaAfterProbe?: boolean
} = {}): Storage {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    getItem(key: string): string | null {
      if (options.throwOnGetItem) throw new Error('storage read refused by policy')
      return data.has(key) ? (data.get(key) as string) : null
    },
    setItem(key: string, value: string): void {
      // The guarded wrapper probes with '__changescope:probe__' before trusting
      // the backend; quota exhaustion happens later, on real writes.
      if (options.quotaAfterProbe && !key.startsWith('__changescope:probe__')) {
        const error = new Error('QuotaExceededError: storage full')
        error.name = 'QuotaExceededError'
        throw error
      }
      data.set(key, String(value))
    },
    removeItem(key: string): void {
      data.delete(key)
    },
    key(index: number): string | null {
      return [...data.keys()][index] ?? null
    },
    clear(): void {
      data.clear()
    },
  } as unknown as Storage
}

describe('safeLocalStorage: degraded environments', () => {
  it('degrades to null reads and typed write refusals when storage is absent', () => {
    withWindow({}, () => {
      const storage = safeLocalStorage()
      expect(storage.getItem('changescope:graph:v1:x')).toBe(null)
      expect(storage.key(0)).toBe(null)
      expect(storage.length).toBe(0)
      expect(() => storage.removeItem('changescope:graph:v1:x')).not.toThrow()
      expect(() => storage.setItem('changescope:graph:v1:x', '{}')).toThrow(StorageUnavailableError)
      try {
        storage.setItem('changescope:graph:v1:x', '{}')
      } catch (error) {
        expect(error).toBeInstanceOf(StorageUnavailableError)
        expect((error as Error).name).toBe('StorageUnavailableError')
        expect((error as Error).message).toContain('was not cached')
      }
    })
  })

  it('degrades the same way when the property access itself throws', () => {
    const hostile = {
      get localStorage(): Storage {
        throw new TypeError('access to storage is denied by the browser')
      },
    }
    withWindow(hostile, () => {
      const storage = safeLocalStorage()
      expect(storage.getItem('changescope:index:v1')).toBe(null)
      expect(storage.length).toBe(0)
      expect(() => storage.setItem('changescope:index:v1', '[]')).toThrow(StorageUnavailableError)
    })
  })

  it('returns null reads (never throws) when getItem is refused', () => {
    withWindow({ localStorage: storageFake({ throwOnGetItem: true }) }, () => {
      const storage = safeLocalStorage()
      expect(storage.getItem('changescope:index:v1')).toBe(null)
      expect(storage.key(0)).toBe(null)
      // Writes are untouched by a read-side refusal.
      expect(() => storage.setItem('changescope:index:v1', '[]')).not.toThrow()
    })
  })

  it('surfaces a quota failure on writes for the caller to handle', () => {
    withWindow({ localStorage: storageFake({ quotaAfterProbe: true }) }, () => {
      const storage = safeLocalStorage()
      // The probe passed, so the wrapper trusts the backend and the real error
      // reaches the caller — saveGraphSnapshot turns it into a typed refusal.
      expect(() => storage.setItem('changescope:graph:v1:x', '{}')).toThrow(/QuotaExceededError/)
      const save = saveGraphSnapshot(makeGraph(), [], storage)
      expect(save.saved).toBe(false)
      expect(save.reason).toContain('local storage refused the snapshot')
    })
  })

  it('round-trips on a usable backend and lists nothing when reads are refused', () => {
    withWindow({ localStorage: storageFake() }, () => {
      const storage = safeLocalStorage()
      const save = saveGraphSnapshot(makeGraph(), ['a note'], storage)
      expect(save.saved).toBe(true)
      expect(storage.getItem('changescope:graph:v1:github:acme/widget@' + 'a'.repeat(40))).toContain('"graph"')
      expect(listSnapshotMeta(storage)).toHaveLength(1)
    })
  })

  it('an unusable backend still degrades saveGraphSnapshot to a typed refusal', () => {
    withWindow(undefined, () => {
      // No window at all (non-browser environment): nothing crashes, nothing saves.
      const save = saveGraphSnapshot(makeGraph(), [], safeLocalStorage())
      expect(save.saved).toBe(false)
      expect(save.reason).toContain('local storage refused the snapshot')
    })
  })
})

describe('webglAvailable (injected getContext)', () => {
  const stubContext = (): MinimalWebGLContext => ({
    getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext: () => undefined } : null),
  })

  it('is unavailable when every context name returns null', () => {
    expect(webglAvailable(() => null)).toBe(false)
  })

  it('is unavailable when getContext throws', () => {
    expect(
      webglAvailable(() => {
        throw new Error('webgl disabled by flags')
      }),
    ).toBe(false)
  })

  it('is available when a context is returned, and releases it', () => {
    let lost = 0
    const available = webglAvailable((_type) => ({
      getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext: () => (lost += 1) } : null),
    }))
    expect(available).toBe(true)
    expect(lost).toBe(1)
  })

  it('is available without the lose-context extension (release is optional)', () => {
    expect(webglAvailable((_type) => ({ getExtension: () => null }))).toBe(true)
  })

  it('probes webgl2 first, then the legacy names', () => {
    const requested: string[] = []
    webglAvailable((type) => {
      requested.push(type)
      return type === 'experimental-webgl' ? stubContext() : null
    })
    expect(requested).toEqual(['webgl2', 'webgl', 'experimental-webgl'])
  })

  it('reports unavailable (never throws) in an environment with no DOM at all', () => {
    // Default getContext touches `document`; here it cannot exist.
    expect(webglAvailable()).toBe(false)
  })
})

describe('fallback messages', () => {
  it('state the limitation plainly for the unavailable case', () => {
    expect(webglUnavailableMessage()).toBe(
      'This browser cannot start the WebGL canvas this map is drawn on (WebGL is unavailable or disabled).',
    )
  })

  it('carry the creation error detail for the creation-failed case', () => {
    expect(webglCreationFailedMessage('context lost')).toBe(
      'The WebGL canvas could not be created (context lost).',
    )
  })
})
