import { defineConfig } from 'vite';
import { moduleList } from './tools/vite-modules.ts';

// The R21 size gate's library build (tools/size.ts): src/core/typeset/index.ts
// as one minified ES module with no externals, in dist-size/typeset.js.
export default defineConfig({
  publicDir: false,
  build: {
    target: 'es2023',
    outDir: 'dist-size',
    emptyOutDir: false,
    minify: true,
    // Library mode keeps whitespace in ES output; the gate measures fully minified code.
    rolldownOptions: { output: { minify: true } },
    lib: {
      entry: 'src/core/typeset/index.ts',
      formats: ['es'],
      fileName: () => 'typeset.js',
    },
  },
  plugins: [moduleList('dist-size/typeset.modules.json', 'dist-size')],
});
