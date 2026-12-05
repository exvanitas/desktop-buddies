# What a `.buddy` may contain

A `.buddy` goes from one person's machine to another's: through the gallery, a chat, an email. Whoever opens it should only ever get data: pictures and words, never something that runs, fetches or draws itself. This page sets out the rules and why, and which of them the app already keeps.

Two places check a file:
- **The app's reader**, `read()` in `packages/buddy-file`. Every import already goes through it.
- **The validator**, `pnpm validate-buddy`, in `packages/validate-buddy`. It runs `read()` first, then the checks below. The gallery runs it on every submission.

## What the reader already enforces
- **The envelope.** One JSON object, `{ app, version, buddy }`. `app` is `desktop-buddies`, and `version` is 1, 2, 3 or 4, both checked before the other fields, so a newer app's file with fields this one doesn't know still says it's newer. A whole number above 4 is a newer app's file, and says so ("She was made with a newer Desktop Buddies. Update Desktop Buddies to open her."); anything else is an unknown version.
- **The oldest version that holds her.** A buddy is always written as version 2 unless a pose has an animation (`anim`, below), which needs 3, or a pose hint (`blink`, below), which needs 4. So a buddy with neither is the same file it always was, and 1.0.0 opens it; one with an animation and no blink opens in 1.0.1. Any new field or newly allowed value means a new version: an older app then says she's newer instead of half reading her.
- **Unknown fields are refused**, at every level. Pose names come from the pose list, line sets from the situation list, and the kit's `mode` from its two values. A file can't carry anything the app doesn't know.
- **Numbers** are finite and in range. **The character id** is 1 to 64 of `A-Z a-z 0-9 _ -`.
- **`LIMIT` caps:**

| What | Cap |
|---|---|
| The file's text | 64,000,000 characters |
| One image, as its data URL | 8,000,000 characters, about 6 MB of bytes |
| Frames in one pose | 120 |
| Name | 64 characters |
| Lines in one situation | 64 |
| One line, and the signature line | 300 characters |
| Each kit field | 4,000 characters |
| Lift | half her size, either way |
| Pictures in one animation (`n`) | 120, and every frame's `at` below `n` |
| Frames in one pose's blink | 4, each a frame the pose has, once |

- **Images are data URLs only:** `data:image/png`, `webp`, `jpeg` or `gif`, then `;base64,` and base64. There's no field for a link, so nothing in a file can make anyone fetch anything. An SVG, which can carry script, isn't one of the four, and neither is `text/html` or an `http:` address.
- **On import, `unpack()` reads each image's first bytes** and refuses anything that isn't one of the four, since the shell serves only those from the library and anything else could load as a page. It names the file on disk for what the bytes are, not what the file said.

## Animated poses (version 3)
A pose may hold its pictures as one animated AVIF: `"walk": { "frames": [{ "at": 0, "bb": {...} }, ...], "fps": 8, "anim": { "src": "data:image/avif;base64,...", "n": 3 } }`. Each distinct picture is in it once, in the order the pose first uses it; every frame points into it with `at` and keeps its own box, and `fps` stays the clock, so the AVIF's own timing is never used. In a pose with an animation each frame is a picture of it (`{ "at", "bb" }`) or a picture of its own (`{ "src", "bb" }`), which is how the Maker adds or replaces a picture without re-encoding anything; at least one frame uses the animation. A buddy can mix the two kinds of pose. The main image is always a picture.

