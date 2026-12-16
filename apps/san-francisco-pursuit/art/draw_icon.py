"""Draw the original Golden Gate, skyline and hills emblem for San Francisco Pursuit."""

from pathlib import Path

from PIL import Image, ImageDraw


SIZE = 512
ICON_SIZE = 256
SUPERSAMPLE = 3
SKY_TOP = (12, 32, 51)
SKY_BOTTOM = (63, 92, 109)


def interpolate(origin, target, fraction):
    return round(origin * (1 - fraction) + target * fraction)


def cable(points, steps=31):
    sample = []
    for index in range(steps):
        t = index / (steps - 1)
        u = 1 - t
        weights = (u**3, 3 * u * u * t, 3 * u * t * t, t**3)
        sample.append(tuple(sum(weight * point[axis] for weight, point in zip(weights, points)) for axis in (0, 1)))
    return sample


def icon():
    canvas = Image.new("RGB", (SIZE * SUPERSAMPLE, SIZE * SUPERSAMPLE), SKY_TOP)
    ink = ImageDraw.Draw(canvas)

    def pixels(point):
        return tuple(round(value * SUPERSAMPLE) for value in point)

    def poly(points, color):
        ink.polygon([pixels(point) for point in points], fill=color)

    def stroke(points, color, width):
        ink.line([pixels(point) for point in points], fill=color, width=round(width * SUPERSAMPLE), joint="curve")

    def box(bounds, color):
        ink.rectangle(pixels(bounds), fill=color)

    def disk(center, radius, color):
        x, y = center
        ink.ellipse(pixels((x - radius, y - radius, x + radius, y + radius)), fill=color)

    def deck_y(x):
        return 352 - (x - 29) * .16

    for y in range(SIZE * SUPERSAMPLE):
        amount = min(1.0, y / (370 * SUPERSAMPLE))
        color = tuple(interpolate(top, bottom, amount) for top, bottom in zip(SKY_TOP, SKY_BOTTOM))
        ink.line((0, y, SIZE * SUPERSAMPLE, y), fill=color)

    glow_center = (312, 177)
    for radius in range(115, 71, -1):
        intensity = (115 - radius) / 43
        glow = tuple(interpolate(channel, target, intensity) for channel, target in zip((37, 61, 78), (83, 88, 90)))
        disk(glow_center, radius, glow)
    disk(glow_center, 69, "#f69a67")
    disk((312, 174), 64, "#ffbb81")
    for x, y in ((84, 94), (356, 87), (413, 126), (438, 85), (174, 77)):
        disk((x, y), 1.2, "#a1aeb0")

    poly([(0, 254), (36, 234), (77, 238), (116, 210), (149, 207), (194, 238),
          (229, 241), (272, 231), (303, 220), (325, 224), (362, 258),
          (413, 254), (459, 229), (512, 233), (512, 352), (0, 352)], "#416879")
    poly([(0, 280), (35, 260), (66, 251), (91, 253), (112, 270), (136, 278),
          (171, 276), (218, 257), (261, 280), (308, 277), (354, 266),
          (400, 284), (445, 272), (475, 259), (512, 266), (512, 371), (0, 371)], "#264a5b")

    # Row houses climb the lower hill while two distinct towers mark the skyline.
    houses = [(37, 286, 21), (65, 280, 20), (87, 274, 23), (112, 271, 19), (135, 277, 19)]
    for index, (x, y, width) in enumerate(houses):
        body = ("#3c6371", "#4d7080", "#537785")[index % 3]
        poly([(x, y), (x + width / 2, y - 10), (x + width, y), (x + width, y + 33), (x, y + 33)], body)
        stroke([(x - 1, y + 1), (x + width / 2, y - 10), (x + width + 1, y + 1)], "#173c4d", 2.5)
        box((x + 5, y + 8, x + 9, y + 14), "#f7c291")
        box((x + width - 10, y + 8, x + width - 6, y + 14), "#a1ada5")

    skyline = [(256, 244, 22, 294), (280, 224, 27, 296), (310, 239, 20, 303),
               (335, 223, 25, 304), (363, 244, 20, 298), (408, 222, 24, 305),
               (435, 238, 16, 302), (454, 226, 22, 306), (479, 247, 23, 312)]
    for index, (x, top, width, foot) in enumerate(skyline):
        shade = ("#264a5f", "#234252", "#2a5063")[index % 3]
        poly([(x, top + 5), (x + width - 6, top), (x + width, top + 4), (x + width, foot), (x, foot)], shade)
        stroke([(x + width - 6, top), (x + width - 6, foot)], "#1c3a4b", 1.5)
        for iy in range(top + 11, foot - 7, 10):
            for ix in range(x + 5, x + width - 8, 7):
                if (ix + iy + index) % 3:
                    box((ix, iy, ix + 2, iy + 4), ("#9f8d7e", "#d7a782", "#678994")[index % 3])
    poly([(375, 300), (394, 208), (407, 299)], "#315d6d")
    poly([(387, 298), (394, 208), (407, 299)], "#8f9a8b")
    box((393, 205, 394, 215), "#f1d2a6")

    poly([(0, 309), (115, 320), (264, 305), (364, 290), (512, 299), (512, 512), (0, 512)], "#102d41")
    for y, x, width in ((346, 279, 134), (376, 98, 243), (397, 214, 208),
                        (420, 101, 173), (445, 235, 151), (469, 140, 113)):
        color = "#284a60" if y % 2 else "#3b6173"
        poly([(x, y), (x + width, y), (x + width - 13, y + 2), (x + 13, y + 3)], color)
    for x, y, width in ((283, 318, 41), (305, 331, 62), (336, 345, 38), (273, 358, 78),
                        (321, 371, 34), (121, 407, 72), (103, 423, 51)):
        poly([(x, y), (x + width, y), (x + width - 8, y + 2), (x + 3, y + 3)], "#956d63")

    near_x, near_top = 151, 148
    far_x, far_top = 370, 177
    suspension = [
        cable(((22, deck_y(22) - 17), (60, 318), (119, 257), (near_x, near_top))),
        cable(((near_x, near_top), (195, 266), (297, 289), (far_x, far_top))),
        cable(((far_x, far_top), (405, 246), (453, 261), (492, deck_y(492) - 10))),
    ]
    for span in suspension:
        shifted = [(x + 7, y - 5) for x, y in span]
        stroke(shifted, "#561d2b", 4)
        for index in range(3, len(span) - 2, 3):
            x, y = span[index]
            stroke([(x + 7, y - 5), (x + 7, deck_y(x + 7) - 12)], "#a24e41", 1.5)
            stroke([(x, y), (x, deck_y(x) - 5)], "#ff9360", 1.8)
        stroke(span, "#fe996c", 4.4)
        stroke([(x, y - .7) for x, y in span], "#ffd099", 1.2)

    poly([(21, deck_y(21) + 1), (491, deck_y(491) - 13), (491, deck_y(491) + 6),
          (21, deck_y(21) + 30)], "#091c2b")
    poly([(21, deck_y(21) - 2), (491, deck_y(491) - 15), (491, deck_y(491) - 7),
          (21, deck_y(21) + 11)], "#47535a")
    stroke([(23, deck_y(23) + 12), (491, deck_y(491) - 6)], "#f98655", 6.5)
    stroke([(23, deck_y(23) + 20), (491, deck_y(491) + 3)], "#ab483a", 3.5)

    def tower(x, top, width, leg):
        foot = deck_y(x) + 42
        shadow = "#7c3835"
        front = "#e76e4b"
        highlight = "#ffb086"
        for side in (-1, 1):
            edge = x + side * width / 2
            poly([(edge - leg / 2 + 5, top - 3), (edge + leg / 2 + 6, top - 1),
                  (edge + leg / 2 + 7 + side * 4, foot - 6), (edge - leg / 2 + 6 + side * 4, foot + 1)], shadow)
            poly([(edge - leg / 2, top), (edge + leg / 2, top + 1),
                  (edge + leg / 2 + side * 4, foot), (edge - leg / 2 + side * 4, foot + 3)], front)
            stroke([(edge - leg / 2 + 1, top + 2), (edge - leg / 2 + side * 4 + 1, foot - 2)], highlight, 2)
            box((edge - leg / 2 - 1, top - 1.5, edge + leg / 2 + 1, top + 2), "#ffb989")
        for fraction in (.13, .34, .57, .79):
            y = top + (deck_y(x) - top) * fraction
            poly([(x - width / 2, y - 1), (x + width / 2, y - 1),
                  (x + width / 2, y + leg * .7), (x - width / 2, y + leg * .7 + 3)], front)
            stroke([(x - width / 2, y), (x + width / 2, y)], highlight, 1.5)

    tower(far_x, far_top, 31, 9)
    tower(near_x, near_top, 51, 13)

    # Sweeping lane reflections bring the chase motif onto the water.
    for x, y, length in ((369, 369, 37), (345, 383, 65), (329, 399, 92)):
        stroke([(x - length, y + length * .24), (x, y)], "#6f6760", 2)
    stroke([(231, 432), (258, 425), (281, 424), (294, 417)], "#f1ad78", 3)
    stroke([(219, 441), (240, 435), (272, 435), (308, 423)], "#ff7c56", 3.8)

    shape = Image.new("L", canvas.size)
    alpha = ImageDraw.Draw(shape)
    alpha.rounded_rectangle(pixels((9, 9, 503, 503)), radius=100 * SUPERSAMPLE, fill=255)
    framed = Image.new("RGB", canvas.size, "#0b1d2b")
    framed.paste(canvas, (0, 0), shape)
    outline = ImageDraw.Draw(framed)
    outline.rounded_rectangle(pixels((9, 9, 503, 503)), radius=100 * SUPERSAMPLE,
                              outline="#325365", width=SUPERSAMPLE * 2)
    return framed.resize((ICON_SIZE, ICON_SIZE), Image.Resampling.LANCZOS)


def main():
    root = Path(__file__).resolve().parents[1]
    picture = icon()
    for output in (root / "icon.png", root / "san-francisco-pursuit/assets/app-icon.png"):
        picture.save(output, format="PNG", optimize=True)


if __name__ == "__main__":
    main()
