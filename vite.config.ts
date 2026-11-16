import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { moduleList } from './tools/vite-modules.ts';

// `vite build` is production (no dev tools); `vite build --mode preview` keeps them.
// The CSP meta tag is stamped afterwards by tools/csp.ts (see package.json "build").
export default defineConfig(({ command, mode }) => ({
  define: {
    __DEV_TOOLS__: JSON.stringify(command === 'serve' || mode === 'preview'),
    // The perf recorder's header: dev-server runs are INVALID (core/perf/stats.ts).
    __BUILD_KIND__: JSON.stringify(command === 'serve' ? 'dev' : mode === 'preview' ? 'preview' : 'production'),
  },
  build: {
    target: 'es2023',
    modulePreload: { polyfill: false },
  },
  // The module list lets tools/size.ts fail a page that bundles node_modules.
  plugins: [viteSingleFile(), moduleList('dist-size/page.modules.json', 'dist')],
}));
