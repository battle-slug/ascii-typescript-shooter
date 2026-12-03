// File names in tools/ on Windows
// (docs/solutions/test-failures/ci-not-recognized-on-windows-npm-scripts-20261203.md).
// There node:path, fileURLToPath and the paths built from them use '\', so a
// tool that cut a path at its last '/' kept all of it: tools/flash-check.ts
// named each run by its replay's whole path, so `npm run flash` never judged
// stress-arena at the headroom gain (its header), and tools/lib/cli.ts began
// each message with the tool's whole path. A tool takes a file's name with
// basename (lib/files.ts replayName), which splits at either separator there.
//
// The control: the scan finds the cuts the two tools made before.

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TOOLS = fileURLToPath(new URL('../../tools/', import.meta.url));

/** The places in TypeScript source that cut a path at its last '/'. */
const cuts = (text: string): string[] => text.match(/\.replace\(\/\^\.\*\\\/\/|\.split\('\/'\)\.(?:pop|at)\(|\.lastIndexOf\('\/'\)/g) ?? [];

describe('tools/', () => {
  it("never cuts a path at its last '/', which a Windows path does not use", () => {
    const files = readdirSync(TOOLS, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(20);
    expect(files.flatMap((f) => cuts(readFileSync(`${TOOLS}${f}`, 'utf8')).map((c) => `${f}: ${c}`))).toEqual([]);
  });

  it('negative control: the cuts tools/flash-check.ts and tools/lib/cli.ts made before', () => {
    expect(cuts("return { name: path.replace(/^.*\\//, '').replace(/\\.replay\\.txt$/, ''), replay, level };")).toEqual(['.replace(/^.*\\//']);
    expect(cuts("const name = fileURLToPath(metaUrl).replace(/^.*\\//, '').replace(/\\.ts$/, '');")).toEqual(['.replace(/^.*\\//']);
    expect(cuts("const base = path.split('/').pop();")).toHaveLength(1);
    expect(cuts("return { name: replayName(path), replay, level };")).toEqual([]);
  });
});
