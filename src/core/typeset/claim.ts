// claim() (task 1.4; plan: "Actor channel", "Typesetter passes" row 7): the one
// primitive every actor, effect, debug and outline writer goes through. A claim
// wins a cell on
//   1. a strictly lower R5a priority number (ROLE_RULES, cells/roles.ts), then
//   2. a nearer depth (cellDepthQ, 1/256 cell), then
//   3. the lower entity id,
// so the order of the writers never changes the result, even on exact ties.
// (A writer claims a cell at most once per priority and depth: a full tie
// between two different payloads from one entity is outside the contract.)
//
// The scratch arrays are indexed like the cell buffer (cells/buffer.ts
// cellIndex: stride cols + 2, spares included). Every cell's first claim is
// recorded in `touched`, so the composite and resetClaims visit only the
// claimed cells and no claim pass loops over all cells. Allocation-free.

import { PRIORITY_NONE } from '../cells/roles.ts';

export interface ClaimBuffer {
  /** R5a priority of the cell's claim; PRIORITY_NONE when unclaimed. */
  readonly prio: Uint8Array;
  /** cellDepthQ of the claim. */
  readonly depth: Uint16Array;
  readonly glyph: Uint8Array;
  readonly fg: Uint8Array;
  readonly role: Uint8Array;
  /** Texel flags the claim brings (Flag.reverse for a warning). */
  readonly flags: Uint8Array;
  readonly ent: Uint16Array;
  /** The claimed cells, in first-claim order; touched[0..n). */
  readonly touched: Int32Array;
  n: number;
}

export function createClaimBuffer(cells: number): ClaimBuffer {
  return {
    prio: new Uint8Array(cells).fill(PRIORITY_NONE),
    depth: new Uint16Array(cells),
    glyph: new Uint8Array(cells),
    fg: new Uint8Array(cells),
    role: new Uint8Array(cells),
    flags: new Uint8Array(cells),
    ent: new Uint16Array(cells),
    touched: new Int32Array(cells),
    n: 0,
  };
}

/** Claims cell i at priority `prio` and depth `dq` for entity `ent`, if it beats the cell's current claim. */
export function claim(cb: ClaimBuffer, i: number, prio: number, dq: number, glyph: number, fg: number, role: number, ent: number, flags: number): void {
  const p = cb.prio[i] ?? PRIORITY_NONE;
  if (p === PRIORITY_NONE) cb.touched[cb.n++] = i;
  else {
    const d = cb.depth[i] ?? 0;
    if (!(prio < p || (prio === p && (dq < d || (dq === d && ent < (cb.ent[i] ?? 0)))))) return;
  }
  cb.prio[i] = prio;
  cb.depth[i] = dq;
  cb.glyph[i] = glyph;
  cb.fg[i] = fg;
  cb.role[i] = role;
  cb.flags[i] = flags;
  cb.ent[i] = ent;
}

/** Unclaims every touched cell. */
export function resetClaims(cb: ClaimBuffer): void {
  for (let k = 0; k < cb.n; k++) cb.prio[cb.touched[k] ?? 0] = PRIORITY_NONE;
  cb.n = 0;
}
