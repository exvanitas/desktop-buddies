/* The app's store for a page's decode gate (packages/view/src/gate.ts): the sets in vetting.json, which
   only the hub writes, read fresh before each decode, with every marker in `decoding/` counted as failed
   too (a decode that's running elsewhere, or never ended); this page's own marker; and a pass told to
   the hub, which writes it down. */
import type { GateStore } from '@buddies/view/gate';
import { text, type Shell } from './shell';
import { MARKERS, VETTING_FILE } from './vetting';

export function dataGateStore(shell: Pick<Shell, 'dataList' | 'dataRead' | 'dataWrite' | 'dataDelete'>, who: string, report: (hash: string) => void): GateStore {
  const mine = `${MARKERS}/${who}`;
  return {
    async sets() {
      const top = await shell.dataList(''), failed = new Set<string>(), passed = new Set<string>();
      if (top.some(e => !e.dir && e.name === VETTING_FILE)) {
        const v = JSON.parse(text(await shell.dataRead(VETTING_FILE))) as { failed?: unknown; passed?: unknown };
        for (const h of Array.isArray(v.failed) ? v.failed : []) if (typeof h === 'string') failed.add(h);
        for (const h of Array.isArray(v.passed) ? v.passed : []) if (typeof h === 'string') passed.add(h);
      }
      if (top.some(e => e.dir && e.name === MARKERS)) for (const e of await shell.dataList(MARKERS)) if (!e.dir) failed.add(text(await shell.dataRead(`${MARKERS}/${e.name}`)));
      for (const h of failed) passed.delete(h);
      return { failed, passed };
    },
    mark: hash => shell.dataWrite(mine, hash),
    unmark: () => shell.dataDelete(mine),
    pass: report
  };
}
