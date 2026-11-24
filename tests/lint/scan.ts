// Text scanners behind the forbidden-API and boundary lint tests.
//
// The scanners work on masked source text: comments, string contents, template
// text and regex bodies are replaced by spaces (newlines kept), so offsets and
// line numbers still match the file and words inside them are never flagged.
// This is a lint, not a parser: tsc (core has lib ES2023 and types []) is the
// first line of defence, and these rules catch what the type system cannot see.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

export type Violation = { file: string; line: number; rule: string };

export const format = (v: Violation): string => `${v.file}:${v.line}:${v.rule}`;

// ---------------------------------------------------------------------------
// Masking

const REGEX_AFTER_CHAR = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^']);
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await']);

/**
 * Masks comments, and also (unless `keepStrings`) string contents, template
 * text and regex bodies. Delimiters of strings, templates and regexes are
 * kept; comments are blanked entirely.
 */
export function mask(src: string, keepStrings = false): string {
  const out = src.split('');
  const blank = (i: number): void => {
    if (out[i] !== '\n') out[i] = ' ';
  };
  const blankLiteral = (i: number): void => {
    if (!keepStrings) blank(i);
  };
  // Each entry counts open braces inside one `${ ... }` substitution.
  const templates: number[] = [];
  let lastSig = '';
  let lastWord = '';
  let i = 0;
  const n = src.length;

  const scanTemplate = (): void => {
    // Positioned just after a backtick or a closing `}` of a substitution.
    while (i < n) {
      const c = src[i];
      if (c === '\\') {
        blankLiteral(i);
        blankLiteral(i + 1);
        i += 2;
      } else if (c === '`') {
        i += 1;
        lastSig = '`';
        lastWord = '';
        return;
      } else if (c === '$' && src[i + 1] === '{') {
        blankLiteral(i);
        i += 2;
        templates.push(0);
        lastSig = '{';
        lastWord = '';
        return;
      } else {
        blankLiteral(i);
        i += 1;
      }
    }
  };

  while (i < n) {
    const c = src[i] ?? '';
    const next = src[i + 1] ?? '';
    if (c === '/' && next === '/') {
      while (i < n && src[i] !== '\n') blank(i++);
    } else if (c === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      while (i < stop) blank(i++);
    } else if (c === '"' || c === "'") {
      i += 1;
      while (i < n && src[i] !== c && src[i] !== '\n') {
        if (src[i] === '\\') blankLiteral(i++);
        blankLiteral(i++);
      }
      i += 1;
      lastSig = c;
      lastWord = '';
    } else if (c === '`') {
      i += 1;
      scanTemplate();
    } else if (c === '/' && (lastSig === '' || REGEX_AFTER_CHAR.has(lastSig) || REGEX_AFTER_WORD.has(lastWord))) {
      i += 1;
      let inClass = false;
      while (i < n && src[i] !== '\n') {
        const r = src[i];
        if (r === '\\') {
          blankLiteral(i++);
        } else if (r === '[') {
          inClass = true;
        } else if (r === ']') {
          inClass = false;
        } else if (r === '/' && !inClass) {
          break;
        }
        blankLiteral(i++);
      }
      i += 1;
      lastSig = '/';
      lastWord = '';
    } else if (c === '{' && templates.length > 0) {
      templates[templates.length - 1] = (templates.at(-1) ?? 0) + 1;
      i += 1;
      lastSig = c;
      lastWord = '';
    } else if (c === '}' && templates.length > 0) {
      const depth = templates.at(-1) ?? 0;
      i += 1;
      if (depth === 0) {
        templates.pop();
        scanTemplate();
      } else {
        templates[templates.length - 1] = depth - 1;
        lastSig = c;
        lastWord = '';
      }
    } else if (/[\w$]/.test(c)) {
      const start = i;
      while (i < n && /[\w$]/.test(src[i] ?? '')) i += 1;
      lastWord = src.slice(start, i);
      lastSig = 'a';
    } else {
      if (!/\s/.test(c)) {
        lastSig = c;
        lastWord = '';
      }
      i += 1;
    }
  }
  return out.join('');
}

// ---------------------------------------------------------------------------
// Files and lines

