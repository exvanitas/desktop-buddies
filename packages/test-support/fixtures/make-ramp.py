#!/usr/bin/env python3
"""Makes ramp.avif, the test animation for real decodes (the Windows runner's WebView2, and headless
Chromium): 8 pictures of 64 x 48 px. Picture i is filled with COLOURS[i]; alpha runs from 0 at the left
edge to 255 at the right, by column, so a decoder that drops or flattens alpha shows it. Quality 90,
so a decode lands within a few levels of these values.

  python3 packages/test-support/fixtures/make-ramp.py   (Pillow 11.3 or later)
"""
import io
from pathlib import Path
from PIL import Image
COLOURS = [(230, 40, 40), (40, 200, 60), (40, 80, 230), (240, 200, 30), (200, 40, 220), (30, 200, 210), (250, 130, 20), (128, 128, 128)]
W, H = 64, 48
pics = []
for c in COLOURS:
    im = Image.new('RGBA', (W, H))
    im.putdata([(*c, round(x * 255 / (W - 1))) for y in range(H) for x in range(W)])
    pics.append(im)
out = io.BytesIO()
pics[0].save(out, 'AVIF', save_all=True, append_images=pics[1:], duration=100, quality=90, speed=6, subsampling='4:2:0', exif=b'', xmp=b'', icc_profile=b'')
Path(__file__).with_name('ramp.avif').write_bytes(out.getvalue())
print(len(out.getvalue()), 'bytes')
