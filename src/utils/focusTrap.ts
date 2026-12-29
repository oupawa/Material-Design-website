const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.closest('[inert]') || el.closest('[aria-hidden="true"]')) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    return el.offsetParent !== null || style.position === 'fixed';
  });
}

/**
 * Lightweight accessible focus trap & focus restoration for M3 Expressive modals/drawers.
 */
export function createFocusTrapController(container: HTMLElement) {
  let previousFocus: HTMLElement | null = null;
  let active = false;
  let focusTimer = 0;

  const onKeyDown = (e: KeyboardEvent) => {
    if (!active || e.key !== 'Tab') return;
    const items = getFocusableElements(container);
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const current = document.activeElement as HTMLElement | null;

    if (e.shiftKey) {
      if (!current || current === first || !container.contains(current)) {
        e.preventDefault();
        last.focus();
      }
    } else if (!current || current === last || !container.contains(current)) {
      e.preventDefault();
      first.focus();
    }
  };

  return {
    activate(initialFocus?: HTMLElement | null) {
      if (active) return;
      active = true;
      if (focusTimer) {
        window.clearTimeout(focusTimer);
        focusTimer = 0;
      }
      previousFocus =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      document.addEventListener('keydown', onKeyDown, true);
      focusTimer = window.setTimeout(() => {
        focusTimer = 0;
        if (!active) return;
        const target = initialFocus || getFocusableElements(container)[0];
        target?.focus({ preventScroll: true });
      }, 40);
    },
    deactivate(restoreFocus = true) {
      if (focusTimer) {
        window.clearTimeout(focusTimer);
        focusTimer = 0;
      }
      if (!active) return;
      active = false;
      document.removeEventListener('keydown', onKeyDown, true);
      if (restoreFocus && previousFocus && document.contains(previousFocus)) {
        try {
          previousFocus.focus({ preventScroll: true });
        } catch {}
      }
      previousFocus = null;
    },
  };
}
