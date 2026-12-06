#!/usr/bin/env python3
"""Rasterise printable-ASCII glyphs from system Noto Sans into tools/glyphs.json.

Each glyph is stored as [advance, top, width, height, base64-bits] where:
  advance = horizontal advance in px (rounded),
  top     = ink-top offset from the text baseline (negative = above baseline),
  width/height = ink bounding box in px,
  base64-bits  = rows of 1-bit pixels, MSB first, each row padded to a byte.
A space has advance only and no ink. The JSON is read at runtime by main.ts.
"""
import base64
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "glyphs.json")

FONTS = {
    "regular": "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
    "bold": "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
}
SIZES = [64, 36, 28, 22, 18, 15]
CHARS = [chr(c) for c in range(32, 127)]  # printable ASCII only


def rasterise(font_path, px):
    font = ImageFont.truetype(font_path, px)
    ascent, descent = font.getmetrics()
    canvas_h = ascent + descent + 8
    baseline = ascent + 4  # y of the baseline inside the canvas
    out = {}
    for ch in CHARS:
        advance = int(round(font.getlength(ch)))
        if ch == " ":
            out[ch] = [advance, 0, 0, 0, ""]
            continue
        img = Image.new("L", (advance + 8, canvas_h), 0)
        draw = ImageDraw.Draw(img)
        draw.text((4, baseline), ch, font=font, fill=255, anchor="ls")
        bbox = img.getbbox()
        if bbox is None:  # blank glyph (should not happen for printable ASCII)
            out[ch] = [advance, 0, 0, 0, ""]
            continue
        x0, y0, x1, y1 = bbox
        w, h = x1 - x0, y1 - y0
        bits = bytearray()
        row_bytes = (w + 7) // 8
        for y in range(y0, y1):
            row = bytearray(row_bytes)
            for x in range(x0, x1):
                if img.getpixel((x, y)) >= 128:
                    row[(x - x0) // 8] |= 0x80 >> ((x - x0) % 8)
            bits.extend(row)
        top = y0 - baseline  # negative: ink sits above the baseline
        out[ch] = [advance, top, w, h, base64.b64encode(bytes(bits)).decode("ascii")]
    return out


def main():
    table = {}
    for name, path in FONTS.items():
        if not os.path.exists(path):
            sys.exit(f"missing font: {path}")
        table[name] = {}
        for px in SIZES:
            table[name][str(px)] = rasterise(path, px)
            print(f"{name} {px}px: {len(table[name][str(px)])} glyphs")
    with open(OUT, "w", encoding="ascii") as f:
        json.dump(table, f, separators=(",", ":"), ensure_ascii=True)
    print(f"wrote {OUT}: {os.path.getsize(OUT)} bytes")


if __name__ == "__main__":
    main()
