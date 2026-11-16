import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `vite build` is production (no dev tools); `vite build --mode preview` keeps them.
// The CSP meta tag is stamped afterwards by tools/csp.ts (see package.json "build").
export default defineConfig(({ command, mode }) => ({
  define: {
    __DEV_TOOLS__: JSON.stringify(command === 'serve' || mode === 'preview'),
  },
  build: {
    target: 'es2023',
    modulePreload: { polyfill: false },
  },
  plugins: [viteSingleFile()],
}));
