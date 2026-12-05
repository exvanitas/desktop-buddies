/* Every word the setup's window says, by what it knows: its version, the version installed if any, and
   how the install ended (the state names are outcome.rs's). No em dashes. */

export type Ending = 'done' | 'installed' | 'cancelled' | 'stopped' | 'bad-payload' | 'no-temp' | 'not-started' | 'other';
export interface Line { title: string; sub: string }

export function installing(version: string, installed: string | null): Line {
  return {
    title: installed ? 'Updating Desktop Buddies' : 'Installing Desktop Buddies',
    sub: `${version} · just for you, no admin prompt`,
  };
}

export function asking(version: string, installed: string | null): Line & { yes: string; no: string } {
  const what = installed === version ? `installs ${version} again` : `updates to ${version}`;
  return {
    title: 'Update Desktop Buddies?',
    sub: `It's open now. It closes, ${what} and opens again. Your buddies, settings and Start with Windows stay as they are.`,
    yes: 'Update',
    no: 'Not now',
  };
}

export const done: Line = { title: 'All set', sub: 'Opening Desktop Buddies…' };

export function ended(state: Ending, code: number): Line {
  switch (state) {
    case 'done': return done;
    case 'installed': return { title: 'Installed', sub: "Desktop Buddies didn't open by itself. Open it from the Start menu." };
    case 'cancelled': return { title: 'Setup stopped', sub: 'It stopped before it finished. Run it again to install Desktop Buddies.' };
    case 'stopped': return { title: "Setup couldn't finish", sub: "Desktop Buddies may still be open, or its folder can't be written to. Quit it from the tray and run the setup again." };
    case 'bad-payload': return { title: 'This setup is damaged', sub: 'Part of it is missing or changed, so nothing was installed. Download it again from the Releases page.' };
    case 'no-temp': return { title: "Setup couldn't start", sub: "It couldn't write to your Temp folder, so nothing was installed." };
    case 'not-started': return { title: "Setup couldn't start", sub: "Windows didn't let it run its installer, so nothing was installed. Smart App Control or an antivirus may have stopped it." };
    case 'other': return { title: "Setup couldn't finish", sub: `Its installer stopped with code ${code}. Run the setup again. If it happens again, that code helps in a bug report.` };
  }
}

export const close = 'Close';
