// tools/lib/preview-server.ts: the e2e runner's page (tests/e2e) and the e2e
// mutants' (tools/e2e-mutants.ts).
//
// - serveDir serves a directory as the host does: each file with the headers of
//   every _headers rule that matches its path (public/_headers' copy, which the
//   build puts there), '/' as index.html whatever the query; _headers itself, a
//   missing file and a path outside the directory are 404, and close() frees
//   the port.
// - buildPreview builds the preview page into a directory outside the repo
//   under its CSP (the policy stamped, its hashes the page's), with the dev
//   tools in (the preview build: the agent hook), its module list beside the
//   directory; an extra plugin reaches the bundle (the mutants' transform).

import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkCsp } from '../../tools/dist-check.ts';
import { buildPreview, parseHeaders, serveDir, type Served } from '../../tools/lib/preview-server.ts';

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
    rmSync(dir, { recursive: true, force: true });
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

  it('negative controls: _headers itself, a missing file, a directory and a path outside it are 404', async () => {
    for (const path of ['/_headers', '/missing.html', '/sub', '/../secret.txt', '/sub/../../secret.txt', '/%2e%2e/secret.txt']) {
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

describe('buildPreview', () => {
  let dir = '';
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'glyph-preview-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('builds the preview page under its CSP, with the dev tools in, its module list beside the directory and public/_headers copied', async () => {
    const out = join(dir, 'site');
    await buildPreview(out);
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    expect(checkCsp(html)).toEqual({ ok: true, errors: [] });
    expect(html, 'the preview build keeps the agent hook').toContain('__glyph');
    expect(readFileSync(join(out, '_headers'), 'utf8')).toBe(HEADERS);
    const modules = JSON.parse(readFileSync(`${out}.modules.json`, 'utf8')) as string[];
    expect(modules).toContain('src/web/main.ts');
  });

  it("an extra plugin's transform reaches the bundle: the mutants' path (a marker string the page never has otherwise)", async () => {
    const out = join(dir, 'marked');
    const marker = 'e2e-preview-server-marker';
    await buildPreview(out, [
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
    expect(readFileSync(join(dir, 'site', 'index.html'), 'utf8'), 'the plain build never had it').not.toContain(marker);
  });
});
