// .github/workflows/ci.yml: a step that pipes a check into another command
// (`gate | tee gate.json`) only fails with the check under pipefail. GitHub
// runs an unspecified shell as `bash -e {0}` (no pipefail); only an explicit
// `shell: bash` runs `bash --noprofile --norc -eo pipefail {0}`.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const FILE = fileURLToPath(new URL('../../.github/workflows/ci.yml', import.meta.url));
const TEXT = readFileSync(FILE, 'utf8');

/** The `run:` lines that pipe one command into another (a `|` that is not `||`), outside comments. */
const pipedRuns = (text: string): string[] =>
  text
    .split('\n')
    .filter((l) => /^\s*-?\s*run:/.test(l))
    .filter((l) => /(^|[^|])\|([^|]|$)/.test(l.replace(/^\s*-?\s*run:/, '')));

describe('ci.yml', () => {
  it('pipes the Stage 1 gate into tee (the case this guards)', () => {
    expect(pipedRuns(TEXT).some((l) => l.includes('gate:stage1') && l.includes('tee'))).toBe(true);
  });

  it('runs every step under `shell: bash` (pipefail), so a piped check fails its step', () => {
    // The workflow-wide default, at column 0 then two and four spaces.
    expect(TEXT).toMatch(/^defaults:\n {2}run:\n {4}shell: bash\s*$/m);
  });
});
