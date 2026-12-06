# Changelog

## Unreleased
- **Getting up after Dizzy goes by the frame she ends on.** A buddy whose Dizzy ends with her lying down now gets up through Stand up, even when other Dizzy frames show her standing. Before, the whole pose's box was measured, so one standing frame made the pose count as standing and she popped straight up. Once a pose's time is up its last frame holds, so she no longer flashes upright for a frame first. A buddy whose frames all carry the pose's whole box gets up as before.
- **Buddies sit on a window's edge.** Walking along the top of a window to its end, a buddy with Dangle legs art now and then sits on the corner, facing out, her legs hanging over the side, for a few seconds. Then she walks back along the top or hops off. She only sits where there's a drop for her legs: never on the screen's bottom edge, on a window cut off by the screen's edge, or where something is just below or in front. Picking her up, throwing her, clicking or petting her works as anywhere else. Her seat goes on the edge, found from her Sit art; the Maker's preview of Dangle legs on Up the walls shows her on a window's corner the same way. Pip, the Maker's sample, has the art.
- **Apps can drive a buddy you give them (local API version 2, phase A).** An app that asks can now be given a buddy of its own: the Manager asks you to pick or confirm one for the name the app gives her, or say Not now. Nothing is bound without your click. The app can then play her poses once, or hold her in one, looping, for up to a minute at a time while it keeps asking, and only with her own art. It can put up lines it replaces in place, for up to 15 seconds, and take them back. It can read what happens to her from a file of its own: clicks and double-clicks, being picked up, thrown and where she landed, sent home and called out. Any app you allowed can still wave and say a line through any buddy, always with its "From" badge.
- **You always win.** Picking her up, sending her home, Hide all or Pause ends any hold at once, and the app is told. In Settings, each app you allowed has switches for its lines and waves, for hearing clicks and changes, and for asking for buddies, and lists the buddies bound to it, each with Unbind and a switch for the "From" badge on that app's lines on her. Every other app line keeps its badge. Remove drops the app's buddies and its events file too, and turning its events or the API off deletes its events file.
- **Version 1 requests work as before,** but for the new lines and waves switch, which covers them too, and one tightening: a request that gives any key twice is now refused as `bad-request`, as version 2's are. Every request is read once, before its version is looked at. Started with `--buddies`, both versions answer `not-ready`, and the Manager doesn't show the API's settings. The details, and what phase A can't protect against, are in docs/local-api.md.
- **Your API settings are shown only once they're saved.** Binding a buddy, Unbind, Remove and the API switch show in the Manager, and are told to the app, only once they're on disk, so a quit can't bring back what you saw gone. Taking a buddy away from an app holds at once all the same. If your disk won't take a change, the Manager says so, and it's saved as soon as it can be. Nothing is saved over your settings until Desktop Buddies has read them and your library, so a start that can't read everything at once, or can't read one buddy for a moment, never loses who you had out; a change you make meanwhile is saved once it has.

