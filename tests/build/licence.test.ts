// LICENSE, public/LICENSES.txt and package.json carry the game's one licence.
// LICENSE is the whole MIT License text, word for word as GitHub's template
// has it (MIT below), with battle-slug's copyright line; public/LICENSES.txt,
// which Vite copies next to the page, holds that text verbatim under its line
// "The game itself is under the MIT License:" and above its third-party
// notices; package.json says "license": "MIT". The Spleen font notice in
// public/LICENSES.txt has its own test (tests/font/credits.test.ts).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (rel: string): string => readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), 'utf8');
const LICENSE = read('LICENSE');
const NOTICES = read('public/LICENSES.txt');
/** LICENSE's lines, without the final newline. */
const LINES = LICENSE.trimEnd().split('\n');
/** The whole MIT License text in GitHub's template wording, with the game's copyright line: LICENSE, byte for byte. */
const MIT = [
  'MIT License',
  '',
  'Copyright (c) 2026 battle-slug',
  '',
  'Permission is hereby granted, free of charge, to any person obtaining a copy',
  'of this software and associated documentation files (the "Software"), to deal',
  'in the Software without restriction, including without limitation the rights',
  'to use, copy, modify, merge, publish, distribute, sublicense, and/or sell',
  'copies of the Software, and to permit persons to whom the Software is',
  'furnished to do so, subject to the following conditions:',
  '',
  'The above copyright notice and this permission notice shall be included in all',
  'copies or substantial portions of the Software.',
  '',
  'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
  'IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,',
  'FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE',
  'AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER',
  'LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,',
  'OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE',
  'SOFTWARE.',
  '',
].join('\n');

describe('licence', () => {
  it('LICENSE is the whole MIT License text, word for word, with the line "Copyright (c) 2026 battle-slug"', () => {
    expect(LINES[0]).toBe('MIT License');
    expect(LINES).toContain('Copyright (c) 2026 battle-slug');
    expect(LICENSE).toBe(MIT);
  });

  it('LICENSE ends with the last line of the MIT disclaimer', () => {
    expect(LINES.slice(-2)).toEqual(['OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE', 'SOFTWARE.']);
  });

  it('public/LICENSES.txt holds LICENSE, verbatim, under "The game itself is under the MIT License:" and before "Third-party licenses"', () => {
    const notice = `The game itself is under the MIT License:\n\n${LICENSE}`;
    const at = NOTICES.indexOf(notice);
    expect(at, 'the line, a blank line, then the text of LICENSE').toBeGreaterThanOrEqual(0);
    const third = NOTICES.indexOf('Third-party licenses');
    expect(third, 'the third-party heading').toBeGreaterThanOrEqual(0);
    expect(at + notice.length, 'the notice ends before the heading').toBeLessThanOrEqual(third);
  });

  it('package.json says "license": "MIT"', () => {
    const pkg = JSON.parse(read('package.json')) as { license?: unknown };
    expect(pkg.license).toBe('MIT');
  });
});
