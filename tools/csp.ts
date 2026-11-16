// Post-build CSP stamp for the single-file build.
//
// vite-plugin-singlefile inlines scripts and styles in `generateBundle`, after
// Vite's HTML transform, so the policy can only be computed afterwards:
//   1. sha256 of each inline <script> and <style> body;
//   2. the policy goes in a <meta http-equiv> as the first child of <head>
//      (after a leading <meta charset>), so it precedes every script and style;
//   3. any on*= or style= attribute, javascript: URL, or external src/href fails.
// Never 'unsafe-inline' or 'unsafe-eval'. The dev server gets no CSP.
//
// Usage: node tools/csp.ts <dist/index.html> [--json]
// Exit codes: 0 stamped, 1 policy violations in the HTML, 2 usage or I/O error.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type CspError = { rule: string; line: number; detail: string };

export type CspResult =
  | { ok: true; html: string; policy: string; scriptHashes: string[]; styleHashes: string[] }
  | { ok: false; errors: CspError[] };

const RE_EXISTING_META = /<meta\s[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi;
const RE_RAW_TEXT = /<(script|style)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;
const RE_COMMENT = /<!--[\s\S]*?-->/g;
const RE_TAG = /<([a-zA-Z][\w:-]*)([^>]*)>/g;
const RE_ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const RE_HEAD = /<head\b[^>]*>/i;
const RE_LEADING_CHARSET = /^\s*<meta\s[^>]*\bcharset\s*=[^>]*>/i;
const URL_ATTRS = new Set(['src', 'href', 'srcset', 'action', 'formaction', 'poster', 'data', 'xlink:href', 'background', 'manifest']);

/** CSP hash source for an inline element body, as the browser sees it (CRLF normalized to LF). */
export function hashSource(text: string): string {
  const normalized = text.replace(/\r\n?/g, '\n');
  return `'sha256-${createHash('sha256').update(normalized, 'utf8').digest('base64')}'`;
}

export function buildPolicy(scriptHashes: readonly string[], styleHashes: readonly string[]): string {
  const list = (hashes: readonly string[]): string => (hashes.length === 0 ? "'none'" : hashes.join(' '));
  return [
    "default-src 'none'",
    `script-src ${list(scriptHashes)}`,
    `style-src ${list(styleHashes)}`,
    'img-src data:',
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
    "require-trusted-types-for 'script'",
    "trusted-types 'none'",
  ].join('; ');
}

const blank = (s: string): string => s.replace(/[^\n]/g, ' ');

function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i++) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

const isInlineUrl = (value: string): boolean => {
  const v = value.trim();
  return v.startsWith('#') || /^data:/i.test(v);
};

/** Stamps a CSP meta tag into `html`. Re-stamping replaces an earlier policy. */
export function stampCsp(input: string): CspResult {
  const html = input.replace(RE_EXISTING_META, '');
  const errors: CspError[] = [];
  const scriptHashes: string[] = [];
  const styleHashes: string[] = [];

  // Hash raw-text bodies, then blank them (and comments) so markup checks never
  // look inside scripts or styles. Blanking keeps offsets and line numbers.
  let markup = html.replace(RE_RAW_TEXT, (whole, tag: string, attrs: string, body: string, offset: number) => {
    const name = tag.toLowerCase();
    if (name === 'script' && /(?:^|\s)src\s*=/i.test(attrs)) {
      errors.push({ rule: 'external-resource', line: lineAt(html, offset), detail: `<script${attrs}>` });
    } else {
      const list = name === 'script' ? scriptHashes : styleHashes;
      const h = hashSource(body);
      if (!list.includes(h)) list.push(h);
    }
    const open = whole.indexOf('>') + 1; // the opening tag cannot contain '>' (see RE_RAW_TEXT)
    return whole.slice(0, open) + blank(body) + whole.slice(open + body.length);
  });
  markup = markup.replace(RE_COMMENT, (c) => blank(c));

  for (const tag of markup.matchAll(RE_TAG)) {
    const line = lineAt(markup, tag.index);
    for (const attr of (tag[2] ?? '').matchAll(RE_ATTR)) {
      const name = (attr[1] ?? '').toLowerCase();
      const value = attr[2] ?? attr[3] ?? attr[4];
      if (name.startsWith('on')) errors.push({ rule: 'event-handler', line, detail: attr[0] });
      if (name === 'style') errors.push({ rule: 'style-attribute', line, detail: attr[0] });
      if (value === undefined) continue;
      if (/^\s*javascript:/i.test(value)) errors.push({ rule: 'javascript-url', line, detail: attr[0] });
      else if (URL_ATTRS.has(name) && !isInlineUrl(value)) errors.push({ rule: 'external-resource', line, detail: attr[0] });
    }
  }

  const head = RE_HEAD.exec(markup);
  if (head === null) errors.push({ rule: 'no-head', line: 1, detail: 'no <head> element' });
  if (errors.length > 0 || head === null) {
    return { ok: false, errors: errors.sort((a, b) => a.line - b.line) };
  }

  const policy = buildPolicy(scriptHashes, styleHashes);
  // First child of <head>, except that a leading <meta charset> keeps its place:
  // the encoding prescan only reads the first 1024 bytes.
  const headEnd = head.index + head[0].length;
  const charset = RE_LEADING_CHARSET.exec(markup.slice(headEnd));
  const at = headEnd + (charset === null ? 0 : charset[0].length);
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}">`;
  return { ok: true, html: html.slice(0, at) + meta + html.slice(at), policy, scriptHashes, styleHashes };
}

function main(argv: readonly string[]): number {
  const json = argv.includes('--json');
  const paths = argv.filter((a) => !a.startsWith('--'));
  const report = (value: unknown, text: string, toErr = false): void => {
    if (json) process.stdout.write(`${JSON.stringify(value)}\n`);
    else (toErr ? process.stderr : process.stdout).write(`${text}\n`);
  };
  const file = paths[0];
  if (paths.length !== 1 || file === undefined) {
    report({ ok: false, reason: 'usage' }, 'usage: node tools/csp.ts <dist/index.html> [--json]', true);
    return 2;
  }
  let html: string;
  try {
    html = readFileSync(file, 'utf8');
  } catch (err) {
    report({ ok: false, reason: 'read', file }, `csp: cannot read ${file}: ${String(err)}`, true);
    return 2;
  }
  const result = stampCsp(html);
  if (!result.ok) {
    const lines = result.errors.map((e) => `  ${file}:${e.line} ${e.rule}: ${e.detail}`);
    report({ ok: false, file, errors: result.errors }, [`csp: ${result.errors.length} violation(s)`, ...lines].join('\n'), true);
    return 1;
  }
  try {
    writeFileSync(file, result.html);
  } catch (err) {
    report({ ok: false, reason: 'write', file }, `csp: cannot write ${file}: ${String(err)}`, true);
    return 2;
  }
  report(
    { ok: true, file, policy: result.policy, scripts: result.scriptHashes.length, styles: result.styleHashes.length },
    `csp: stamped ${file} (${result.scriptHashes.length} script, ${result.styleHashes.length} style hash(es))`,
  );
  return 0;
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
