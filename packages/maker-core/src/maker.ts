/* The Maker, put together. A view reads `state`, `selected`, `current()` and `openPose`, calls the
   changes, and redraws what `subscribe` tells it to. Call `start()` once the view is listening. */
import { noPreviews } from './previews';
import type { MakerDeps } from './deps';
import { createImports } from './imports';
import { createKit } from './kit';
import { createPoses } from './poses';
import { createRoster } from './roster';
import { createSession } from './session';
import { applySmaller, readable, type Made } from './smaller';
import type { MakerBuddy } from './deps';
import { POSE, type Pose, type PoseKey } from '@buddies/buddy-file';

/* What the latest Make smaller changed in her, kept while the Maker is open so it can be undone: each
   changed pose as it was (`was`, the very objects, so the same bytes come back) and as Make smaller left
   it (`now`). A new run replaces it. Undo is only possible while none of those poses has been changed
   since, so it can never take away an edit. */
interface Left { pose: Pose | undefined; frames: Pose['frames']; fps?: number; scale?: number }
interface SmallerUndo { was: Partial<Record<PoseKey, Pose>>; now: Partial<Record<PoseKey, Left>> }
const left = (pose: Pose | undefined): Left => ({ pose, frames: pose ? [...pose.frames] : [], fps: pose?.fps, scale: pose?.scale });
/* the pose, or anything in it, changed since Make smaller left it */
const names = (keys: PoseKey[]) => { const l = keys.map(k => POSE[k].label); return l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`; };
const touched = (now: Pose | undefined, l: Left) => now !== l.pose || !!now && (now.fps !== l.fps || now.scale !== l.scale || now.frames.length !== l.frames.length || now.frames.some((f, i) => f !== l.frames[i]));

export function createMaker(given: MakerDeps) {
  const deps = { ...given, previews: given.previews ?? noPreviews() };
  const s = createSession(deps), roster = createRoster(s, deps), smallerUndos = new WeakMap<MakerBuddy, SmallerUndo>();
  return {
    get state() { return s.state; },
    get selected() { return s.selected; },
    get openPose() { return s.openPose; },
    current: s.current, subscribe: s.subscribe, start: s.start,
    adopt: s.adopt, deselect: s.deselect,
    /* Hands the store what's waiting on the pause, now. */
    saveNow: () => s.save(true),
    /* What Make smaller made, put into her and saved at once (smaller.ts). Says which poses changed, which
       were edited meanwhile and kept, and why nothing was put in, if her whole file wouldn't be readable. */
    applySmaller(p: MakerBuddy, made: Made[]) {
      const before = { ...p.poses }, r = applySmaller(p, made);
      if (!r.changed.length) return r;
      const u: SmallerUndo = { was: {}, now: {} };
      for (const k of r.changed) { u.was[k] = before[k]; u.now[k] = left(p.poses[k]); }
      smallerUndos.set(p, u);
      s.save(true); s.changed({ scope: 'poses', pet: p });
      return r;
    },
    /* Whether the latest Make smaller can be undone for her: which poses it changed, and which of those have
       been changed since (then it can't be). */
    smallerUndo(p: MakerBuddy) {
      const u = smallerUndos.get(p); if (!u) return null;
      const keys = Object.keys(u.was) as PoseKey[];
      return { poses: keys, edited: keys.filter(k => touched(p.poses[k], u.now[k]!)) };
    },
    /* Undo for the latest Make smaller: every pose it changed, back as it was, and saved. It does nothing,
       and says why, if one of those poses has been changed since, or her file with them back wouldn't be
       one this app can read. */
    undoSmaller(p: MakerBuddy): { ok: true } | { ok: false; why: string } {
      const u = smallerUndos.get(p);
      if (!u || !s.state.pets.includes(p)) return { ok: false, why: 'There\'s nothing to undo.' };
      const keys = Object.keys(u.was) as PoseKey[], edited = keys.filter(k => touched(p.poses[k], u.now[k]!));
      if (edited.length) return { ok: false, why: `Undo isn't possible: you've changed ${names(edited)} since.` };
      const poses = { ...p.poses };
      for (const k of keys) { const was = u.was[k]; if (was) poses[k] = was; else delete poses[k]; }
      const problem = readable({ ...p, poses });
      if (problem) return { ok: false, why: `Undo isn't possible: with those poses back her file wouldn't be one this app can open (${problem}).` };
      p.poses = poses;
      smallerUndos.delete(p);
      s.save(true); s.changed({ scope: 'poses', pet: p });
      return { ok: true };
    },
    thumb: deps.samples.thumb,
    ...roster, ...createPoses(s, deps), ...createKit(s, deps), ...createImports(s, deps, roster)
  };
}
export type Maker = ReturnType<typeof createMaker>;
