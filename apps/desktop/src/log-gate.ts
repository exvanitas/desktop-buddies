/* The log goes to the exe one call at a time, and a call can stall. So only so many are out at once:
   past that, a line is dropped and counted, whatever it says and whoever sent it, and once the calls
   out have all come back, one line says how many went. Nothing waits on the log, and nothing grows
   with it. */
export const LOG_OUT = 64;
export function createLogGate(log: (line: string) => Promise<unknown>, cap = LOG_OUT) {
  let out = 0, dropped = 0;
  function send(line: string) {
    out++;
    let p: Promise<unknown>;
    try { p = log(line); } catch (e) { p = Promise.reject(e); }
    /* a log that can't be written has nowhere to say so */
    void p.catch(() => {}).finally(() => {
      out--;
      if (out === 0 && dropped) { const n = dropped; dropped = 0; send(`log: ${n} line${n === 1 ? '' : 's'} dropped while the log was behind`); }
    });
  }
  return {
    note(line: string) { if (out >= cap) dropped++; else send(line); },
    get out() { return out; },
    get dropped() { return dropped; }
  };
}
