// A render module may import the sim: the rule is only about typeset/*.
import { stepSim } from '../sim/state.ts';
export const castFrame = stepSim;
