/** Keep rounded ends in sync even when a browser skips restyling siblings after .hidden changes. */
export function filterSegments(items: HTMLElement[], matches: (item: HTMLElement) => boolean) {
  const visible = items.filter((item) => {
    const show = matches(item);
    item.classList.toggle('hidden', !show);
    delete item.dataset.segFirst;
    delete item.dataset.segLast;
    return show;
  });
  if (visible.length) {
    visible[0].dataset.segFirst = 'true';
    visible[visible.length - 1].dataset.segLast = 'true';
  }
  return visible.length;
}

/** Keep server defaults, deep links and programmatic resets in sync with the visual indicator. */
export function syncChoice(buttons: HTMLButtonElement[], current: HTMLButtonElement | undefined) {
  for (const button of buttons) {
    const selected = button === (current ?? buttons[0]);
    button.classList.toggle('active', selected);
    const state = button.getAttribute('role') === 'tab' ? 'aria-selected' : 'aria-pressed';
    if (button.getAttribute(state) !== String(selected)) button.setAttribute(state, String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
}

/** One Tab stop per group. Arrow keys browse without fetching data until Enter or Space. */
export function bindChoices(
  buttons: HTMLButtonElement[],
  onPick: (button: HTMLButtonElement) => void,
  signal?: AbortSignal,
  automatic = false
) {
  if (!buttons.length) return;
  syncChoice(buttons, buttons.find((button) => button.classList.contains('active')));

  for (const button of buttons) {
    button.addEventListener('click', () => {
      syncChoice(buttons, button);
      onPick(button);
    }, { signal });

    button.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const enabled = buttons.filter((item) => !item.disabled && !item.hidden);
      if (!enabled.length) return;
      const index = enabled.indexOf(button);
      let next: HTMLButtonElement;
      switch (event.key) {
        case 'ArrowLeft': next = enabled[(index + enabled.length - 1) % enabled.length]; break;
        case 'ArrowRight': next = enabled[(index + 1) % enabled.length]; break;
        case 'Home': next = enabled[0]; break;
        case 'End': next = enabled[enabled.length - 1]; break;
        default: return;
      }
      event.preventDefault();
      if (!next || next === button) return;
      button.tabIndex = -1;
      next.tabIndex = 0;
      next.focus();
      if (automatic) next.click();
    }, { signal });

    button.addEventListener('focusout', (event) => {
      if (buttons.some((item) => item === event.relatedTarget)) return;
      for (const item of buttons) item.tabIndex = item.classList.contains('active') ? 0 : -1;
    }, { signal });
  }
}
