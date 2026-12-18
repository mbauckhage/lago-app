function updateSwipe(element, value) {
  element.onHorizontalSwipe = typeof value === 'function' ? value : value?.complete;
  element.onHorizontalSwipeMove = value?.move;
  element.onLeftEdgeSwipe = value?.leftEdge === true;
}

export default {
  mounted(element, binding) {
    // Capture the starting callback so a gesture cannot act on a new screen.
    let swipe;
    function reset() {
      const previous = swipe;
      swipe = null;
      if (previous?.direction) previous.move?.(0, previous.target);
      return previous;
    }
    const options = { signal: element.swipeEvents.signal };
    element.addEventListener('touchstart', event => {
      reset();
      if (!element.onHorizontalSwipe || event.touches.length !== 1 ||
          event.target.closest('input, textarea, select, [contenteditable], [data-no-horizontal-swipe]')) return;
      if (window.getSelection()?.type === 'Range') return;
      const touch = event.touches[0];
      const fromLeftEdge = touch.clientX < 24;
      const leftEdge = element.onLeftEdgeSwipe;
      if (leftEdge !== fromLeftEdge || touch.clientX > window.innerWidth - 24) return;
      // Reserve the edge only on screens with an active back action.
      if (leftEdge && event.cancelable) event.preventDefault();
      swipe = { touch, target: event.target, callback: element.onHorizontalSwipe, move: element.onHorizontalSwipeMove, direction: 0, leftEdge };
    }, { ...options, passive: false });

    element.addEventListener('touchmove', event => {
      if (!swipe) return;
      const { touch } = swipe;
      const current = event.touches[0];
      if (!current) { reset(); return; }
      const dx = current.clientX - touch.clientX;
      const dy = current.clientY - touch.clientY;
      if (event.touches.length !== 1 || current.identifier !== touch.identifier ||
          (!swipe.direction && Math.abs(dy) > 10 && Math.abs(dx) < Math.abs(dy) * 1.5)) {
        reset();
        return;
      } else if (!swipe.direction && Math.abs(dx) > 10 && Math.abs(dx) >= Math.abs(dy) * 1.5) {
        swipe.direction = Math.sign(dx);
      }
      if (swipe.direction) swipe.move?.(dx, swipe.target);
    }, { ...options, passive: true });

    element.addEventListener('touchend', event => {
      const start = reset();
      if (!start || event.touches.length || start.callback !== element.onHorizontalSwipe ||
          window.getSelection()?.type === 'Range') return;
      const end = event.changedTouches[0];
      const dx = end.clientX - start.touch.clientX;
      const dy = end.clientY - start.touch.clientY;
      if (end.identifier !== start.touch.identifier || (start.leftEdge && dx <= 0) || Math.sign(dx) !== start.direction ||
          Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      if (event.cancelable) event.preventDefault();
      start.callback(start.direction, start.target);
    }, { ...options, passive: false });

    element.addEventListener('touchcancel', reset, options);
    updateSwipe(element, binding.value);
  },
  beforeMount(element) {
    element.swipeEvents = new AbortController();
  },
  updated(element, binding) {
    updateSwipe(element, binding.value);
  },
  unmounted(element) {
    element.swipeEvents.abort();
  }
};
