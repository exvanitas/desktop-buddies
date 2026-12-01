#!/usr/bin/env python3
"""Turns a buddy's poses into animated AVIF: a .buddy of format 2 in, a .buddy of format 3 out.

  python3 tools/avif/buddy_avif.py IN.buddy OUT.buddy [--quality 75] [--speed 4]

Needs Pillow 11.3 or later (AVIF built in). The app never encodes AVIF; files like this are how AVIF
poses are made.

Each pose's DISTINCT pictures go into one animated AVIF, once each, in the order the pose first uses
them. The frames keep their boxes and point into it with `at`, and the pose's `fps` stays the clock, so
every frame shows what it showed before, for as long. A pose stays as it was when AVIF can't hold it or
gains nothing: fewer than two pictures (an AVIF of one picture is a still), pictures of different
sizes, or an AVIF no smaller than its pictures.

As a module, to_format3(buddy, picture=...) takes the pictures from elsewhere, e.g. an artist's
uncompressed sources, so they're encoded once from the original rather than again from a lossy copy.
"""
import argparse, base64, io, json, sys
from PIL import Image, features

AVIF_CAPS = {'side': 2048, 'frames': 120, 'pixels': 2048 * 2048 * 2}


def decode(src):
    return Image.open(io.BytesIO(base64.b64decode(src.split(',', 1)[1]))).convert('RGBA')


def encode(pictures, fps, quality, speed):
    """One animated AVIF: 8-bit, 4:2:0, every picture shown 1/fps (the app ignores the timing)."""
    out = io.BytesIO()
    pictures[0].save(out, 'AVIF', save_all=True, append_images=pictures[1:], duration=round(1000 / fps),
                     quality=quality, speed=speed, subsampling='4:2:0', range='full', exif=b'', xmp=b'', icc_profile=b'')
    return out.getvalue()


def check(data, pictures):
    """Reads it back: the picture count and the size."""
    im = Image.open(io.BytesIO(data))
    assert getattr(im, 'n_frames', 1) == len(pictures), 'picture count'
    assert im.size == pictures[0].size, 'size'


def to_format3(buddy, picture=None, quality=75, speed=4, log=print):
    """`buddy` is the inner object of a format 2 file, changed in place and returned. `picture(src)` gives
    the picture for a frame's src; by default the src itself, decoded."""
    picture = picture or decode
    total_before = total_after = 0
    for key, pose in buddy.get('poses', {}).items():
        frames = pose.get('frames', [])
        if 'anim' in pose or not frames:
            continue
        order = list(dict.fromkeys(f['src'] for f in frames))
        before = sum(len(s) for s in order) * 3 // 4
        pictures = [picture(s) for s in order]
        w, h = pictures[0].size
        why = None
        if len(order) < 2: why = 'one picture'
        elif any(p.size != (w, h) for p in pictures): why = 'pictures of different sizes'
        elif w > AVIF_CAPS['side'] or h > AVIF_CAPS['side']: why = 'too wide'
        elif w * h * len(order) > AVIF_CAPS['pixels']: why = 'too many pixels'
        if why:
            log(f'{key}: kept ({why})'); continue
        data = encode(pictures, pose.get('fps', 6), quality, speed)
        check(data, pictures)
        if len(data) >= before:
            log(f'{key}: kept ({len(data)} bytes as AVIF, {before} as pictures)'); continue
        at = {s: i for i, s in enumerate(order)}
        src = 'data:image/avif;base64,' + base64.b64encode(data).decode('ascii')
        new = {'frames': [{'at': at[f['src']], 'bb': f['bb']} for f in frames]}
        for k in ('fps', 'scale'):
            if k in pose: new[k] = pose[k]
        new['anim'] = {'src': src, 'n': len(order)}
        buddy['poses'][key] = new
        total_before += before; total_after += len(data)
        log(f'{key}: {len(frames)} frames, {len(order)} pictures, {before} -> {len(data)} bytes')
    log(f'poses: {total_before} -> {total_after} bytes')
    return buddy


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('src'); ap.add_argument('out')
    ap.add_argument('--quality', type=int, default=75); ap.add_argument('--speed', type=int, default=4)
    a = ap.parse_args()
    if not features.check('avif'):
        sys.exit('This Pillow has no AVIF: install Pillow 11.3 or later.')
    d = json.load(open(a.src, encoding='utf-8'))
    if d.get('app') != 'desktop-buddies' or d.get('version') not in (2, 3):
        sys.exit('Not a buddy file of version 2 or 3.')
    to_format3(d['buddy'], quality=a.quality, speed=a.speed)
    d['version'] = 3 if any('anim' in p for p in d['buddy'].get('poses', {}).values()) else 2
    with open(a.out, 'w', encoding='utf-8') as f:
        json.dump(d, f, ensure_ascii=False, separators=(',', ':'))


if __name__ == '__main__':
    main()
