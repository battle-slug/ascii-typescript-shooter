// The debug health readout (task 1.6; dev and preview builds only). The
// selected weapon is on screen in every build (its art at the bottom of the
// view, typeset/weapon.ts); the real HUD comes later (#4). Until then this DOM
// line shows the player's health, armor, ammo, weapon and keys over the stage.
// main.ts mounts it behind __DEV_TOOLS__, so the production build compiles it
// out (tools/dist-check.ts forbids its element id).
//
// It reads Session.state(), which allocates, so it refreshes at most every
// HUD_EVERY_TICKS ticks, never on every frame. A ?perf=1 run never mounts it
// (core/url-params.ts debugHudWanted): the R20 runs measure the frame work production does.

import type { Session } from '../core/session.ts';
import { Tag } from '../core/render/contracts.ts';

export const DEBUG_HUD_ID = 'glyph-debug-hud';
const HUD_EVERY_TICKS = 6;

/** The readout's text for a state summary. */
export function hudText(p: ReturnType<Session['state']>['player']): string {
  const keys = [Tag.key1, Tag.key2, Tag.key3].map((k, i) => ((p.keys & k) !== 0 ? String(i + 1) : '-')).join('');
  return `${p.alive ? 'HP' : 'DEAD'} ${p.health} AR ${p.armor} AM ${p.ammo} W${p.weapon} K${keys}`;
}

/** Mounts the readout; returns the per-frame update (cheap: it refreshes every HUD_EVERY_TICKS ticks). */
export function mountDebugHud(doc: Document): (s: Session) => void {
  const el = doc.createElement('div');
  el.id = DEBUG_HUD_ID;
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = 'position:fixed;top:4px;left:4px;padding:2px 4px;font:12px/1.2 ui-monospace,monospace;color:#ccc;background:rgba(0,0,0,.6);pointer-events:none;z-index:2';
  doc.body.appendChild(el);
  let last = -HUD_EVERY_TICKS;
  return (s) => {
    if (s.tick - last < HUD_EVERY_TICKS && s.tick >= last) return;
    last = s.tick;
    el.textContent = hudText(s.state().player);
  };
}
