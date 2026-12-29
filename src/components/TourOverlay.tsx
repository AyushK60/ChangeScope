/**
 * Guided tour UI (M5) — a non-blocking overlay card at the bottom-left of the
 * graph pane. Steps come from buildTour (pure, graph-derived); each step
 * change navigates the REAL graph (overview / group / focus) through the
 * existing semantic machinery, so the tour shows the actual map, never a
 * mock. Keyboard: ArrowRight/ArrowLeft move, Escape closes (priority handled
 * centrally in App). Reduced motion is respected by the camera layer itself.
 */

import { useEffect, useRef } from 'react'
import { useDialogFocus } from '../lib/dialogFocus'
import type { TourStep } from '../graph/tour'
import {
  TOUR_BACK,
  TOUR_CLOSE,
  TOUR_FINISH,
  TOUR_HINT_DISMISS,
  TOUR_HINT_START,
  TOUR_HINT_TEXT,
  TOUR_NEXT,
  TOUR_NUMBERS_NOTE,
  TOUR_SKIP,
  TOUR_STEP_OF,
  TOUR_SYNTHETIC_NOTE,
  TOUR_TITLE,
} from '../graph/tourCopy'

export interface TourOverlayProps {
  step: TourStep
  stepIndex: number
  totalSteps: number
  isSynthetic: boolean
  onBack: () => void
  onNext: () => void
  onClose: () => void
}

export function TourOverlay({ step, stepIndex, totalSteps, isSynthetic, onBack, onNext, onClose }: TourOverlayProps) {
  const overlayRef = useRef<HTMLDivElement>(null)
  // Modal focus management (M7 a11y): focus moves into the overlay on mount,
  // Tab cycles inside it, and focus returns to the trigger on unmount.
  useDialogFocus(true, overlayRef)
  // Arrow-key navigation while the tour is open; Escape is handled centrally
  // in App (tour closes before a rehearsal clears or the view steps back).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        onNext()
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        onBack()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onBack, onNext])

  const isLast = stepIndex >= totalSteps - 1
  return (
    <div
      className="tour-overlay"
      data-testid="tour-overlay"
      role="region"
      aria-label={TOUR_TITLE}
      aria-live="polite"
      ref={overlayRef}
    >
      <div className="tour-header">
        <span className="tour-kicker" aria-hidden>{TOUR_TITLE.toUpperCase()}</span>
        <span className="tour-counter" data-testid="tour-counter">{TOUR_STEP_OF(stepIndex + 1, totalSteps)}</span>
        <button type="button" className="tour-close" data-testid="tour-close" onClick={onClose} aria-label={TOUR_CLOSE}>
          ×
        </button>
      </div>
      <h3 className="tour-title" data-testid="tour-title">{step.title}</h3>
      <div className="tour-body" data-testid="tour-body">
        {step.body.map((paragraph, index) => (
          <p key={index}>{paragraph}</p>
        ))}
      </div>
      {isSynthetic && (
        <p className="tour-synthetic" data-testid="tour-synthetic-note">{TOUR_SYNTHETIC_NOTE}</p>
      )}
      <p className="tour-fineprint">{TOUR_NUMBERS_NOTE}</p>
      <div className="tour-actions" role="group" aria-label="Tour controls">
        <button type="button" className="card-action tour-button" onClick={onBack} disabled={stepIndex === 0} data-testid="tour-back">
          {TOUR_BACK}
        </button>
        <button type="button" className="card-action tour-button tour-next" onClick={onNext} data-testid="tour-next">
          {isLast ? TOUR_FINISH : TOUR_NEXT}
        </button>
        <button type="button" className="tour-skip" onClick={onClose} data-testid="tour-skip">
          {TOUR_SKIP}
        </button>
      </div>
    </div>
  )
}

/** One-time, dismissible, non-blocking entry hint. localStorage failure can
 *  only cost the dismissal memory, never correctness (quota-safe by design). */
export function TourHint({
  onStart,
  onDismiss,
}: {
  onStart: () => void
  onDismiss: () => void
}) {
  return (
    <div className="tour-hint" data-testid="tour-hint" role="status">
      <p className="tour-hint-text">{TOUR_HINT_TEXT}</p>
      <div className="tour-hint-actions">
        <button type="button" className="card-action tour-hint-start" data-testid="tour-hint-start" onClick={onStart}>
          {TOUR_HINT_START}
        </button>
        <button type="button" className="tour-hint-dismiss" data-testid="tour-hint-dismiss" onClick={onDismiss} aria-label={TOUR_HINT_DISMISS}>
          Dismiss
        </button>
      </div>
    </div>
  )
}
