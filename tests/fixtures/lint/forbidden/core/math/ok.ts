// Allowed: + - * /, sqrt, fround, imul, clz32, floor/ceil/round/trunc/abs/min/max.
export const a = Math.sqrt(2) * Math.fround(0.1) / 3;
export const b = Math.imul(3, 5) ^ Math.clz32(1);
export const c = Math.floor(Math.min(Math.abs(-1), Math.max(2, 3)));
export const d = `${Math.round(1.5)} Math.sin(x) and 2 ** 3 in template text`;
export const re = /Math\.sin|\*\*/g;
export const t = `nested ${`inner ${Math.trunc(2.5)}`} done`;
export const sinh = (v: number): number => v; // the word sinh alone is fine
