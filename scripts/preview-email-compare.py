"""
Puts each email's screenshots (scripts/preview-all-emails.ts) beside its
Figma frame: Figma on the left, ours on the right, at 2x, one image per
width (<name>-600.png for the 648 frame with its 600 column, <name>-375.png).
A width the Figma doesn't draw shows ours alone, captioned.

  python3 -I scripts/preview-email-compare.py <previews dir> <figma png dir> <out dir>

The Figma PNGs are named by node id (578-12167.png) and are 1x; they are
scaled to 2x to match ours. Needs Pillow.
"""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

previews, figma_dir, out = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(out, exist_ok=True)
manifest = json.load(open(os.path.join(previews, "manifest.json")))
GAP, HEAD = 48, 72
try:
    font = ImageFont.truetype("DejaVuSans.ttf", 28)
except OSError:
    font = ImageFont.load_default()


def figma(node):
    if not node:
        return None
    path = os.path.join(figma_dir, node.replace(":", "-") + ".png")
    if not os.path.exists(path):
        return None
    im = Image.open(path).convert("RGB")
    return im.resize((im.width * 2, im.height * 2), Image.LANCZOS)


for name, frames in manifest.items():
    for width, key, label in ((648, "desktop", "600"), (375, "mobile", "375")):
        ours_path = os.path.join(previews, f"{name}-{width}.png")
        if not os.path.exists(ours_path):
            continue
        ours = Image.open(ours_path).convert("RGB")
        left = figma(frames.get(key))
        panels = [("Figma " + frames[key], left)] if left else [("No Figma frame at this width", None)]
        panels.append(("Ours", ours))
        w = sum((p.width if p else ours.width) for _, p in panels) + GAP * (len(panels) + 1)
        h = max((p.height if p else 0) for _, p in panels) + HEAD + GAP
        sheet = Image.new("RGB", (w, h), (235, 235, 235))
        draw = ImageDraw.Draw(sheet)
        x = GAP
        for caption, panel in panels:
            draw.text((x, 20), caption, fill=(0, 0, 0), font=font)
            if panel:
                sheet.paste(panel, (x, HEAD))
                x += panel.width + GAP
            else:
                x += ours.width + GAP
        sheet.save(os.path.join(out, f"{name}-{label}.png"), optimize=True)
print("done")
