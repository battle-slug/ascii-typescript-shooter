/** JSDoc is not the ** operator. */
export const p = 2 ** 3;
export function square(x: number): number {
  let y = x;
  y **= 2;
  return y * x * 1;
}
