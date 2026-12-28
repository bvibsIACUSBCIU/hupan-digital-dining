"""Offline build: python3 tools/prepare-media.py
Needs Python 3.11+, Pillow, pypdf 6, Poppler pdftoppm, ffmpeg (libx264) and ffprobe.
No server or browser dependencies. Run again only after reviewing changed sources.
"""
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "assets"
MEDIA = SOURCE / "湖畔照片视频"
OUT = ROOT / "dist/client/assets"


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def asset(path, width, height):
    return dict(src="/assets/" + path.relative_to(OUT).as_posix(), width=width,
                height=height, bytes=path.stat().st_size)


def photos():
    unique = {}
    for path in sorted((MEDIA / "照片").iterdir()):
        if path.suffix.lower() in {".jpg", ".jpeg", ".webp"}:
            unique.setdefault(digest(path), path)
    sequence = hashlib.sha256("\n".join(unique).encode()).hexdigest()
    if sequence != "7856f50240aa15b0001aa46fc1f61b5b85e95a71513403e69110ada7316352bf":
        raise ValueError("Review venue photo numbering before updating the gallery")
    (OUT / "venue").mkdir(exist_ok=True)
    records = []
    for i, path in enumerate(unique.values(), 1):
        dest = OUT / f"venue/{i:03}.webp"
        with Image.open(path) as im:
            im.load()
            if im.format == "WEBP" and not any(k in im.info for k in ("exif", "xmp", "icc_profile")):
                dest.write_bytes(path.read_bytes())  # avoid another lossy encode
            else:
                im = ImageOps.exif_transpose(im).convert("RGB")
                im.thumbnail((1920, 1920))
                im.info.clear()
                im.save(dest, quality=87, method=6)
            records.append(asset(dest, *im.size))
    return records


def logos():
    # The white outlined mark sits on a dark photographic background.
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp) / "brand"
        subprocess.run(["pdftoppm", "-singlefile", "-scale-to", "4200", "-png",
                        SOURCE / "湖畔转曲定稿1.pdf", base], check=True)
        with Image.open(base.with_suffix(".png")) as page:
            region = page.crop((1470, 665, 2800, 2030)).convert("L")
    alpha = region.point(lambda x: max(0, (x - 46) * 255 / 209))
    alpha = ImageOps.contain(alpha.crop(alpha.getbbox()), (768, 768), Image.Resampling.LANCZOS)
    records = {}
    for name, color in [("logo", "#1f2b26"), ("logo-white", "#ffffff")]:
        im = Image.new("RGBA", alpha.size, color)
        im.putalpha(alpha)
        dest = OUT / f"{name}.png"
        im.save(dest, optimize=True)
        records[name] = asset(dest, *im.size)
    return records


def videos():
    clips = {
        "571": "hu-pan",
        "8234": "hupan-dusk",
        "7702_raw": "evening",
        "IMG_7131": "kitchen",
        "IMG_7132": "kitchen-closeup",
        "bet54ryk_video": "restaurant",
        "d8uwkg1y_video": "interior",
    }
    records = []
    for source, name in clips.items():
        dest = OUT / f"{name}.mp4"
        with tempfile.TemporaryDirectory() as tmp:
            video = Path(tmp) / dest.name
            subprocess.run([
                "ffmpeg", "-v", "error", "-i", MEDIA / f"视频/{source}.mp4",
                "-map", "0:v:0", "-an", "-map_metadata", "-1", "-map_chapters", "-1",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "medium",
                "-crf", "24", "-movflags", "+faststart", video
            ], check=True)
            data = json.loads(subprocess.check_output([
                "ffprobe", "-v", "error", "-show_entries",
                "stream=codec_name,width,height,duration", "-of", "json", video
            ]))
            stream, = data["streams"]
            if stream["codec_name"] != "h264" or video.stat().st_size >= 25 * 1024**2:
                raise ValueError(f"Check video format or size: {name}")
            dest.write_bytes(video.read_bytes())
        records.append(dict(asset(dest, stream["width"], stream["height"]),
                            seconds=round(float(stream["duration"]), 3)))
    return records


