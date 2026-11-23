// Immortal mode's indicator text (the mode itself is sim state: sim/actors.ts
// ActorState.immortal, toggled by TickIntent.toggleImmortal; Shift+I is
// input/controls.ts IMMORTAL_KEY). Pure: src/web/ui/immortal.ts shows the
// label while the mode is on and puts the message in a status line for screen
// readers on each change.
//
// - A DOM label, never cells: the view's letters belong to creatures and it
//   shows no digits (requirement R3), and cells would put it into copy as
//   text, the goldens and the plane hashes.
// - Printable ASCII (tests/input/immortal.test.ts). UI text, not sim tuning:
//   none of it goes in tuning.ts, whose hash is in every golden header.

/** The label shown at the top right of the 3D view while the mode is on. */
export const IMMORTAL_LABEL = 'IMMORTAL';

/** What a screen reader hears when the mode turns on or off. */
export function immortalMessage(on: boolean): string {
  return on ? 'Immortal mode on' : 'Immortal mode off';
}
