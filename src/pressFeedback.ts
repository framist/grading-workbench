/** Animate only after a native activation reaches the workbench. The control owns its action. */
export function installPressFeedback() {
  const preference = window.matchMedia('(prefers-reduced-motion: no-preference)');
  const playing = new Map<HTMLElement, Animation>();
  function settle(control: HTMLElement) {
    if (!preference.matches || !control.isConnected || !control.closest('.immersive-desk, .modal') ||
        control.closest('[inert], [aria-disabled="true"]') || control.matches(':disabled') ||
        typeof control.animate !== 'function') return;
    playing.get(control)?.cancel();
    const animation = control.animate([
      { '--desk-key-travel': '2.5px', '--desk-key-ink': '.7', easing: 'cubic-bezier(.18,.78,.32,1)' },
      { '--desk-key-travel': '-.8px', '--desk-key-ink': '.36', offset: .6, easing: 'ease-out' },
      { '--desk-key-travel': '0px', '--desk-key-ink': '0' },
    ], { id: 'desk-press-release', duration: 215 });
    playing.set(control, animation);
    animation.onfinish = animation.oncancel = () => {
      if (playing.get(control) === animation) playing.delete(control);
    };
  }

  function clicked(event: MouseEvent) {
    if (event.defaultPrevented || event.button !== 0 || !(event.target instanceof Element)) return;
    const control = event.target.closest<HTMLElement>('button, summary');
    if (control) settle(control);
  }
  function rangeTile(target: EventTarget | null) {
    return target instanceof HTMLInputElement && target.matches('.range-page input:enabled')
      ? target.closest<HTMLElement>('.range-page') : null;
  }
  function changed(event: Event) {
    // A label click can forward a second click to its checkbox. Only the committed change counts.
    const tile = rangeTile(event.target);
    if (tile) settle(tile);
  }
  function rangeKey(event: KeyboardEvent) {
    // PageRangePicker handles Enter and Shift+Space itself, without a native change event.
    if (event.repeat || !event.defaultPrevented ||
        !(event.key === 'Enter' || (event.key === ' ' && event.shiftKey))) return;
    const tile = rangeTile(event.target);
    if (tile) settle(tile);
  }
  function stop() {
    for (const animation of playing.values()) animation.cancel();
    playing.clear();
  }
  document.addEventListener('click', clicked);
  document.addEventListener('change', changed);
  document.addEventListener('keydown', rangeKey);
  preference.addEventListener('change', stop);
  return () => {
    document.removeEventListener('click', clicked);
    document.removeEventListener('change', changed);
    document.removeEventListener('keydown', rangeKey);
    preference.removeEventListener('change', stop);
    stop();
  };
}
