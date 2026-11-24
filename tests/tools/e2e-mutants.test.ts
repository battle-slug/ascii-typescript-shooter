// tools/e2e-mutants.ts, the third planned layer, checked without building:
// - every mutant's find string occurs exactly once in its module and its
//   replacement changes the module, so no mutant is a silent no-op and a
//   drifted one fails here before it fails a build;
// - the list is the planned one: each module it names is mutated, the ids are unique, and
//   each mutant names an e2e test file that exists;
// - the transform plugin replaces the one occurrence in its module only, and
//   fails the build when the string occurs 0 or 2 times, or when the module was
//   never transformed (not in the bundle);
// - the test pattern selects the test by its exact title, and the tool rejects
//   bad usage with exit 2 (the run itself builds the page: CI's chromium job).

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MUTANTS, mutantPlugin, testPattern, type Mutant } from '../../tools/e2e-mutants.ts';
import { ROOT } from '../../tools/lib/files.ts';

const occurrences = (text: string, find: string): number => text.split(find).length - 1;

/** The plugin hooks with a context whose error() throws, as the bundler's does. */
function hooks(m: Mutant): { transform: (code: string, id: string) => { code: string } | null; buildStart: () => void; buildEnd: (err?: Error) => void } {
  const p = mutantPlugin(m) as unknown as {
    transform: (this: unknown, code: string, id: string) => { code: string } | null;
    buildStart: (this: unknown) => void;
    buildEnd: (this: unknown, err?: Error) => void;
  };
  const ctx = {
    error(msg: string): never {
      throw new Error(msg);
    },
  };
  return { transform: (code, id) => p.transform.call(ctx, code, id), buildStart: () => p.buildStart.call(ctx), buildEnd: (err) => p.buildEnd.call(ctx, err) };
}

describe('the e2e mutants', () => {
  it.each(MUTANTS.map((m) => [m.id, m] as const))('%s: its find string occurs exactly once in its module, and the replacement changes it', (_, m) => {
    const text = readFileSync(join(ROOT, m.file), 'utf8');
    expect(occurrences(text, m.find), `${m.file}: ${JSON.stringify(m.find)}`).toBe(1);
    expect(m.replace).not.toBe(m.find);
    expect(text.replace(m.find, m.replace)).not.toBe(text);
    expect(existsSync(join(ROOT, 'tests/e2e', m.test.file)), `tests/e2e/${m.test.file}`).toBe(true);
    expect(m.test.title.length, 'a test title').toBeGreaterThan(0);
  });

  it("is the planned list: every module it names mutated, the bindings each, the ids unique", () => {
    const ids = MUTANTS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    const count = (file: string): number => MUTANTS.filter((m) => m.file === file).length;
    expect({
      controls: count('src/core/input/controls.ts'),
      actors: count('src/core/sim/actors.ts'),
      main: count('src/web/main.ts'),
      devices: count('src/web/input/devices.ts'),
      dialogRules: count('src/core/input/dialog.ts'),
      dialogUi: count('src/web/ui/dialog.ts'),
      copy: count('src/core/input/copy.ts'),
      weapon: count('src/core/typeset/weapon.ts'),
      session: count('src/core/session.ts'),
      shotRecord: count('src/core/render/shot-record.ts'),
      typesetter: count('src/core/typeset/typesetter.ts'),
      immortalUi: count('src/web/ui/immortal.ts'),
    }).toEqual({ controls: 7, actors: 1, main: 3, devices: 1, dialogRules: 1, dialogUi: 2, copy: 1, weapon: 1, session: 4, shotRecord: 2, typesetter: 1, immortalUi: 1 });
    expect(MUTANTS).toHaveLength(25);
    // frame()'s own first-tick flag, apart from the keyboard tick it shares with the agent's 'keys' (the rAF-loop test).
    expect(MUTANTS.find((m) => m.find === 'keyboardTick(i === 0)')).toMatchObject({ file: 'src/web/main.ts', replace: 'keyboardTick(false)', test: { file: 'frame-loop.e2e.test.ts' } });
  });

  it('the plugin replaces the one occurrence in its module, and leaves every other module alone', () => {
    const m = MUTANTS[0] as Mutant;
    const h = hooks(m);
    h.buildStart();
    const id = join(ROOT, m.file);
    const out = h.transform(`a;${m.find}b;`, `${id}?v=1`);
    expect(out?.code).toBe(`a;${m.replace}b;`);
    expect(h.transform(`a;${m.find}b;`, join(ROOT, 'src/web/main.ts.other.ts')), 'another module').toBeNull();
    expect(() => h.buildEnd()).not.toThrow();
  });

  it('negative controls: the build fails when the string occurs 0 or 2 times, or when its module was never transformed', () => {
    const m = MUTANTS[0] as Mutant;
    const id = join(ROOT, m.file);
    const h = hooks(m);
    h.buildStart();
    expect(() => h.transform('nothing to mutate', id)).toThrow(/occurs 0 times/);
    expect(() => h.transform(`${m.find}${m.find}`, id)).toThrow(/occurs 2 times/);
    const idle = hooks(m);
    idle.buildStart();
    expect(() => idle.buildEnd()).toThrow(/not in the bundle/);
    // A failed build reports its own error, not this one.
    expect(() => idle.buildEnd(new Error('another'))).not.toThrow();
  });

  it("the test pattern selects a test by its exact title: the suites, then ' > ' and the title, at the end", () => {
    const p = new RegExp(testPattern('W+D moves (0.08)'));
    expect(p.test('file > suite > W+D moves (0.08)')).toBe(true);
    expect(p.test('file > suite > KeyQ instead (W+D moves (0.08))')).toBe(false);
    expect(p.test('file > suite > W+D moves (0.08) twice')).toBe(false);
    expect(p.test('file > suite > WWD moves (0.08)')).toBe(false);
  });

  it('usage errors exit 2: an unknown flag, an unknown mutant, an unknown engine', () => {
    for (const args of [['--bogus'], ['--only', 'no-such-mutant'], ['--engine', 'firefox']]) {
      const r = spawnSync(process.execPath, [join(ROOT, 'tools/e2e-mutants.ts'), ...args, '--json'], { cwd: ROOT, encoding: 'utf8' });
      expect(r.status, args.join(' ')).toBe(2);
      expect(JSON.parse(r.stdout.trim().split('\n').at(-1) ?? '{}'), args.join(' ')).toMatchObject({ ok: false });
    }
  });
});
