"""Draw the banners and collection cards from tokens.json, so every graphic shares one palette, one type pairing and one margin."""
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
T = json.loads((HERE / "tokens.json").read_text(encoding="utf-8"))
C = T["color"]


def font(role, size):
    for name in T["type"][role]:
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    raise SystemExit("no font found for " + role)


def mix(a, b, part):
    x, y = (tuple(int(c[i:i + 2], 16) for i in (1, 3, 5)) for c in (a, b))
    return tuple(round(x[i] + (y[i] - x[i]) * part) for i in range(3))


def weave(draw, box, kind, color):
    """A fabric texture drawn as lines: twill, rib or herringbone."""
    left, top, right, bottom = box
    step = 22
    if kind == "rib":
        for x in range(left, right, step * 2):
            draw.rectangle([x, top, min(x + step // 2, right), bottom], fill=color)
    elif kind == "twill":
        for k in range(-(bottom - top), right - left, step):
            a = max(k, 0)
            b = min(k + bottom - top, right - left)
            if b > a:
                draw.line([(left + a, top + a - k), (left + b, top + b - k)], fill=color, width=5)
    else:
        column, width, height = 90, right - left, bottom - top
        tile = Image.new("L", (width, height), 0)
        t = ImageDraw.Draw(tile)
        for i in range(width // column + 1):
            for y in range(-column, height + column, step):
                rise = column if i % 2 else -column
                t.line([(i * column, y), ((i + 1) * column, y + rise)], fill=255, width=5)
        draw.bitmap((left, top), tile, fill=color)


def spaced(draw, xy, text, f, fill, gap):
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=f, fill=fill)
        x += draw.textlength(ch, font=f) + gap


def wrap(draw, text, f, width):
    lines = [""]
    for word in text.split():
        trial = (lines[-1] + " " + word).strip()
        if draw.textlength(trial, font=f) <= width or not lines[-1]:
            lines[-1] = trial
        else:
            lines.append(word)
    return lines


def banner(spec):
    w, h = spec["size"]
    wide = w > h
    fg, bg = C[spec["fg"]], C[spec["bg"]]
    image = Image.new("RGB", (w, h), bg)
    d = ImageDraw.Draw(image)
    margin = 140 if wide else 90
    panel = (int(w * 0.62), 0, w, h) if wide else (0, int(h * 0.64), w, h)
    d.rectangle(panel, fill=C["olive"])
    weave(d, panel, "herringbone", mix(C["olive"], C["paper"], 0.14))
    text_width = (panel[0] if wide else w) - 2 * margin
    spaced(d, (margin, margin), T["name"], font("display", 44), fg, 10)
    y = 300 if wide else 210
    spaced(d, (margin, y), spec["eyebrow"], font("text", 30), C["stone"], 6)
    title = font("display", 112 if wide else 92)
    y += 70
    for line in wrap(d, spec["title"], title, text_width):
        d.text((margin, y), line, font=title, fill=fg)
        y += int(title.size * 1.15)
    note = font("text", 36 if wide else 32)
    for line in wrap(d, spec["note"], note, text_width):
        d.text((margin, y + 16), line, font=note, fill=C["stone"])
        y += int(note.size * 1.4)
    label = font("text", 30)
    width = d.textlength(spec["button"], font=label) + 4 * len(spec["button"]) + 100
    top = y + 60
    d.rectangle([margin, top, margin + width, top + 92], fill=fg)
    spaced(d, (margin + 50, top + 24), spec["button"], label, bg, 4)
    return image


def collection(spec):
    image = Image.new("RGB", (1200, 1500), C[spec["bg"]])
    d = ImageDraw.Draw(image)
    fg = C[spec["fg"]]
    weave(d, (90, 90, 1110, 1140), spec["weave"], mix(C[spec["bg"]], fg, 0.16))
    d.rectangle([90, 90, 1110, 1140], outline=fg, width=3)
    d.text((90, 1200), spec["title"], font=font("display", 104), fill=fg)
    spaced(d, (94, 1360), T["name"], font("text", 30), fg, 8)
    return image


if __name__ == "__main__":
    out = HERE / "out"
    out.mkdir(exist_ok=True)
    for spec in T["banners"]:
        banner(spec).save(out / (spec["file"] + ".png"), optimize=True)
    for spec in T["collections"]:
        collection(spec).save(out / (spec["file"] + ".png"), optimize=True)
    sheet = Image.new("RGB", (1500, 1090), C["paper"])
    sheet.paste(Image.open(out / "hero-desktop.png").resize((1440, 600)), (30, 30))
    for i, spec in enumerate(T["collections"]):
        sheet.paste(Image.open(out / (spec["file"] + ".png")).resize((336, 420)), (30 + i * 366, 650))
    sheet.paste(Image.open(out / "hero-mobile.png").resize((336, 420)), (30 + 3 * 366, 650))
    sheet.save(out / "sheet.png", optimize=True)
    print("wrote", len(list(out.glob("*.png"))), "files to", out)
