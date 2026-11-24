// Hidden cursors, and the HTML and style APIs the built page's CSP rejects.
export function hide(el: HTMLElement): void {
  el.style.cursor = 'none';
  Object.assign(el.style, { cursor: 'none' });
  el.style.cssText = 'position: fixed; cursor:none';
  el.style.setProperty('cursor', 'NONE');
  el.style['cursor'] = 'none';
  el.style["cursor"] = "none";
  el.innerHTML = '<b>bold</b>';
  el.outerHTML = '<i></i>';
  el.outerHTML += '<u></u>';
  el.insertAdjacentHTML('beforeend', '<p></p>');
  el.setAttribute('style', 'color: red');
  document.head.append(document.createElement('style'));
  document.adoptedStyleSheets = [];
  el.style[ 'cursor' ] = 'none';
  el['outerHTML'] = '<i></i>';
  el["outerHTML"] += '<u></u>';
  el[`outerHTML`] = '<s></s>';
  el[ 'outerHTML' ] += '<q></q>';
}