# Reviewed against the rendered pages. Keys are one-based menu item numbers.
# Values identify PDF form objects, skipping hidden fragments and superseded art.
# 130 and 134 share an ambiguous matcha photo; neither gets an image.
FORMS = {
    2: dict(zip(range(1, 9), range(1, 9))),
    3: dict(zip(range(9, 16), range(1, 8))),
    4: dict(zip(range(16, 23), range(22, 29))),
    5: dict(zip(range(23, 30), range(15, 22))),
    6: dict(zip(range(30, 35), range(1, 6))),
    7: dict(zip(range(38, 44), range(1, 7))),
    8: dict(zip(range(47, 54), range(14, 21))),
    9: dict(zip(range(55, 60), range(1, 6))),
    10: {61: "/fzFrm1", 62: 6, 63: 7},
    11: {64: 1, 65: 2},
    12: {66: 1, 67: 2, 68: 3, 69: 4, 70: 5, 71: 7},
    13: dict(zip(range(72, 80), range(9, 17))),
    14: {80: 1, 81: 2, 82: 3, 83: 4, 84: 5, 85: 6, 88: 7},
    15: {90: 10, 91: 2, 92: 3, 93: 4, 94: 5, 95: 11, 96: 7, 97: 8, 98: 9},
    16: dict(zip(range(100, 110), range(1, 11))),
    17: dict(zip(range(110, 116), range(7, 13))),
    19: {129: 6, 131: 11, 132: 9, 133: "/fzFrm0"},
    20: dict(zip(range(136, 142), range(11, 17))),
    21: dict(zip(range(142, 147), range(13, 18))),
}


def menu():
    from pypdf import PdfReader

    data = json.loads((ROOT / "docs/menu/menu-2026.json").read_text(encoding="utf-8"))
    pdf = ROOT / data["source"]
    names = "\n".join(f'{item["page"]}:{item["nameZh"]}' for item in data["items"])
    if (digest(pdf) != "005db2db6b238087c5f5b4c38b4f5700dfd56c28d691ccb276482006d1b07532"
            or hashlib.sha256(names.encode()).hexdigest() !=
            "cc095dbcfd04a30436cc7d3049feb6dcb045923238d0e9a1eb4b9b0f68719800"):
        raise ValueError("Menu PDF or dish order changed. Review FORMS before rebuilding.")
    doc = PdfReader(pdf)
    (OUT / "menu").mkdir(exist_ok=True)
    records = {}
    for page_number, forms in FORMS.items():
        page = doc.pages[page_number - 1]
        for number, form in forms.items():
            item = data["items"][number - 1]
            key = f"{number:03}"
            if item["page"] != page_number or key in records:
                raise ValueError(f"Incorrect page or duplicate assignment for {key}")
            if isinstance(form, int):
                obj = [f"/Fm{form}", "/Fm1", "/Im2" if number == 71 else "/Im1"]
            else:
                obj = [form, "/fullpage", "/Img3"]
            im = page.images[obj].image.convert("RGB")
            if number in (48, 49):  # remove old bilingual captions from the top
                im = im.crop((0, 145 if number == 48 else 100, im.width, im.height))
            elif number == 71:  # right half is crayfish, left is pickled fish
                im = im.crop((im.width // 2 + 2, 0, im.width, im.height - 4))
            im.thumbnail((960, 960), Image.Resampling.LANCZOS)
            im.info.clear()
            dest = OUT / f"menu/{key}.webp"
            im.save(dest, quality=87, method=6)
            records[key] = dict(asset(dest, *im.size), nameZh=item["nameZh"], page=page_number)
    return records


if __name__ == "__main__":
    manifest = dict(logos=logos(), venue=photos(), menu=menu(), videos=videos())
    (OUT / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print({k: len(v) for k, v in manifest.items()})
