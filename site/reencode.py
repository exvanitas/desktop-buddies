#!/usr/bin/env python3
"""Every picture a page shows of a buddy, made by us: decoded from her file's pictures, within a time and
memory budget, and written again as WebP. A browser never decodes a picture as it came in a .buddy file;
the file itself goes only into the download.

Run by site/build.mjs, one process per buddy, with the work as JSON on stdin:
  {"limits": {"seconds": 120, "memory": 3221225472, "side": 2048, "pixels": 16777216},
   "jobs": [
     {"kind": "image", "in": "<raw picture>", "out": "<file.webp>"},
     {"kind": "avif", "in": "<raw animated AVIF>", "frames": 12, "at": [0, 3], "out": ["<a.webp>", "<b.webp>"]},
     {"kind": "still", "from": "<a webp this run wrote>", "bb": {"x0": .., "y0": .., "x1": .., "y1": ..}, "out": "<file.webp>"}]}
`image` writes one picture again (an animated GIF, WebP or PNG stays animated). `avif` writes
the pictures `at` of a pose's animated AVIF, each its own WebP. `still` crops one of this run's own
pictures to her box. Prints {"sizes": {"<out>": [w, h], ...}}.

The process limits itself before it decodes anything: address space (`memory`), CPU time (`seconds`), and
Pillow's decompression-bomb check at `pixels` per picture, as an error. Any picture wider or taller than
`side`, or an AVIF that doesn't hold the pictures it says, stops it. The build also kills it after
`seconds` of wall time.

Pillow with WebP is enough for pictures; an animated AVIF needs Pillow 11.3 or later. Exits 3, saying so,
when this Python can't read what it's given.
"""
import json, resource, sys, warnings


def limit(limits):
    mem = int(limits['memory'])
    resource.setrlimit(resource.RLIMIT_AS, (mem, mem))
    sec = int(limits['seconds'])
    resource.setrlimit(resource.RLIMIT_CPU, (sec, sec + 5))


def main():
    work = json.load(sys.stdin)
    limits = work['limits']
    limit(limits)
    from PIL import Image, features
    Image.MAX_IMAGE_PIXELS = int(limits['pixels'])
    warnings.simplefilter('error', Image.DecompressionBombWarning)
    side = int(limits['side'])
    if not features.check('webp'):
        print('this Python has no WebP in Pillow', file=sys.stderr)
        sys.exit(3)
    if any(j['kind'] == 'avif' for j in work['jobs']) and not features.check('avif'):
        print('this Python has no AVIF in Pillow (needs Pillow 11.3 or later)', file=sys.stderr)
        sys.exit(3)

    sizes, made = {}, set()

    def fits(im, what):
        w, h = im.size
        if w < 1 or h < 1 or w > side or h > side:
            raise SystemExit(f'{what}: {w} x {h}, more than {side} a side')

    for job in work['jobs']:
        kind = job['kind']
        if kind == 'image':
            with Image.open(job['in']) as im:
                fits(im, job['in'])
                n = getattr(im, 'n_frames', 1)
                if n > 1:
                    pics, times = [], []
                    for i in range(n):
                        im.seek(i)
                        fits(im, job['in'])
                        pics.append(im.convert('RGBA'))
                        times.append(im.info.get('duration', 100))
                    pics[0].save(job['out'], 'WEBP', save_all=True, append_images=pics[1:], duration=times, loop=0, quality=90, method=4)
                    size = pics[0].size
                else:
                    pic = im.convert('RGBA')
                    pic.save(job['out'], 'WEBP', quality=90, method=4)
                    size = pic.size
            sizes[job['out']] = list(size)
            made.add(job['out'])
        elif kind == 'avif':
            with Image.open(job['in']) as im:
                n = getattr(im, 'n_frames', 1)
                if n != int(job['frames']):
                    raise SystemExit(f"{job['in']}: holds {n} pictures, says {job['frames']}")
                for at, out in zip(job['at'], job['out']):
                    if not 0 <= int(at) < n:
                        raise SystemExit(f"{job['in']}: picture {at} of {n}")
                    im.seek(int(at))
                    fits(im, job['in'])
                    pic = im.convert('RGBA')
                    pic.save(out, 'WEBP', quality=90, method=4)
                    sizes[out] = list(pic.size)
                    made.add(out)
        elif kind == 'still':
            if job['from'] not in made:
                raise SystemExit(f"a still from {job['from']}, which this run didn't make")
            with Image.open(job['from']) as im:
                pic = im.convert('RGBA')
            bb = job.get('bb')
            if bb:
                w, h = pic.size
                box = (max(0, int(bb['x0'] * w)), max(0, int(bb['y0'] * h)), min(w, round(bb['x1'] * w)), min(h, round(bb['y1'] * h)))
                if box[2] > box[0] and box[3] > box[1]:
                    pic = pic.crop(box)
            pic.save(job['out'], 'WEBP', quality=86, method=4)
            sizes[job['out']] = list(pic.size)
        else:
            raise SystemExit(f'unknown job {kind}')
    json.dump({'sizes': sizes}, sys.stdout)


if __name__ == '__main__':
    try:
        main()
    except MemoryError:
        print('ran out of its memory budget', file=sys.stderr)
        sys.exit(4)