function listTsFiles(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && entry.name.endsWith('.ts')) files.push(path);
    }
  };
  walk(root);
  return files.sort();
}

const toPosix = (p: string): string => p.split(sep).join('/');

function lineIndex(text: string): (offset: number) => number {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

type FileCtx = { abs: string; rel: string; src: string; code: string; lineOf: (offset: number) => number };

/** One file, its path relative to `root`, masked by `masker` (default: comments and literals blanked). */
function fileCtx(root: string, abs: string, masker: (src: string) => string = mask): FileCtx {
  const src = readFileSync(abs, 'utf8');
  return { abs, rel: toPosix(relative(root, abs)), src, code: masker(src), lineOf: lineIndex(src) };
}

function load(root: string): FileCtx[] {
  return listTsFiles(root).map((abs) => fileCtx(root, abs));
}

function matchAll(ctx: FileCtx, text: string, re: RegExp, rule: string, out: Violation[]): void {
  for (const m of text.matchAll(re)) out.push({ file: ctx.rel, line: ctx.lineOf(m.index), rule });
}

const sortViolations = (vs: Violation[]): Violation[] =>
  vs.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0)));

// ---------------------------------------------------------------------------
// Forbidden APIs (determinism)

const BANNED_MATH = [
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2',
  'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh',
  'exp', 'expm1', 'log', 'log1p', 'log2', 'log10', 'pow', 'hypot', 'cbrt',
] as const;

const RE_MATH_BANNED = new RegExp(String.raw`(?<![\w$.])Math\s*\.\s*(?:${BANNED_MATH.join('|')})\b`, 'g');
// `Math` not followed by `.`: aliasing (`const M = Math`), destructuring, `Math['sin']`.
const RE_MATH_INDIRECT = /(?<![\w$.])Math\b(?!\s*\.)/g;
const RE_POW = /\*\*/g;
const RE_MATH_RANDOM = /(?<![\w$.])Math\s*\.\s*random\b/g;
const RE_SIM_CLOCK = /(?<![\w$.])(?:Date|performance)\b/g;
const RE_MODULE_MUTABLE = /^\s*(?:export\s+)?(?:let|var)\b/;

const isGenerated = (rel: string): boolean => rel.endsWith('.gen.ts');
const inDir = (rel: string, dirs: readonly string[]): boolean => dirs.some((d) => rel.startsWith(`${d}/`));

/** Top-level `let` / `var` declarations, found by bracket depth at each line start. */
function moduleMutable(ctx: FileCtx, out: Violation[]): void {
  let depth = 0;
  const lines = ctx.code.split('\n');
  lines.forEach((line, idx) => {
    if (depth === 0 && RE_MODULE_MUTABLE.test(line)) out.push({ file: ctx.rel, line: idx + 1, rule: 'module-mutable' });
    for (const ch of line) {
      if (ch === '{' || ch === '(' || ch === '[') depth += 1;
      else if (ch === '}' || ch === ')' || ch === ']') depth -= 1;
    }
  });
}

/** Scans a `src/core`-shaped tree (paths are relative to `root`). */
export function scanForbidden(root: string): Violation[] {
  const out: Violation[] = [];
  for (const ctx of load(root)) {
    if (!isGenerated(ctx.rel)) {
      matchAll(ctx, ctx.code, RE_MATH_BANNED, 'math-banned', out);
      matchAll(ctx, ctx.code, RE_MATH_INDIRECT, 'math-indirect', out);
      matchAll(ctx, ctx.code, RE_POW, 'pow-operator', out);
    }
    matchAll(ctx, ctx.code, RE_MATH_RANDOM, 'math-random', out);
    if (inDir(ctx.rel, ['sim'])) matchAll(ctx, ctx.code, RE_SIM_CLOCK, 'sim-clock', out);
    if (inDir(ctx.rel, ['render', 'typeset', 'cells'])) moduleMutable(ctx, out);
  }
  return sortViolations(out);
}

// ---------------------------------------------------------------------------
// Boundary (no DOM, no web, no Node, no Vite, explicit relative .ts imports)

