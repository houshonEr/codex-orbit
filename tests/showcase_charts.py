"""Draw two views of the same fictitious star field for the comparison demo."""

import math
import random
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


@lru_cache
def font(face, size):
    try:
        return ImageFont.truetype(face, size)
    except OSError:
        return ImageFont.load_default(size)


def chart(path: Path, *, night: bool):
    background, disk, ink, secondary, accent, grid = (
        ("#0C1C29", "#112E40", "#F7F4E6", "#9FC7C6", "#FFBD70", "#285063")
        if night
        else ("#F7F2E4", "#F2E9D7", "#172F3C", "#647B7C", "#AB522E", "#D4CAB7")
    )
    image = Image.new("RGB", (1440, 900), background)
    draw = ImageDraw.Draw(image)
    cx, cy, radius = 859, 450, 341

    def label(x, y, text, size=17, color=secondary, anchor="lm", face="consola.ttf"):
        draw.text((x, y), text, font=font(face, size), fill=color, anchor=anchor)

    def polar(deg, r):
        a = math.radians(deg - 90)
        return (cx + r * math.cos(a), cy + r * math.sin(a))

    def circle(x, y, r, fill=None, outline=None, width=1):
        draw.ellipse((x - r, y - r, x + r, y + r), fill, outline, width)

    # Use the same coordinates, scale and print registration in both plates.
    draw.rectangle((31, 31, 1408, 868), outline=grid)
    label(78, 86, "A T L A S   /   0 7", 21, ink)
    label(1360, 86, "NIGHT    02" if night else "DAY    01", 21, accent, "rm")
    label(78, 309, "NORTHERN SKY", 22, accent)
    label(73, 388, "Cygnus", 87, ink, face="georgia.ttf")
    label(78, 475, "DENEB   /   ALPHA CYGNI", 19, ink)
    draw.line((78, 525, 370, 525), grid, width=2)
    for index, (name, value) in enumerate((("RA", "20h 41m"), ("DEC", "+45.28"), ("MAG", "+1.25"))):
        label(78, 570 + index * 43, name, 19)
        label(370, 570 + index * 43, value, 23, ink, "rm")
    label(78, 814, "FIELD GUIDE   /   SUMMER", 18)
    label(1360, 814, "22:30   LOCAL", 18, secondary, "rm")

    circle(cx, cy, radius, disk, secondary, 2)
    for r in range(55, radius, 55):
        circle(cx, cy, r, outline=grid)
    for deg in range(0, 360, 2):
        if deg % 15 == 0:
            draw.line((polar(deg, 0), polar(deg, radius - 1)), grid)
        draw.line((polar(deg, 346), polar(deg, 358 if deg % 10 == 0 else 351)), secondary, 2)
    for deg, name in enumerate("NESW"):
        label(*polar(deg * 90, 384), name, 24, ink, "mm")

    rng = random.Random(7)
    for _ in range(2300):
        x = rng.uniform(-radius, radius)
        y = rng.gauss(-x * 0.85, 47) if rng.random() < 0.52 else rng.uniform(-radius, radius)
        if math.hypot(x, y) < radius - 5:
            r = rng.choices([0.6, 1, 2, 3], weights=[75, 20, 4, 1])[0]
            circle(cx + x, cy + y, r, ink if r > 1 else secondary)

    stars = [
        (-202, 167),
        (-101, 50),
        (0, 0),
        (88, -85),
        (173, -179),
        (-78, -76),
        (-176, -106),
        (-222, -147),
        (98, 91),
        (169, 110),
        (221, 196),
    ]
    points = [(cx + x, cy + y) for x, y in stars]
    if night:
        for chain in ((0, 1, 2, 3, 4), (7, 6, 5, 2, 8, 9, 10)):
            draw.line([points[i] for i in chain], accent, 3)
    for i, (x, y) in enumerate(points):
        r = 10 if i in {0, 2, 4} else 6
        circle(x, y, r + 3, disk)
        circle(x, y, r, accent if night else ink)
    circle(*points[4], 23, outline=accent, width=2)
    if night:
        for i, name in ((0, "Albireo"), (2, "Sadr"), (4, "Deneb"), (7, "Delta"), (9, "Gienah")):
            x, y = points[i]
            draw.text(
                (x + 24, y + (5 if i in (0, 2) else -20)),
                name,
                font=font("georgia.ttf", 22),
                fill=ink,
                anchor="lm",
                stroke_width=3,
                stroke_fill=disk,
            )
    image.save(path)
