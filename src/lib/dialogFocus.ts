/**
 * Focus management for modal dialogs and full-screen overlays (M7 a11y):
 * when the container opens, focus moves inside it; Tab and Shift+Tab cycle
 * among its focusable controls (the rest of the page is inert for a modal);
 * on close/unmount, focus returns to the element that had it before.
 */
import { useEffect, type RefObject } from 'react'

const FOCUSABLE = 'button, a[href], input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])'

function focusableIn(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !el.hasAttribute('disabled') && el.getClientRects().length > 0,
  )
}

export function useDialogFocus(open: boolean, containerRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (!open) return
    const container = containerRef.current
    if (!container) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null

    const first = focusableIn(container)[0] ?? container
    if (!container.contains(document.activeElement)) first.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      const list = focusableIn(container)
      if (list.length === 0) return
      event.preventDefault()
      const activeIndex = list.indexOf(document.activeElement as HTMLElement)
      const next = event.shiftKey
        ? (activeIndex <= 0 ? list.length - 1 : activeIndex - 1)
        : (activeIndex === list.length - 1 || activeIndex === -1 ? 0 : activeIndex + 1)
      list[next].focus()
    }
    container.addEventListener('keydown', onKeyDown)
    return () => {
      container.removeEventListener('keydown', onKeyDown)
      // The trigger may have been unmounted while the overlay was open (the
      // tour does this); focusing a detached node is a silent no-op.
      if (previous?.isConnected) previous.focus()
    }
  }, [open, containerRef])
}
