"""Original, deterministic artwork for the archive fixture. No external assets."""

import math
import random
from pathlib import Path

from PIL import Image, ImageColor, ImageDraw

from tests.showcase_charts import font


def gradient(size, first, last):
    start, end = ImageColor.getrgb(first), ImageColor.getrgb(last)
    stripe = Image.new("RGB", (1, size[1]))
    for y in range(size[1]):
        t = y / (size[1] - 1)
        stripe.putpixel((0, y), tuple(round(a + (b - a) * t) for a, b in zip(start, end, strict=True)))
    return stripe.resize(size)


def poster(path: Path, version: int):
    """Re-register the same mountains under a changing lunar sky."""
    top, bottom, moon, terrain = (
        ("#6c3440", "#ffc276", "#fff7cf", ["#cf7453", "#874144", "#471f34", "#1b1a2e"]),
        ("#071427", "#43949e", "#e5faf0", ["#377f87", "#245167", "#16314b", "#08142a"]),
        ("#34274b", "#ff9370", "#ffe8bd", ["#b15b68", "#793957", "#4b2c50", "#161835"]),
        ("#072331", "#72bcb1", "#ffdaa0", ["#459b99", "#216571", "#124651", "#062437"]),
    )[(version - 1) % 4]
    image = gradient((1440, 900), top, bottom)
    draw = ImageDraw.Draw(image)
    sky = ImageDraw.Draw(image, "RGBA")
    rng = random.Random(887)
    for _ in range(1100):
        x, y = rng.randrange(1440), rng.randrange(649)
        r = 1 if rng.random() < 0.96 else 2
        if x > 510 or not (64 < y < 445):
            sky.ellipse((x - r, y - r, x, y), fill=(240, 255, 250, 165))
    cx, cy = 923, 406 - version * 13
    size = 231
    ink = "#fff4d7"
    for r in (size + 23, size + 54):
        draw.ellipse((cx - r, cy - r, cx + r, cy + r), outline=moon)
    draw.ellipse((cx - size, cy - size, cx + size, cy + size), fill=moon)
    for _ in range(160):
        r = rng.random() * 22 + 3
        angle, distance = rng.random() * math.tau, rng.random() ** 0.5 * (size - r)
        x, y = cx + distance * math.cos(angle), cy + distance * math.sin(angle)
        sky.ellipse((x - r, y - r, x + r, y + r), fill=(80, 57, 54, 17))
    if version >= 2:
        theta = -0.34
        orbit = []
        for pos in range(401):
            angle = math.tau * pos / 400
            x, y = 480 * math.cos(angle), 110 * math.sin(angle)
            orbit.append(
                (
                    cx + x * math.cos(theta) - y * math.sin(theta),
                    cy + x * math.sin(theta) + y * math.cos(theta),
                )
            )
        draw.line(orbit[:201], fill=terrain[1], width=3)
        draw.line(orbit[201:263], fill=ink, width=2)
        draw.line(orbit[338:], fill=ink, width=2)
        x, y = orbit[(367 + 7 * version) % 400]
        draw.ellipse((x - 10, y - 10, x + 10, y + 10), fill=ink)
    # Composite four independent ridgelines from the distant horizon to the foreground.
    for index, color in enumerate(terrain):
        points = []
        drift = 0
        for x in range(0, 1441, 3):
            drift = drift * 0.96 + rng.uniform(-7, 7)
            height = 515 + index * 87 + 87 * math.sin(x / 194 + index * 2)
            height += 38 * math.sin(x / 57 + index * 3) + drift
            points.append((x, height))
        draw.polygon([*points, (1440, 900), (0, 900)], fill=color)
    draw.text((86, 84), "O R B I T   /   F I E L D   N O T E S", ink, font("consola.ttf", 19))
    draw.text((80, 208), "Luna", ink, font("georgia.ttf", 124))
    draw.text((88, 376), "S E A    O F    T R A N Q U I L I T Y", ink, font("consola.ttf", 18))
    draw.line((88, 430, 320, 430), ink, width=2)
    draw.text((88, 796), f"PLATE    /    {version:02}", ink, font("consola.ttf", 24))
    draw.text((1352, 796), "00.67 N    23.47 E", ink, font("consola.ttf", 24), anchor="rt")
    image.save(path)


def tides(path: Path, version: int):
    """Each contour is a fabricated tide record. The last chart uses a wider layout."""
    ink, accent, start, end = (
        ("#164355", "#d05d38", "#dcebe0", "#fff5d7"),
        ("#e7faf6", "#ffba6b", "#092a40", "#0a5264"),
        ("#e5fffc", "#8dfbcf", "#141b39", "#1d526e"),
    )[version - 1]
    height = 790 if version == 3 else 900
    image = gradient((1440, height), start, end)
    draw = ImageDraw.Draw(image)
    draw.text((83, 68), "Tides", ink, font("georgia.ttf", 83))
    draw.text((87, 186), "C O A S T A L    /    0 7", accent, font("consola.ttf", 19))
    draw.text((1350, 92), f"0{version}   /   WATER LEVEL", ink, font("consola.ttf", 22), anchor="rt")
    for station in range(9):
        x = 89 + station * 158
        draw.line((x, 265, x, height - 124), end)
        draw.text((x, height - 87), f"{station * 3:02}:00", ink, font("consola.ttf", 19), anchor="mm")
    for row in range(32):
        points = []
        for x in range(89, 1354, 3):
            t = x / 99 + row / 17
            y = 361 + row * (height - 563) / 32
            y += 81 * math.sin(t) + 21 * math.cos(2 * t + version) + 12 * math.sin(4 * t)
            points.append((x, y))
        chosen = row == 20
        draw.line(points, accent if chosen else ink, width=5 if chosen else 1)
    image.save(path)
