export const CELL_W = 6;
export function make(): { n: number } {
  let n = CELL_W;
  n += 1;
  return { n };
}
