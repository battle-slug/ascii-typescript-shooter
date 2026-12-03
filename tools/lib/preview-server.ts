// The e2e runner's pages (tests/e2e, and tools/e2e-mutants.ts): the preview
// and the production builds in a directory outside the repo, under their CSP,
// and a static server for them that sends the host's headers.
//
// - buildPage(outDir, mode, plugins?): `vite build` into outDir with
//   vite.config.ts in `mode`: 'preview' (`--mode preview`, the dev tools in,
//   as `npm run build:preview` makes dist/: the page the e2e tests drive
//   through the agent hook) or 'production' (no dev tools, as `npm run build`
//   makes it: the page players get), plus `plugins` after the config's own
//   (the e2e mutants' transform), then tools/csp.ts's stamp on
//   outDir/index.html. The bundle's module list (tools/vite-modules.ts) lands
//   beside outDir, as <outDir>.modules.json, never in the repo, so a build
//   here never races dist/.
// - PAGE_URL_ENV: by build mode, the variable the e2e globalSetup
//   (tests/e2e/setup.ts) takes that page's URL from instead of building it,
//   which tools/e2e-mutants.ts sets to a mutated build it serves;
//   givenPages(env) reads them as the globalSetup does.
// - serveDir(dir): node:http on 127.0.0.1 at a port the OS picks. GET and HEAD
//   of dir's files ('/' is index.html; the query is ignored), each with the
//   headers of every rule in dir's _headers whose pattern matches its path, in
//   file order: the copy of public/_headers that the build puts there, the
//   Cloudflare Pages rules a meta CSP cannot set (COOP, COEP, frame-ancestors,
//   the Permissions-Policy), which `vite preview` never sends; and a content
//   type by extension, which a rule may replace. _headers itself, a missing
//   file, a directory and a path outside dir are 404.
// - parseHeaders(text): Cloudflare's _headers grammar (tests/build/headers.test.ts
//   checks public/_headers with it). Patterns here are exact paths or end in a
//   `*` splat, the only forms public/_headers uses.

import { readFileSync, statSync, writeFileSync, type BigIntStats } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, resolve, sep } from 'node:path';
import type { Plugin } from 'vite';
import { stampCsp } from '../csp.ts';
import { ROOT } from './files.ts';

/** Cloudflare's _headers grammar: a URL pattern at column 0, then indented `Name: value` lines; `#` comments. Names are lower-cased. */
export function parseHeaders(text: string): Map<string, Map<string, string>> {
  const rules = new Map<string, Map<string, string>>();
  let current: Map<string, string> | undefined;
  for (const line of text.split('\n')) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      current = new Map();
      rules.set(line.trim(), current);
      continue;
    }
    const m = /^\s+([A-Za-z-]+):\s*(.+)$/.exec(line);
    if (m === null || current === undefined) throw new Error(`bad _headers line: ${line}`);
    current.set((m[1] ?? '').toLowerCase(), (m[2] ?? '').trim());
  }
  return rules;
}

/** Whether a _headers pattern matches a URL path: exact, or a prefix ending in the `*` splat. */
function matches(pattern: string, path: string): boolean {
  if (pattern.endsWith('*') && !pattern.slice(0, -1).includes('*')) return path.startsWith(pattern.slice(0, -1));
  if (pattern.includes('*') || pattern.includes(':')) throw new Error(`unsupported _headers pattern: ${pattern}`);
  return pattern === path;
}

/** A page build: 'preview' keeps the dev tools (`npm run build:preview`); 'production' is the page players get (`npm run build`). */
export type BuildMode = 'preview' | 'production';

/** The variable a served page's URL is given in to the e2e globalSetup (tests/e2e/setup.ts), by its build mode. */
export const PAGE_URL_ENV: Readonly<Record<BuildMode, string>> = Object.freeze({ preview: 'GLYPH_E2E_URL', production: 'GLYPH_E2E_PROD_URL' });

