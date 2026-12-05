#!/usr/bin/env python3
"""Takes the setup window's poses from a .buddy: walk, wave and happy, each as an animated WebP and a
still, cropped to her and scaled to the window's size at 2x, and art.json naming them.

    python -I apps/desktop/setup/setup-art.py --buddy <file.buddy> --credit "<words>" --out <dir>

installer.py runs it on the pinned Rumi.buddy (art-pin.json) for a release; her art isn't in this repo,
so neither is what this writes. It needs Pillow with WebP, 11.3 or later for a pose in animated AVIF. Each pose is read as
the app reads it: a frame with `at` is that picture of the pose's animated AVIF (`anim`), any other
frame is its own picture, and `fps` is the clock. Every frame is cut to the box that holds all of the
pose's frames, so she doesn't jump about, and they all keep one size.
"""
import argparse
import base64
import io
import json
import math
import pathlib
import re
import sys

POSES = ("walk", "wave", "happy")
HEIGHT = 256  # 2x the tallest she's shown (128 CSS px on the line)
MAX_FILE = 64 << 20
MAX_SIDE = 4096
MAX_FRAMES = 120


def stop(why):
    sys.exit(f"setup-art: {why}")


def image_module():
    try:
        from PIL import Image, ImageSequence, features
    except ImportError:
        stop("this needs Pillow")
    if not features.check("webp"):
        stop("this Pillow can't write WebP")
    Image.MAX_IMAGE_PIXELS = MAX_SIDE * MAX_SIDE
    return Image, ImageSequence


def needs_avif():
    from PIL import features
    if not features.check("avif"):
        stop("this Pillow can't read AVIF: it needs Pillow 11.3 or later")


def data_url(src, what):
    m = re.fullmatch(r"data:image/(png|webp|avif);base64,([A-Za-z0-9+/=]+)", src or "")
    if not m:
        stop(f"{what} isn't a PNG, WebP or AVIF picture in the file")
    return base64.b64decode(m.group(2), validate=True)


def opened(Image, data, what):
    im = Image.open(io.BytesIO(data))
    if max(im.size) > MAX_SIDE:
        stop(f"{what} is {im.size[0]}x{im.size[1]}, over {MAX_SIDE}")
    return im


def pose_frames(Image, ImageSequence, name, pose):
    frames = pose.get("frames")
    if not isinstance(frames, list) or not 0 < len(frames) <= MAX_FRAMES:
        stop(f"{name} has no frames, or too many")
    anim = None
    if any(isinstance(f, dict) and "at" in f for f in frames):
        needs_avif()
        a = pose.get("anim") or {}
        im = opened(Image, data_url(a.get("src"), f"{name}'s animation"), f"{name}'s animation")
        anim = [f.convert("RGBA") for f in ImageSequence.Iterator(im)]
        if not anim or len(anim) > MAX_FRAMES:
            stop(f"{name}'s animation has {len(anim)} pictures")
    out = []
    for i, f in enumerate(frames):
        if not isinstance(f, dict) or not isinstance(f.get("bb"), dict):
            stop(f"{name} frame {i} isn't a frame")
        if "at" in f:
            at = f["at"]
            if not isinstance(at, int) or not 0 <= at < len(anim):
                stop(f"{name} frame {i} points at picture {at!r}")
            pic = anim[at]
        else:
            pic = opened(Image, data_url(f.get("src"), f"{name} frame {i}"), f"{name} frame {i}").convert("RGBA")
        out.append((pic, f["bb"]))
    return out


def crop(frames):
    """Every frame cut to the box round all of them (each box is in shares of its own picture), at one size."""
    w, h = frames[0][0].size
    def edge(k, pick):
        return pick(min(max(float(bb[k]), 0.0), 1.0) for _, bb in frames)
    x0, y0 = math.floor(edge("x0", min) * w), math.floor(edge("y0", min) * h)
    x1, y1 = max(math.ceil(edge("x1", max) * w), x0 + 1), max(math.ceil(edge("y1", max) * h), y0 + 1)
    return [(pic if pic.size == (w, h) else pic.resize((w, h))).crop((x0, y0, x1, y1)) for pic, _ in frames]


def main():
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument("--buddy", required=True, type=pathlib.Path)
    args.add_argument("--credit", required=True)
    args.add_argument("--out", required=True, type=pathlib.Path)
    o = args.parse_args()
    Image, ImageSequence = image_module()

    if o.buddy.stat().st_size > MAX_FILE:
        stop(f"{o.buddy} is over {MAX_FILE} bytes")
    doc = json.loads(o.buddy.read_bytes())
    if not isinstance(doc, dict) or doc.get("app") != "desktop-buddies" or not isinstance(doc.get("buddy"), dict):
        stop(f"{o.buddy} isn't a Desktop Buddies file")
    buddy = doc["buddy"]
    poses = buddy.get("poses") or {}
    if len(o.credit) > 80 or "\n" in o.credit:
        stop("the credit is one short line")

    o.out.mkdir(parents=True, exist_ok=False)
    record = {"name": str(buddy.get("name", ""))[:40], "credit": o.credit, "faces": "left" if buddy.get("faces") == "left" else "right", "poses": {}}
    sizes = []
    for name in POSES:
        pose = poses.get(name)
        if not isinstance(pose, dict):
            stop(f"{o.buddy} has no {name} pose")
        fps = pose.get("fps") or 8
        if not isinstance(fps, (int, float)) or not 0.5 <= fps <= 60:
            stop(f"{name}'s fps is {fps!r}")
        cut = crop(pose_frames(Image, ImageSequence, name, pose))
        w, h = cut[0].size
        size = (max(1, round(w * HEIGHT / h)), HEIGHT)
        cut = [c.resize(size, Image.LANCZOS) for c in cut]
        anim, still = o.out / f"{name}.webp", o.out / f"{name}-still.webp"
        cut[0].save(anim, "WEBP", save_all=True, append_images=cut[1:], duration=round(1000 / fps), loop=0, quality=80, method=6)
        cut[0].save(still, "WEBP", quality=80, method=6)
        record["poses"][name] = {"file": anim.name, "still": still.name}
        sizes.append(f"{name} {len(cut)} frames {size[0]}x{size[1]} {anim.stat().st_size} + {still.stat().st_size} bytes")
    (o.out / "art.json").write_text(json.dumps(record, indent=2) + "\n", "utf-8")
    print("; ".join(sizes))


if __name__ == "__main__":
    main()
