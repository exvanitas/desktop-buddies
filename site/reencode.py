#!/usr/bin/env python3
"""Every picture a page shows, made by us: a buddy's pictures and the landing page's screenshots, decoded
within a time and memory budget and written again. A browser never decodes a picture as it came in; a
.buddy file itself goes only into the download.

Run by site/build.mjs, one process per buddy (and one for the screenshots), with the work as JSON on stdin:
  {"limits": {"cpu": 120, "memory": 3221225472, "threads": 2, "side": 2048, "pixels": 4194304},
   "jobs": [
     {"kind": "image", "in": "<raw picture>", "out": "<file.webp>", "quality": 90},
     {"kind": "avif", "in": "<raw animated AVIF>", "frames": 12, "keep": [0, 3, 4], "out": "<file.avif>",
      "quality": 70, "speed": 6, "held": [[3, "<frame.png>"]]},
     {"kind": "still", "from": "<a picture this run wrote>", "bb": {"x0": .., "y0": .., "x1": .., "y1": ..}, "out": "<file.webp>"}]}
`image` writes one picture again as WebP; an animated GIF, WebP or PNG stays animated, with its own loop
count, and an APNG's separate default image (shown only where APNG isn't played) is left out, as the app
leaves it out. `avif` decodes every picture of an animated AVIF and writes the ones in `keep`, in that
order, as a new animated AVIF, and the `held` ones as lossless PNG for stills. `still` crops one of this
run's own pictures to her box, as WebP. Every picture of every input is decoded, used or not.

It prints only {"done": <jobs>}: the build opens and checks every file it wrote, and takes nothing else
from it, sizes included.

The process limits itself before it decodes anything: address space (`memory`), CPU seconds over all its
threads (`cpu`), AVIF decoding to `threads` threads and encoding to one, and Pillow's decompression-bomb
check at `pixels` per picture, as an error. Any picture wider or taller than `side`, or an AVIF that
doesn't hold the pictures it says, stops it. The build also kills it after its wall seconds.

Pillow with WebP is enough for pictures; an animated AVIF needs Pillow 11.3 or later. Exits 3, saying so,
when this Python can't read what it's given, and 4 when it runs out of its memory budget.
"""
import json, resource, struct, sys, warnings


def limit(limits):
    mem = int(limits['memory'])
    resource.setrlimit(resource.RLIMIT_AS, (mem, mem))
    sec = int(limits['cpu'])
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
    if any(j['kind'] == 'avif' for j in work['jobs']):
        if not features.check('avif'):
            print('this Python has no AVIF in Pillow (needs Pillow 11.3 or later)', file=sys.stderr)
            sys.exit(3)
        from PIL import AvifImagePlugin
        AvifImagePlugin.DEFAULT_MAX_THREADS = int(limits['threads'])

    made = set()

    def steady(path):
        """libavif stamps an animation with the time it was written (creation and modification times in
        mvhd, and in each track's tkhd and mdhd), so the same frames made a second later are other bytes,
        and another name on the site. Those times are set to 0 ("not given"), so the same frames always
        make the same file."""
        with open(path, 'r+b') as f:
            d = bytearray(f.read())

            def walk(s, e):
                while s + 8 <= e:
                    size, kind = struct.unpack('>I4s', d[s:s + 8])
                    h = 8
                    if size == 1:
                        size, h = struct.unpack('>Q', d[s + 8:s + 16])[0], 16
                    elif size == 0:
                        size = e - s
                    if size < h or s + size > e:
                        raise ValueError(f'{path}: a box that runs past its parent')
                    if kind in (b'moov', b'trak', b'mdia'):
                        walk(s + h, s + size)
                    elif kind in (b'mvhd', b'tkhd', b'mdhd'):
                        n = 8 if d[s + h] == 1 else 4
                        at = s + h + 4
                        if at + 2 * n > s + size:
                            raise ValueError(f'{path}: a {kind.decode()} too short for its times')
                        d[at:at + 2 * n] = bytes(2 * n)
                    s += size

            walk(0, len(d))
            f.seek(0)
            f.write(d)

    def fits(im, what):
        w, h = im.size
        if w < 1 or h < 1 or w > side or h > side:
            raise SystemExit(f'{what}: {w} x {h}, more than {side} a side')

    for job in work['jobs']:
        kind = job['kind']
        if kind == 'image':
            q = int(job.get('quality', 90))
            with Image.open(job['in']) as im:
                fits(im, job['in'])
                n = getattr(im, 'n_frames', 1)
                first =1 if im.format == 'PNG' and getattr(im, 'default_image', False) and n > 1 else 0
                pics, times = [], []
                for i in range(first, n):
                    im.seek(i)
                    fits(im, job['in'])
                    pics.append(im.convert('RGBA'))
                    times.append(im.info.get('duration', 100))
                loop = int(im.info.get('loop', 1))
            if len(pics) > 1:
                pics[0].save(job['out'], 'WEBP', save_all=True, append_images=pics[1:], duration=times, loop=loop, quality=q, method=4)
            else:
                pics[0].save(job['out'], 'WEBP', quality=q, method=4)
            made.add(job['out'])
        elif kind == 'avif':
            keep = [int(a) for a in job['keep']]
            with Image.open(job['in']) as im:
                n = getattr(im, 'n_frames', 1)
                if n != int(job['frames']):
                    raise SystemExit(f"{job['in']}: holds {n} pictures, says {job['frames']}")
                if not keep or any(not 0 <= a < n for a in keep):
                    raise SystemExit(f"{job['in']}: pictures {keep} of {n}")
                pics, times = {}, {}
                for a in range(n):
                    im.seek(a)
                    fits(im, job['in'])
                    pic = im.convert('RGBA')
                    if a in keep:
                        pics[a] = pic
                        times[a] = im.info.get('duration', 100)
            first = pics[keep[0]]
            first.save(job['out'], 'AVIF', save_all=True, append_images=[pics[a] for a in keep[1:]],
                       duration=[times[a] for a in keep], quality=int(job['quality']), speed=int(job['speed']),
                       # one encoder thread on every machine, so the same frames make the same bytes
                       max_threads=1)
            steady(job['out'])
            made.add(job['out'])
            for a, out in job.get('held', []):
                if a not in pics:
                    raise SystemExit(f"{job['in']}: a still of picture {a}, which no pose uses")
                pics[a].save(out, 'PNG', compress_level=1)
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
            made.add(job['out'])
        else:
            raise SystemExit(f'unknown job {kind}')
    json.dump({'done': len(work['jobs'])}, sys.stdout)


if __name__ == '__main__':
    try:
        main()
    except MemoryError:
        print('ran out of its memory budget', file=sys.stderr)
        sys.exit(4)
