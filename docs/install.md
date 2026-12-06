# Installing, updating and removing

## What you need
Windows 10 or 11, 64-bit, with Microsoft Edge WebView2, which draws the app's windows. It comes with Windows 11 and most up-to-date Windows 10 PCs, and the installer downloads it from Microsoft if it's missing. If the zip version won't open on Windows 10, install the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) from Microsoft, then start it again.

## Windows' warnings
The installer and the zip aren't signed, so get them only from this project's [Releases](https://github.com/exvanitas/desktop-buddies/releases) page. Windows may say "Windows protected your PC": click More info, then Run anyway. If Smart App Control is on, Windows checks each unsigned version with Microsoft's cloud service and may block it outright, with no way past, and a new version can be blocked where an older one ran. Please don't turn Smart App Control off for this. winget installs the same unsigned installer, so it gets the same checks. [releases.md](releases.md) has the code signing policy.

## The installer
`desktop-buddies-X.Y.Z-setup-x64.exe`, from [Releases](https://github.com/exvanitas/desktop-buddies/releases). Run it and it installs straight away, for you alone, with no admin prompt, into `%LOCALAPPDATA%\Desktop Buddies`. A small window shows how far it's got, says "All set", and closes as Desktop Buddies opens. If Desktop Buddies doesn't open by itself, the window says it's installed and to open it from the Start menu. It adds Desktop Buddies to the Start menu and the desktop.

- **Updating:** run the newer setup. If Desktop Buddies is open, it asks "Update Desktop Buddies?" first: Update closes the app, updates it and opens it again, and Not now leaves it as it is. Your buddies, your settings and Start with Windows stay as they are. A winget upgrade does the same with no window. Files the new version no longer has may stay in the program folder, which does no harm.
- **Removing:** turn Open .buddy files off if you turned it on, then remove it from Installed apps in Windows Settings. Settings asks first; Control Panel's Programs and Features removes it at once. Either way there's no page of the uninstaller's own, since there's nothing to choose: your buddies and settings always stay. Run by hand from the program folder, the uninstaller still has its box, which says so.
- **For scripts:** `/S` installs with no window at all, as winget runs it, and `/D=<folder>`, last on the line, installs into another folder. The app isn't opened. `/P` shows only the installer's own progress bar and asks nothing; add `/R` to have it open the app after. If the app is open, `/S` and `/P` close it without asking.
- **Without WebView2,** the setup shows the installer's own progress bar instead of its window, and downloads WebView2 from Microsoft first. If Desktop Buddies is open, Windows' own box asks before it's updated.

## The portable zip
`desktop-buddies-X.Y.Z-windows-x64.zip`, from [Releases](https://github.com/exvanitas/desktop-buddies/releases). Unzip the whole folder somewhere you'll keep it, like Documents, keep the `app` folder next to `desktop-buddies.exe`, and run the exe.

- **Updating:** quit from the tray, then replace the folder with the new one.
- **Removing:** turn Start with Windows and Open .buddy files off if you turned them on, so their entries go too, quit from the tray, and delete the folder.
- **Moving the folder:** Open .buddy files shows off again, since Windows still has the old place. Turn it on again.

## Opening .buddy files
Windows doesn't open `.buddy` files with Desktop Buddies until you say so: turn on Open .buddy files with Desktop Buddies in the Manager's Settings. Then a double-click on one imports her. It's set for your Windows account only, and turning it off removes it.

## winget
Not yet: the package is waiting on Microsoft's review for the winget catalogue. Once it's in:

```
winget install --id exvanitas.DesktopBuddies -e
```

It installs the same installer as above, and `winget upgrade` updates it.

## Your buddies and settings
They're in `%APPDATA%\dev.exvanitas.desktop-buddies`. Removing the app always leaves them there, and you can delete the folder yourself. Export and Import move buddies between PCs. [PRIVACY.md](../PRIVACY.md) has what's in the folder.
