/* Every word the setup's window says, by what it knows: its version, the version installed if any, and
   how the install ended (the state names are outcome.rs's). No em dashes. */

export type Ending = 'done' | 'installed' | 'cancelled' | 'stopped' | 'bad-payload' | 'no-temp' | 'not-started'
  | 'busy' | 'not-closed' | 'files' | 'not-registered' | 'webview2' | 'shortcut' | 'folder' | 'other';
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
    case 'stopped': return { title: "Setup couldn't finish", sub: 'Its installer stopped before it finished. Run the setup again.' };
    case 'bad-payload': return { title: 'This setup is damaged', sub: 'Part of it is missing or changed, so nothing was installed. Download it again from the Releases page.' };
    case 'no-temp': return { title: "Setup couldn't start", sub: "It couldn't write to your Temp folder, so nothing was installed." };
    case 'not-started': return { title: "Setup couldn't start", sub: "Windows didn't let it run its installer, so nothing was installed. Smart App Control or an antivirus may have stopped it." };
    case 'busy': return { title: 'Another setup is running', sub: 'Another Desktop Buddies setup is running. Let it finish, then run this one again if you need to.' };
    case 'not-closed': return { title: "Setup couldn't finish", sub: "Desktop Buddies is still open and wouldn't close, so nothing was changed. Quit it from the tray and run the setup again." };
    case 'files': return { title: "Setup couldn't finish", sub: "It couldn't write Desktop Buddies' files to its folder. Close anything using that folder and run the setup again." };
    case 'not-registered': return { title: "Setup couldn't finish", sub: "The files are in place, but Windows wouldn't let it add Desktop Buddies to Installed apps. Run the setup again." };
    case 'webview2': return { title: "Setup couldn't finish", sub: 'Desktop Buddies needs Microsoft Edge WebView2, and it couldn\'t be installed. Check your connection and run the setup again.' };
    case 'shortcut': return { title: "Setup couldn't finish", sub: "Windows wouldn't let it add Desktop Buddies to the Start menu. Run the setup again." };
    case 'folder': return { title: 'That folder is taken', sub: 'It already has other files in it, so nothing was installed there. Pick an empty folder, or leave it out to use the usual one.' };
    case 'other': return { title: "Setup couldn't finish", sub: `Its installer stopped with code ${code}. Run the setup again. If it happens again, that code helps in a bug report.` };
  }
}

export const close = 'Close';
