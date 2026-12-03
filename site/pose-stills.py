#!/usr/bin/env python3
"""Still pictures of a buddy's poses for the site's pages, from her format 3 file's animated AVIF poses.

Run by site/build.mjs, which passes the jobs as JSON on stdin:
  {"jobs": [{"in": "<file.avif>", "at": 0, "bb": {"x0": .., "y0": .., "x1": .., "y1": ..}, "out": "<file.webp>"}]}
Each job takes picture `at` of the AVIF, crops it to her box `bb` (fractions of the picture), and saves it as
WebP. Prints {"sizes": [[w, h], ...]} in the jobs' order.

Needs Pillow 11.3 or later (AVIF built in), like tools/avif. Exits 3, saying so, when this Python can't read
AVIF, so the build can say how to fix it.
"""
import json, sys
from PIL import Image, features


def main():
    if not features.check('avif'):
        print('this Python has no AVIF in Pillow (needs Pillow 11.3 or later)', file=sys.stderr)
        sys.exit(3)
    jobs = json.load(sys.stdin)['jobs']
    sizes = []
    for job in jobs:
        with Image.open(job['in']) as im:
            n = getattr(im, 'n_frames', 1)
            at = int(job.get('at', 0))
            if not 0 <= at < n:
                raise SystemExit(f"{job['in']}: picture {at} of {n}")
            im.seek(at)
            pic = im.convert('RGBA')
        bb = job.get('bb')
        if bb:
            w, h = pic.size
            box = (max(0, int(bb['x0'] * w)), max(0, int(bb['y0'] * h)), min(w, round(bb['x1'] * w)), min(h, round(bb['y1'] * h)))
            if box[2] > box[0] and box[3] > box[1]:
                pic = pic.crop(box)
        pic.save(job['out'], 'WEBP', quality=86, method=6)
        sizes.append(list(pic.size))
    json.dump({'sizes': sizes}, sys.stdout)


if __name__ == '__main__':
    main()