## 1.0.1 (2026-12-01)
- **Smaller buddies, with animated poses.** A buddy file can now hold a pose as one animated AVIF picture instead of a picture per frame, which can make a buddy with many frames a third of the size or less. The app plays them as before, frame for frame. A buddy with an animated pose opens in this version and later; an older one says she was made with a newer Desktop Buddies. Every other buddy is saved exactly as before, so 1.0.0 still opens her. The Maker edits them as they are: their boxes, lift, speed, size and frame order, and pictures added beside the animated ones, with nothing re-encoded. A pose that can't be played is left out, and she does what she'd do without it.
- **Make smaller, in the desktop Maker.** It turns a buddy's poses into animated AVIF: each pose's pictures once, in one AVIF, frame for frame as before, at the quality tools/avif uses. A pose that doesn't come out smaller, or can't be made AVIF, stays as it is. It shows each pose as it goes and her file's size before and after, and Cancel leaves her as she was. It needs an AVIF encoder the app doesn't include. The first time, the Maker says what it would download (avif-sequence 0.1.0, 3.7 MB, from cdn.jsdelivr.net) and downloads it only when you click. Each file is checked against a fingerprint built into the app before it's kept in the data folder and again each time it's used. After that it works offline. It's the only download Desktop Buddies' own code makes. It sends nothing about your buddies; like any download, it shows jsDelivr your IP address.
- **A buddy made with a newer version says so in the Maker too.** The Maker used to say she wasn't a Desktop Buddies file. Now, like an import in the Manager, it says she was made with a newer Desktop Buddies and to update.
- **The mascot in the Manager, and the version in Settings.** The Manager's bar now has the tray icon's pixel art before its name, sharp at the usual scalings. The foot of Settings shows the app's version and who drew the art, with a link to the credits and licences, which opens in your browser.
- **A new tray icon, drawn by Eslezer.** The tray icon is now Eslezer's pixel art of the mascot. It comes in 16, 20, 24 and 32 pixels, and the app picks the one that fits your display's scaling. Every common scaling, from 100% to 400%, now has a size drawn for it: Windows shows it pixel for pixel at 100%, 125%, 150%, 200%, 300% and 400%, and shrinks it only a little at 175% and 250%. The app's own icon, in Explorer and on the taskbar, changes in a later version.
- **A line an app asks a buddy to say is no longer cut off by one of her own.** It keeps her bubble for its few seconds, even if she starts a wave, lands or meets another buddy meanwhile. Her own lines in that time are skipped.
- **Round a window's corner by the screen's edge, she stays off the window.** Where a window sits close to the screen's edge, a buddy turning over its corner used to swing partly over the window for a moment, to stay on the screen. Now she steps out past the corner and tips over it instead, on the screen and clear of the window, as smoothly as before. A buddy with her own climbing art, or any corner with room, goes round as she always has. With very little room on both sides, as with a window tucked into a corner of the screen, she still swings over the corner a moment. She doesn't jump while she does it, even when the window moves under her or she barely fits beside it.
- **Known issue: more than one monitor.** Where two monitors meet, most of all where one sits higher or lower than the other, a buddy turning over a window's corner can now and then jump, or show partly off the screen or over the window for a moment. It's most likely while you drag the window. One monitor isn't affected.
- **Frames and generated images go to the buddy you picked them for.** In the app, if another buddy opened in the Maker while you were choosing frames or generated images, they went to her or nowhere. Now they go to the buddy, and the pose, you clicked on. If she was deleted meanwhile, nothing changes and the Maker says so.
- **A damaged buddy saved in the browser no longer breaks the web Maker.** Each buddy it kept is checked as a .buddy file is when the Maker opens. One that fails is kept aside as she was, never lost, and the Maker says who, once. Settings saved as something they can't be go back to their defaults.
- **The prompt kit's defaults stay defaults.** Opening a buddy in the web Maker used to copy the prompt kit's default words into her, so she kept them even after the defaults changed. Now they're only copied in when you edit her kit.
- **A new main image always goes to the buddy you picked it for.** In the app, if another buddy opened in the Maker while you were choosing a picture, the picture went to her instead. Now it goes to the one you clicked Change main image on. A pasted main image now gets the same hearts as a picked one.
- **Pictures go straight in.** In the Maker, a picture with no pose in its name goes to the pose you have open, or makes a new buddy, without asking where. A note says where it went, with Undo and the other places it could go. Shimeji images make a new buddy at once, with Undo too.
- **Mute.** Settings has Buddies talk, and each buddy's menu has Talks, in the Manager and when you right-click her. Off, she keeps her own lines to herself. Lines other apps send still show; you choose those per app in Settings.
- **Show names.** A switch in Settings hides every buddy's name tag on the desktop.
- **No "Upload files to this site?" for a Shimeji.** Importing a Shimeji no longer opens a folder picker, which made Windows ask that. Drag the folder in, or pick every image in its img folder.
- **Big buddies save faster.** A buddy with many pictures goes on disk four pictures at a time instead of one by one, about a quarter to a third quicker.
- **A slow save isn't "no answer".** On a slow disk a big buddy can take more than 30 seconds to save. The Maker and the Manager used to say the app wasn't answering and suggest restarting it, which could cut off a save that was about to finish. Now they keep waiting while the save gets somewhere, and say so only when nothing moves.
- **Lighter when hidden or paused.** Hidden, paused, or while you're away, the buddies' world stops ticking and their windows stop drawing, instead of doing both 60 times a second with nothing to show. They pick up where they were, and anything that changes meanwhile, like a buddy brought to you, still shows at once.
- **A new theme, Mural.** Its colours are drawn from Eslezer's art for Desktop Buddies: an indigo night with cream words and an orange accent in dark, a sunlit brick wall round cream panels in light. Settings now has Theme (Classic or Mural) beside Mode (System, Dark or Light; System follows Windows as it changes), and every window follows: the Manager, the Maker, a buddy's right-click menu, and her name tag and From badge on the desktop. A new install starts on Mural, following Windows. If you already use Desktop Buddies you keep Classic, as you had it, and can switch in Settings. The tray menu is Windows' own, so it stays as Windows draws it.
- **Classic is easier to read.** The focus ring shows in light mode (it was yellow on lilac), and Delete on a highlighted menu item, the sticker's outline in light mode, the faintest text in dark mode and a buddy's name tag over a white window are all darker or lighter by a step, enough to meet WCAG AA. The Maker's chosen frame shows in light mode, and a menu item you reach with the keyboard gets a ring, not just a faint tint.
- **Pip has a picture for every pose slot.** The Maker's sample now climbs, hangs, rolls, tumbles, struggles, stands up from each way down, and has a move of her own, all in her own drawings.
- **Double-click a .buddy file.** A new switch in Settings, Open .buddy files with Desktop Buddies, makes Windows open `.buddy` files with the app, so a double-click imports her. It's off until you turn it on, it's for your Windows account only, and turning it off removes it.
- **One sample in the Maker.** The Maker offers Pip, who has a full set of poses, to start from. Pudding and Sprout aren't offered any more; buddies you made from them keep working as they are.
- **No more growing and shrinking.** A buddy whose poses are cut at different sizes, like the Maker's Pip, could look bigger or smaller for a moment when she changed pose: her new size was drawn before her new picture had loaded. Now the two change together.
- **Imported Shimeji are as sharp as in Shimeji.** A Shimeji set came in a little blurred: the import could cut her pictures half a pixel off, which blended every pixel with its neighbour, made big sets smaller, and her standing picture gently squashed and stretched. Now the import keeps her pictures pixel for pixel at their own size, and a picture shown at its own size or bigger (a display set to 125% or 150%, or a bigger size you pick) is scaled in whole pixels, never blended. Drawn buddies are drawn smooth, as before. A Shimeji imported before this needs importing again to get her sharp pictures.
- **No Microsoft Store version for now.** Desktop Buddies installs from GitHub, with the installer or the zip, and through winget once it's in the catalogue. They aren't signed, so 1.0.0's note on Windows' warnings still holds.

