// tools/lib/preview-server.ts: the e2e runner's page (tests/e2e) and the e2e
// mutants' (tools/e2e-mutants.ts).
//
// - serveDir serves a directory as the host does: each file with the headers of
//   every _headers rule that matches its path (public/_headers' copy, which the
//   build puts there), '/' as index.html whatever the query; _headers itself, a
//   missing file and a path outside the directory are 404, and close() frees
//   the port.
// - buildPage builds a page into a directory outside the repo under its CSP
//   (the policy stamped, its hashes the page's), its module list beside the
//   directory: the preview page with the dev tools in (the agent hook), and
//   the production page players get, dist-check clean (the agent hook and
//   every dev-only string compiled out, the font notice and the labels in),
//   with the preview build of the same tree as its control; an extra plugin
//   reaches the bundle in either mode (the mutants' transform).

import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkCsp, checkDist } from '../../tools/dist-check.ts';
import { buildPage, parseHeaders, serveDir, type BuildMode, type Served } from '../../tools/lib/preview-server.ts';

const HEADERS = readFileSync(fileURLToPath(new URL('../../public/_headers', import.meta.url)), 'utf8');
const RULES = parseHeaders(HEADERS);

/** A raw GET on a fresh connection (no keep-alive pool), path as given (fetch would normalize a `..` away). */
function get(url: string, path: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  const { hostname, port } = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request({ hostname, port, path, method: 'GET', agent: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d: string) => (body += d));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('serveDir', () => {
  let dir = '';
  let site = '';
  let served: Served;
  const HTML = '<!doctype html><title>t</title>';

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'glyph-serve-'));
    site = join(dir, 'site');
    mkdirSync(join(site, 'sub'), { recursive: true });
    writeFileSync(join(site, 'index.html'), HTML);
    writeFileSync(join(site, 'LICENSES.txt'), 'licenses');
    writeFileSync(join(site, 'sub', 'a.js'), 'export {};');
    writeFileSync(join(site, '_headers'), HEADERS);
    writeFileSync(join(dir, 'secret.txt'), 'outside');
    served = await serveDir(site);
  });
  afterAll(async () => {
    await served.close();
    // Retries: on Windows a scanner may still hold a file of the build (EBUSY, EPERM).
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("serves '/' as index.html whatever the query, on 127.0.0.1, with every header of the matching _headers rules", async () => {
    expect(new URL(served.url).hostname).toBe('127.0.0.1');
    const all = RULES.get('/*');
    expect(all?.size, 'public/_headers has rules for every path').toBeGreaterThan(0);
    for (const path of ['/', '/?agent=1&lockstep=1', '/index.html']) {
      const r = await get(served.url, path);
      expect(r.status, path).toBe(200);
      expect(r.body, path).toBe(HTML);
      expect(r.headers['content-type'], path).toBe('text/html; charset=utf-8');
      for (const [name, value] of all ?? []) expect(r.headers[name], `${path}: ${name}`).toBe(value);
    }
  });

  it("a path's own rule adds to the rules for every path: LICENSES.txt is UTF-8 plain text, with the security headers too", async () => {
    const r = await get(served.url, '/LICENSES.txt');
    expect(r.status).toBe(200);
    expect(r.body).toBe('licenses');
    expect(r.headers['content-type']).toBe(RULES.get('/LICENSES.txt')?.get('content-type'));
    expect(r.headers['cross-origin-embedder-policy']).toBe('require-corp');
    const js = await get(served.url, '/sub/a.js');
    expect([js.status, js.headers['content-type']]).toEqual([200, 'text/javascript; charset=utf-8']);
  });

  it('negative controls: _headers itself (by any name the file system takes for it), a missing file, a directory and a path outside it are 404', async () => {
    for (const path of ['/_headers', '/_headers/', '/_HEADERS', '/_Headers', '/missing.html', '/sub', '/../secret.txt', '/sub/../../secret.txt', '/%2e%2e/secret.txt']) {
      const r = await get(served.url, path);
      expect(r.status, path).toBe(404);
      expect(r.body, path).not.toContain('outside');
    }
  });

  it('close() frees the port: a request after it is refused', async () => {
    const s = await serveDir(site);
    expect((await get(s.url, '/')).status).toBe(200);
    await s.close();
    await expect(get(s.url, '/')).rejects.toThrow(/ECONNREFUSED/);
  });
});

describe('buildPage', () => {
  let dir = '';
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'glyph-preview-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

  it('builds the preview page under its CSP, with the dev tools in, its module list beside the directory and public/_headers copied', async () => {
    const out = join(dir, 'site');
    await buildPage(out, 'preview');
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    expect(checkCsp(html)).toEqual({ ok: true, errors: [] });
    expect(html, 'the preview build keeps the agent hook').toContain('__glyph');
    expect(readFileSync(join(out, '_headers'), 'utf8')).toBe(HEADERS);
    const modules = JSON.parse(readFileSync(`${out}.modules.json`, 'utf8')) as string[];
    expect(modules).toContain('src/web/main.ts');
  });

  it('builds the production page as `npm run build` builds dist/: under its CSP, dist-check clean (the agent hook and every dev-only string compiled out, the notice and the labels in), its module list beside the directory and public/_headers copied', async () => {
    const out = join(dir, 'production');
    await buildPage(out, 'production');
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    expect(checkCsp(html)).toEqual({ ok: true, errors: [] });
    expect(checkDist(html), 'no dev-only string, and what production must carry').toEqual({ ok: true, forbidden: [], banned: [], missing: [] });
    expect(readFileSync(join(out, '_headers'), 'utf8')).toBe(HEADERS);
    const modules = JSON.parse(readFileSync(`${out}.modules.json`, 'utf8')) as string[];
    expect(modules).toContain('src/web/main.ts');
    // The control: the preview build of the same tree carries what production must not.
    expect(checkDist(readFileSync(join(dir, 'site', 'index.html'), 'utf8')).forbidden, 'the preview build').toContain('__glyph');
  });

  it.each(['preview', 'production'] as const)("an extra plugin's transform reaches the %s bundle: the mutants' path (a marker string the page never has otherwise)", async (mode: BuildMode) => {
    const out = join(dir, `marked-${mode}`);
    const marker = `e2e-preview-server-marker-${mode}`;
    await buildPage(out, mode, [
      {
        name: 'test:marker',
        enforce: 'pre',
        transform(code, id) {
          return id.split('?')[0]?.endsWith('/src/web/main.ts') === true ? `${code}\nconsole.log(${JSON.stringify(marker)});\n` : null;
        },
      },
    ]);
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    expect(html).toContain(marker);
    expect(checkCsp(html).ok, 'still stamped').toBe(true);
    for (const plain of ['site', 'production']) expect(readFileSync(join(dir, plain, 'index.html'), 'utf8'), `the plain ${plain} build never had it`).not.toContain(marker);
  });
});
