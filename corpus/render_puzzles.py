"""Render puzzle payloads into images with exact targets.

No public photograph corpus exists for Kakuro, Str8ts, KenKen, Futoshiki,
Hidato, Numbrix or Slitherlink, so those families are drawn here from real
puzzle data (janko.at) and from generated puzzles. Every image therefore has a
target that is correct by construction, including the grid corners, which no
downloaded source provides for these families.

Three variants per puzzle:

``clean``  the drawing itself, PNG
``print``  newsprint tint, ink bleed, grain, JPEG
``photo``  the print variant seen at an angle, with a lighting gradient - the
           case that matters for a camera scanner, and the only one with
           non-trivial corner ground truth

Usage::

    python corpus/render_puzzles.py                    # janko data + generated
    python corpus/render_puzzles.py --per-family 10
"""
from __future__ import annotations

import argparse
import json
import math
import random
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from corpus.build_corpus import jpeg_png_size, prune, rule_conflicts, write_json  # noqa: E402
from corpus.config import CORPUS, INDEX, JANKO_CACHE  # noqa: E402
from corpus.fonts import font, resolve_fonts  # noqa: E402
from corpus.generate_puzzles import FAMILIES  # noqa: E402
from corpus.parse_janko import parse_janko  # noqa: E402
from corpus.validate_target import InvalidTargetError, validate_target  # noqa: E402

INK = (26, 26, 26)
PAPER = (252, 251, 248)



def centred(draw: ImageDraw.ImageDraw, box: tuple[float, float, float, float], text: str,
            face: ImageFont.FreeTypeFont, fill=INK) -> None:
    x0, y0, x1, y1 = box
    left, top, right, bottom = draw.textbbox((0, 0), text, font=face)
    draw.text((x0 + (x1 - x0 - (right - left)) / 2 - left,
               y0 + (y1 - y0 - (bottom - top)) / 2 - top), text, font=face, fill=fill)


def chevron(draw: ImageDraw.ImageDraw, cx: float, cy: float, size: float, direction: str, width: int) -> None:
    """A printed inequality sign drawn as two strokes, so no glyph is needed.
    ``direction`` names the side the smaller value sits on."""
    half = size / 2
    tips = {"w": [(cx + half, cy - half), (cx - half, cy), (cx + half, cy + half)],
            "e": [(cx - half, cy - half), (cx + half, cy), (cx - half, cy + half)],
            "n": [(cx - half, cy + half), (cx, cy - half), (cx + half, cy + half)],
            "s": [(cx - half, cy - half), (cx, cy + half), (cx + half, cy - half)]}[direction]
    draw.line(tips, fill=INK, width=width, joint="curve")


