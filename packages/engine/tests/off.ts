/* How far off a set of monitors a turned box reaches, and whether any of it is on one: the
   engine's own exact measures (src/shown.ts), which no test mocks, so a mocked ease measures with
   the same. */
export { asOne, boxAt, drawnOn, keptShown, offBy as offAll, onAny, shows, SHOWS, toShow } from '../src/shown';
