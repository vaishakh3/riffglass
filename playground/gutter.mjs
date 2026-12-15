// Keep the source gutter proportional to the viewport even on long pastes.
export function lineNumbers(source, lines) {
  const view = source.ownerDocument.defaultView;
  let lineCount = 1, shownFirst, shownCount, offset;
  function position() {
    const style = view.getComputedStyle(source);
    const height = parseFloat(style.lineHeight);
    const top = source.scrollTop;
    // The textarea scrolls its top padding too. Keep the partially
    // visible row above the first full line, including after a jump.
    const first = Math.max(0, Math.floor((top - parseFloat(style.paddingTop)) / height));
    const count = Math.max(0, Math.min(lineCount - first, Math.ceil(source.clientHeight / height) + 2));
    if (first !== shownFirst || count !== shownCount) {
      lines.textContent = Array.from({ length: count }, (_, i) => first + i + 1).join('\n');
      shownFirst = first;
      shownCount = count;
    }
    const shift = first * height - top;
    if (shift !== offset) {
      lines.style.transform = 'translateY(' + shift + 'px)';
      offset = shift;
    }
  }

  // A gutter write during ResizeObserver delivery can leave another
  // observation pending in WebKit. Read the latest size on the next frame.
  let pending = false;
  new view.ResizeObserver(() => {
    if (pending) return;
    pending = true;
    view.requestAnimationFrame(() => {
      pending = false;
      position();
    });
  }).observe(source);
  source.addEventListener('scroll', position);

  return function refresh() {
    lineCount = 1;
    for (const _ of source.value.matchAll(/\n/g)) lineCount++;
    position();
  };
}
