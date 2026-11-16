// Boot stub: the rAF owner, pause mask and no-WebGL2 screen arrive in later tasks.
const root = document.getElementById('app');
if (root !== null) {
  root.textContent = __DEV_TOOLS__ ? 'glyph: scaffold (dev tools)' : 'glyph: scaffold';
}
