/* "Make smaller" in the desktop Maker: a modal dialog that turns one buddy's poses into animated AVIF.
   The first time, it offers the encoder (encoder.ts) and says what's fetched, from where, how big and
   why; nothing is downloaded until the person clicks. Then it shows each pose as it goes, with Cancel,
   and at the end her file's size before and after. Nothing about her changes until every pose is done:
   a cancel, or closing the dialog, leaves her as she was. While it's up the rest of the page is inert,
   and every drop, paste and input from outside is refused, as when the Maker is closing. */
import { fileSize, makeSmaller, smallerPlan, type Made, type MakerBuddy, type PoseNote, type SmallerDeps } from '@buddies/maker-core';
import { POSE, type Buddy } from '@buddies/buddy-file';
import { button, h } from '@buddies/peel/dom';
import { misprintOf } from '@buddies/peel/misprint';
import { EncoderProblem, WORDS, WORKERS, type Encoder, type Pool } from './encoder';

const FROM_OUTSIDE = ['dragenter', 'dragover', 'drop', 'paste', 'change', 'input'];

export const mb = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;
const STATE: Record<PoseNote['state'], string> = { waiting: 'Waiting', reading: 'Reading', encoding: 'Encoding', checking: 'Checking', smaller: 'Smaller', kept: 'Kept as it was' };

export interface SmallerHost {
  encoder: Encoder;
  /* what the page decodes and plays with, around a pool of Workers */
  deps(pool: Pool): SmallerDeps;
  /* puts what was made into her and saves; says which poses changed, which were edited meanwhile (kept),
     and why nothing was put in, if her whole file wouldn't be readable */
  apply(p: MakerBuddy, made: Made[]): { changed: string[]; edited: string[]; refused: string | null };
  /* takes it back out: her poses as they were, saved; or why it can't */
  undo(p: MakerBuddy): { ok: true } | { ok: false; why: string };
  toast(message: string): void;
  log(line: string): void;
}

