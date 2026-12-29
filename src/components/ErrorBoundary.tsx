/**
 * Recoverable failure boundary. A crash inside the graph pane (renderer,
 * graph library, animation scheduler) must degrade to an explicit, styled
 * failure state with a working recovery action — never a blank page.
 */

import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'

interface ErrorBoundaryProps {
  children: ReactNode
  /** Accessible name for the guarded region, surfaced in the fallback. */
  label: string
  /** Offered alongside reload when provided (e.g. reset navigation state). */
  onReset?: () => void
}

interface ErrorBoundaryState {
  error: Error | null
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Console evidence for debugging; the UI never swallows the fact it failed.
    console.error(`[ChangeScope] ${this.props.label} crashed:`, error, info.componentStack)
  }

  private reload = () => {
    window.location.reload()
  }

  render() {
    if (this.state.error) {
      return (
        <div className="error-boundary" role="alert" data-testid="error-boundary">
          <div className="error-boundary-card">
            <p className="error-boundary-title">This view hit an unexpected error.</p>
            <p className="error-boundary-detail">
              The {this.props.label} stopped rendering. Your data is local and unchanged — reloading
              restores the explorer.
            </p>
            <p className="error-boundary-cause">{this.state.error.message}</p>
            <div className="error-boundary-actions">
              {this.props.onReset && (
                <button type="button" className="ghost-button" onClick={this.props.onReset}>
                  Try overview again
                </button>
              )}
              <button type="button" className="primary-button" onClick={this.reload} data-testid="error-boundary-reload">
                Reload
              </button>
            </div>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
