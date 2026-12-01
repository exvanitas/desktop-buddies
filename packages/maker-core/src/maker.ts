/* The Maker, put together. A view reads `state`, `selected`, `current()` and `openPose`, calls the
   changes, and redraws what `subscribe` tells it to. Call `start()` once the view is listening. */
import { noPreviews } from './previews';
import type { MakerDeps } from './deps';
import { createImports } from './imports';
import { createKit } from './kit';
import { createPoses } from './poses';
import { createRoster } from './roster';
import { createSession } from './session';
import { applySmaller, type Made } from './smaller';
import type { MakerBuddy } from './deps';
import type { Pose, PoseKey } from '@buddies/buddy-file';

/* What Make smaller changed in her, kept while the Maker is open so it can be undone: each changed pose
   as it was (`was`, the very objects, so the same bytes come back) and as Make smaller left it (`now`).
   A second Make smaller on her adds to it, so one Undo takes both back. */
interface Left { pose: Pose | undefined; frames: Pose['frames']; fps?: number; scale?: number }
interface SmallerUndo { was: Partial<Record<PoseKey, Pose>>; now: Partial<Record<PoseKey, Left>> }
const left = (pose: Pose | undefined): Left => ({ pose, frames: pose ? [...pose.frames] : [], fps: pose?.fps, scale: pose?.scale });
/* the pose, or anything in it, changed since Make smaller left it */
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
      const u = smallerUndos.get(p) ?? { was: {}, now: {} };
      for (const k of r.changed) { if (!(k in u.was)) u.was[k] = before[k]; u.now[k] = left(p.poses[k]); }
      smallerUndos.set(p, u);
      s.save(true); s.changed({ scope: 'poses', pet: p });
      return r;
    },
    /* Whether Make smaller can be undone for her, which poses it changed, and which of those have been
       edited since (an Undo puts them back as they were before Make smaller, edits and all). */
    smallerUndo(p: MakerBuddy) {
      const u = smallerUndos.get(p); if (!u) return null;
      const keys = Object.keys(u.was) as PoseKey[];
      return { poses: keys, edited: keys.filter(k => touched(p.poses[k], u.now[k]!)) };
    },
    /* Undo for Make smaller: every pose it changed, back as it was, and saved. */
    undoSmaller(p: MakerBuddy) {
      const u = smallerUndos.get(p);
      if (!u || !s.state.pets.includes(p)) return false;
      for (const k of Object.keys(u.was) as PoseKey[]) { const was = u.was[k]; if (was) p.poses[k] = was; else delete p.poses[k]; }
      smallerUndos.delete(p);
      s.save(true); s.changed({ scope: 'poses', pet: p });
      return true;
    },
    thumb: deps.samples.thumb,
    ...roster, ...createPoses(s, deps), ...createKit(s, deps), ...createImports(s, deps, roster)
  };
}
export type Maker = ReturnType<typeof createMaker>;
