# The site

The landing page and the docs, as static files. The docs are made from the repo's own Markdown, so they change with the code.

```
pnpm site -- --art <dir> [--host buddies.exvanitas.ai] [--no-rumi] [--version x.y.z] [--wall '#f26c24'] [--colour name=value]
```

It writes `site/dist/`, for the root of one host: the landing page, `/docs/` with a page per doc, `/privacy/` for the site itself, a 404, `sitemap.xml`, `robots.txt` and an `.htaccess`.

## Pieces
- `build.mjs`: the build. No framework: Node, `md.mjs` for the Markdown, and Vite, already the repo's, for one script.
- `md.mjs`: the Markdown the docs use. Raw HTML in a doc is shown as text, never passed through, and a link goes only to the web, mail or another page. A doc's link to another doc goes to its page on the site, and to any other file in the repo, to GitHub.
- `content.mjs`: the landing page's words.
- `pages/`: one look on every page, a desktop in Mural's light: `base.css` (the colours, fonts, windows, taskbar and footer), `landing.*` (the landing page's windows, Rumi and dragging), `docs.css` (the docs, /privacy/ and the 404) and `desk.js` (the taskbar's clock, and on a phone the taskbar stepping aside as you read down). Light only: the page is a lit desktop.
- `stage/stage.ts`: buddies on the pages, with the app's engine, terrain and view. The page's cards are her windows: she walks on them, climbs and hangs from them, and rides along as the page scrolls. It stops with reduced motion, and in a box when it's out of sight.
- `pose-stills.py`: still pictures of the poses Rumi's window shows. Her format 3 poses are animated AVIF, so the build takes each pose's held frame out of it, cropped to her, as WebP. It needs Pillow 11.3 or later, like `tools/avif`: `SITE_PYTHON=<python>` names a Python that has it (python3 by default), and the build says so if it can't.
- `site-analytics.js`: the visit counter, the same file as on exvanitas' other sites.
- `make-images.py` and `assets/`: the link preview, the favicons and the pages' copies of the banner and logo, made from the art in the repo. Run it by hand when the art changes.

## Colours
The block at the top of `pages/base.css` names each colour: the wallpaper, its grid, the windows, the taskbar, the accent and the words. No words sit on the wallpaper itself, so it can take any colour. To try others in a build without editing the file, `--wall '#f26c24'` or `--colour <name>=<value>` (repeatable); only those names, and only plain colour values, are taken.

## Host
`--host` is the one host the site is served from, at its root, with the docs at `/docs/`. Canonical links, `og:url`, the link preview's picture, the sitemap, `robots.txt` and the `.htaccess`'s https redirect follow it; the CSP names only `'self'`, so it follows too.

## What isn't in the repo
`--art <dir>` holds art that isn't committed: `rumi.buddy`, the buddy on the pages (format 2 or 3; each picture goes on the site once, by its hash, and loads when she first needs it), and `shots/*.webp`, the app's screenshots. Without them the page leaves her and the screenshots out. `--no-rumi` leaves her out even when she's there: no buddy on the page and no pictures of her poses, while the Rumi.buddy download stays.

## Analytics
`SITE_GA_ID=G-...` at build time, set by the deploy and never committed, adds Google Analytics: European time zones are asked first, ads signals are off, the footer says so, and `/privacy/` has the controls. Without it, nothing on the site is loaded from anywhere else.

## Content-Security-Policy
Each page has a meta policy: scripts, styles, fonts, pictures and fetches from the site itself, plus Google's analytics hosts only with an ID, and the analytics script by its hash. The `.htaccess` adds `frame-ancestors 'none'`, forces https on the site's one host, and sets `nosniff`.

## Licence
The code here is under the MIT licence. The art in `assets/` is Eslezer's and isn't: see [NOTICE](../NOTICE) and [TRADEMARKS.md](../TRADEMARKS.md). The fonts keep their own licence, copied beside them.
