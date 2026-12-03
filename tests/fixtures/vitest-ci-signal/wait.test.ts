// tests/build/scripts.test.ts runs this file as Vitest's only test, with this
// folder as Vitest's root, through tools/vitest-ci.ts, and signals the tool
// while the test waits: a signal must stop Vitest long before the minute is
// up. npm test leaves tests/fixtures out.

import { test } from 'vitest';

test('waits a minute', async () => {
  await new Promise((resolve) => setTimeout(resolve, 60_000));
}, 90_000);
