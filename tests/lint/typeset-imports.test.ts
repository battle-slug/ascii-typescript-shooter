import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { format, scanTypesetImports } from './scan.ts';

const at = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const FIXTURES = at('../fixtures/lint/typeset/core');
const CORE = at('../../src/core');

// The R21 size gate measures typeset/* in a library build: it must not pull in
// the sim or the caster. Contract types come through `import type` only.
describe('typeset import lint', () => {
  it('flags exactly the planted value imports of sim/* and render/caster.ts from typeset/*', () => {
    expect(scanTypesetImports(FIXTURES).map(format).sort()).toEqual(
      [
        'typeset/imports.ts:1:typeset-imports-sim', // import { stepSim }
        'typeset/imports.ts:3:typeset-imports-caster', // import { castFrame }
        'typeset/imports.ts:5:typeset-imports-caster', // import { type Pose } keeps a side-effect import
        'typeset/imports.ts:8:typeset-imports-sim', // export { … } from
        'typeset/imports.ts:10:typeset-imports-caster', // multi-line import
      ].sort(),
    );
  });

  it('src/core is clean', () => {
    expect(scanTypesetImports(CORE).map(format).sort()).toEqual([]);
  });
});
