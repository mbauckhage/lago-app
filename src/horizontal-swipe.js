export default {
  mounted(element, binding) {
    // Capture the starting callback so a gesture cannot act on a new screen.
    let swipe;
    const options = { signal: element.swipeEvents.signal };
    element.addEventListener('touchstart', event => {
      swipe = null;
      if (!element.onHorizontalSwipe || event.touches.length !== 1 ||
          event.target.closest('input, textarea, select, [contenteditable], [data-no-horizontal-swipe]')) return;
      if (window.getSelection()?.type === 'Range') return;
      const touch = event.touches[0];
      // Leave the system's edge navigation gesture available.
      if (touch.clientX < 24 || touch.clientX > window.innerWidth - 24) return;
      swipe = { touch, callback: element.onHorizontalSwipe, direction: 0 };
    }, { ...options, passive: true });

    element.addEventListener('touchmove', event => {
      if (!swipe) return;
      const { touch } = swipe;
      const current = event.touches[0];
      const dx = current.clientX - touch.clientX;
      const dy = current.clientY - touch.clientY;
      if (event.touches.length !== 1 || current.identifier !== touch.identifier ||
          (!swipe.direction && Math.abs(dy) > 10 && Math.abs(dx) < Math.abs(dy) * 1.5)) {
        swipe = null;
      } else if (!swipe.direction && Math.abs(dx) > 10 && Math.abs(dx) >= Math.abs(dy) * 1.5) {
        swipe.direction = Math.sign(dx);
      }
    }, { ...options, passive: true });

    element.addEventListener('touchend', event => {
      const start = swipe;
      swipe = null;
      if (!start || event.touches.length || start.callback !== element.onHorizontalSwipe ||
          window.getSelection()?.type === 'Range') return;
      const end = event.changedTouches[0];
      const dx = end.clientX - start.touch.clientX;
      const dy = end.clientY - start.touch.clientY;
      if (end.identifier !== start.touch.identifier || Math.sign(dx) !== start.direction ||
          Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      if (event.cancelable) event.preventDefault();
      start.callback(start.direction);
    }, { ...options, passive: false });

    element.addEventListener('touchcancel', () => { swipe = null; }, options);
    element.onHorizontalSwipe = binding.value;
  },
  beforeMount(element) {
    element.swipeEvents = new AbortController();
  },
  updated(element, binding) {
    element.onHorizontalSwipe = binding.value;
  },
  unmounted(element) {
    element.swipeEvents.abort();
  }
};
