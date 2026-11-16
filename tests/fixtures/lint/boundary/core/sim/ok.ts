import type { Pose } from './types.ts';
import {
  A,
  B,
} from '../shared/values.ts';
// Property access and object keys named like DOM globals are fine.
export const OK = { document: 1, location: A + B };
export const fromPose = (p: Pose): number => p.window + OK.document;
