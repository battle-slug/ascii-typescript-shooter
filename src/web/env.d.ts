// The build-time globals. Defined by vite.config.ts: true in dev and in
// `build:preview`, false in the production `build`.
declare const __DEV_TOOLS__: boolean;
// 'dev' (vite dev), 'preview' (build:preview) or 'production' (build), for the perf recorder's header.
declare const __BUILD_KIND__: 'dev' | 'preview' | 'production';

// Vite's `?raw` imports (levels are plain text).
declare module '*?raw' {
  const text: string;
  export default text;
}
