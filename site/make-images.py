"""The site's pictures from the art already in the repo, into site/assets/. Run by hand when the art
changes, and commit what it makes; the build only copies them. Pillow 11 or later.

    python3 -I site/make-images.py

- og.png, 1200x630: the link preview. The README's banner (docs/art, half size), its sides trimmed to
  1200, on its own dotted indigo ground carried on above and below: the glow along its top and bottom
  edges fades into the plain ground, and the dot grid keeps its pitch.
- favicon.ico (16 and 32), favicon-32.png and apple-touch-icon.png (180, the 32 px tray icon at five
  times, pixel for pixel, on the indigo ground) from the tray icons in apps/desktop/public.
- mark-64.png: the tray icon at twice its 32 px size, pixel for pixel, for the pages' header.
- banner.webp and logo.webp: the README's banner and logo, for the pages.

Eslezer drew the banner, the logo and the tray icons; NOTICE lists these files with them."""
import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART, TRAY, OUT = os.path.join(ROOT, 'docs/art'), os.path.join(ROOT, 'apps/desktop/public'), os.path.join(ROOT, 'site/assets')
BASE = (33, 28, 61)        # the banner's ground
DOT = (89, 85, 110)        # its dots at half size, every 11 px from (5, 5)
PITCH, OFF = 11, 5
os.makedirs(OUT, exist_ok=True)


def og():
    b = Image.open(os.path.join(ART, 'desktop-buddies-banner.png')).convert('RGB')
    W, H = b.size                            # 1280 x 400
    trim, w, h = (W - 1200) // 2, 1200, 630
    top = (h - H) // 2                      # 115
    b = b.crop((trim, 0, trim + w, H))
    bp = b.load()
    c = Image.new('RGB', (w, h), BASE)
    c.paste(b, (0, top))
    cp = c.load()

    def ground(y):  # a banner edge row without its dots, blurred to its broad glow
        row = [bp[x - 1, y] if (x + trim) % PITCH == OFF and y % PITCH == OFF and x > 0 else bp[x, y] for x in range(w)]
        r, out = 40, []
        for x in range(w):
            seg = row[max(0, x - r):x + r + 1]
            out.append(tuple(sum(p[i] for p in seg) / len(seg) for i in range(3)))
        return out
    edges = {'top': ground(0), 'bottom': ground(H - 1)}
    for y in list(range(top)) + list(range(top + H, h)):
        above = y < top
        d = (top - y) if above else (y - (top + H - 1))
        span = top if above else h - (top + H)
        k = max(0.0, 1 - d / span) ** 0.8
        g = edges['top' if above else 'bottom']
        dot_row = (y - top) % PITCH == OFF
        for x in range(w):
            col = [BASE[i] + (g[x][i] - BASE[i]) * k for i in range(3)]
            if dot_row and (x + trim) % PITCH == OFF:
                col = [col[i] + (DOT[i] - BASE[i]) for i in range(3)]
            cp[x, y] = tuple(round(v) for v in col)
    c.save(os.path.join(OUT, 'og.png'), optimize=True)


def icons():
    t16 = Image.open(os.path.join(TRAY, 'tray-16.png')).convert('RGBA')
    t32 = Image.open(os.path.join(TRAY, 'tray-32.png')).convert('RGBA')
    t32.save(os.path.join(OUT, 'favicon.ico'), sizes=[(16, 16), (32, 32)], append_images=[t16])
    t32.save(os.path.join(OUT, 'favicon-32.png'), optimize=True)
    t32.resize((64, 64), Image.NEAREST).save(os.path.join(OUT, 'mark-64.png'), optimize=True)
    touch = Image.new('RGBA', (180, 180), BASE + (255,))
    big = t32.resize((160, 160), Image.NEAREST)
    touch.alpha_composite(big, (10, 10))
    touch.convert('RGB').save(os.path.join(OUT, 'apple-touch-icon.png'), optimize=True)


def pages():
    Image.open(os.path.join(ART, 'desktop-buddies-banner.png')).save(os.path.join(OUT, 'banner.webp'), quality=88, method=6)
    Image.open(os.path.join(ART, 'desktop-buddies-logo.png')).save(os.path.join(OUT, 'logo.webp'), quality=88, method=6)


og()
icons()
pages()
for f in sorted(os.listdir(OUT)):
    print(f, os.path.getsize(os.path.join(OUT, f)) // 1024, 'KB')