def dashed(draw: ImageDraw.ImageDraw, start: tuple[float, float], end: tuple[float, float],
           width: int, dash: int = 7) -> None:
    x0, y0 = start
    x1, y1 = end
    length = math.hypot(x1 - x0, y1 - y0)
    if not length:
        return
    steps = max(1, int(length // dash))
    for step in range(steps):
        if step % 2:
            continue
        a, b = step / steps, min(1.0, (step + 1) / steps)
        draw.line([(x0 + (x1 - x0) * a, y0 + (y1 - y0) * a),
                   (x0 + (x1 - x0) * b, y0 + (y1 - y0) * b)], fill=INK, width=width)


# A cage clue's operator as printed: ASCII, so that a font without the
# mathematical signs cannot draw a replacement box. "=" (a one-cell KenKen cage)
# prints no sign.
SIGNS = {"+": "+", "-": "-", "*": "x", "/": "/", "=": ""}


def cage_label(cage: dict, *, sum_only: bool = False) -> str:
    """The clue printed in a cage's head cell: its target and operator, or for
    ``sum_only`` a sum's target alone, as Killer Sudoku is usually printed."""
    op = cage.get("op", "+")
    return f"{cage['target']}{'' if sum_only and op == '+' else SIGNS.get(op, '')}"


def draw_puzzle(puzzle: dict, rng: random.Random, *, faces=None, cage_style: str = "dashed",
                sum_only: bool = False, light_grey: bool = False) -> tuple[Image.Image, list]:
    """Draw one puzzle; return the image and its grid corners in pixels.

    Cages are drawn as dashed outlines inset in their cells (``dashed``, the
    Killer Sudoku convention and this corpus's first KenKen style) or as thick
    lines on the cell edges between cages (``thick``, the usual KenKen print).
    ``sum_only`` prints a sum cage's target without its "+" (cage_label); it
    changes no random draw, so a puzzle drawn both ways differs only there.

    ``light_grey`` prints a Kakuro's clue cells light grey with a dark diagonal
    and dark numbers, as some publishers do, and the blank blocked cells in the
    same grey or nearly black. Its two draws come after all others."""
    rows, cols = puzzle["rows"], puzzle["cols"]
    kind = puzzle["type"]
    cell = rng.choice([52, 60, 68, 76])
    margin = rng.choice([28, 40, 56])
    face = rng.choice(faces if faces is not None else resolve_fonts())
    thin, thick = 2, 4
    width, height = cols * cell + 2 * margin, rows * cell + 2 * margin
    image = Image.new("RGB", (width, height), PAPER)
    draw = ImageDraw.Draw(image)
    digit = font(face, int(cell * 0.62))
    small = font(face, int(cell * 0.30))
    corners = [[margin, margin], [margin + cols * cell, margin],
               [margin + cols * cell, margin + rows * cell], [margin, margin + rows * cell]]

    def box(index: int) -> tuple[float, float, float, float]:
        r, c = divmod(index, cols)
        return (margin + c * cell, margin + r * cell, margin + (c + 1) * cell, margin + (r + 1) * cell)

    cells = puzzle["cells"]
    black = set(puzzle.get("black", []))
    clues = {clue["cell"]: clue for clue in puzzle.get("clues", [])}
    blocked = clue_ground = (205, 205, 200) if kind == "hidato" else INK
    clue_print = PAPER
    if light_grey:
        clue_ground, clue_print = rng.choice([(228, 227, 224), (199, 198, 195)]), INK
        blocked = rng.choice([clue_ground, (60, 60, 58)])

    # Solid cells first, so the grid lines stay on top of them.
    for index, value in enumerate(cells):
        if index in black or (value == "#" and kind in ("kakuro", "hidato")):
            x0, y0, x1, y1 = box(index)
            draw.rectangle([x0, y0, x1, y1], fill=clue_ground if index in clues else blocked)

    if kind != "slitherlink":
        for r in range(rows + 1):
            y = margin + r * cell
            draw.line([(margin, y), (margin + cols * cell, y)], fill=INK, width=thin)
        for c in range(cols + 1):
            x = margin + c * cell
            draw.line([(x, margin), (x, margin + rows * cell)], fill=INK, width=thin)
        draw.rectangle([margin, margin, margin + cols * cell, margin + rows * cell], outline=INK, width=thick)
        if kind in ("sudoku", "killersudoku"):
            for r in range(0, rows + 1, puzzle.get("boxRows", 3)):
                draw.line([(margin, margin + r * cell), (margin + cols * cell, margin + r * cell)],
                          fill=INK, width=thick)
            for c in range(0, cols + 1, puzzle.get("boxCols", 3)):
                draw.line([(margin + c * cell, margin), (margin + c * cell, margin + rows * cell)],
                          fill=INK, width=thick)

    if kind == "slitherlink":
        radius = max(2, cell // 22)
        for r in range(rows + 1):
            for c in range(cols + 1):
                x, y = margin + c * cell, margin + r * cell
                draw.ellipse([x - radius, y - radius, x + radius, y + radius], fill=INK)

    for index, value in enumerate(cells):
        if value is None or value == "#":
            continue
        colour = PAPER if index in black else INK
        centred(draw, box(index), str(value), digit, fill=colour)

    if kind == "kakuro":
        for index, clue in clues.items():
            x0, y0, x1, y1 = box(index)
            draw.line([(x0, y0), (x1, y1)], fill=clue_print, width=thin)
            if clue.get("across"):
                centred(draw, (x0 + (x1 - x0) * 0.45, y0 + 2, x1 - 3, y0 + (y1 - y0) * 0.5),
                        str(clue["across"]), small, fill=clue_print)
            if clue.get("down"):
                centred(draw, (x0 + 3, y0 + (y1 - y0) * 0.5, x0 + (x1 - x0) * 0.55, y1 - 2),
                        str(clue["down"]), small, fill=clue_print)

    if kind in ("killersudoku", "kenken") and cage_style == "thick":
        # Thick lines on the cell edges that separate two cages, as KenKen is
        # usually printed; the clue sits in the head cell's top-left corner.
        heavy = thick + 1
        for cage in puzzle.get("cages", []):
            members = set(cage["cells"])
            for index in members:
                r, c = divmod(index, cols)
                x0, y0, x1, y1 = box(index)
                if r < rows - 1 and index + cols not in members:
                    draw.line([(x0, y1), (x1, y1)], fill=INK, width=heavy)
                if c < cols - 1 and index + 1 not in members:
                    draw.line([(x1, y0), (x1, y1)], fill=INK, width=heavy)
        for cage in puzzle.get("cages", []):
            if cage.get("target") is not None:
                x0, y0, _, _ = box(min(cage["cells"]))
                label = cage_label(cage, sum_only=sum_only)
                draw.text((x0 + max(5, cell // 12), y0 + max(4, cell // 14)), label, font=small, fill=INK)
    elif kind in ("killersudoku", "kenken"):
        for cage in puzzle.get("cages", []):
            members = set(cage["cells"])
            for index in members:
                r, c = divmod(index, cols)
                x0, y0, x1, y1 = box(index)
                inset = max(4, cell // 12)
                if index - cols not in members:
                    dashed(draw, (x0 + inset, y0 + inset), (x1 - inset, y0 + inset), 2)
                if index + cols not in members:
                    dashed(draw, (x0 + inset, y1 - inset), (x1 - inset, y1 - inset), 2)
                if c == 0 or index - 1 not in members:
                    dashed(draw, (x0 + inset, y0 + inset), (x0 + inset, y1 - inset), 2)
                if c == cols - 1 or index + 1 not in members:
                    dashed(draw, (x1 - inset, y0 + inset), (x1 - inset, y1 - inset), 2)
            head = min(members)
            if cage.get("target") is not None:
                x0, y0, _, _ = box(head)
                label = cage_label(cage, sum_only=sum_only)
                draw.text((x0 + max(6, cell // 9), y0 + max(4, cell // 12)), label, font=small, fill=INK)

    if kind == "futoshiki":
        size = cell * 0.34
        for pair in puzzle.get("inequalities", []):
            less, greater = pair["less"], pair["greater"]
            lr, lc = divmod(less, cols)
            gr, gc = divmod(greater, cols)
            x = margin + (min(lc, gc) + 1) * cell if lc != gc else margin + (lc + 0.5) * cell
            y = margin + (min(lr, gr) + 1) * cell if lr != gr else margin + (lr + 0.5) * cell
            if lr == gr:
                chevron(draw, x, y, size, "w" if lc < gc else "e", 3)
            else:
                chevron(draw, x, y, size, "n" if lr < gr else "s", 3)

    return image, corners


# --------------------------------------------------------------------------
# Variants
# --------------------------------------------------------------------------
def grain(image: Image.Image, rng: random.Random, strength: float) -> Image.Image:
    data = np.asarray(image).astype(np.int16)
    noise = np.random.default_rng(rng.randrange(1 << 30)).normal(0, strength, data.shape)
    return Image.fromarray(np.clip(data + noise, 0, 255).astype(np.uint8))


def newsprint(image: Image.Image, rng: random.Random) -> Image.Image:
    tint = np.asarray(image).astype(np.float32)
    shade = np.array(rng.choice([(0.96, 0.95, 0.90), (0.93, 0.93, 0.92), (1.0, 0.99, 0.97)]), np.float32)
    image = Image.fromarray(np.clip(tint * shade, 0, 255).astype(np.uint8))
    image = image.filter(ImageFilter.GaussianBlur(rng.uniform(0.3, 0.8)))
    return grain(image, rng, rng.uniform(2.0, 6.0))


def perspective(image: Image.Image, corners: list, rng: random.Random) -> tuple[Image.Image, list]:
    """Photograph-like view: the sheet on a larger surface, seen at an angle."""
    pad = int(max(image.size) * rng.uniform(0.10, 0.22))
    surface = Image.new("RGB", (image.width + 2 * pad, image.height + 2 * pad),
                        tuple(rng.randrange(105, 210) for _ in range(3)))
    surface.paste(image, (pad, pad))
    moved = [[x + pad, y + pad] for x, y in corners]
    w, h = surface.size
    shift = min(w, h) * rng.uniform(0.02, 0.09)
    source = [(0, 0), (w, 0), (w, h), (0, h)]
    target = [(x + rng.uniform(-shift, shift), y + rng.uniform(-shift, shift)) for x, y in source]
    matrix = []
    for (tx, ty), (sx, sy) in zip(target, source):
        matrix.append([tx, ty, 1, 0, 0, 0, -sx * tx, -sx * ty])
        matrix.append([0, 0, 0, tx, ty, 1, -sy * tx, -sy * ty])
    coefficients = np.linalg.solve(np.array(matrix, np.float64),
                                      np.array(source, np.float64).reshape(8))
    warped = surface.transform((w, h), Image.PERSPECTIVE, coefficients, Image.BICUBIC,
                               fillcolor=(90, 90, 95))

    # The same map, applied forward, says where the grid corners ended up.
    a, b, c, d, e, f, g, hh = coefficients
    forward = np.array([[a, b, c], [d, e, f], [g, hh, 1.0]], np.float64)
    inverse = np.linalg.inv(forward)
    placed = []
    for x, y in moved:
        vector = inverse @ np.array([x, y, 1.0])
        placed.append([int(round(vector[0] / vector[2])), int(round(vector[1] / vector[2]))])

    # Uneven light across the sheet, as a phone would see it.
    gradient = np.linspace(rng.uniform(0.72, 0.9), rng.uniform(1.0, 1.12), w, dtype=np.float32)
    if rng.random() < 0.5:
        gradient = gradient[::-1]
    vertical = np.linspace(rng.uniform(0.8, 1.0), rng.uniform(0.9, 1.1), h, dtype=np.float32)
    field = np.outer(vertical, gradient)[:, :, None]
    lit = np.clip(np.asarray(warped).astype(np.float32) * field, 0, 255).astype(np.uint8)
    result = Image.fromarray(lit).filter(ImageFilter.GaussianBlur(rng.uniform(0.3, 1.0)))
    return grain(result, rng, rng.uniform(2.0, 7.0)), placed


def variants(image: Image.Image, corners: list, rng: random.Random):
    yield "clean", image, corners, "png", {}
    printed = newsprint(image, rng)
    yield "print", printed, corners, "jpg", {"quality": rng.choice([70, 80, 88])}
    photo, moved = perspective(printed, corners, rng)
    scale = rng.choice([0.55, 0.7, 0.85, 1.0])
    if scale != 1.0:
        photo = photo.resize((int(photo.width * scale), int(photo.height * scale)), Image.LANCZOS)
        moved = [[int(round(x * scale)), int(round(y * scale))] for x, y in moved]
    yield "photo", photo, moved, "jpg", {"quality": rng.choice([55, 65, 75])}


# --------------------------------------------------------------------------
# Building
# --------------------------------------------------------------------------
# How a styled set is drawn (draw_puzzle's keywords).
STYLES = {"thick": {"cage_style": "thick"}, "sum-only": {"sum_only": True}, "light-grey": {"light_grey": True}}
SUM_ONLY_KILLER = "generated-render-sum-only"


def sources(per_family: int, rng: random.Random, seed: int = 20260913):
    """(slug, family, origin, licence, url, [(name, payload, solution)], note, style).

    ``style`` is None for the original sets, which share the run's random
    stream in this order; a styled set comes last and draws from its own
    stream (``seed`` names it), so adding one leaves every earlier set
    byte-identical and it renders the same alone as in a full run."""
    janko = parse_janko(JANKO_CACHE, per_family)
    for (collection, family), puzzles in sorted(janko.items()):
        yield (f"janko-{collection}", family,
               f"janko.at {collection} archive, rendered here (the site serves no images)",
               "CC BY-NC-SA 3.0 (Otto Janko) - private research use, not republished",
               "https://www.janko.at/Raetsel/", puzzles,
               "Real published puzzles; clues and solution come from the page's data block.", None)
    for family in ("numbrix", "latinsquare", "sudoku", "killersudoku"):
        puzzles = []
        for index in range(per_family):
            try:
                puzzle, solution = FAMILIES[family](rng)
            except Exception:  # noqa: BLE001 - a generator may give up on a layout
                continue
            puzzles.append((f"{family}-{index:03d}", puzzle, solution))
        if puzzles:
            yield ("generated-render", family, "generated by corpus/generate_puzzles.py",
                   "none required (produced locally)", "", puzzles,
                   "Carved out of a solved grid, so the printed clues are consistent by construction.", None)
    kenken = janko.get(("kenken", "kenken"))
    if kenken:
        yield ("janko-kenken-thick", "kenken",
               "janko.at kenken archive, rendered here with thick cage borders",
               "CC BY-NC-SA 3.0 (Otto Janko) - private research use, not republished",
               "https://www.janko.at/Raetsel/", kenken,
               "The janko-kenken puzzles again, drawn the way KenKen is usually printed: thick lines "
               "between cages instead of dashed outlines inset in the cells.", "thick")
    kakuro = janko.get(("kakuro", "kakuro"))
    if kakuro:
        yield ("janko-kakuro-light-grey", "kakuro",
               "janko.at kakuro archive, rendered here with light grey clue cells",
               "CC BY-NC-SA 3.0 (Otto Janko) - private research use, not republished",
               "https://www.janko.at/Raetsel/", kakuro,
               "The janko-kakuro puzzles again, drawn as some publishers print them: dark numbers and a dark "
               "diagonal on light grey instead of white ones on black.", "light-grey")
    # Killer Sudoku as it is usually printed, the sum alone in each cage
    # ("15", not "15+"). Its puzzles come from its own stream, not from the
    # shared one the generated "+" set (the control) was carved from.
    own = random.Random(f"{seed}:{SUM_ONLY_KILLER}:puzzles")
    puzzles = []
    for index in range(per_family):
        try:
            puzzle, solution = FAMILIES["killersudoku"](own)
        except Exception:  # noqa: BLE001 - a generator may give up on a layout
            continue
        puzzles.append((f"killersudoku-{index:03d}", puzzle, solution))
    if puzzles:
        yield (SUM_ONLY_KILLER, "killersudoku",
               "generated by corpus/generate_puzzles.py, printed with each cage's sum alone",
               "none required (produced locally)", "", puzzles,
               "Killer Sudoku printed the usual way, each cage's sum without a '+'; generated-render, "
               "which prints '15+', is its control.", "sum-only")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--per-family", type=int, default=40)
    parser.add_argument("--seed", type=int, default=20260913)
    parser.add_argument("--only", action="append", default=[], help="limit to these families")
    parser.add_argument("--set", action="append", default=[],
                        help="limit to these set slugs; only a styled set (e.g. janko-kenken-thick) renders "
                             "the same alone as in a full run, since the others share one random stream")
    parser.add_argument("--font", action="append", default=[], help="font file; repeat to vary fonts")
    parser.add_argument("--font-dir", action="append", default=[], help="directory of .ttf/.otf/.ttc fonts")
    args = parser.parse_args()
    try:
        faces = resolve_fonts(args.font, args.font_dir)
    except (ValueError, OSError, RuntimeError) as error:
        parser.error(str(error))

    rng = random.Random(args.seed)
    entries, described = [], {}
    for slug, family, origin, licence, url, puzzles, note, style in sources(args.per_family, rng, args.seed):
        if (args.only and family not in args.only) or (args.set and slug not in args.set):
            continue
        # A styled set draws from its own stream (see sources).
        draw_rng = random.Random(f"{args.seed}:{slug}") if style else rng
        folder = CORPUS / family / slug
        folder.mkdir(parents=True, exist_ok=True)
        # A shorter run of the same set must leave no images behind that the
        # index no longer knows about.
        stale = {path.name for path in folder.iterdir()}
        described[(family, slug)] = {"slug": slug, "family": family, "kind": "render", "origin": origin,
                                     "licence": licence, "url": url, "note": note}
        made = 0
        for name, puzzle, solution in puzzles:
            try:
                validate_target(puzzle, solution)
            except InvalidTargetError as error:
                print(f"  {family}/{name}: rejected by target validation: {error}")
                continue
            image, corners = draw_puzzle(puzzle, draw_rng, faces=faces, **STYLES.get(style, {}))
            for variant, picture, placed, suffix, options in variants(image, corners, draw_rng):
                stem = f"{name}-{variant}"
                path = folder / f"{stem}.{suffix}"
                picture.save(path, **options)
                target = {"puzzle": puzzle, "corners": placed}
                if solution:
                    target["solution"] = solution
                path.with_suffix(".json").write_text(json.dumps(target, separators=(",", ":")) + "\n",
                                                     encoding="utf-8")
                size = jpeg_png_size(path)
                entries.append({"path": f"{family}/{slug}/{path.name}", "family": family, "set": slug,
                                "kind": "render", "variant": variant, "bytes": path.stat().st_size,
                                "width": size[0] if size else None, "height": size[1] if size else None,
                                "clues": sum(1 for v in puzzle["cells"] if isinstance(v, int)),
                                "conflicts": rule_conflicts(puzzle), "corners": True,
                                "solution": bool(solution)})
                stale.discard(path.name)
                stale.discard(path.with_suffix(".json").name)
                made += 1
        for name in stale:
            (folder / name).unlink()
        print(f"  {family}/{slug}: {made} images from {len(puzzles)} puzzles")

    index = json.loads(INDEX.read_text(encoding="utf-8")) if INDEX.exists() else {"sources": [], "entries": []}
    slugs = {(entry["family"], entry["set"]) for entry in entries}
    index["entries"] = sorted([e for e in index["entries"] if (e["family"], e["set"]) not in slugs] + entries,
                              key=lambda e: e["path"])
    known = {(s["family"], s["slug"]): s for s in index["sources"]}
    known.update(described)
    index["sources"] = sorted(known.values(), key=lambda s: (s["family"], s["slug"]))
    index["corpus"] = str(CORPUS)
    write_json(INDEX, prune(index))
    total = sum(e["bytes"] for e in index["entries"])
    print(f"\n{index['images']} images, {total / 1048576:.0f} MiB in {CORPUS}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
