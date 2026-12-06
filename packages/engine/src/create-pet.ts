/* Puts a buddy together: its state, voice, body and look, played by the runner from the book. */
import { canShow, hasArt, type PoseKey } from '@buddies/buddy-file';
import type { Actor } from './actor';
import { BOOK } from './behaviours';
import { createBody } from './body';
import { CONDITIONS } from './conditions';
import { CUES } from './cues';
import { CHAT } from './data';
import { createHands } from './hands';
import { createLook } from './look';
import { MOTIONS } from './motions';
import { HOLD, createRunner, type Arg } from './runner';
import { createState, type Character } from './state';
import { toolsFor } from './tools';
import { createVoice, type AppLine } from './voice';
import type { BuddyData, WorldState } from './world';

export function createPet(world: WorldState, data: BuddyData) {
  const { random, now, pace, terrain } = world, tools = toolsFor(random);
  const me: Character = { data, size: 120, natural: 1 };
  const P = createState(tools);
  /* What the person does to her, told to whoever runs the world: a click, a pick-up, a throw and where
     she comes down after it, and a hold the person ended. */
  const tell = (what: Told) => world.heard?.(data.id, what);
  let thrown = false;
  /* Her generation, as whoever runs the world last said: a pose another app asked for plays only
     under it (runner.ts act). A pose under a newer one says it's hers now. */
  let gen = 0;
  function emit(event: string, arg?: Arg) {
    if (event === 'grabbed') {
      thrown = false; tell('picked-up');
      /* The person always wins: picking her up ends any hold, at once, and whatever was waiting. */
      if (P.hold) { P.hold = null; tell('hold-ended'); }
      P.next = null;
    }
    else if (event === 'clicked') tell('clicked');
    else if (event === 'released') { thrown = true; tell('thrown'); }
    else if (thrown && LANDS.has(event)) { thrown = false; tell('landed'); }
    runner.emit(event, arg);
  }
  const voice = createVoice(world, me, P, tools);
  const body = createBody(world, me, P, tools, voice, emit);
  const look = createLook(world, me, P, voice, body);
  const hands = createHands(world, P, voice, look, emit);

  function update(d: BuddyData) {
    me.data = d; me.size = d.size || 120; me.natural = d.faces === 'left' ? -1 : 1;
    look.refresh();
  }
  update(data);
  body.arrive();

  const { moves, place, ...physics } = body;
  const actor: Actor = {
    ...physics, ...tools, P, world, pace, terrain, random, place,
    fx: look.fx, fxSize: look.fxSize, head: look.head, geo: look.geo, standing: look.standing,
    say: (t, from) => voice.say(t, from), line: voice.line, holding: () => P.hold !== null, current: g => g === gen, canShow: pose => canShow(me.data, pose), hasArt: pose => hasArt(me.data, pose), size: () => me.size,
    down: look.down,
    clipLength(pose) { const p = me.data.poses[pose as PoseKey]; return p ? p.frames.length / (p.fps || 6) * 60 : 0; },
    loop(pose) { const p = me.data.poses[pose as PoseKey]; return p && p.frames.length > 1 ? p.frames.length / (p.fps || 6) * 60 : 0; },
    signature: () => me.data.signature,
    blinks(pose) { const p = me.data.poses[pose as PoseKey], shut = p && p.blink ? p.blink.filter(i => i >= 0 && i < p.frames.length) : []; return shut.length ? shut : null; },
    struggle() { runner.clip('struggle', hands.letGo); }, emit, dragHistory: hands.history,
    duration: name => pace[name as keyof typeof pace] as number | [number, number],
    weight(name) { const own = name === 'signature' && me.data.signature; return own && own.weight !== undefined ? own.weight : pace.weights[name] ?? 0; }
  };
  const runner = createRunner(BOOK, { motions: MOTIONS, cues: CUES, conditions: CONDITIONS, moves }, actor);

  /* Carry, grip, check, then the behaviour, then whatever else the tick brings. */
  function tick(dt: number) {
    P.t += dt; P.awake += dt; if (P.cool > 0) P.cool -= dt;
    body.footing(dt);
    runner.tick(dt);
    const calm = runner.calm();
    if (calm && world.bubbles && now() - P.lastSay > pace.quietMs) {
      P.chatT -= dt;
      if (P.chatT <= 0) { voice.say(voice.line(random() < .3 ? 'think' : 'chat')); P.chatT = CHAT[world.chatter] * tools.between(.6, 1.4); }
    }
    if (P.hover && !P.shyDone && world.mouse.still > 100 && P.surf === 'floor' && calm) { P.shyDone = true; emit('hovered'); }
    /* nothing holds her any more, so she goes back to her own life */
    if (P.state === HOLD && P.hold === null) runner.go('idle');
    look.render(runner.pose(), runner.anim(), runner.once(), dt, runner.entry(), runner.end());
  }

  /* What she's asked to do, by anyone (the sim, the host, an app, a test): with no monitor there's
     nowhere to do it, so nothing is done. The one door every request comes through. */
  const none = () => !terrain.screens().length;
  const go = (name: string, arg?: Parameters<typeof runner.go>[1]) => { if (!none()) runner.go(name, arg); };

  runner.go('air');
  const pet = {
    id: data.id, P, update, tick, go,
    /* The hold is only ever hold()'s, so nothing asked for by name can leave her in it with no pose.
       `app`: another app asked for it, under this generation of hers. With no monitor it's dropped,
       as everything asked of her is (above); the generation still moves on, so what an older one
       asked for doesn't play once a monitor is back. */
    act(a: string, app?: number) {
      if (a === HOLD) return;
      if (app !== undefined && app > gen) gen = app;
      if (!none()) runner.act(a, app ?? null);
    },
    /* A new generation: nothing another app asked for before goes on with her. Its hold ends now, and a
       pose it asked for that's still waiting won't play when it comes to. With none (her goodbye), the
       generation stays the hub's to move, and what's waiting goes now. */
    drop(to?: number) {
      if (to === undefined) { if (P.nextGen != null) P.next = null; }
      else if (to > gen) gen = to;
      pet.hold(null);
    },
    say: (t: string, from = '', o?: AppLine) => voice.say(t, from, o), unsay: voice.unsay,
    /* Another app holds her in a pose, or lets go with null. In someone's hand she can't be: the person
       wins, so that hold ends as it starts. Off the floor she gets there first, as any act does. With
       no monitor the hold is kept but nothing starts or stops (go and act are the door): she takes
       the pose when she next goes idle, and tick() lets a hold that ended go then. */
    hold(pose: string | null) {
      if (pose === null) { const was = P.hold !== null; P.hold = null; if (was && P.state === HOLD) go('idle'); return; }
      if (P.state === 'held') { P.hold = null; tell('hold-ended'); return; }
      P.hold = pose;
      if (P.state !== HOLD && !none()) runner.act(HOLD);
    }, fit: body.fit, kept: (dt: number) => body.kept(dt, look.seen), frame: look.frame, line: voice.line, here: body.here,
    pressed: hands.pressed, moved: hands.moved, released: hands.released, entered: hands.entered, left: hands.left,
    bw: body.bw, calm: runner.calm, center: look.center,
    faceTo(x: number) { P.dir = x < P.x ? -1 : 1; },
    /* drawn again where she is, with no time passing: a paused world's monitors moved */
    redraw() { look.render(runner.pose(), runner.anim(), runner.once(), 0, runner.entry(), runner.end()); },
    /* Drawn where she lands at once, so a paused world shows her there too. */
    bring(at: { x: number; y: number }) { hands.drop(); body.bring(at); look.render(runner.pose(), runner.anim(), runner.once(), 0, runner.entry(), runner.end()); },
    /* Wave says its own hello, so bye comes after. A host removes the pet GOODBYE_MS later. Sent home
       is the person's: nothing another app asked for goes on with her. */
    farewell() { pet.drop(); if (P.surf === 'floor') runner.go('wave'); voice.say(voice.line('bye')); }
  };
  return pet;
}
export type Pet = ReturnType<typeof createPet>;
/* What a buddy tells whoever runs the world. */
export type Told = 'clicked' | 'picked-up' | 'thrown' | 'landed' | 'hold-ended';
/* She's come down after a throw: on a floor, hard, or caught on a wall or the ceiling. */
const LANDS = new Set(['landed', 'slammed', 'grabbedWall', 'grabbedCeiling']);
