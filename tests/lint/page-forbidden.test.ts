import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { format, scanPageForbidden } from './scan.ts';

const at = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const FIXTURES = at('../fixtures/lint/page');
const ROOT = at('../../');

// Keyboard only: nothing captures or hides the cursor. And the DOM APIs the
// built page's CSP rejects, which the dev server and the tests (no CSP) never
// notice. Over every .ts file in src and index.html.
describe('page lint', () => {
  it('flags exactly the planted violations in the fixtures', () => {
    expect(scanPageForbidden(FIXTURES).map(format).sort()).toEqual(
      [
        // Pointer lock, in code and in strings (event names).
        'src/web/lock.ts:3:pointer-lock', // requestPointerLock
        'src/web/lock.ts:4:pointer-lock', // exitPointerLock
        'src/web/lock.ts:5:pointer-lock', // pointerLockElement
        'src/web/lock.ts:6:pointer-lock', // 'pointerlockchange'
        'src/web/lock.ts:7:pointer-lock', // onpointerlockerror
        // Mouse look, in src/web and src/core.
        'src/web/lock.ts:8:mouse-movement', // movementX
        'src/web/lock.ts:8:mouse-movement', // movementY
        'src/core/input/look.ts:2:mouse-movement',
        'src/core/input/look.ts:2:mouse-movement',
        // A hidden cursor: the CSSOM (a property or a bracket, either quote), cssText, setProperty and CSS in index.html (any case).
        'src/web/dom.ts:3:cursor-none', // .cursor = 'none'
        'src/web/dom.ts:4:cursor-none', // { cursor: 'none' }
        'src/web/dom.ts:5:cursor-none', // cssText 'cursor:none'
        'src/web/dom.ts:6:cursor-none', // setProperty('cursor', 'NONE')
        'src/web/dom.ts:7:cursor-none', // ['cursor'] = 'none'
        'src/web/dom.ts:8:cursor-none', // ["cursor"] = "none"
        'src/web/dom.ts:16:cursor-none', // [ 'cursor' ] = 'none', spaces inside the brackets
        'index.html:8:cursor-none', // CURSOR: NONE
        'index.html:9:cursor-none', // cursor:none
        // What the CSP rejects: HTML strings (set or appended), style attributes, runtime stylesheets.
        'src/web/dom.ts:9:inner-html',
        'src/web/dom.ts:10:outer-html', // outerHTML =
        'src/web/dom.ts:11:outer-html', // outerHTML +=
        'src/web/dom.ts:12:insert-adjacent-html',
        'src/web/dom.ts:13:style-attribute',
        'src/web/dom.ts:14:style-element',
        'src/web/dom.ts:15:adopted-style-sheets',
        // outerHTML in brackets, any quote, with or without spaces inside them.
        'src/web/dom.ts:17:outer-html', // ['outerHTML'] =
        'src/web/dom.ts:18:outer-html', // ["outerHTML"] +=
        'src/web/dom.ts:19:outer-html', // [`outerHTML`] =
        'src/web/dom.ts:20:outer-html', // [ 'outerHTML' ] +=
        // An inline script in index.html is code too.
        'index.html:16:pointer-lock',
      ].sort(),
    );
  });

  it('src and index.html are clean', () => {
    expect(scanPageForbidden(ROOT).map(format).sort()).toEqual([]);
  });
});
