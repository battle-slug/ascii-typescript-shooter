// public/_headers (plan: "Security and supply chain", host headers): the
// headers a meta CSP cannot set, for Cloudflare Pages, plus the LICENSES.txt
// content type. Vite copies public/ into dist/ unchanged.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const FILE = fileURLToPath(new URL('../../public/_headers', import.meta.url));

/** Cloudflare's _headers grammar: a URL pattern at column 0, then indented `Name: value` lines; `#` comments. */
function parseHeaders(text: string): Map<string, Map<string, string>> {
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

describe('public/_headers', () => {
  const rules = parseHeaders(readFileSync(FILE, 'utf8'));
  const all = rules.get('/*');

  it('sets the security headers a meta tag cannot set, on every path', () => {
    expect(all?.get('strict-transport-security')).toMatch(/^max-age=31536000/);
    expect(all?.get('x-content-type-options')).toBe('nosniff');
    expect(all?.get('referrer-policy')).toBe('no-referrer');
    expect(all?.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(all?.get('cross-origin-embedder-policy')).toBe('require-corp');
    expect(all?.get('content-security-policy')).toBe("frame-ancestors 'none'");
    expect(all?.get('x-robots-tag')).toBe('noindex');
  });

  it('denies the powerful features the game never uses', () => {
    const pp = all?.get('permissions-policy') ?? '';
    for (const f of ['camera=()', 'microphone=()', 'geolocation=()', 'payment=()', 'usb=()', 'clipboard-write=(self)']) expect(pp).toContain(f);
  });

  it('serves LICENSES.txt as UTF-8 plain text', () => {
    expect(rules.get('/LICENSES.txt')?.get('content-type')).toBe('text/plain; charset=utf-8');
  });

  it('never relaxes the page CSP from the host (no script or style sources here)', () => {
    for (const r of rules.values()) expect(r.get('content-security-policy') ?? '').not.toMatch(/script-src|style-src|unsafe/);
  });
});
