// Immortal mode's indicator text (the mode itself is sim state: sim/actors.ts
// ActorState.immortal, toggled by TickIntent.toggleImmortal; Shift+I is
// input/controls.ts IMMORTAL_KEY). Pure: src/web/ui/immortal.ts shows the
// label while the mode is on, with the stats under it, and puts the message in
// a status line for screen readers on each change.
//
// - A DOM label, never cells: the view's letters belong to creatures and it
//   shows no digits (requirement R3), and cells would put it into copy as
//   text, the goldens and the plane hashes.
// - The stats (requirement R22's immortal mode, at the user's request: "the
//   alternative stats should be shown with number of hits taken and health
//   going negative accordingly"): HITS n, the hits taken since the switch-on
//   (Session.immortalHits), over HP n, the health at the switch-on less what
//   those hits would have taken (Session.wouldHealth), below 0 with no death.
//   Both come from immortal mode's ledger (render/hit-record.ts), which stops
//   at LEDGER_MAX, so every line is at most 11 characters.
// - Printable ASCII (tests/input/immortal.test.ts), the stats' two lines
//   joined by a line feed, a number below 0 with a hyphen-minus. UI text, not
//   sim tuning: none of it goes in tuning.ts, whose hash is in every golden
//   header.

/** The label shown at the top right of the 3D view while the mode is on. */
export const IMMORTAL_LABEL = 'IMMORTAL';

/** What a screen reader hears when the mode turns on or off. */
export function immortalMessage(on: boolean): string {
  return on ? 'Immortal mode on' : 'Immortal mode off';
}

/**
 * The stats the label holds under IMMORTAL while the mode is on: `hits`, the hits taken since the switch-on, and
 * `health`, the health at the switch-on less what those hits would have taken (armor absorbing its usual share while
 * the would-be armor lasts), below 0 too; no pickup moves it. Two lines: `HITS n` and `HP n`.
 */
export function immortalStats(hits: number, health: number): string {
  return `HITS ${hits}\nHP ${health}`;
}
