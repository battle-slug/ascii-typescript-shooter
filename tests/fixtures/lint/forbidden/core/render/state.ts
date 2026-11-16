let frames = 0;
export let lastCol = -1;
var legacy = 1;
export const STATE = { frames, legacy };
export function bump(): number {
  let local = frames;
  for (let i = 0; i < 2; i++) local += i;
  return local;
}