## 1.0.0 (2026-11-12)

### Smoother buddies
- **Corners.** Over a window's corner she's drawn turning round it, not jumping across. Screen corners, catching a wall or ceiling, and leaving one turn over a few frames too.
- **Picking up.** She slides from where you grabbed her to the hold, instead of jumping to it.
- **Dropping.** Let go below the floor, she rises onto it.
- **Rolls** end upright.
- **Personality poses** (Excited, Laugh, Surprised, Face away, Tap the screen, Stare) now play on their own now and then, if she has the art.
- **One-sided art.** A pose with an arm out to one side no longer shifts her body sideways.
- **Hand-ons.** For a buddy without her own art for a moment, one animation now leads into the next over a few frames instead of snapping.
- **Hops** onto windows no longer stall.
- **Frame pacing.** On the desktop, buddies are drawn on the display's beat, so throws, falls and hops no longer hitch.

### Install
- **A per-user installer.** `desktop-buddies-1.0.0-setup-x64.exe` installs Desktop Buddies for you alone, with a Start menu entry and an uninstaller. Uninstalling keeps your buddies. The portable zip is still here.
- **Not signed yet.** Windows may say "Windows protected your PC": choose More info, then Run anyway. Smart App Control may block it with no way past. A Microsoft Store version, signed by Microsoft, and a winget package are coming.
- **Privacy.** A new PRIVACY.md says what the app reads, keeps and sends. Its own code sends nothing; the page also says what Microsoft's WebView2 runtime does by itself.
- **Store kit.** docs/store has the Store listing, its screenshots, and the scripts that make them and the sample buddy for a release.

### Checks
- A new Windows check drives the local API and the MCP server end to end, through the real consent button.
- The Windows checks also measure frame pacing on GitHub's runner.

### Known
- Rounding a window corner close to the screen edge, she can overlap that corner for a few frames.

## 0.1.0 (2026-11-10)

The first public version of Desktop Buddies: little characters that live on your Windows desktop.

### What's in it
- **Buddies on your desktop.** One world across every monitor. Buddies walk along your windows, climb the sides, hang underneath, nap and chat, and ride along when you move a window. Drag and throw them; shake one and she struggles free. Sink one into the floor with Lift and she stands over the taskbar.
- **No buddies included.** Import a `.buddy` file someone shared, bring in a Shimeji folder, or make your own.
- **The Manager.** Call and dismiss buddies, call more copies, import, export and delete. Opening a file for a buddy you already have asks first: Replace or Keep both.
- **Right-click a buddy** for her actions: give a treat, chase your mouse, call another, dismiss, edit, export or delete. Arrow keys and Enter work in it.
- **The Maker,** in the app and on the web. Make a buddy from one image or a full set of poses, with lines for what she says, Lift to set her on floors, walls and ceilings, optional transition poses, and a prompt kit for image AIs. The web Maker can export a standalone page with your buddies on it.
- **Your windows as terrain.** The app reads only which windows are open, where, and which app each belongs to, never titles or contents. Settings can turn this off or keep buddies off one app.
- **A local API and an MCP server, off by default.** Turn it on in Settings, and apps or AI agents on your PC can ask buddies to wave or say a line, after you allow each app.
- **No network use by the app itself.** No accounts, analytics, update checks or telemetry in its code. Microsoft's WebView2 runtime has its own diagnostics: see PRIVACY.md.

### Download
Windows 10 or 11, 64-bit. Unzip it somewhere you'll keep it and run `desktop-buddies.exe`, with the `app` folder beside it.

This build isn't signed yet. Windows may say "Windows protected your PC": choose More info, then Run anyway. If Smart App Control is on, it may block the exe with no way past; you can build it from source instead. Signed builds through SignPath are planned.

### Licence
MIT for the code. The Desktop Buddies name, logo and mascot aren't covered: see TRADEMARKS.md. Credits are in NOTICE.