export function smallerDialog(host: SmallerHost) {
  const box = h('dialog', { class: 'closing smaller', 'aria-label': 'Make smaller' }) as HTMLDialogElement;
  const refuse = (e: Event) => { if (box.isConnected) { e.preventDefault(); e.stopImmediatePropagation(); } };
  for (const type of FROM_OUTSIDE) addEventListener(type, refuse, { capture: true });
  /* Escape is Cancel. */
  box.addEventListener('cancel', e => { e.preventDefault(); cancel(); });
  let stop: AbortController | null = null, pool: Pool | null = null, who: MakerBuddy | null = null;

  function show(...kids: (Node | null)[]) {
    box.replaceChildren(...kids.filter((k): k is Node => !!k));
    if (!box.isConnected) { document.body.append(box); box.showModal(); }
  }
  function hide() {
    stop?.abort(); stop = null;
    pool?.close(); pool = null; who = null;
    box.remove(); if (box.open) box.close();
  }
  function cancel() { const running = !!stop; hide(); if (running) host.toast('Make smaller was cancelled. Nothing changed.'); }
  const title = (p: MakerBuddy) => h('h2', { dir: 'auto' }, `Make ${p.name || 'this buddy'} smaller`);
  const row = (...kids: Node[]) => h('div', { class: 'row' }, ...kids);
  const closeButton = (words = 'Cancel', go = false) => button(words, cancel, { class: `btn sm${go ? ' go' : ''}`, 'data-smaller': 'cancel' });

  /* What it does, and her size now. */
  function intro(p: MakerBuddy) {
    const { jobs, skipped } = smallerPlan(p);
    if (!jobs.length) {
      return show(title(p), h('p', {}, 'None of her poses can be made smaller.'),
        skipped.length ? h('p', { class: 'smaller-why' }, skipped.map(s => `${POSE[s.key].label}: ${s.why}.`).join(' ')) : null,
        row(closeButton('Close', true)));
    }
    const pictures = jobs.reduce((s, j) => s + j.pictures.length, 0), again = jobs.filter(j => j.pictures.some(q => 'at' in q)).length;
    show(title(p),
      h('p', {}, `Turns ${jobs.length === 1 ? 'a pose' : `${jobs.length} poses`} (${pictures} pictures) into animated AVIF: often a third of the size, a little softer. A pose that doesn't come out smaller stays as it is. Her file is ${mb(fileSize(p))} now.`),
      again ? h('p', { class: 'smaller-why' }, `${again === 1 ? 'A pose that is' : `${again} poses that are`} partly AVIF already ${again === 1 ? 'is' : 'are'} made again as one AVIF, so ${again === 1 ? 'its' : 'their'} AVIF pictures are encoded a second time, a little softer.`) : null,
      h('p', { class: 'smaller-why' }, 'It runs on this PC and can take a minute or two. Nothing changes until it\'s done, and Cancel leaves her as she is.'),
      h('div', { 'data-smaller-encoder': '' }));
    void encoderStep(p);
  }

  /* The encoder: there and checked, or offered for download. */
  async function encoderStep(p: MakerBuddy) {
    const slot = box.querySelector('[data-smaller-encoder]')!;
    if (await host.encoder.installed()) {
      slot.replaceChildren(row(closeButton(), button('Make smaller', () => { void run(p); }, { class: 'btn sm go', 'data-smaller': 'go' })));
      return;
    }
    const { spec, bytes } = host.encoder;
    slot.replaceChildren(
      h('p', { 'data-smaller-offer': '' }, `This needs an AVIF encoder that the app doesn't include: avif-sequence ${spec.version} (libavif and libaom, ${mb(bytes)}), from cdn.jsdelivr.net, published at ${spec.repo}. It's checked against the fingerprint this app expects and kept in your data folder, so it's downloaded once. The download sends nothing about your buddies. Like any download, it shows jsDelivr your IP address.`),
      row(closeButton(), button(`Download encoder (${mb(bytes)})`, () => { void download(p); }, { class: 'btn sm go', 'data-smaller': 'download' })));
  }

  async function download(p: MakerBuddy) {
    const slot = box.querySelector('[data-smaller-encoder]');
    if (!slot) return;
    const bar = h('progress', { max: host.encoder.bytes, value: 0 }) as HTMLProgressElement, words = h('span', { role: 'status' }, 'Downloading the encoder');
    const mine = stop = new AbortController();
    slot.replaceChildren(h('p', {}, words), bar, row(closeButton()));
    try {
      await host.encoder.download((got, total) => { bar.value = got; words.textContent = `Downloading the encoder: ${mb(got)} of ${mb(total)}`; }, mine.signal);
      host.log('make smaller: encoder downloaded and checked');
    } catch (e) {
      if (mine.signal.aborted) return;
      stop = null;
      host.log(`make smaller: encoder download refused: ${e instanceof EncoderProblem ? e.kind : 'error'}`);
      slot.replaceChildren(misprintOf({ title: 'Not downloaded', why: e instanceof Error ? e.message : String(e) }, { 'data-smaller-problem': '' }), row(closeButton('Close', true)));
      return;
    }
    stop = null;
    if (who === p) void encoderStep(p);
  }

  async function run(p: MakerBuddy) {
    const mine = stop = new AbortController();
    const before = fileSize(p);
    show(title(p), h('p', { role: 'status' }, 'Starting the encoder'), row(closeButton()));
    let started: Pool | null = null;
    try {
      started = await host.encoder.load();
      if (mine.signal.aborted) { started.close(); return; }
      pool = started;
      await started.warm().catch(e => { throw new EncoderProblem('load', WORDS.load(e instanceof Error ? e.message : String(e))); });
    } catch (e) {
      started?.close(); if (pool === started) pool = null;
      if (mine.signal.aborted) return;
      stop = null;
      const changed = e instanceof EncoderProblem && (e.kind === 'changed' || e.kind === 'missing');
      host.log(`make smaller: encoder refused at load: ${e instanceof EncoderProblem ? e.kind : 'error'}`);
      show(title(p), misprintOf({ title: 'The encoder wasn\'t used', why: e instanceof Error ? e.message : String(e) }, { 'data-smaller-problem': '' }),
        row(closeButton('Close', !changed), ...changed ? [button('Download it again', () => { void host.encoder.forget().then(() => { if (who === p) intro(p); }); }, { class: 'btn sm go', 'data-smaller': 'again' })] : []));
      return;
    }
    const list = h('ol', { class: 'smaller-poses' }), rows = new Map<string, { bar: HTMLProgressElement; state: HTMLElement }>();
    const job = makeSmaller(p, host.deps(started), { signal: mine.signal, concurrency: WORKERS, changed: n => draw(n) });
    for (const n of job.notes) {
      const bar = h('progress', { max: n.pictures, value: 0 }) as HTMLProgressElement, state = h('span', { class: 'smaller-state' });
      rows.set(n.key, { bar, state });
      list.append(h('li', { 'data-pose': n.key }, h('b', {}, POSE[n.key].label), bar, state));
      draw(n);
    }
    function draw(n: PoseNote) {
      const r = rows.get(n.key); if (!r) return;
      r.bar.value = n.state === 'smaller' || n.state === 'kept' ? n.pictures : n.done;
      r.state.textContent = n.state === 'smaller' ? `${mb(n.before)} to ${mb(n.after!)}${n.again ? ', made again: its AVIF pictures were encoded a second time' : ''}` : n.state === 'kept' ? `Kept as it was: ${n.why}` : n.state === 'encoding' ? `${n.done} of ${n.pictures}` : STATE[n.state];
      r.state.dataset.state = n.state;
    }
    const words = h('p', { role: 'status' }, `Making ${p.name || 'her'} smaller, ${WORKERS} poses at a time`);
    show(title(p), words, list, row(closeButton()));
    let made: Made[];
    try { made = await job.done; }
    catch { return; } /* cancelled: hide() has already gone */
    stop = null; started.close(); pool = null;
    if (who !== p) return;
    const { changed, edited, refused } = host.apply(p, made), after = fileSize(p as Buddy);
    for (const k of edited) { const n = job.notes.find(x => x.key === k); if (n) draw(Object.assign(n, { state: 'kept', why: 'it was changed while it was being made smaller' })); }
    host.log(`make smaller: ${changed.length} of ${job.notes.length} poses smaller, ${before} to ${after} bytes${refused ? ', refused whole' : ''}`);
    words.textContent = refused
      ? `Nothing changed: with these poses her file wouldn't be one this app can open (${refused}).`
      : changed.length
        ? `Done. Her file is ${mb(after)} now, from ${mb(before)}. ${changed.length === 1 ? 'One pose is' : `${changed.length} poses are`} AVIF, and saving keeps her that way. You can Undo this while the Maker is open.`
        : `Done. No pose came out smaller, so she's as she was, at ${mb(before)}.`;
    words.dataset.smallerDone = '';
    const undo = changed.length ? button('Undo', () => { const r = host.undo(p); host.toast(r.ok ? 'Her poses are back as they were before Make smaller.' : r.why); hide(); }, { class: 'btn sm', 'data-smaller': 'undo' }) : null;
    box.querySelector('[data-smaller="cancel"]')!.replaceWith(...[undo, button('Done', hide, { class: 'btn sm go', 'data-smaller': 'done' })].filter((b): b is HTMLButtonElement => !!b));
  }

  return {
    /* Opens it for her. */
    open(p: MakerBuddy) { hide(); who = p; intro(p); },
    close: hide,
    get isOpen() { return box.isConnected; }
  };
}