- **`anim.src`** is a `data:image/avif;base64,` URL, held to the image cap. It can't stand for a frame's picture, and a picture can't be an AVIF.
- **The header walk**, `avifHeader()` in `packages/buddy-file/src/avif.ts`, reads the AVIF's boxes without decoding a pixel. It runs in the validator, in `unpack()` on every import (so one too big to decode never reaches the library), and in the page before it decodes. It takes only what our tooling writes: brand `avis`; one AV1 colour track and at most one AV1 alpha track of the same size and count; 8 bits a channel; at most 2048 px a side and 120 pictures, and `n` equal to that count; width x height x pictures at most 8.4 Mpx (2048 x 2048 x 2, 33.5 MB decoded); media data inside the file only (a reference to anywhere else would make a decoder fetch it); every sample and item inside the one `mdat`; a plain AV1 still in front if any (no grids or layers); no box it doesn't know, and nothing after the last. A decoder sizes its buffers from the AV1 sequence header inside the samples, not the boxes, so every sequence header (in the samples, the items and the decoder config, av1C) is read, and all of them must say the same size, profile, bit depth and chroma as each other and the boxes. The decode work is bounded too: each sample and item is exactly one shown AV1 frame of one layer (no OBU extension headers), no hidden frame and no frame shown again, the first a key frame, so the pictures counted are the pictures decoded. Every table is walked whole: each track header at its version's offsets, the edit list, the times, the alpha's reference to its colour track by number, and each of meta's tables once, with the item references (auxl only) and the item properties read entry by entry. Each still item has its own decoder config, which must agree with its picture; level, tier and chroma sample position are compared with the rest.
- **A buddy with an animation is held to the validator's caps whole** in `unpack()`: every picture's header walked, and all of them, stills and animations, within 537 Mpx. A buddy with no animation is imported as before. An AVIF used by two poses is one file, and each pose must say the count it holds.
- **In memory a pose holds its AVIF once.** A frame of an animated pose has an empty `src` and its `at`; nothing copies the AVIF per frame.
- **On disk** the AVIF is one more file named by its bytes, `<hash>.avif`. The shell doesn't serve `.avif` from the library (its four formats are unchanged), so a page reads the bytes with `data_read` and decodes them itself, with Chromium's ImageDecoder, in its own renderer: never in the hub or the exe.
- **The bytes are the ones named.** A library AVIF is read only if the hash of its bytes is its name (`apps/desktop/src/addressed.ts`): an overlay that reads other bytes leaves the pose out, and the Maker and exports refuse her rather than pass other bytes on under her name.
- **A decode is bounded and alone.** The header walk runs again in the page before ImageDecoder sees the bytes, each picture must be the size the walk said, a pose has 2 s to decode whole (the Maker's previews 10 s), and its pictures are let go on a failure or timeout. One decode runs at a time per page (`createDecoder` in `packages/view/src/anim.ts`), and a pose's whole decoded size is reserved in the cache before it starts.
- **A pose that fails falls back for the run.** A decode that fails, runs out of time, or reads bytes that aren't the ones named leaves that pose out of the world for the rest of the run: she does what she'd do with an empty slot, and the log says which. Nothing about it is kept, so the next run tries again. It's the same as for a PNG or WebP that won't draw: there's no list of bad files and no crash vetting. A decode that crashed its renderer would stop that page, as a PNG or WebP that crashed Chromium's image decoder would; the header walk and the caps keep a decoder to small, plain work, and nothing beyond that guards any format against a decoder bug.
- **The Maker edits an AVIF pose as it is**: its frames' `at` and boxes, the pose's speed and scale. A picture added or replaced is a frame of its own beside the AVIF's. The Maker decodes only to show, and nothing is re-encoded unless the person asks for Make smaller (`packages/maker-core/src/smaller.ts`), which writes each pose it changes as tools/avif does. It keeps a pose only if the result passes the header walk, makes her saved file smaller, comes back within 30 dB of her pictures as the app shows them (in sRGB), and plays back within half the overlay's decode budget; a pose edited meanwhile stays as it is now, and nothing changes if her whole file, with the new poses, wouldn't pass `unpack()`. Every other pose stays as it was. The Maker can undo the latest run while it's open, unless one of the poses it changed has been changed since, or her file with them back wouldn't pass `unpack()`.

## Pose hints (version 4)
Version 4 is the first with pose hints: small facts about a pose's art that the engine can use, only numbers, nothing drawn or decoded. Its one hint so far is `blink`. More hints (a seat line is planned) can join version 4 until a release that reads version 4 ships; after that, a new hint means version 5, since that release would refuse a field it doesn't know.

### Blink
A pose may say which of its frames have her eyes shut: `"watch_cursor": { "frames": [...], "fps": 10, "blink": [26, 27] }`. `blink` is 1 to 4 indexes into the pose's `frames` (counting from 0, frames and not an AVIF's pictures), each once, in the order they're shown.

