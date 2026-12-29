/**
 * Minimal ambient typings for the Node builtins used by test-only code (the
 * Python oracle runs `python -I -c` with the stdlib ast module over our own
 * fixture text). The project is browser-first and does not carry @types/node;
 * these narrow declarations avoid adding a dependency.
 */

declare module 'node:child_process' {
  export interface ExecFileSyncOptions {
    /** Stdin payload passed to the child process. */
    input?: string
    encoding?: string
    timeout?: number
    stdio?: 'pipe' | 'ignore' | 'inherit'
  }
  /** Returns the child's stdout (as text when `encoding` is given). */
  export function execFileSync(
    command: string,
    args?: readonly string[],
    options?: ExecFileSyncOptions,
  ): string
}
