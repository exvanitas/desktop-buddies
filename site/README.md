# The site

The landing page, the gallery and the docs, as static files. The docs are made from the repo's own Markdown, so they change with the code.

```
pnpm site -- --art <dir> [--host buddies.exvanitas.ai] [--no-rumi] [--version x.y.z] [--wall '#f26c24'] [--colour name=value]
```

It writes `site/dist/`, for the root of one host: the landing page, `/gallery/` with a page per buddy, `/docs/` with a page per doc, `/privacy/` for the site itself, a 404, `sitemap.xml`, `robots.txt` and an `.htaccess`.

## Pieces
- `build.mjs`: the build. No framework: Node, `md.mjs` for the Markdown, and Vite, already the repo's, for one script.
- `md.mjs`: the Markdown the docs use. Raw HTML in a doc is shown as text, never passed through, and a link goes only to the web, mail or another page. A doc's link to another doc goes to its page on the site, and to any other file in the repo, to GitHub.
- `content.mjs`: the landing page's words.
- `gallery.mjs` and `gallery/buddies.json`: the gallery. One record per buddy: her name, artist, licence, a few words, and the size and SHA-256 of the one `.buddy` file approved for her. `gallery.mjs` checks the records (an unknown field is refused, an artist's link is https only, art that isn't the uploader's needs a permission note) and makes the pages.
- `pages/`: one look on every page, a desktop in Mural's light: `base.css` (the colours, fonts, windows, taskbar and footer), `landing.*` (the landing page's windows, Rumi and dragging), `docs.css` (the docs, /privacy/ and the 404) and `desk.js` (the taskbar's clock, and on a phone the taskbar stepping aside as you read down). Light only: the page is a lit desktop.
- `stage/stage.ts`: buddies on the pages (the gallery lets them out one at a time with `bring`). `stage/surfaces.ts` turns the page's windows into terrain with one rule for every page: a window whose top is within a buddy's height of the page's start has no ground on top, so nobody stands half off the screen. `data-ground="top"` on a window keeps its top as ground; `data-cut` names edges that are never ground. with the app's engine, terrain and view. The page's cards are her windows: she walks on them, climbs and hangs from them, and rides along as the page scrolls. It stops with reduced motion, and in a box when it's out of sight.
- `pose-stills.py`: still pictures of the poses Rumi's window shows. Her format 3 poses are animated AVIF, so the build takes each pose's held frame out of it, cropped to her, as WebP. It needs Pillow 11.3 or later, like `tools/avif`: `SITE_PYTHON=<python>` names a Python that has it (python3 by default), and the build says so if it can't.
- `site-analytics.js`: the visit counter, the same file as on exvanitas' other sites.
- `make-images.py` and `assets/`: the link preview, the favicons and the pages' copies of the banner and logo, made from the art in the repo. Run it by hand when the art changes.

## Colours
The block at the top of `pages/base.css` names each colour: the wallpaper, its grid, the windows, the taskbar, the accent and the words. No words sit on the wallpaper itself, so it can take any colour. To try others in a build without editing the file, `--wall '#f26c24'` or `--colour <name>=<value>` (repeatable); only those names, and only plain colour values, are taken.

## The gallery
Each record's file is read from `--art` at the path it names, never from the repo. A file that's missing leaves her out. A file that isn't the size and SHA-256 its record pins, or that fails the app's own checks (`packages/validate-buddy`), or whose buddy has another name, stops the build. Each one goes on the site three ways, all under `/gallery/<slug>/`, which nothing else writes to: her pictures and stills of a few poses in `art/`, for the live buddy, her card and her page, and the file itself, byte for byte, as `<Name>.buddy`. The `.htaccess` serves `.buddy` files as downloads.

On `/gallery/` nobody is out at first: "Let her out" on a card brings her onto the page, where she walks on the cards. On her own page she's out from the start. With the analytics ID, a download is counted as a `file_download`.

## Host
`--host` is the one host the site is served from, at its root, with the docs at `/docs/`. Canonical links, `og:url`, the link preview's picture, the sitemap, `robots.txt` and the `.htaccess`'s https redirect follow it; the CSP names only `'self'`, so it follows too.

## What isn't in the repo
`--art <dir>` holds art that isn't committed: `rumi.buddy`, the buddy on the pages (format 2 or 3; each picture goes on the site once, by its hash, and loads when she first needs it), and `shots/*.webp`, the app's screenshots. Without them the page leaves her and the screenshots out. `--no-rumi` leaves her out even when she's there: no buddy on the page and no pictures of her poses, while the Rumi.buddy download stays.

What the build reads from `--art` it reads only from inside it: a link anywhere on a file's path, or a path that resolves outside, stops the build before a byte is read. Every buddy it publishes, `rumi.buddy` included, goes through the app's own validator, and unpacking holds each picture to the reader's cap for one image and walks each pose's animated AVIF header against the app's caps (`packages/buddy-file`), before anything is written. The stage refuses an AVIF over the same cap before its decoder sees it. Every path the build writes is claimed once, so no part of the site can write over another's.

## Analytics
`SITE_GA_ID=G-...` at build time, set by the deploy and never committed, adds Google Analytics: European time zones are asked first, ads signals are off, the footer says so, and `/privacy/` has the controls. Without it, nothing on the site is loaded from anywhere else.

## Content-Security-Policy
Each page has a meta policy: scripts, styles, fonts, pictures and fetches from the site itself, plus Google's analytics hosts only with an ID, and the analytics script by its hash. The `.htaccess` adds `frame-ancestors 'none'`, forces https on the site's one host, and sets `nosniff`.

## Licence
The code here is under the MIT licence. The art in `assets/` is Eslezer's and isn't: see [NOTICE](../NOTICE) and [TRADEMARKS.md](../TRADEMARKS.md). The fonts keep their own licence, copied beside them.
