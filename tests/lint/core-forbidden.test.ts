import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { format, scanForbidden } from './scan.ts';

const at = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const FIXTURES = at('../fixtures/lint/forbidden/core');
const CORE = at('../../src/core');

describe('forbidden-API lint', () => {
  it('flags exactly the planted violations in the fixtures', () => {
    expect(scanForbidden(FIXTURES).map(format).sort()).toEqual(
      [
        // Non-deterministic Math in src/core (excluding *.gen.ts).
        'math/trig.ts:4:math-banned', // Math.sin
        'math/trig.ts:5:math-banned', // Math.hypot
        'math/trig.ts:5:math-banned', // Math.log10
        'math/trig.ts:6:math-banned', // Math . exp
        'math/alias.ts:1:math-indirect', // const M = Math
        'math/alias.ts:3:math-indirect', // Math['cosh']
        'math/pow.ts:2:pow-operator',
        'math/pow.ts:5:pow-operator', // **=
        // Math.random anywhere, generated files included.
        'math/table.gen.ts:3:math-random',
        'sim/random.ts:1:math-random',
        // Wall clocks in the sim.
        'sim/clock.ts:1:sim-clock',
        'sim/clock.ts:2:sim-clock',
        'sim/clock.ts:3:sim-clock',
        // Module-level mutable bindings in render/, typeset/, cells/.
        'render/state.ts:1:module-mutable',
        'render/state.ts:2:module-mutable',
        'render/state.ts:3:module-mutable',
        'typeset/state.ts:2:module-mutable',
      ].sort(),
    );
  });

  it('a fixture containing Math.sin is flagged', () => {
    expect(scanForbidden(FIXTURES).map(format)).toContain('math/trig.ts:4:math-banned');
  });

  it('src/core is clean', () => {
    expect(scanForbidden(CORE).map(format).sort()).toEqual([]);
  });
});
