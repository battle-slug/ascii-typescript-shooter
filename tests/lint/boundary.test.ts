import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { format, scanBoundary } from './scan.ts';

const at = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const FIXTURES = at('../fixtures/lint/boundary/core');
const CORE = at('../../src/core');

describe('boundary lint', () => {
  it('flags exactly the planted violations in the fixtures', () => {
    expect(scanBoundary(FIXTURES).map(format).sort()).toEqual(
      [
        'imports.ts:1:web-import', // ../web/main.ts
        'imports.ts:2:node-import', // node:fs
        'imports.ts:3:vite-import', // vite
        'imports.ts:4:vite-import', // vite/client
        'imports.ts:5:bare-specifier', // lodash
        'imports.ts:6:import-extension', // ./sim/ok without .ts
        'imports.ts:8:import-meta-env',
        'imports.ts:9:dynamic-import',
        'dom.ts:2:dom-global', // window
        'dom.ts:3:dom-global', // document
        'dom.ts:4:dom-global', // globalThis
        'dom.ts:6:dom-global', // requestAnimationFrame
        'dom.ts:8:dom-global', // WebGL2RenderingContext
        'dom.ts:9:dom-global', // HTMLCanvasElement
        'dom.ts:11:dom-global', // location (reserved even as a local)
      ].sort(),
    );
  });

  it('src/core is clean', () => {
    expect(scanBoundary(CORE).map(format).sort()).toEqual([]);
  });
});
