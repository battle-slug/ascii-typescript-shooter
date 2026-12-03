# Preview deploy (task 0.10)

Device runs and remote playtests use an access-gated **Cloudflare Pages** preview. Pages can set response headers through `_headers`; GitHub Pages cannot, so previews do not use it (the public copy on GitHub Pages, `.github/workflows/pages.yml`, goes without these headers). Nothing here has been created yet: the account, project and Access policy are the developer's steps.

## What gets deployed

- **Build:** `npm ci && npm run build:preview`. That is the minified production code with `__DEV_TOOLS__ = true`, so `?perf=1`, `?tier=30`, `?layout=`, `?agent=1` and the harness work. Perf runs must use this build; the recorder marks a `vite dev` run INVALID.
- **Output directory:** `dist/`, which holds `index.html` (single file, CSP stamped by `tools/csp.ts`), `LICENSES.txt` and `_headers`, all copied from `public/`.
- **Node:** 22.21.1 (the version the repo is built and tested with). Set `NODE_VERSION=22.21.1` in the Pages build environment.
- **Headers** (`public/_headers`, checked by `tests/build/headers.test.ts`): HSTS, `nosniff`, `no-referrer`, COOP `same-origin` plus COEP `require-corp` (so `crossOriginIsolated` is true and timers can be finer; the recorder logs both), `frame-ancestors 'none'` (a meta CSP cannot set it), a Permissions-Policy that denies camera, microphone, geolocation, payment and USB, `X-Robots-Tag: noindex`, and `text/plain; charset=utf-8` for `LICENSES.txt`.

## Setup (one time, by the developer)

1. **Neutral codename.** Name the Pages project with a codename that does not reveal the working name (origin, Problem Frame), for example `<codename>.pages.dev`. Use the same codename everywhere testers see it.
2. **Project.** Create a Pages project connected to the repository (or upload `dist/` with `wrangler pages deploy dist --project-name <codename>`). Build command and output directory as above. Previews are per branch, at `<branch>.<codename>.pages.dev`.
3. **Access policy.** In Cloudflare Zero Trust, add a self-hosted Access application that covers both `*.<codename>.pages.dev` (every preview) and `<codename>.pages.dev`. Add one Allow policy listing the testers' emails (one-time PIN login). Nothing else is admitted. Before release, the production hostname leaves this application.
4. **Check the deploy** from a signed-out browser:
   - the Access login appears before any page bytes;
   - after login, `curl -sI` with the Access cookie (or DevTools, Network) shows every header from `_headers`;
   - `LICENSES.txt` opens as plain text;
   - on the page, `?perf=1` shows the recorder's bar once Start is pressed (the page opens on the start dialog, and the recorder starts at Start), and the run header reports `crossOriginIsolated: true` and `topIsSelf: true`.

## Local device runs

Use `npm run build:preview && npm run preview`. There is no local TLS server and no `vite dev --host`. `localhost` is a secure context:
- desktop browsers open `http://localhost:4173`;
- Android phones reach it over USB with `adb reverse tcp:4173 tcp:4173`, then open `http://localhost:4173` in Chrome.

iPhones have no equivalent, so they use the Pages preview. The recorder's header shows whether a run came from `localhost` or the preview (`userAgent`, `crossOriginIsolated`). `vite preview` sends none of the `_headers` headers, so `crossOriginIsolated` is false there and the timer granularity can be coarser; the recorder handles that (means only, over ≥ 600 frames, when granularity is ≥ 0.5 ms).
