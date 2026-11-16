// A Vite build plugin that writes the bundle's module ids (relative to the repo)
// to a JSON file, so tools/size.ts can fail a bundle that pulls in node_modules.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

export function moduleList(outFile: string): Plugin {
  return {
    name: 'glyph:module-list',
    apply: 'build',
    generateBundle(_options, bundle) {
      const ids = new Set<string>();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of chunk.moduleIds) ids.add(id.startsWith('\0') ? id : relative(ROOT, id).split('\\').join('/'));
      }
      const path = resolve(ROOT, outFile);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `${JSON.stringify([...ids].sort(), null, 1)}\n`);
    },
  };
}
