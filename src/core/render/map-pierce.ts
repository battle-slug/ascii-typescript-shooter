// What shows through the map in the view's lower-right corner (render/map-plate.ts; at the user's request, before
// Stage 2): the one table of it. Inside the map's square the plate wins over every scene and overlay pixel, but
// where the scene cell is a hitscan warning (a creature letter in reverse video) or a projectile head: the threats
// that need a reaction, which the map does not show (R5's second exception, beside the aim mark's). A scene cell
// of role r shows through when its flags hold every bit of its row's flags.
//
// The shader takes mapPierceMacro() after the shared #defines (web/gl/shader.ts), the CPU mirror
// (render/frag-mirror.ts) and the flash checker (replay/flash-check.ts) call mapPierces, so the three cannot drift.
// The module imports only cells/roles.ts and calls nothing at load, so the size-gated typesetter library, which
// never imports it, bundles none of it (tools/size.ts refuses a render/map- module in the library).

import { Flag, Role } from '../cells/roles.ts';

/** [scene role, the flags it must hold]: the scene cells that show through the map. Append, never renumber. */
export const MAP_PIERCE: readonly (readonly [sceneRole: number, flags: number])[] = [
  // A hitscan warning: the attacker's letter in reverse video.
  [Role.creatureLetter, Flag.reverse],
  [Role.projectileHead, 0],
];

/** Whether a scene cell of role `sceneRole` with flags `sceneFlags` shows through the map. */
export function mapPierces(sceneRole: number, sceneFlags: number): boolean {
  for (let i = 0; i < MAP_PIERCE.length; i++) {
    const row = MAP_PIERCE[i];
    if (row !== undefined && row[0] === sceneRole && (sceneFlags & row[1]) === row[1]) return true;
  }
  return false;
}

/** The shader's MAP_PIERCES(r, fl) macro over a scene role and its flags (both uint), from MAP_PIERCE. */
export function mapPierceMacro(): string {
  let terms = '';
  for (const [role, flags] of MAP_PIERCE) terms += `${terms === '' ? '' : ' || '}((r) == ${role}u && ((fl) & ${flags}u) == ${flags}u)`;
  return `#define MAP_PIERCES(r, fl) (${terms === '' ? 'false' : terms})`;
}
