# The buddy gallery: data, files and hosting

The gallery is a page of the Desktop Buddies site, at `buddies.exvanitas.ai/gallery/`, not part of the app for now. The app ships no buddies, so the gallery is where most people will find one. The approved shape is in `roadmap-plan.md`, section 2, and the file rules are in `buddy-format-safety.md`. How the site builds it is in `site/README.md`.

## Decided (2026-12-04)
- **Where buddies come from:** in stages. At launch the gallery is picked by hand: Rumi, Pip, and buddies whose artists are invited. Submissions by pull request, as planned below, open later, once someone is named to review them.
- **Where the files live:** with the site, at `/gallery/<slug>/<sha256>/<Name>.buddy`, under her whole SHA-256, so a page always downloads the file whose SHA-256 it shows, even across an update. Each buddy's record in `site/gallery/buddies.json` pins her file by size and SHA-256. The file itself isn't in the repo: the build reads it from the art folder, and stops if it isn't the pinned bytes or fails the app's own checks, before anything decodes it. Her pictures are on the site too, for the live buddy, since the pages load only from the site; the build makes them again itself, checks what it made, and names each by its own bytes, so a browser never decodes a picture as it came in a file. The landing page's Rumi is the gallery's, from the same checked file.
- **How a card shows her:** a still of her on the card, and the real buddy on request: "Let her out" puts her on the page, walking on the cards. On her own page she's out from the start.
- **Licences:** All rights reserved (use her in the app), CC BY 4.0, CC BY-NC 4.0, CC0, and MIT for buddies drawn in code.
- **Art that isn't the uploader's:** needs the artist's yes, where a reviewer can see it. At launch the project holds it; with submissions, the artist approves the pull request from their own account, or the record links a public post where they say yes. Not taken: fan art of characters someone else owns, Shimeji packs shared on without their artist's yes, and explicit art.
- **Art made with image generators:** allowed, under the same rules.
- **Sharing your own, at launch:** no upload. The gallery's "Share your own" points to the Discord, and the project picks who gets in.
- **Reports and takedowns:** a report link on every buddy's page, and beside it the takedown address, [severian@exvanitas.ai](mailto:severian@exvanitas.ai) (`TAKEDOWN` in `site/gallery.mjs`): "Write to it and we'll look into it." Nothing promises she comes down before someone has looked.

The rest of this page is the plan for when submissions open.

## One buddy's record
`buddies/<slug>/record.json` in the gallery repo.

| Field | What it holds |
|---|---|
| `slug` | The address part: `a-z 0-9 -`, 1 to 48, unique, never reused |
| `name` | Her name, from the file's `name` |
| `character` | The file's character id, so a new version is the same buddy |
| `artist` | `{ name, link }`. The link is `https:` only, and shown as text beside it |
| `uploader` | The GitHub login that opened the pull request |
| `licence` | One of the site's list |
| `artNotMine` | `true` when the uploader isn't the artist |
| `permission` | Required when `artNotMine`: how the artist said yes |
| `tags` | From the site's list, so search stays tidy |
| `poses` | How many poses have their own art |
| `bytes`, `sha256` | Of the current `.buddy` |
| `versions` | `[{ sha256, bytes, date }]`, newest last |
| `created`, `updated` | Dates |

The record's own fields are refused if unknown, the same rule as the file.

## Files
- `buddies/<slug>/<slug>.buddy`: the file, as submitted.
- `buddies/<slug>/thumb.webp`: made by CI from the main image, never submitted.
- `buddies/<slug>/preview.webp`: optional, an animated WebP of a few poses. Also made by CI, so the only file a person sends is the `.buddy`.

## CI on each submission
A submission is a pull request. On every push to it:
1. **Paths:** only files under one `buddies/<slug>/` may change. Anything else fails it.
2. **The file:** `pnpm -s validate-buddy --json` on the `.buddy`, from a pinned commit of this repo. Any problem fails it and is posted on the pull request.
3. **The record:** fields as above. `bytes` and `sha256` match the file, `name` and `character` match what `read()` gives, `licence` and `tags` come from the lists, and `artNotMine` has its `permission`.
4. **Thumbnail and preview:** made only after 2 passes, so every canvas and frame size the decoder allocates from is within the caps. The validator doesn't check the compressed data, so the decoder still runs with a memory and time cap of its own, and a decode error fails the submission. The site already works this way: `site/reencode.py` makes every picture its pages show, under an address-space and CPU limit and a wall-clock kill.
5. **Review:** a person looks before merging. Nothing is public before that.

The workflow runs on `pull_request`, without secrets, and never runs anything from the submission. A public gallery repo gets GitHub's standard runners free; this repo's Actions were blocked by billing in November 2026, so a private gallery repo would need that fixed or a runner of our own.

## Hosting
- **First, static:** the repo builds a static site, an index (`index.json`) and a page per buddy, served from a static site on our host, for example `buddies.exvanitas.ai`. Downloads need no account.
- **Serving:** `.buddy` files go out as `application/octet-stream` with `Content-Disposition: attachment`, with `X-Content-Type-Options: nosniff` on everything, and a content security policy allowing only the site's own files.
- **Later, if wanted:** a dynamic upload service on the same host, with its own login, storage and a moderation queue. Its uploads go through the same validator.
- **The look:** the site's own: a desktop, with each buddy in a window.
- **Analytics and link previews:** per the public-site standard. The analytics ID is injected at deploy and never kept in the repo.
- **Reports and takedowns:** a report link on every buddy, and a published takedown contact.

## Open questions for the owner and the project manager
From the roadmap plan, with what's settled:
1. Public from the start, or invite-only at first? Public, picked by hand.
2. The gallery's name, and which sub-domain of exvanitas.ai? `buddies.exvanitas.ai/gallery/`.
3. Is submitting with a GitHub account fine at first? For when submissions open.
4. Content rules: is explicit art allowed? Anything else banned? No explicit art; no fan art of characters someone else owns.
5. Which licences should the site offer? Is "art not mine" allowed at all, and with what proof of permission? See Decided, above.
6. Who moderates? Someone is named before submissions open.
7. Should the project manager's name or brand be on the gallery?

New from this work:

8. Should the app's import run the validator too? `buddy-format-safety.md` lists which rules fit.
9. Is the preview made by CI enough, or may uploaders send their own?
