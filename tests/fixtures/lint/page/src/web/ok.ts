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
  // In brackets, with or without spaces inside them: another value, a comparison and a read.
  el.style[ 'cursor' ] = 'default';
  const bracketed = el.style[ "cursor" ] === 'none' || el.style[`cursor`] !== 'none';
  const read = el.style[ 'cursor' ];
  const outer = el['outerHTML'] + el[ `outerHTML` ];
  const same = el["outerHTML"] === b[ 'outerHTML' ] || el['outerHTML'] == b.outerHTML;
  return el.outerHTML === b.outerHTML && el.innerText !== '' && cursor === 0 && hidden && html !== '' && bracketed && read !== '' && outer !== '' && same;
}
