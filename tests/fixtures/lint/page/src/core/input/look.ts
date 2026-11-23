// src/core is scanned with the rest of src: mouse look is flagged here too.
export const look = (e: { readonly movementX: number }): number => e.movementX;
