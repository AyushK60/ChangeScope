/**
 * WebGL availability probe and the two honest fallback messages, extracted
 * from GraphView so they are unit-testable without a DOM (inject getContext).
 * No banned vocabulary; the strings state what the browser cannot do.
 */

/** Smallest surface the probe needs from a context; real WebGL satisfies it. */
export interface MinimalWebGLContext {
  getExtension(name: string): unknown
}

/**
 * Context factory by type name, injectable so tests need no canvas and no DOM.
 * The default implementation creates a fresh canvas and asks it for a context.
 */
export type GetContextLike = (type: string) => MinimalWebGLContext | null

function defaultGetContext(type: string): MinimalWebGLContext | null {
  const canvas = document.createElement('canvas')
  return (canvas.getContext(type) as MinimalWebGLContext | null) ?? null
}

/**
 * Probe WebGL support without keeping the context. Tries webgl2, then the two
 * legacy names. A context that cannot even be asked for extensions still
 * counts as available — Sigma would only fail later, into the same fallback
 * card, with the creation error spelled out.
 */
export function webglAvailable(getContext: GetContextLike = defaultGetContext): boolean {
  try {
    const context = getContext('webgl2') ?? getContext('webgl') ?? getContext('experimental-webgl')
    if (!context) return false
    const lose = context.getExtension('WEBGL_lose_context') as { loseContext(): void } | null
    lose?.loseContext()
    return true
  } catch {
    return false
  }
}

/** WebGL is refused or disabled before any renderer can exist. */
export function webglUnavailableMessage(): string {
  return 'This browser cannot start the WebGL canvas this map is drawn on (WebGL is unavailable or disabled).'
}

/** The probe passed but Sigma could not create its renderer anyway. */
export function webglCreationFailedMessage(detail: string): string {
  return `The WebGL canvas could not be created (${detail}).`
}