const RE_STATIC_IMPORT = /\b(?:import|export)\s+(?:type\s+)?(?:[\w$*{}\s,]+?\s*from\s*)?(['"])([^'"\n]*)\1/g;
const RE_DYNAMIC_IMPORT = /(?<![\w$.])import\s*\(/g;
const RE_REQUIRE = /(?<![\w$.])require\s*\(/g;
const RE_IMPORT_META_ENV = /(?<![\w$.])import\s*\.\s*meta\s*\.\s*env\b/g;

const DOM_GLOBALS = [
  'window', 'document', 'navigator', 'location', 'globalThis',
  'localStorage', 'sessionStorage', 'indexedDB',
  'fetch', 'XMLHttpRequest', 'WebSocket',
  'requestAnimationFrame', 'cancelAnimationFrame', 'matchMedia', 'devicePixelRatio',
  'ResizeObserver', 'MutationObserver', 'IntersectionObserver', 'OffscreenCanvas',
  String.raw`HTML\w*Element`, String.raw`SVG\w*Element`, String.raw`WebGL\w*`,
  '(?:Pointer|Keyboard|Mouse|Touch|Wheel)Event',
] as const;
// A DOM global name used as a value or type. Property access (`a.document`)
// and object keys or annotated parameters (`document: 1`) are not flagged.
const RE_DOM_GLOBAL = new RegExp(String.raw`(?<![\w$.])(?:${DOM_GLOBALS.join('|')})\b(?!\s*\??\s*:)`, 'g');

const inside = (path: string, dir: string): boolean => {
  const rel = relative(dir, path);
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && !/^[A-Za-z]:/.test(rel));
};

function classifySpecifier(spec: string, fileAbs: string, root: string): string | null {
  if (spec.startsWith('node:')) return 'node-import';
  if (spec === 'vite' || spec.startsWith('vite/')) return 'vite-import';
  if (!spec.startsWith('./') && !spec.startsWith('../')) return 'bare-specifier';
  const target = resolve(dirname(fileAbs), spec);
  if (inside(target, resolve(root, '..', 'web'))) return 'web-import';
  if (!inside(target, root)) return 'outside-core';
  if (!spec.endsWith('.ts')) return 'import-extension';
  return null;
}

/** Scans a `src/core`-shaped tree; `<root>/../web` is treated as `src/web`. */
export function scanBoundary(root: string): Violation[] {
  const out: Violation[] = [];
  const absRoot = resolve(root);
  for (const ctx of load(absRoot)) {
    const withStrings = mask(ctx.src, true);
    for (const m of withStrings.matchAll(RE_STATIC_IMPORT)) {
      // The keyword must be code, not text inside a string or template.
      if (ctx.code[m.index] === ' ') continue;
      const rule = classifySpecifier(m[2] ?? '', ctx.abs, absRoot);
      if (rule !== null) out.push({ file: ctx.rel, line: ctx.lineOf(m.index), rule });
    }
    matchAll(ctx, ctx.code, RE_DYNAMIC_IMPORT, 'dynamic-import', out);
    matchAll(ctx, ctx.code, RE_REQUIRE, 'require-call', out);
    matchAll(ctx, ctx.code, RE_IMPORT_META_ENV, 'import-meta-env', out);
    matchAll(ctx, ctx.code, RE_DOM_GLOBAL, 'dom-global', out);
  }
  return sortViolations(out);
}

// ---------------------------------------------------------------------------
// typeset/* may not import sim/* or render/caster.ts (the R21 library build
// must not pull them in). `import type` / `export type` are erased and allowed;
// `import { type X }` is not, since it still emits a side-effect import.

const RE_TYPE_ONLY = /^(?:import|export)\s+type\b/;

/** Scans a `src/core`-shaped tree for value imports of sim/* or render/caster.ts in typeset/*. */
export function scanTypesetImports(root: string): Violation[] {
  const out: Violation[] = [];
  const absRoot = resolve(root);
  const sim = resolve(absRoot, 'sim');
  const caster = resolve(absRoot, 'render', 'caster.ts');
  for (const ctx of load(absRoot)) {
    if (!inDir(ctx.rel, ['typeset'])) continue;
    const withStrings = mask(ctx.src, true);
    for (const m of withStrings.matchAll(RE_STATIC_IMPORT)) {
      if (ctx.code[m.index] === ' ') continue;
      if (RE_TYPE_ONLY.test(m[0])) continue;
      const spec = m[2] ?? '';
      if (!spec.startsWith('./') && !spec.startsWith('../')) continue;
      const target = resolve(dirname(ctx.abs), spec);
      const rule = target === caster ? 'typeset-imports-caster' : inside(target, sim) ? 'typeset-imports-sim' : null;
      if (rule !== null) out.push({ file: ctx.rel, line: ctx.lineOf(m.index), rule });
    }
  }
  return sortViolations(out);
}

// ---------------------------------------------------------------------------
// The page (src/** and index.html): keyboard only, and the built page's CSP.
//
// - The game is keyboard-only: nothing may capture or hide the cursor, so
//   pointer lock, mouse look (movementX) and a cursor set to none, in CSS or
//   through the CSSOM, never come back.
// - The built page's CSP (tools/csp.ts) has `trusted-types 'none'` and only
//   hashed styles, so HTML strings, style attributes and runtime stylesheets
//   fail there. The dev server and the tests run without a CSP, so this lint
//   is what catches them: build DOM with createElement and textContent, and
//   style it through el.style or index.html's <style>.
// Strings are kept (event names and CSS live in them); comments are blanked.

const PAGE_RULES: readonly (readonly [rule: string, re: RegExp])[] = [
  // requestPointerLock, exitPointerLock, pointerLockElement, pointerlockchange, pointerlockerror, onpointerlock*.
  ['pointer-lock', /pointer-?lock/gi],
  ['mouse-movement', /\bmovement[XY]\b/g],
  // CSS `cursor: none`, the CSSOM `cursor: 'none'`, `.cursor = 'none'` and `['cursor'] = 'none'` (any quote, spaces inside
  // the brackets or not), and setProperty('cursor', 'none'); never a comparison (`=== 'none'`), a read or another value.
  ['cursor-none', /\bcursor['"`]?\s*\]?\s*[:=,]\s*['"`]?none\b/gi],
  ['inner-html', /\binnerHTML\b/g],
  // Set or appended (`=`, `+=`), as a property or in brackets (any quote, spaces inside them or not); never read or
  // compared (`===`, `+ '...'`).
  ['outer-html', /\bouterHTML['"`]?\s*\]?\s*\+?=(?!=)/g],
  ['insert-adjacent-html', /\binsertAdjacentHTML\b/g],
  ['style-attribute', /\bsetAttribute\s*\(\s*['"`]style['"`]/gi],
  ['style-element', /\bcreateElement\s*\(\s*['"`]style['"`]/gi],
  ['adopted-style-sheets', /\badoptedStyleSheets\b/g],
];

const blankAll = (s: string): string => s.replace(/[^\n]/g, ' ');

/** index.html: HTML comments and the CSS comments in <style> blanked; inline <script> bodies masked like code, strings kept. */
function maskHtml(src: string): string {
  return src
    .replace(/<!--[\s\S]*?-->/g, blankAll)
    .replace(/(<style\b[^>]*>)([\s\S]*?)(?=<\/style\s*>)/gi, (_m, open: string, body: string) => open + body.replace(/\/\*[\s\S]*?\*\//g, blankAll))
    .replace(/(<script\b[^>]*>)([\s\S]*?)(?=<\/script\s*>)/gi, (_m, open: string, body: string) => open + mask(body, true));
}

/** Scans every .ts file under `<root>/src`, and `<root>/index.html` (paths are relative to `root`). */
export function scanPageForbidden(root: string): Violation[] {
  const out: Violation[] = [];
  const absRoot = resolve(root);
  const files = listTsFiles(join(absRoot, 'src')).map((abs) => fileCtx(absRoot, abs, (src) => mask(src, true)));
  files.push(fileCtx(absRoot, join(absRoot, 'index.html'), maskHtml));
  for (const ctx of files) for (const [rule, re] of PAGE_RULES) matchAll(ctx, ctx.code, re, rule, out);
  return sortViolations(out);
}
