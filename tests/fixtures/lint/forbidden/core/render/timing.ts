// Outside sim/, the clock rule does not apply (render timing is still pure).
export const label = performance.now() > 0 ? 'later' : 'never';
export const RENDER_LIMIT = 4;