- **What it does.** Sitting and watching the cursor, a buddy turns to it only once it has stayed well past her middle, on the side she isn't facing and near her, for half a second. ("Near" and "well past" are shares of her standing height, never less than a quarter of her size.) With a blink on her Watch cursor, she turns behind it: her shut frames are shown over 0.2 s, shared out evenly, and she turns halfway through, then her loop goes on. Without one she turns plainly. A turn once settled on always happens, towards the cursor's side as it was then, even if her watching ends on its own mid-blink, as long as the rule was met by the time it was due to end; something that cuts her watching short (a greeting, being picked up) sets her facing its own way. Other poses' blinks are kept but not used yet.
- **Versions.** A file with a pose hint is version 4, and only then. Older apps refuse an unknown field, so 1.0.1 says she was made with a newer Desktop Buddies instead of half reading her (`apps/desktop/tests/released-reader.test.ts` checks this with 1.0.1's own reader from its tag). A blink in a version 1, 2 or 3 file is refused.
- **The Maker keeps it.** Moving a frame moves its place in the blink with it, and removing one takes it out of the blink (and the blink with it, if it was the last).

## What the validator adds
The reader's checks stop at the first bytes of an image, and a picture's real cost is in its header.

### A gate, not a decoder
The validator is a fast first gate. It doesn't prove an image decodes. It keeps four promises:
- **What a decoder sizes memory from is bounded.** Every header field a decoder would size a buffer or a loop from is checked against the caps: the canvas, and every frame's rectangle. Each frame header is whole and inside the canvas.
- **Counts agree.** A declared frame count matches the frames that are there.
- **The format is what it says.** The bytes are one of the four, and the data URL names that one.
- **Cheap impossibilities are refused,** where the check is one line. The list is in the table below.

Anything that would only matter to a full decoder is out of scope: the compressed data itself, Huffman and quantisation tables, colour profiles, and most fields' values. Full decoding stays with a hardened decoder under resource limits: the gallery CI's thumbnail step, and the browser engine in the app.

| Rule | Why |
|---|---|
| **At most 64 MB on disk, read with the cap.** The file's size is checked before a byte is read, and the read stops one byte past the cap. | A huge file can't fill memory before it's refused. |
| **Only one plain file.** The last part of the path is never a link: it's refused when looked at, the open doesn't follow one where the system allows (`O_NOFOLLOW`), and the file opened must be the file looked at (device and inode), which also catches a swap on Windows. Folders, devices and pipes are refused before opening. Links in the folders above the file are followed, as the system resolves them. A zip is refused by its first bytes. | A `.buddy` is one JSON file. See "Folders and zips" below. The core, `validate(bytes)`, takes bytes, so the gallery and the app never need this path code. |
| **Strict UTF-8.** Stray bytes, overlong forms and encoded surrogates are refused. | The app's decoder would quietly replace them, so what a person saw in the gallery could differ from what the app shows. |
| **JSON nests at most 16 deep,** counted before `JSON.parse`. A real file goes 6 deep. | Deep nesting costs memory and time in every parser that reads it. |
| **Whole base64.** | The reader's pattern lets through a length that doesn't decode. |
| **Raster only, checked by the bytes.** Each image's structure is walked to its end, without decoding: PNG chunks, WebP's RIFF chunks (`VP8`, `VP8L`, `VP8X`), JPEG markers, GIF blocks. | The first bytes alone can front anything. |
| **The declared type is what the bytes are.** | A file that says PNG and holds a GIF is lying about something. |
| **At most 2048 px a side** for the canvas, checked the moment the header gives it. Every frame's rectangle must sit inside the canvas: APNG `fcTL`, WebP `ANMF`, GIF image descriptors. JPEG has one frame. | A 100,000 x 100,000 PNG is about 100 bytes and would need 40 GB to draw. |
| **At most 120 frames in one animated image** (GIF, animated WebP, APNG), and an APNG's `acTL` count matches its `fcTL` frames. | A frame costs a few bytes in the file and a whole canvas when drawn. |
| **At most 16.8 Mpx in one image,** canvas width x height x frames (2048 x 2048 x 4), checked on every image, still or not. | The same bomb, spread over frames instead of size. |
| **At most 537 Mpx across all of a file's images,** each distinct image once (2048 x 2048 x 128). | The bomb spread over many small files. The largest real file met so far uses 121 Mpx. |
| **At most 65,536 pieces in one image:** PNG and WebP chunks, JPEG segments and restart markers, GIF blocks and data sub-blocks. | Every walk is linear, and this keeps it short. |
| **Cheap impossibilities are refused:** a truncated structure; a length that runs past its container; a PNG chunk failing its checksum, a second `IHDR` or `acTL`, an unknown critical chunk, indexed colour without `PLTE`, image data in two runs, an `fcTL` that isn't 26 bytes or has an unknown dispose or blend; a WebP second `VP8X`, an `ANIM` that isn't 6 bytes, a frame holding a different size than it says; a JPEG segment too short to move past, a second frame, a scan before the frame, a frame or scan header whose length doesn't match its parts; a GIF LZW code size outside 2 to 8, a graphic control that isn't 4 bytes. | Each costs one line, and each is a sign the file wasn't made by an encoder. |
| **Nothing after the end:** no bytes after PNG's `IEND`, JPEG's `EOI`, GIF's trailer, or the RIFF size. | Trailing bytes are how a picture doubles as another kind of file. |

Every cap is in `packages/validate-buddy/src/caps.ts`.

## Text is only text
Names, lines, the kit and the signature line are words. The app and the gallery show them as text, never as HTML: `textContent`, not `innerHTML`, and escaped in any page the gallery builds. A name that becomes a file name goes through `saveName()`. Nothing else in a file is text anyone sees.

## Nothing runs, nothing is fetched
The validator never decodes a pixel, never draws, and never runs anything from the file. It reads structure from bytes, and that's all. The file can't name an address, so nothing is fetched.

## Folders and zips
Refused. A `.buddy` is one JSON file, and that's the only thing the gallery takes. A Shimeji folder is imported in the app, which makes a buddy of it, and the buddy it exports is what can be shared. A folder or zip mode would need its own rules for absolute paths, `..`, drive letters, links, duplicate names, and entry and byte counts, and nothing needs one yet.

## What the app's import should adopt
The validator's checks don't touch the DOM or Node, so the app can run them as they are: `validate()` from `@buddies/validate-buddy`.

| Rule | For the app? |
|---|---|
| Image headers, sizes, frames and pixel budgets | **Yes.** Today an import writes any image whose first bytes look right. A size bomb then waits in the library for the first page that draws it. |
| Strict UTF-8 | **Yes.** `text()` in `apps/desktop/src/shell.ts` replaces bad bytes today. |
| JSON depth | **Yes.** It's cheap. |
| Whole base64, nothing after the end | **Yes.** |
| Declared type matches the bytes | **Leave it.** The app relabels by the bytes on purpose, since a `.png` that's really WebP is a fair upload. The gallery refuses it so what it lists is exact. |
| Byte cap before reading | Partly: `read()` refuses an over-cap text, but only after it's been read. Whether the import path can check the size first wasn't looked at here. |

Whether to switch it on, and what to tell someone whose old file no longer imports, is the lead's call.

## The command
```
pnpm -s validate-buddy [--json] <file>...
```
- **Exit code:** 0 when every file is clean, 1 when any has a problem, 2 for bad usage.
- **Output:** one line per problem, `<file>: <where>: <what> [<code>]`, or `<file>: ok, ...` with counts and time. `--json` prints `{ files: [{ file, ok, bytes, images, pixels, ms, problems: [{ code, where, message }] }] }`.
- `-s` keeps pnpm's own banner out of the output. Paths are taken from where pnpm was run.

**Codes:** `too-big`, `zip`, `folder`, `symlink`, `not-file`, `unreadable`, `not-utf8`, `too-deep`, `not-json`, `reader` (the app's reader refused it, with its reason), `newer-version` (a newer app's file), `not-oldest` (a version above what she needs: 3 with no animation, or 4 with no pose hint), `base64`, `not-image`, `not-avif`, `avif-profile` (an AVIF with something this app doesn't take), `type-mismatch`, `truncated`, `malformed`, `trailing`, `too-wide`, `too-many-frames`, `too-many-segments`, `image-pixels`, `total-pixels`. An animation's pixels count toward `total-pixels` as width x height x pictures. `internal` would mean a bug in the validator: the fuzz test holds it at zero.
