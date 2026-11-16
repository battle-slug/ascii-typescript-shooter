// Branded index types. A brand exists only at the type level (no runtime cost);
// it stops a bearing from being passed where a screen column is expected, and so on.
// Values get a brand only through the small constructor that owns their range.

declare const BRAND: unique symbol;

export type Brand<T, B extends string> = T & { readonly [BRAND]: B };

/** Glyph n is ASCII 0x20 + n, 0..94. */
export type GlyphIndex = Brand<number, 'GlyphIndex'>;
/** Absolute column index 0..M−1 (bearing increases to screen-right). */
export type Bearing = Brand<number, 'Bearing'>;
/** Logical screen column, −1..N (the spares included). */
export type ScreenCol = Brand<number, 'ScreenCol'>;
/** Index into a cell plane (row·stride + column + 1). */
export type CellIndex = Brand<number, 'CellIndex'>;
/** Global ray index g = 2·bearing + s, 0..2M−1. */
export type RayIndex = Brand<number, 'RayIndex'>;
/** A sim tick number. */
export type Tick = Brand<number, 'Tick'>;
