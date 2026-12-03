// tests/build/scripts.test.ts runs this file as Vitest's only test, with this
// folder as Vitest's root: through tools/vitest-ci.ts, where it passes, and
// once without it, where it fails. npm test leaves tests/fixtures out.

import { expect, test } from 'vitest';

test('Vitest runs with CI=1 in its environment', () => {
  expect(process.env['CI']).toBe('1');
});