/** The pages' URLs `env` gives (PAGE_URL_ENV), by build mode, '' for one it does not give; null when it gives none, and the globalSetup builds both. */
export function givenPages(env: Readonly<Record<string, string | undefined>>): Readonly<Record<BuildMode, string>> | null {
  const urls = { preview: env[PAGE_URL_ENV.preview] ?? '', production: env[PAGE_URL_ENV.production] ?? '' };
  return urls.preview === '' && urls.production === '' ? null : urls;
}

/** Builds the page into `outDir` in `mode`, as `npm run build:preview` or `npm run build` builds dist/, with `plugins` after vite.config.ts's own. */
export async function buildPage(outDir: string, mode: BuildMode, plugins: readonly Plugin[] = []): Promise<void> {
  const { build } = await import('vite');
  await build({
    root: ROOT,
    configFile: join(ROOT, 'vite.config.ts'),
    mode,
    logLevel: 'error',
    build: { outDir, emptyOutDir: true },
    plugins: [...plugins],
  });
  const page = join(outDir, 'index.html');
  const stamped = stampCsp(readFileSync(page, 'utf8'));
  if (!stamped.ok) throw new Error(`csp: ${stamped.errors.map((e) => `${page}:${e.line} ${e.rule}: ${e.detail}`).join('; ')}`);
  writeFileSync(page, stamped.html);
}

/** A running serveDir server: its origin's root URL, with a trailing slash. */
export interface Served {
  readonly url: string;
  /** Stops it, dropping open connections; resolves once the port is free. */
  close(): Promise<void>;
}

const TYPES: Readonly<Record<string, string>> = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
});

/**
 * The file under `root` for a request path, or null (outside it, _headers itself, or not a file). _headers is known by
 * what it is, not by its name: '/_headers/' reaches it too, '/_HEADERS' where names are case-insensitive (macOS,
 * Windows), and on Windows '/_headers.' and '/_headers::$DATA'.
 */
function fileFor(root: string, url: string, headers: BigIntStats | undefined): { file: string; path: string } | null {
  let path: string;
  try {
    path = decodeURIComponent(new URL(url, 'http://localhost').pathname);
  } catch {
    return null;
  }
  // new URL() resolves `..` segments, so a path past the root never gets here; the check below is the guard all the same.
  if (path.includes('\0')) return null;
  const rel = path === '/' ? 'index.html' : path.slice(1);
  const file = resolve(root, rel);
  if (!file.startsWith(root + sep) || file === join(root, '_headers')) return null;
  try {
    const st = statSync(file, { bigint: true });
    if (headers !== undefined && st.ino !== 0n && st.ino === headers.ino && st.dev === headers.dev) return null;
    return st.isFile() ? { file, path } : null;
  } catch {
    return null;
  }
}

/** Serves `dir` on 127.0.0.1 with its _headers rules (see the header). */
export function serveDir(dir: string): Promise<Served> {
  const root = resolve(dir);
  let rules: Map<string, Map<string, string>>;
  try {
    rules = parseHeaders(readFileSync(join(root, '_headers'), 'utf8'));
  } catch (err) {
    if ((err as { code?: string }).code !== 'ENOENT') throw err;
    rules = new Map();
  }
  const headersFile = statSync(join(root, '_headers'), { bigint: true, throwIfNoEntry: false });
  const handle = (req: IncomingMessage, res: ServerResponse): void => {
    const hit = req.method === 'GET' || req.method === 'HEAD' ? fileFor(root, req.url ?? '/', headersFile) : null;
    if (hit === null) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    const headers = new Map<string, string>([['content-type', TYPES[extname(hit.file)] ?? 'application/octet-stream']]);
    for (const [pattern, set] of rules) if (matches(pattern, hit.path)) for (const [name, value] of set) headers.set(name, value);
    const body = readFileSync(hit.file);
    headers.set('content-length', String(body.length));
    res.writeHead(200, Object.fromEntries(headers));
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  const server = createServer(handle);
  return new Promise((resolveServed, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolveServed({
        url: `http://127.0.0.1:${port}/`,
        close: () =>
          new Promise<void>((done, fail) => {
            server.close((err) => (err === undefined ? done() : fail(err)));
            server.closeAllConnections();
          }),
      });
    });
  });
}
