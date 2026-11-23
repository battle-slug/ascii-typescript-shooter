// el.innerHTML, cursor: none and requestPointerLock in a comment are fine.
/* So is a block comment: document.exitPointerLock(); el.style.cursor = 'none'; */
export function ok(el: HTMLElement, cursor: number): boolean {
  el.style.cursor = 'pointer';
  el.style['cursor'] = 'pointer';
  Object.assign(el.style, { cursor: 'default', pointerEvents: 'none', userSelect: 'none' });
  el.textContent = 'move the cursor, then none of it';
  el.setAttribute('aria-label', 'style');
  const b = document.createElement('button');
  b.addEventListener('pointerdown', () => b.blur());
  const hidden = el.style["cursor"] === "none";
  const html = el.outerHTML + '<b></b>';
  return el.outerHTML === b.outerHTML && el.innerText !== '' && cursor === 0 && hidden && html !== '';
}
