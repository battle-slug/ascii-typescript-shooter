// The governed stress replay in colour at every landscape and desktop preset (tests/replay/flash-stress.ts).

import { governedStressPasses, LAYOUTS } from './flash-stress.ts';
import { presetLayout } from '../../src/core/layout/presets.ts';

governedStressPasses('color', LAYOUTS.filter((id) => !presetLayout(id)!.portrait));
