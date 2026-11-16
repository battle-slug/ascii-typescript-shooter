// The only build-time global. Defined by vite.config.ts: true in dev and in
// `build:preview`, false in the production `build`.
declare const __DEV_TOOLS__: boolean;

// Vite's `?raw` imports (levels are plain text).
declare module '*?raw' {
  const text: string;
  export default text;
}
