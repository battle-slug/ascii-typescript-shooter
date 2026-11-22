// The governed stress replay in mono and reduced-flash at a portrait, a
// landscape and a desktop preset (tests/replay/flash-stress.ts; `npm run flash`
// covers every preset in every mode).

import { governedStressPasses, SAMPLE_LAYOUTS } from './flash-stress.ts';

governedStressPasses('mono', SAMPLE_LAYOUTS);
governedStressPasses('reduced', SAMPLE_LAYOUTS);
