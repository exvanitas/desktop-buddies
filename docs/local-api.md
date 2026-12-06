# The local API

Other apps and local AI agents on this PC can ask buddies to do harmless things: list them, make one wave, or show a line in her bubble. It's off until the person turns it on, each app is asked about once, and nothing is reachable from outside the PC. This is the first slice, on the frozen exe, with no exe change. The plan is `roadmap-plan.md`, section 1.

[Version 2](#version-2), phase A, adds more on the same road: an app asks for a buddy to drive, the person binds one to it in the Manager, and the app can play her poses, hold her in one under a lease, put up lines it can replace in place, and read what happens to her from an events file. Version 1 requests work unchanged.

Code: `apps/desktop/src/local-api.ts` decides each request, `api-replies.ts` writes replies, and `hub-core.ts` wires them in. `tools/mcp` is an MCP server on top.

## How a request travels
- **Request:** `desktop-buddies.exe --api "<one JSON request>"`. The exe's single-instance lock hands a second launch's arguments to the running app as `second-launch`, and that launch exits.
- **Reply:** the app writes it to one of 64 fixed slots, `api/replies/<slot>.json` in its data folder, by default `%APPDATA%\dev.exvanitas.desktop-buddies`. The Store app keeps its data in its package's own folder, `%LOCALAPPDATA%\Packages\<family name>\LocalState\data`, and never in `%APPDATA%`. It's started by its alias, `%LOCALAPPDATA%\Microsoft\WindowsApps\desktop-buddies.exe`, since a packaged exe can't be started by its own path. So a caller picks the exe and the folder as a pair. Both builds share one single-instance lock, so a request from either exe reaches whichever app is running, and its reply lands in that app's folder: a caller that doesn't know which is running watches both. Writes are whole, so a file that's there is complete. The caller polls its slot until it holds a reply with its own `id`. See [Reply slots](#reply-slots).
- **App not running:** the launch starts the app. Its hub sees `--api` in its own start arguments, writes a `not-running` reply and quits, before it reads settings, seeds the library, opens the Manager or calls anyone out. It has 2 seconds to write it, then quits whatever happened. That's a short tray flicker.
- **The API never imports.** No request reads, writes or opens a file. But the exe opens any launch argument ending in `.buddy` or `.buddy.json` as a file, which is how a double-click works, and it does that on every launch, `--api` or not. Such a file goes through the app's ordinary file-open, which imports it, or opens the Manager to say why it couldn't. That path is outside the API: any local program can use it by launching the exe with a path, with or without `--api`. Telling the two apart in the app protects nothing, so it doesn't try.
- **No network.** No listener of any kind, on any address.

## Request
Strict JSON: one object, at most 2048 bytes as UTF-8, with exactly the keys its action takes, each once. Anything else is refused. Every request, version 1 or 2, is read once by one reader, which refuses a key given twice before it looks at `v`, so a duplicate can't send a request to the other version (`readRequest` in `local-api.ts`).

| Key | Value |
|---|---|
| `v` | `1` |
| `id` | 8 to 64 of `a-z 0-9 _ -`, lower case only, since Windows would take two ids that differ only in case for one file. It names the reply file, so a lower-case UUID is ideal. |
| `app` | The app's name, shown to the person: at most 40 characters of letters, digits, `.`, `_` and `-`, with single spaces between words. |
| `do` | `list`, `act` or `say` |
| `buddy` | For `act` and `say`: her id, from `list` |
| `action` | For `act`: `wave` |
| `text` | For `say`: the line |

```
{"v":1,"id":"6f1c2e4a-0d1b-4c55-9a1e-3f0b7c2d9e10","app":"Claude Code","do":"say","buddy":"colive0seed","text":"Tests pass!"}
```
Its reply lands in `api/replies/29.json`.

## Actions
- **`list`:** every buddy as `{ id, name, out, copies, can }`. `can` is which of the API's actions she has art for.
- **`act`:** `wave`, on every copy of her that's out, through the same route as the Manager's actions. The allow list is `API_ACTIONS` in `local-api.ts`.
- **`say`:** one line in her speech bubble, on her first copy, under a small badge that says "From <app>". The line is cleaned first: control and invisible formatting characters are stripped, line breaks and tabs become spaces, and runs of space are one. Then it must be 1 to 120 characters and have nothing that looks like a link: a scheme (`https://`, `ftp://`), `www.`, `xn--`, or a domain, which is a label, a dot and a TLD of two or more letters (`example.com`, `bit.ly`). Dots that look like dots (`。`, `．`, `｡` and others) count as dots, and it's checked again on a folded copy, so wide or styled letters can't hide one. Sentences, decimals and short abbreviations pass: `Done. Next`, `3.14`, `e.g.`, `U.S.A.`. So does nothing like a file name: `server.js` is refused, as it reads like a domain. The bubble sets text, never markup.

## Reply
```
{"v":1,"id":"…","ok":true}
{"v":1,"id":"…","ok":true,"buddies":[{"id":"colive0seed","name":"Olive","out":true,"copies":1,"can":["wave"]}]}
{"v":1,"id":"…","ok":false,"error":"waiting","message":"Waiting for the person to allow this app in the Manager."}
```
Any program on the PC can read the replies folder. **So a reply holds only these fields:** `v`, `id`, `ok`, and `buddies` with `id`, `name`, `out`, `copies` and `can`, or `error` and `message`. Never a path, a setting, another app's name or answer, a window title or anything on screen. A test checks every reply against this list.

A request with no usable `id`, or too big to read, gets no reply.

## Errors
| `error` | When |
|---|---|
| `bad-request` | Not JSON, not an object, a wrong or missing key, a key given twice, a key that isn't allowed, a wrong type, or a bad `app`, `buddy` or `v` |
| `too-big` | Over 2048 bytes. Never read, so it has no reply |
| `unknown-action` | A `do` or `action` that isn't offered |
| `not-ready` | The app is still reading the library |
| `off` | The person hasn't turned this on |
| `paused` | Buddies are paused from the tray or the Manager |
| `rate-limited` | Over a limit below |
| `waiting` | A new app: the person is being asked |
| `busy` | Three apps are waiting to be asked already |
| `not-allowed` | The person said Not now |
| `no-buddy` | No buddy has that id |
| `not-out` | She's at home |
| `hidden` | Buddies are hidden, so `act` and `say` would show nothing |
| `cant-do` | She has no art for that action |
| `too-long`, `empty`, `link` | The line, after cleaning |
| `not-running` | The launch started the app, which then quit |
| `full` | The person has answered 100 apps, which is as many as are kept. Removing one makes room |

## Consent
- **Off by default.** Settings, "Let other apps ask buddies to do things". Off also forgets who's waiting. Pause stops requests too.
- **Each app is asked once.** The first request from a new name opens the Manager to a question at the top of the sheet: "<app> wants your buddies to wave and talk", Allow or Not now. Until then every request from it gets `waiting`. At most three apps wait at once.
- **Answers are remembered** in `settings.json` as `apiApps`, matched by name in any case, and listed in Settings with Remove. Removing an answer means that app is asked again. Up to 100 are kept, and none is ever dropped to make room: past that, a new app gets `full`.
- **An API launch never opens the Manager**, except to ask about a new app.

**Names are a courtesy, not security.** Any program on this PC can claim any name, including one the person has allowed. The real line is that only programs already running as the person on this PC can ask at all, and everything they can ask for is visible, harmless and gone in seconds. Until there's real caller identity, which needs the next exe, this API offers nothing more than that.

## Limits
- 30 requests a minute from one app, and 4 lines a minute. Only an app the person has answered has counters, so a made-up name costs nothing to keep.
- 60 requests a minute from everyone, since names are free. At most 256 counters are kept at once, and expired ones go on every request.
- Limits go by a monotonic clock, so moving the PC's clock changes nothing.
- The replies folder never holds more than 64 replies: see below.
- The log says what was asked and what came of it, never the app or the words. The exe logs a second launch as counts and its own flag names only (API 2). The old frozen exe (API 1) logged every second launch's arguments, so with it a request does appear in its own log line; that log stays in the data folder.

## Reply slots
- A reply's slot is FNV-1a (32-bit, offset basis `0x811c9dc5`, prime `0x01000193`) over the id's characters, which are all ASCII, mod 64, written as two digits: `api/replies/07.json`. `slotOf` in `api-replies.ts` and in `tools/mcp/server.mjs` agree, and a test checks it.
- The reply carries its full `id`. A caller reads its slot and takes the reply only if the id is its own. Anything else there is an older reply, or another request's.
- **Two ids can share a slot.** If another request's reply lands there after yours, yours is overwritten, and you time out. With fresh UUIDs that's rare. The MCP server tries once more with a fresh id when it saw that happen.
- Each slot has at most one write in flight, and a newer reply for a slot replaces one waiting, so the app never holds more than 64 replies to write.
- Nothing is swept, counted or adopted: the folder holds at most 64 replies, from this run or any earlier one, and each is overwritten in time. The folder belongs to the API.
- One limit the app can't lift: if the app is stopped in the middle of the exe writing a reply, the exe can leave a hidden temp file (`.~pid-n`) in the folder, and nothing clears it. That's at most one small file per such stop. Sweeping them is on the next exe's list.

## Never
Paths or files, import, export or delete, settings, autostart or the exclude list, links, running anything, window titles, screen contents, other apps' windows, or the Maker. No request changes a buddy, the library or settings: only the person's answers in the Manager do.

## The MCP server
`tools/mcp/server.mjs`, a small stdio server with tools `list_buddies`, `wave` and `say`. It picks the exe and its data folder as a pair: the zip with `%APPDATA%`, or the Store app's alias with the package's folder, and watches both folders for its reply unless one is given. The package family name is `PACKAGE_FAMILY` in it: `exvanitas.DesktopBuddies_x5a6e4dh4zehg`. It reads input as bytes and handles one message at a time, with input paused meanwhile, so nothing piles up. A message can be at most 64 KB as bytes, not counting its line end, and a longer one is refused as soon as it's past that and skipped. Ids must be a short string or a number. If writing to the host fails, it stops with exit code 1. Its reply deadline is monotonic. See [its README](../tools/mcp/README.md).

## Checked end to end
`apps/desktop/shell-check/api-e2e.ps1` runs in `shell.yml` after the smoke run, on GitHub's Windows runner. Its own copy of the app has `api-probe.js` added to the Manager and the overlays. Every request is a real second launch, and every reply is read from its slot and checked against the fields above.
- A cold start answers `not-running` and quits, but for a request that doesn't read (a key given twice, say), which it refuses as the app would. On a fresh data folder every request is `off`, and no Manager opens.
- The Manager is opened as the person opens it, and the probe clicks its own buttons when the script writes it a task in `e2e/`: the setting, Allow, Not now, Pause, Hide all, Remove. The answers are read back from `settings.json`.
- What she shows is read from the overlay, and only once the browser itself says it can be seen: animations ended, `checkVisibility` with opacity and visibility, a size, inside the window. A line counts when her bubble and her decoded image both pass, compared as UTF-8 bytes; a wave when a decoded image of her wave pose does. A WebView2 with no `checkVisibility` tells nothing, so the check fails. `pnpm test:manager` runs these judgments in a real headless browser too (`tests/browser/probe-overlay.mjs`).
- The MCP server runs with node on stdio, pointed at the real exe, driven by `tools/mcp/tests/drive.mjs`, one message at a time.
- `apps/desktop/shell-check/store-package.ps1` installs the Store package with a test identity and drives one request through the MCP server with no `--exe` or `--data`, so the pair is the server's own pick.
- Last, two requests for each of the 64 slots: each ends up holding its newest reply, and nothing else is in the folder.

## Version 2

Phase A, on today's exe, by the same road: a request is `desktop-buddies.exe --api "<one JSON request>"`, its reply lands in a [reply slot](#reply-slots) exactly as version 1's do, and each app's events land in a file of its own that it polls. Everything that decides lives in `apps/desktop/src/api2/` and knows nothing of launches or files: `schema.ts` checks a request, `limits.ts`, `bindings.ts`, `leases.ts` and `events.ts` are the units, `core.ts` decides, and `road-a.ts` is this road. Phase B, with the next exe, sends the same JSON over a WebSocket on 127.0.0.1 and adds the actions that need real caller identity; only the road changes.

The switch, consent, pause and the three apps waiting at once are version 1's: an app is allowed once, whichever version it first asks in.

### Request
Strict JSON, as in version 1: one object, at most 2048 bytes as UTF-8, `v` is `2`, `id` and `app` follow version 1's rules, and each action takes exactly the keys below, plus any it may. Anything else is refused.

| `do` | Keys | Does |
|---|---|---|
| `hello` | none | The version, phase A, what this app may ask for now, its bindings, where its events are (`events`, only while its events are on), and the poses an app may ask for. Answered `ok` only once this run's events file for the app is on disk in place of any old one; `not-saved` if it couldn't be written, or another `hello` from the app is still waiting for it, and the next `hello` tries again |
| `list` | none | Every buddy as version 1 lists her. For the app's own bound buddies, also `bound`, her `label`, `poses` (which of the poses below she has her own art for, never one she'd borrow) and `where`: each copy that's out, what she's doing, and a square of her size around her middle, in physical pixels on the virtual desktop (not her drawn outline, which a pose can make bigger or smaller), with the number of the monitor she's on. What it says is as things are when it answers: a buddy unbound while it waited for where everyone is isn't described |
| `bind` | `label`, and `buddy` if it would like one | Asks the person for a buddy to drive under this label. The Manager asks them to pick or confirm one. The answer comes as an event, `bound` or `bind-declined` |
| `unbind` | `buddy` | Gives her back, at once. The reply comes once that's saved, so a quit after `ok` can't bring the binding back. `not-saved` if the disk wouldn't take it: she's still given back, and it's saved with the next write that works |
| `pose` | `buddy`, `pose` | Plays the pose once, through the behaviour that shows it, on every copy. Only on a buddy bound to the app, and only with her own art. On any other buddy, `wave` only, as version 1's `act`. A wave, on any buddy, needs the app's Lines and waves on. If she's busy (in the air, say), the pose waits until she's free; the person picking her up drops it, and one that's waiting never plays once she has been bound, unbound, or the API switched since it was asked |
| `hold` | `buddy`, `pose`, and `lease` if not 60 | Holds every copy of her in the pose, looping, for `lease` seconds (5 to 60). Her own wandering stops; a click still gets her usual reaction, then she goes back to the pose. Any request of the app's naming her that's answered `ok` renews the lease; holding the same pose again only renews it. The lease running out ends it, and once it has, nothing renews it: hold again |
| `release` | `buddy` | Ends the app's hold now: she goes back to her own life |
| `say` | `buddy`, `text`, and `bubble` and `seconds` if wanted | One line on her first copy, cleaned and checked as version 1's. `bubble`: an id, 1 to 32 of `a-z 0-9 _ -`; a later line with the same id from the same app, while the first is still up, replaces it in place and doesn't count as a new line. `seconds`: 2 to 15. Works on any buddy who's out, bound or not |
| `clear` | `buddy`, and `bubble` if only that one | Takes the app's own line off her bubble, if it's still up. `cleared` says if it was |

`label` is shown to the person: 1 to 40 letters or digits in any script, each with at most 4 marks after it, with `.`, `_` and `-`, single spaces between words, and nothing invisible or that changes the text's direction. It's taken in Unicode NFC, so two spellings that look the same are one label.

A request with a key given twice, or with an object or list as a value, is refused as `bad-request`. A key given twice is refused before the version is read, in version 1 too: whatever either `v` said, it's refused as version 1 (`v: 1`), counted as version 1's.

Poses an app may ask for: `wave`, `happy`, `shy`, `cry`, `angry`, `dizzy`, `eat`, `dance`, `sing`, `sit`, `sleep`, `think`, `tired`, `excited`, `laugh`, `surprised`, `face_away`, `tap_screen`, `stare`, `signature`. Nothing that moves her across the screen, puts her on a wall, or is only a moment between two others.

```
{"v":2,"id":"6f1c2e4a-0d1b-4c55-9a1e-3f0b7c2d9e10","app":"Familiar","do":"hold","buddy":"colive0seed","pose":"think","lease":30}
```

### Reply
Version 1's slots and rules. A version 2 reply has `v: 2`:
```
{"v":2,"id":"…","ok":true,"api":2,"phase":"a","can":["hello","list","bind","unbind","pose","hold","release","say","clear"],"bindings":[{"buddy":"colive0seed","label":"Antares"}],"events":"api/events/66616d696c696172.json","poses":["wave","happy",…]}
{"v":2,"id":"…","ok":true,"asked":true}
{"v":2,"id":"…","ok":true,"lease":30}
{"v":2,"id":"…","ok":false,"error":"bound-elsewhere","message":"She's bound to another app."}
```
A reply holds only these keys, at any depth: `v`, `id`, `ok`, `error`, `message`, `api`, `phase`, `can`, `bindings`, `events`, `poses`, `buddies`, `bound`, `asked`, `lease`, `cleared`, `name`, `out`, `copies`, `label`, `buddy`, `where`, `copy`, `doing`, `monitor`, `x`, `y`, `w`, `h`. Never another app's name, a path, a window or its title. A test checks every reply against this list (`REPLY_KEYS` in `schema.ts`).

A version 2 launch that starts the app gets `not-running` as `v: 2`. Started with `--buddies` (a stress mode where every copy is the first buddy's), the API is off entirely: both versions answer `not-ready` to everything, no event is told or written, saved bindings and the switch are left as they are, and the Manager shows nothing of the API.

### Errors
Version 1's, and these:

| `error` | When |
|---|---|
| `not-bound` | She isn't bound to this app, and the action needs her to be |
| `bound-elsewhere` | She's bound to another app. It never says which |
| `too-many` | The app has 12 buddies bound to it already |
| `talk-off` | The person turned this app's lines and waves off |
| `bind-off` | The person turned this app's asking for buddies off |
| `declined` | The person said Not now to that label this run |
| `busy` | Three bind questions are waiting already |
| `cant-do` | She has no art of her own for that pose |
| `not-saved` | `hello`'s events file or an `unbind` couldn't be written to disk. Ask again in a moment |

### Events
Each app's events are in `api/events/<name>.json` in the data folder, where `<name>` is the app's name in lower case, as UTF-8, in hex: `Familiar` is `66616d696c696172`. `hello` says the path. From an app's first request in a run, its file is this run's, empty if nothing has happened yet, so it never reads one a run before left. The file is written whole, like a reply, and holds the last 256:

```
{"v":2,"run":"k3j9x0q2","first":1,"last":3,"events":[{"n":1,"t":1764800000000,"e":"app-started"},{"n":2,"t":1764800001000,"e":"bound","buddy":"colive0seed","label":"Antares"},{"n":3,"t":1764800002500,"e":"clicked","buddy":"colive0seed","copy":0}]}
```

`n` counts from 1 for each app. `run` is new every time Desktop Buddies starts, and every time the file starts again (events turned back on, the API back on, the app allowed again); numbering starts again with it. Each `run` is a generation of the file: one from an earlier generation is never read as this one's. `first` and `last` are the numbers kept, so a reader can tell if it missed some. `t` is the time, in milliseconds since 1970. Poll every 300 to 500 ms.

| `e` | Goes to | When, and what else it has |
|---|---|---|
| `clicked`, `double-clicked` | her app | The person clicks a copy (`copy`). Two clicks on one copy within 400 ms are two `clicked` and one `double-clicked`. She still reacts to each click as she always has |
| `picked-up`, `thrown`, `landed` | her app | The person drags her, lets go, and where she came down: `landed` has `where`, as she is once down |
| `sent-home`, `called-out` | her app | The person sends her home or calls her out |
| `hold-ended` | the app that held her | `why`: `lease` ran out, the `person` took over, the app `released` her, or her `art` for the pose went (edited, or an image the overlay can't draw) |
| `bound`, `unbound`, `bind-declined` | that app | The person bound her (`buddy`, `label`), took her away or moved her to another app, or said Not now (`label`) |
| `library-changed` | her app | She was renamed (`name`) or deleted (`removed`) |
| `hidden`, `shown`, `paused`, `resumed` | every app listening | Hide all, Pause, from the tray or the Manager |
| `app-started` | every app listening | Desktop Buddies started |

An app listening is one bound to a buddy, or one that sent a version 2 request this run, that the person allowed, with its events on, while the API is on.

Phase A has no `app-quitting`: once Desktop Buddies starts quitting it writes no more events, so nothing can hold up saving the person's work. An app sees the events file stop changing, and its next request gets `not-running` once the app is gone. A click on an app's line (`bubble-clicked`) waits for a later phase.

When the person turns an app's events off, removes it, or turns the API off, its file is deleted, with no last event to say so. The API off deletes every app's file, even if it's turned on again before the delete is done: what's written after that is the new generation's. Every events file a run before left is deleted when Desktop Buddies starts, unless this run has already written that app's own. One writer writes and deletes them all, one at a time per file, with only the newest waiting: one replaced before it starts is dropped at once. A write that replaces a delete still clears: if the write fails, the file is deleted instead, so an earlier generation's file never stays because a newer one couldn't be written. A delete that fails is logged and tried again, after 2 seconds and then twice as long each time up to a minute, unless something newer for that file has come since. Once Desktop Buddies starts quitting, nothing more starts, from the very start of a run. Nothing else is ever in an event: never a window, a title, a path, or another app's name. A test checks every key (`EVENT_KEYS` in `events.ts`).

### The person always wins
- A bind is always the person's: an app asks, and the Manager asks them to pick or confirm a buddy for the label, or say Not now. Picking a buddy bound to another app moves her: that app loses her and is told. Nothing binds without a click in the Manager.
- Picking her up, sending her home, Hide all and Pause each end any hold on her at once, and the app hears `hold-ended` with `why: person`. Unbinding her, removing the app or turning the API off end its holds too. The buddies' world keeps the rule itself, for every copy of her: a copy in her goodbye, or called back while the hold goes on, is never held by a hold the person ended. Each buddy has a generation, new whenever she's bound, unbound or the API is switched, and every pose an app asks for carries hers, version 1's wave too. The world checks it as the pose starts and every frame while it plays, its entry and exit included: one still waiting when she has a new one never plays, however it waited, and one already under way stops where it is.
- One app per buddy. An app sees only its own bindings and events.
- In Settings, under each allowed app: Lines and waves (`say`, `clear` and a wave on any buddy, version 1's `act` and `say` too), Hears clicks and changes (its events), Asks for buddies (`bind`), and each buddy bound to it, with Unbind and a switch for the "From <app>" badge on that app's lines on her. All on until the person turns them off. Remove ends the app's holds, drops its bindings and deletes its events file.
- Every line an app puts up, by version 1 or 2, on any buddy, carries a "From <app>" badge. The one exception is the person's: in Settings, each buddy bound to an app has a switch, on until they turn it off, that takes the badge off that app's version 2 lines on her. Its lines on any other buddy, and every version 1 line, keep the badge. It says the app's name as the person allowed it, whatever case a request spells it in; bubble ids and `clear` go by that one name too. A wave is her own greeting, with no badge, as version 1's.
- Bindings are kept in `settings.json` as `apiBound`, by app name, so an app finds its buddies again after either side restarts. Nothing is shown before it's saved: a bind, an unbind and the switch change the Manager, and the app hears `bound` or `unbound`, only once settings are on disk. Taking something away holds at once all the same: an unbound buddy, a removed app's or every one with the API off can't be driven from the click on. A grant (a bind, the switch on) holds once saved. One settings write is out at a time, with changes made meanwhile in the next. The Manager shows Allow, Bind, Unbind, Remove and the app switches done only once they're saved, the app list as settings have it: a removed app can't ask for anything from the click on, and it leaves the list once that's on disk; if the disk won't take it, it says so, and the change is saved with the next write that works.
- Starting is one gate: it opens once settings, the library's recovery and its listing have all been read in the same try. Until then nothing is written to settings, the person's own changes included, which are saved once it opens; nothing is pruned; and every `.buddy` file opened waits. A library that can't be listed leaves the saved roster and bindings as they were, and a buddy whose folder can't be read stays in who's out, so no save can leave her out for good. A broken folder doesn't hold it shut: it's logged once, and again only if why it can't be read changes. Once it opens: a binding to a buddy with no folder in the library goes, with `unbound`, but never one to a buddy whose folder is there and couldn't be read; then the files that waited come in, and a buddy new to the library is never bound; then apps hear `app-started`, and old events files go. So a buddy deleted just before a stop can't hand her app a buddy imported or seeded later under her id.
- Turning the API off ends every hold and drops every pose an app asked for that's still waiting. While it's off, before a restart and after, nothing is heard or written, and every request gets `off`. Turning off Asks for buddies only takes away the app's waiting questions: its holds go on.

### Limits
- Each bound buddy: 30 requests a minute, or her even part of her app's share when that's less (below), and an app's lines on any one buddy, 4 new lines a minute. A `bind` naming a buddy already bound to the app counts against her too.
- Each app: 30 requests a minute for every buddy bound to it, plus one: 30 with none, 60 with one, up to 390 with 12. At most 12 bindings.
- Apps the person allowed: 180 requests a minute, all of them together, from one bucket every request draws from. When several are busy, each gets an equal part of it, split evenly across its buddies, so one busy app can't take it all while others ask. One that used it all before others came leaves them nothing until the minute has passed.
- Everyone else, at the door: version 2 requests from names the person hasn't allowed, and requests that don't read, together, whatever name they give. They draw from the same bucket, and only ever 60 a minute of it, so filling the door never shuts out an allowed app. A lease renewal that's free of its app's part still draws from the bucket. Refusals past a limit are counted, and the log says how many once they stop, not a line each. The log itself has at most 64 lines on their way to the exe at once, the world's own lines among them; past that, lines are dropped and counted, whoever sent them, and one line says how many once it catches up.
- The whole screen: 24 new lines a minute.
- A request is counted against her limit and the screen's only once it's done: a refused line (no such buddy, not out, hidden, talk off) puts nothing up and costs no line.
- Free: holding the same pose again, once every 10 seconds per hold, and a line replaced in place, which costs a request but no line. A line from anyone else that went up over it since makes the next one new.
- New bind questions: 3 waiting at once, and 3 new ones from one app in ten minutes, since each brings the Manager forward. Asking again for a label that's waiting brings nothing forward.
- Version 1's limits stay as they were, for version 1 requests, and are counted apart: the two together are at most 240 launches of the exe a minute.

### What phase A doesn't protect
Phase A can't tell who's asking. Anything said here is a courtesy, not security:
- **Any program on this PC, running as the person, can use any app's name,** including one the person allowed. It can drive that app's buddies, end its holds, read its events file, and ask for buddies in its name. That's why phase A offers only what's visible and over in seconds, and a bind always needs the person.
- **Any program running as the person can read every events file and every reply.** They're in the person's own data folder, so other Windows users can't. What's in them is listed above: buddy ids and names, labels, poses, positions on screen, and what the person did to a buddy.
- **A program can keep a buddy in a pose** for as long as it keeps renewing, 60 seconds at a time. The person ends it by picking her up, sending her home, hiding or pausing, Unbind, or Remove.
- **Lines are text,** checked as version 1's: no links, no markup, 120 characters at most, under the app's badge unless the person turned it off for their own app's buddy.
- **Nothing here moves a buddy, calls one out, sends one home, hides one, or changes the library or settings:** only the person's answers in the Manager do. Those wait for phase B.

### Checked
- `tests/api2-schema.test.ts`: every action's keys, every refusal of a request's shape, labels, and a fuzz.
- `tests/api2-units.test.ts`: the lease clock, the limits with their fair share and one bucket, events' numbering, trimming and generations, bindings pending until saved, the settings saver, the log's gate, and the events writer's gate at each write.
- `tests/api2-hub.test.ts`: the real hub on the fake exe, by second launches: bind through the Manager, poses, holds and leases, the person winning, events to the right app only, the badge, clear, limits, Remove, version 1 alongside, and every reply's keys. Also a settings write in flight while she's unbound, a late Bind click, a flood's log, quitting, revoking and tidying events files. And one test for each rule round 3 put in place: nothing shown before it's saved, a write that fails, a start that can't list the library, a file opened before settings are read, a write queued behind one during a quit, a stalled log, a key given twice, a `hello` whose file couldn't be written, the API off and on again, poses' generations, and `--buddies`. Round 4 added one for each path that had gone round a rule: a file opened while the recovery and listing fail, a folder unreadable for a moment, a person's change before start-up is complete, events files tidied after a late start, a quit during start-up, version 1's wave, a key twice at a cold start, `hello` with events off, the world's log lines, Remove, and the Manager with `--buddies`.
- `tests/api2-picks.test.ts`: a buddy picked in the Manager's bind question is kept only as long as the question, and with `--buddies` the API setting and its questions are hidden.
- `packages/engine/tests/hold.test.ts`: the engine's hold, a click coming back to it, a pick-up ending it, and lines by bubble id.
- `tests/host.test.ts`: the world's side of the person winning: a hold by buddy across every copy, a copy in her goodbye or called back, a pick-up letting every copy go before the hub hears, and a waiting app pose that never plays under a new generation, even after a wave cut her landing short, and one under way that stops when she has a new one, halfway into her falling asleep.
- `apps/desktop/shell-check/api-e2e.ps1` drives version 2 on GitHub's Windows runner too: a bind through the Manager's own buttons, a hold seen in what the overlay draws, the lease running out, seen both in the events and in a pose the overlay draws after the hub logged the lease's end, events read back in order, and a second app refused.

## With the next exe
Phase B of version 2 (docs and plan in the final exe's design):
- A WebSocket on 127.0.0.1, on one of five fixed ports, refusing any browser Origin and any other Windows user, with the calling program named and pairing tokens pinned to it, so web pages can't call it and an app's name means something.
- Events pushed down each app's own connection; a closed connection ends its holds.
- Then, behind that identity: calling a buddy out and sending her home, hiding and showing one, moving her, an item in her right-click menu, and her profile, if offered.
- A built-in `--mcp` stdio mode, so no script is needed.

That's batched with the rest of the next exe's list, and needs a new Smart App Control verdict.
