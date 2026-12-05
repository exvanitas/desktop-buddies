/* Where Rumi stands on the line, frame by frame. The setup reports the share of files in place (up to
   0.95); between reports, and on a disk where it can't tell, she keeps a slow walk so she never stands
   still. She never walks back, and reaches the end only once the setup has finished. */
export const CAP = 0.95;

export function shownProgress(shown: number, reported: number, elapsedMs: number, done: boolean): number {
  const creep = 0.6 * (1 - Math.exp(-elapsedMs / 2500));
  const goal = done ? 1 : Math.min(CAP, Math.max(reported, creep));
  if (goal <= shown) return shown;
  const step = Math.max((goal - shown) * 0.12, done ? 0.02 : 0.001);
  return Math.min(goal, shown + step);
}
