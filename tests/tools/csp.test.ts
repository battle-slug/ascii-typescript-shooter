import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { stampCsp } from '../../tools/csp.ts';

// Independent reference: CSP hashes are sha256 over the element's text, base64.
const sha = (text: string): string => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

const SCRIPT_A = 'const a = 1;\nconsole.log("onclick=", a < 2);\n';
const SCRIPT_B = 'export {};';
const STYLE_A = 'body { background: #000; }';

const FIXTURE = [
  '<!doctype html>',
  '<html lang="en">',
  '  <head>',
  '    <meta charset="utf-8" />',
  '    <title>t</title>',
  `    <style>${STYLE_A}</style>`,
  `    <script type="module" crossorigin>${SCRIPT_A}</script>`,
  '  </head>',
  '  <body>',
  '    <div id="app"></div>',
  `    <script>${SCRIPT_B}</script>`,
  '  </body>',
  '</html>',
  '',
].join('\n');

const metaOf = (html: string): string => {
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html);
  if (m === null || m[1] === undefined) throw new Error('no CSP meta');
  return m[1];
};

const expectOk = (html: string) => {
  const r = stampCsp(html);
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.errors)}`);
  return r;
};

const expectErrors = (html: string): string[] => {
  const r = stampCsp(html);
  if (r.ok) throw new Error('expected errors, got ok');
  return r.errors.map((e) => e.rule);
};

describe('tools/csp.ts stampCsp', () => {
  it('hashes every inline script and style, in document order', () => {
    const r = expectOk(FIXTURE);
    expect(r.scriptHashes).toEqual([sha(SCRIPT_A), sha(SCRIPT_B)]);
    expect(r.styleHashes).toEqual([sha(STYLE_A)]);
  });

  it('writes the full policy, with no unsafe sources', () => {
    const r = expectOk(FIXTURE);
    expect(r.policy).toBe(
      [
        "default-src 'none'",
        `script-src ${sha(SCRIPT_A)} ${sha(SCRIPT_B)}`,
        `style-src ${sha(STYLE_A)}`,
        'img-src data:',
        "connect-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        "object-src 'none'",
        "require-trusted-types-for 'script'",
        "trusted-types 'none'",
      ].join('; '),
    );
    expect(r.policy).not.toMatch(/unsafe-/);
    expect(metaOf(r.html)).toBe(r.policy);
  });

  it('inserts the meta tag right after <meta charset>, before every script and style', () => {
    // <meta charset> stays first: the encoding prescan only reads the first 1024 bytes.
    const r = expectOk(FIXTURE);
    expect(r.html).toMatch(/<head>\s*<meta charset="utf-8" \/><meta http-equiv="Content-Security-Policy" content="[^"]*">\s*<title>/);
    // Everything else is untouched.
    expect(r.html.replace(/<meta http-equiv="Content-Security-Policy" content="[^"]*">/, '')).toBe(FIXTURE);
  });

  it('inserts the meta tag as the first child of <head> when there is no charset meta', () => {
    const r = expectOk('<html><head lang="en">\n<title>t</title><script>1</script></head></html>');
    expect(r.html).toMatch(/^<html><head lang="en"><meta http-equiv="Content-Security-Policy" content="[^"]*">\n<title>/);
  });

  it("uses style-src 'none' when there is no inline style", () => {
    const r = expectOk('<html><head></head><body><script>1</script></body></html>');
    expect(r.policy).toContain("style-src 'none'");
    expect(r.policy).toContain(`script-src ${sha('1')}`);
  });

  it('deduplicates identical hashes', () => {
    const r = expectOk('<html><head><script>x</script></head><body><script>x</script></body></html>');
    expect(r.scriptHashes).toEqual([sha('x')]);
  });

  it('hashes CRLF content the way the browser sees it (normalized to LF)', () => {
    const r = expectOk('<html><head><script>a;\r\nb;</script></head></html>');
    expect(r.scriptHashes).toEqual([sha('a;\nb;')]);
  });

  it('is idempotent: re-stamping replaces the old policy', () => {
    const once = expectOk(FIXTURE).html;
    const twice = expectOk(once).html;
    expect(twice).toBe(once);
  });

  it('ignores attribute-like text inside script and style bodies', () => {
    const html = '<html><head><style>a::after{content:"style=x"}</style></head><body><script>const s = "<a onclick=1 href=\'http://x\'>javascript:void 0";</script></body></html>';
    expectOk(html);
  });

  it.each([
    ['inline event handler', '<html><head></head><body><div onclick="x()"></div></body></html>', 'event-handler'],
    ['uppercase event handler', '<html><head></head><body><img ONLOAD=x src="data:,"></body></html>', 'event-handler'],
    ['style attribute', '<html><head></head><body><p style="color:red">x</p></body></html>', 'style-attribute'],
    ['javascript: URL', '<html><head></head><body><a href="javascript:alert(1)">x</a></body></html>', 'javascript-url'],
    ['external script', '<html><head><script src="https://cdn.example/x.js"></script></head></html>', 'external-resource'],
    ['relative script', '<html><head><script type="module" src="/assets/index.js"></script></head></html>', 'external-resource'],
    ['external stylesheet', '<html><head><link rel="stylesheet" href="/x.css"></head></html>', 'external-resource'],
  ])('fails on %s', (_name, html, rule) => {
    expect(expectErrors(html)).toContain(rule);
  });

  it('allows data: URLs', () => {
    expectOk('<html><head><link rel="icon" href="data:,"></head><body><img src="data:image/png;base64,AAAA" alt=""></body></html>');
  });

  it('fails when there is no <head>', () => {
    expect(expectErrors('<html><body><script>1</script></body></html>')).toContain('no-head');
  });

  it('reports errors with a line number', () => {
    const r = stampCsp('<html>\n<head></head>\n<body>\n<div onclick="x()"></div></body></html>');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatchObject({ rule: 'event-handler', line: 4 });
  });
});
