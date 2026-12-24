#!/usr/bin/env python3
"""
tools/art/gen_suburban_characters.py

Reproducible offline sprite generator for L01 Suburban Dusk characters & bodies
(docs/ART_SUBURBAN_DUSK_CHARACTERS.md).

Outputs:
  1. public/assets/sprites/suburbs_characters.png  (1024x604 RGBA packed sheet)
  2. public/assets/sprites/suburbs_characters.json (Phaser JSON hash manifest)
  3. docs/art/S13B_CONTACT_SHEET.png               (labeled frames + in-game scale strip)

Design rules strictly honored:
  - Overhead top-down facing +X (right), centered pivot (0.5, 0.5)
  - 4x supersampled raster rendering downsampled via LANCZOS
  - Bold #0c1018 ink outlines (2-3px at 96x96 source scale)
  - Locked Suburban Dusk palette (zero neon tints, zero glow auras, zero checkerboards)
  - True RGBA transparency outside silhouettes
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Callable, Dict, List, Sequence, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

# ---------------------------------------------------------------------------
# Paths & constants
# ---------------------------------------------------------------------------

REPO_ROOT = Path(__file__).resolve().parents[2]
SHEET_PNG = REPO_ROOT / "public" / "assets" / "sprites" / "suburbs_characters.png"
SHEET_JSON = REPO_ROOT / "public" / "assets" / "sprites" / "suburbs_characters.json"
CONTACT_PNG = REPO_ROOT / "docs" / "art" / "S13B_CONTACT_SHEET.png"

SS = 4  # 4x supersampling
CHAR_SIZE = 96
BODY_W = 128
BODY_H = 96
ATLAS_WIDTH = 1024
ATLAS_GAP = 4

# ---------------------------------------------------------------------------
# Locked Suburban Dusk palette (docs/ART_SUBURBAN_DUSK_CHARACTERS.md §1–§4)
# ---------------------------------------------------------------------------

def rgba(hex_str: str, alpha: int = 255) -> Tuple[int, int, int, int]:
    h = hex_str.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), alpha)


INK = rgba("#0c1018")
INK_SOFT = rgba("#141b29", 215)
SHADOW_CAST = rgba("#0c1018", 92)

# World swatches (contact sheet only)
BG_SHEET = rgba("#101521")
BG_TILE = rgba("#1a2232")
BG_TILE_ALT = rgba("#161d2b")
SWATCH_ASPHALT = rgba("#232a38")
SWATCH_LAWN = rgba("#2d4234")
SWATCH_CONCRETE = rgba("#3e4452")

# Dusk accents
CREAM = rgba("#f0e4cc")
CREAM_MID = rgba("#d2c4a8")
CREAM_SMEAR = rgba("#f0e4cc", 155)
AMBER = rgba("#e8a245")
AMBER_HOT = rgba("#ffb347")
AMBER_DIM = rgba("#a87028")

# Player civilian palette
SHIRT = rgba("#4d5b68")
SHIRT_LIGHT = rgba("#637483")
SHIRT_DARK = rgba("#36414c")
JEANS = rgba("#283242")
JEANS_DARK = rgba("#1b222e")
BOOT = rgba("#1c191a")
SKIN = rgba("#c9a282")
SKIN_LIGHT = rgba("#ddb897")
SKIN_DARK = rgba("#9c785c")
HAIR = rgba("#2c2522")
HAIR_LIGHT = rgba("#453933")

# Weapons
BAT_WOOD = rgba("#c9a878")
BAT_LIGHT = rgba("#dec296")
BAT_DARK = rgba("#967852")
BAT_TAPE = rgba("#1a1f29")
GUN_METAL = rgba("#8c96a6")
GUN_LIGHT = rgba("#c0cad8")
GUN_DARK = rgba("#464f5d")
BRASS = rgba("#d4a94e")
BRASS_LIGHT = rgba("#ecc870")

# Infected palette
Z_SKIN_A = rgba("#7f8f7a")
Z_SKIN_A_LIGHT = rgba("#96a690")
Z_SKIN_A_DARK = rgba("#5e6b59")
Z_JACKET_A = rgba("#5c3b3a")
Z_JACKET_A_LIGHT = rgba("#744d4b")
Z_JACKET_A_DARK = rgba("#412726")
Z_PANTS_A = rgba("#252a36")

Z_SKIN_B = rgba("#869082")
Z_SKIN_B_LIGHT = rgba("#9ea999")
Z_SKIN_B_DARK = rgba("#636b5f")
Z_HOODIE_B = rgba("#344a4c")
Z_HOODIE_B_LIGHT = rgba("#496365")
Z_HOODIE_B_DARK = rgba("#223234")
Z_PANTS_B = rgba("#262b36")

Z_FLANNEL_C = rgba("#3e4a59")
Z_FLANNEL_C_LIGHT = rgba("#536173")
Z_FLANNEL_C_DARK = rgba("#29323d")

BLOOD = rgba("#9e2f2b")
BLOOD_DARK = rgba("#7d2220")
BLOOD_DEEP = rgba("#561717")

# Bodies palette
COP_NAVY = rgba("#1e2d44")
COP_NAVY_LIGHT = rgba("#2e4260")
COP_NAVY_DARK = rgba("#131d2d")
COP_BELT = rgba("#141820")
COP_VISOR = rgba("#10141c")
COP_SKIN = rgba("#c2ad96")
COP_SKIN_LOOTED = rgba("#8d8b84")

NEIGH_FLANNEL = rgba("#6e3d35")
NEIGH_FLANNEL_LIGHT = rgba("#875046")
NEIGH_FLANNEL_DARK = rgba("#4d2923")
NEIGH_DENIM = rgba("#344257")
NEIGH_DENIM_DARK = rgba("#232d3d")
PACK_CANVAS = rgba("#7a7456")
PACK_CANVAS_DARK = rgba("#5c573f")
FLASH_BODY = rgba("#39415a")
FLASH_HEAD = rgba("#4c5670")

# ---------------------------------------------------------------------------
# Color / math helpers
# ---------------------------------------------------------------------------

def mix(c1: Tuple[int, int, int, int], c2: Tuple[int, int, int, int], t: float) -> Tuple[int, int, int, int]:
    t = max(0.0, min(1.0, t))
    return (
        int(round(c1[0] + (c2[0] - c1[0]) * t)),
        int(round(c1[1] + (c2[1] - c1[1]) * t)),
        int(round(c1[2] + (c2[2] - c1[2]) * t)),
        int(round(c1[3] + (c2[3] - c1[3]) * t)),
    )


def rot_pt(px: float, py: float, cx: float, cy: float, angle: float) -> Tuple[float, float]:
    c = math.cos(angle)
    s = math.sin(angle)
    dx = px - cx
    dy = py - cy
    return (cx + dx * c - dy * s, cy + dx * s + dy * c)


def make_canvas(w: int, h: int) -> Tuple[Image.Image, ImageDraw.ImageDraw]:
    img = Image.new("RGBA", (w * SS, h * SS), (0, 0, 0, 0))
    return img, ImageDraw.Draw(img, "RGBA")


def finish(img: Image.Image, target_w: int, target_h: int) -> Image.Image:
    # Subtle warm ink unification: clip ultra-faint halo alpha below 6
    out = img.resize((target_w, target_h), Image.Resampling.LANCZOS)
    arr = np.array(out, dtype=np.uint8)
    arr[:, :, 3] = np.where(arr[:, :, 3] < 6, 0, arr[:, :, 3])
    return Image.fromarray(arr, mode="RGBA")


def S(v: float) -> float:
    return v * SS


def sp(pts: Sequence[Tuple[float, float]]) -> List[Tuple[float, float]]:
    return [(x * SS, y * SS) for x, y in pts]


def catmull_rom(pts: Sequence[Tuple[float, float]], closed: bool = True, samples: int = 8) -> List[Tuple[float, float]]:
    """Smooth organic curve through control points for inked graphic-novel shapes."""
    n = len(pts)
    if n < 3:
        return list(pts)
    out: List[Tuple[float, float]] = []
    count = n if closed else n - 1
    for i in range(count):
        p0 = pts[(i - 1) % n] if closed else pts[max(0, i - 1)]
        p1 = pts[i]
        p2 = pts[(i + 1) % n] if closed else pts[min(n - 1, i + 1)]
        p3 = pts[(i + 2) % n] if closed else pts[min(n - 1, i + 2)]
        for k in range(samples):
            t = k / float(samples)
            t2 = t * t
            t3 = t2 * t
            x = 0.5 * (
                (2 * p1[0])
                + (-p0[0] + p2[0]) * t
                + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2
                + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3
            )
            y = 0.5 * (
                (2 * p1[1])
                + (-p0[1] + p2[1]) * t
                + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2
                + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3
            )
            out.append((x, y))
    if not closed:
        out.append(pts[-1])
    return out


def draw_ink_poly(
    draw: ImageDraw.ImageDraw,
    pts: Sequence[Tuple[float, float]],
    fill: Tuple[int, int, int, int],
    outline: Tuple[int, int, int, int] = INK,
    width: float = 2.4,
    smooth: bool = True,
    samples: int = 8,
    rim: Tuple[int, int, int, int] | None = None,
    rim_indices: Tuple[int, int] | None = None,
) -> None:
    poly = catmull_rom(pts, closed=True, samples=samples) if smooth else list(pts)
    spts = sp(poly)
    draw.polygon(spts, fill=fill)
    if outline and width > 0:
        # Rounded thick polyline outline (no spiky miter artifacts)
        w = max(1, int(round(width * SS)))
        closed_pts = spts + [spts[0]]
        draw.line(closed_pts, fill=outline, width=w, joint="curve")
        r = w * 0.5
        for px, py in spts[::max(1, samples)]:
            draw.ellipse((px - r, py - r, px + r, py + r), fill=outline)
    if rim and rim_indices:
        i0, i1 = rim_indices
        sub = spts[i0 * samples : i1 * samples + 1]
        if len(sub) >= 2:
            draw.line(sub, fill=rim, width=max(1, int(round(1.4 * SS))), joint="curve")


def draw_capsule(
    draw: ImageDraw.ImageDraw,
    x1: float,
    y1: float,
    x2: float,
    y2: float,
    r1: float,
    r2: float,
    fill: Tuple[int, int, int, int],
    outline: Tuple[int, int, int, int] = INK,
    width: float = 2.2,
    shade: Tuple[int, int, int, int] | None = None,
    highlight: Tuple[int, int, int, int] | None = None,
) -> None:
    """Draw a tapered limb segment with bold rounded ink outline and optional cel shade."""
    dx = x2 - x1
    dy = y2 - y1
    length = math.hypot(dx, dy)
    if length < 0.01:
        draw_circle(draw, x1, y1, max(r1, r2), fill, outline, width)
        return
    ang = math.atan2(dy, dx)
    nx = -math.sin(ang)
    ny = math.cos(ang)

    def build_pts(extra: float = 0.0) -> List[Tuple[float, float]]:
        rr1 = r1 + extra
        rr2 = r2 + extra
        pts = []
        steps = 8
        for i in range(steps + 1):
            a = ang + math.pi * 0.5 + (math.pi * i / steps)
            pts.append((x1 + math.cos(a) * rr1, y1 + math.sin(a) * rr1))
        for i in range(steps + 1):
            a = ang - math.pi * 0.5 + (math.pi * i / steps)
            pts.append((x2 + math.cos(a) * rr2, y2 + math.sin(a) * rr2))
        return pts

    if outline and width > 0:
        draw.polygon(sp(build_pts(width * 0.85)), fill=outline)
    draw.polygon(sp(build_pts(0.0)), fill=fill)

    if shade:
        # Shade on the lower/aft side (-Y / -normal side)
        mid_pts = [
            (x1 - nx * r1 * 0.1, y1 - ny * r1 * 0.1),
            (x1 - nx * r1 * 0.92, y1 - ny * r1 * 0.92),
            (x2 - nx * r2 * 0.92, y2 - ny * r2 * 0.92),
            (x2 - nx * r2 * 0.1, y2 - ny * r2 * 0.1),
        ]
        draw.polygon(sp(mid_pts), fill=shade)

    if highlight:
        # Crisp warm rim stripe along forward/upper edge
        h1x = x1 + nx * r1 * 0.55
        h1y = y1 + ny * r1 * 0.55
        h2x = x2 + nx * r2 * 0.55
        h2y = y2 + ny * r2 * 0.55
        draw.line(sp([(h1x, h1y), (h2x, h2y)]), fill=highlight, width=max(1, int(round(1.3 * SS))))


def draw_ellipse(
    draw: ImageDraw.ImageDraw,
    cx: float,
    cy: float,
    rx: float,
    ry: float,
    fill: Tuple[int, int, int, int],
    outline: Tuple[int, int, int, int] = INK,
    width: float = 2.2,
    angle: float = 0.0,
    steps: int = 28,
) -> None:
    pts = []
    for i in range(steps):
        a = (i / steps) * math.pi * 2
        lx = math.cos(a) * rx
        ly = math.sin(a) * ry
        px, py = rot_pt(cx + lx, cy + ly, cx, cy, angle)
        pts.append((px, py))
    spts = sp(pts)
    draw.polygon(spts, fill=fill)
    if outline and width > 0:
        w = max(1, int(round(width * SS)))
        draw.line(spts + [spts[0]], fill=outline, width=w, joint="curve")


def draw_circle(
    draw: ImageDraw.ImageDraw,
    cx: float,
    cy: float,
    r: float,
    fill: Tuple[int, int, int, int],
    outline: Tuple[int, int, int, int] = INK,
    width: float = 2.2,
) -> None:
    draw_ellipse(draw, cx, cy, r, r, fill, outline, width)


def draw_ink_line(
    draw: ImageDraw.ImageDraw,
    pts: Sequence[Tuple[float, float]],
    color: Tuple[int, int, int, int],
    width: float = 1.6,
) -> None:
    if len(pts) < 2:
        return
    draw.line(sp(pts), fill=color, width=max(1, int(round(width * SS))), joint="curve")


def add_ambient_shadow(img: Image.Image, ellipses: Sequence[Tuple[float, float, float, float, float]]) -> Image.Image:
    """Grounded soft contact shadow tightly clipped under the body silhouette."""
    sh = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(sh, "RGBA")
    for cx, cy, rx, ry, ang in ellipses:
        draw_ellipse(d, cx, cy, rx, ry, SHADOW_CAST, outline=(0, 0, 0, 0), width=0, angle=ang)
    sh = sh.filter(ImageFilter.GaussianBlur(radius=1.8 * SS))
    return Image.alpha_composite(sh, img)


def apply_muted_pass(img: Image.Image, desat: float = 0.28, darken: float = 0.78) -> Image.Image:
    """Baked muted/spent look for looted bodies (no live runtime tint needed)."""
    arr = np.array(img, dtype=np.float32)
    rgb = arr[:, :, :3]
    lum = rgb[:, :, 0] * 0.299 + rgb[:, :, 1] * 0.587 + rgb[:, :, 2] * 0.114
    lum3 = np.stack([lum, lum, lum], axis=-1)
    rgb = rgb * (1.0 - desat) + lum3 * desat
    rgb = rgb * darken
    arr[:, :, :3] = np.clip(rgb, 0, 255)
    return Image.fromarray(arr.astype(np.uint8), mode="RGBA")


def draw_blood_splatter(
    draw: ImageDraw.ImageDraw,
    cx: float,
    cy: float,
    seed: int,
    drops: int = 7,
    spread: float = 14.0,
    color: Tuple[int, int, int, int] = BLOOD_DARK,
) -> None:
    """Deterministic dried rust-crimson splatters & streaks."""
    rng = np.random.default_rng(seed)
    # Central smear
    ang0 = float(rng.uniform(-0.8, 0.8))
    draw_ellipse(draw, cx, cy, spread * 0.55, spread * 0.30, color, outline=(0, 0, 0, 0), width=0, angle=ang0)
    for _ in range(drops):
        a = float(rng.uniform(0, math.pi * 2))
        d = float(rng.uniform(spread * 0.25, spread))
        rx = float(rng.uniform(1.4, 3.6))
        ry = float(rng.uniform(1.0, 2.4))
        draw_ellipse(
            draw,
            cx + math.cos(a) * d,
            cy + math.sin(a) * d,
            rx,
            ry,
            mix(color, BLOOD_DEEP, float(rng.uniform(0.0, 0.55))),
            outline=(0, 0, 0, 0),
            width=0,
            angle=a,
        )


# ---------------------------------------------------------------------------
# PLAYER SURVIVOR (96x96 source -> 48x48 world px, facing +X)
# ---------------------------------------------------------------------------

def _draw_boots_and_jeans(
    draw: ImageDraw.ImageDraw,
    cx: float,
    cy: float,
    stride: float,
    twist: float,
    wide: float = 11.5,
) -> None:
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        fx = cx + sgn * stride
        fy = cy + sgn * wide
        # Visible jean leg & boot peeking out ahead/behind shoulders during stride
        if abs(stride) > 1.2:
            hx, hy = rot_pt(cx + sgn * stride * 0.25, cy + sgn * (wide - 2.0), cx, cy, twist)
            draw_capsule(draw, hx, hy, fx, fy, 6.4, 5.4, JEANS, INK, 2.0, shade=JEANS_DARK)
            bx = fx + (5.2 if (sgn * stride > 0) else 2.0)
            draw_ellipse(draw, bx, fy, 5.8, 4.0, BOOT, INK, 1.9)
            if sgn * stride > 0:
                draw_ink_line(draw, [(bx - 1.5, fy - 2.2), (bx + 3.0, fy - 1.6)], rgba("#70665e", 180), 1.3)


def _walk_params(phase: int) -> Tuple[float, float, float, float]:
    """Return (foot_stride_x, arm_swing, torso_twist_rad, bob_x) for walk 0..4."""
    if phase == 0:  # idle
        return (0.0, 0.0, 0.0, 0.0)
    if phase == 1:
        return (11.5, 4.8, 0.11, 1.1)
    if phase == 2:
        return (3.6, 1.2, 0.03, -0.4)
    if phase == 3:
        return (-11.5, -4.8, -0.11, 1.1)
    return (-3.6, -1.2, -0.03, -0.4)


def _draw_arm_2seg(
    draw: ImageDraw.ImageDraw,
    sx: float,
    sy: float,
    ex: float,
    ey: float,
    hx: float,
    hy: float,
    r_sh: float,
    r_el: float,
    r_wr: float,
    fill: Tuple[int, int, int, int],
    shade: Tuple[int, int, int, int],
    highlight: Tuple[int, int, int, int] | None = None,
    width: float = 2.1,
) -> None:
    """Two-segment bent arm (shoulder -> elbow -> wrist) for natural human posture."""
    draw_capsule(draw, sx, sy, ex, ey, r_sh, r_el, fill, INK, width, shade=shade, highlight=highlight)
    draw_capsule(draw, ex, ey, hx, hy, r_el, r_wr, fill, INK, width, shade=shade, highlight=highlight)


def _draw_player_torso(
    draw: ImageDraw.ImageDraw,
    cx: float,
    cy: float,
    twist: float,
    shoulder_half: float = 24.0,
    depth_half: float = 12.0,
    recoil: bool = False,
) -> None:
    # Rounded organic civilian field-overshirt shoulders (56-60px across at 96x96 = 28-30 world px)
    pts = [
        (cx - depth_half * 0.9, cy - shoulder_half * 0.78),
        (cx + depth_half * 0.25, cy - shoulder_half),
        (cx + depth_half * 1.05, cy - shoulder_half * 0.70),
        (cx + depth_half * 1.15, cy - shoulder_half * 0.18),
        (cx + depth_half * 1.15, cy + shoulder_half * 0.18),
        (cx + depth_half * 1.05, cy + shoulder_half * 0.70),
        (cx + depth_half * 0.25, cy + shoulder_half),
        (cx - depth_half * 0.9, cy + shoulder_half * 0.78),
        (cx - depth_half * 1.25, cy + shoulder_half * 0.34),
        (cx - depth_half * 1.25, cy - shoulder_half * 0.34),
    ]
    rpts = [rot_pt(x, y, cx, cy, twist) for x, y in pts]
    draw_ink_poly(draw, rpts, SHIRT, INK, width=2.6, smooth=True, samples=8)

    # Cel-shade aft/lower back of overshirt
    back_pts = [
        (cx - depth_half * 0.85, cy - shoulder_half * 0.65),
        (cx - depth_half * 0.10, cy - shoulder_half * 0.76),
        (cx - depth_half * 0.05, cy + shoulder_half * 0.76),
        (cx - depth_half * 0.85, cy + shoulder_half * 0.65),
        (cx - depth_half * 1.12, cy + shoulder_half * 0.28),
        (cx - depth_half * 1.12, cy - shoulder_half * 0.28),
    ]
    draw.polygon(sp([rot_pt(x, y, cx, cy, twist) for x, y in back_pts]), fill=SHIRT_DARK)

    # Forward sodium-rim highlight on shoulders
    lit_l = [
        rot_pt(cx + depth_half * 0.20, cy - shoulder_half * 0.88, cx, cy, twist),
        rot_pt(cx + depth_half * 0.92, cy - shoulder_half * 0.62, cx, cy, twist),
    ]
    lit_r = [
        rot_pt(cx + depth_half * 0.20, cy + shoulder_half * 0.88, cx, cy, twist),
        rot_pt(cx + depth_half * 0.92, cy + shoulder_half * 0.62, cx, cy, twist),
    ]
    draw_ink_line(draw, lit_l, SHIRT_LIGHT, 2.2)
    draw_ink_line(draw, lit_r, mix(SHIRT_LIGHT, CREAM, 0.28), 1.8)

    # Overshirt placket / center seam & shoulder seam ticks
    draw_ink_line(
        draw,
        [rot_pt(cx + depth_half * 0.35, cy, cx, cy, twist), rot_pt(cx + depth_half * 1.05, cy, cx, cy, twist)],
        INK,
        1.5,
    )
    for sgn in (-1, 1):
        draw_ink_line(
            draw,
            [
                rot_pt(cx - depth_half * 0.25, cy + sgn * shoulder_half * 0.54, cx, cy, twist),
                rot_pt(cx + depth_half * 0.78, cy + sgn * shoulder_half * 0.58, cx, cy, twist),
            ],
            INK_SOFT,
            1.4,
        )
        # Sleeve cuff fold near shoulder cap
        draw_ink_line(
            draw,
            [
                rot_pt(cx - depth_half * 0.55, cy + sgn * shoulder_half * 0.32, cx, cy, twist),
                rot_pt(cx - depth_half * 0.15, cy + sgn * shoulder_half * 0.22, cx, cy, twist),
            ],
            mix(SHIRT_DARK, INK, 0.45),
            1.3,
        )

    # Bone-cream henley collar V peaking at front of neck
    collar = [
        rot_pt(cx + depth_half * 0.45, cy - 8.5, cx, cy, twist),
        rot_pt(cx + depth_half * 1.05, cy - 4.2, cx, cy, twist),
        rot_pt(cx + depth_half * 1.18, cy, cx, cy, twist),
        rot_pt(cx + depth_half * 1.05, cy + 4.2, cx, cy, twist),
        rot_pt(cx + depth_half * 0.45, cy + 8.5, cx, cy, twist),
    ]
    draw_ink_poly(draw, collar, CREAM_MID if recoil else CREAM, INK, width=1.8, smooth=True, samples=5)


def _draw_player_head(
    draw: ImageDraw.ImageDraw,
    cx: float,
    cy: float,
    twist: float,
    head_offset_x: float = -2.5,
    head_offset_y: float = 0.0,
) -> None:
    hx, hy = rot_pt(cx + head_offset_x, cy + head_offset_y, cx, cy, twist)
    # Ears peeking out at ±Y
    for sgn in (-1, 1):
        ex, ey = rot_pt(hx - 0.5, hy + sgn * 12.2, hx, hy, twist * 0.5)
        draw_ellipse(draw, ex, ey, 3.0, 2.2, SKIN_DARK, INK, 1.8, angle=twist * 0.5)

    # Head oval (slightly wider across X than Y, offset slightly aft per §2)
    draw_ellipse(draw, hx + 1.0, hy, 12.8, 11.4, SKIN, INK, 2.4, angle=twist * 0.5)
    # Subtle warm rim on brow (+X)
    draw_ellipse(draw, hx + 8.2, hy, 4.2, 7.6, SKIN_LIGHT, outline=(0, 0, 0, 0), width=0, angle=twist * 0.5)

    # Short matte hair cap covering crown and back, leaving brow ridge exposed
    hair_pts = [
        (hx - 11.6, hy - 5.5),
        (hx - 6.8, hy - 11.0),
        (hx + 2.5, hy - 11.4),
        (hx + 8.5, hy - 8.2),
        (hx + 6.8, hy - 4.0),
        (hx + 7.6, hy + 0.2),
        (hx + 6.6, hy + 4.4),
        (hx + 8.5, hy + 8.0),
        (hx + 2.4, hy + 11.4),
        (hx - 6.8, hy + 11.0),
        (hx - 11.6, hy + 5.5),
        (hx - 12.8, hy),
    ]
    r_hair = [rot_pt(x, y, hx, hy, twist * 0.5) for x, y in hair_pts]
    draw_ink_poly(draw, r_hair, HAIR, INK, width=2.1, smooth=True, samples=6)

    # Hair crown highlight & subtle graphic-novel parting strokes
    draw_ink_line(
        draw,
        [rot_pt(hx - 2.0, hy - 7.0, hx, hy, twist * 0.5), rot_pt(hx + 4.5, hy - 6.0, hx, hy, twist * 0.5)],
        HAIR_LIGHT,
        2.0,
    )
    draw_ink_line(
        draw,
        [rot_pt(hx - 6.5, hy - 2.0, hx, hy, twist * 0.5), rot_pt(hx + 2.5, hy - 1.5, hx, hy, twist * 0.5)],
        mix(HAIR_LIGHT, CREAM, 0.14),
        1.5,
    )
    draw_ink_line(
        draw,
        [rot_pt(hx - 5.0, hy + 4.2, hx, hy, twist * 0.5), rot_pt(hx + 2.5, hy + 4.8, hx, hy, twist * 0.5)],
        rgba("#181412", 200),
        1.3,
    )
    # Tiny brow rim highlight along +X
    brow = [
        rot_pt(hx + 10.6, hy - 5.8, hx, hy, twist * 0.5),
        rot_pt(hx + 12.2, hy, hx, hy, twist * 0.5),
        rot_pt(hx + 10.6, hy + 5.8, hx, hy, twist * 0.5),
    ]
    draw_ink_line(draw, brow, CREAM, 1.4)


def _draw_bat(
    draw: ImageDraw.ImageDraw,
    gx: float,
    gy: float,
    angle: float,
    length: float = 40.0,
    draw_grain: bool = True,
) -> Tuple[float, float]:
    """Draw pale ash baseball bat starting at grip (gx, gy) extending along `angle`."""
    ex = gx + math.cos(angle) * length
    ey = gy + math.sin(angle) * length
    # Grip tape end (knob + taped handle)
    hx = gx + math.cos(angle) * (length * 0.30)
    hy = gy + math.sin(angle) * (length * 0.30)
    kx = gx - math.cos(angle) * 3.5
    ky = gy - math.sin(angle) * 3.5
    draw_capsule(draw, hx, hy, ex, ey, 3.0, 5.2, BAT_WOOD, INK, 2.2, shade=BAT_DARK, highlight=BAT_LIGHT)
    draw_capsule(draw, kx, ky, hx, hy, 2.9, 2.7, BAT_TAPE, INK, 2.0)
    draw_circle(draw, kx, ky, 3.2, BAT_TAPE, INK, 1.8)
    # Tape wrap rings
    nx = -math.sin(angle)
    ny = math.cos(angle)
    for t in (0.08, 0.16, 0.24):
        px = gx + math.cos(angle) * (length * t)
        py = gy + math.sin(angle) * (length * t)
        draw_ink_line(draw, [(px - nx * 2.5, py - ny * 2.5), (px + nx * 2.5, py + ny * 2.5)], rgba("#353c4a", 210), 1.1)
    if draw_grain:
        g1 = (gx + math.cos(angle) * (length * 0.44) - nx * 1.4, gy + math.sin(angle) * (length * 0.44) - ny * 1.4)
        g2 = (gx + math.cos(angle) * (length * 0.86) - nx * 1.8, gy + math.sin(angle) * (length * 0.86) - ny * 1.8)
        draw_ink_line(draw, [g1, g2], BAT_DARK, 1.0)
    return (ex, ey)


def _draw_smear_arc(
    draw: ImageDraw.ImageDraw,
    cx: float,
    cy: float,
    r_outer: float,
    r_inner: float,
    a_start: float,
    a_end: float,
    alpha: int = 155,
) -> None:
    """Crisp single inked graphic-novel motion smear arc."""
    steps = 18
    outer = []
    inner = []
    for i in range(steps + 1):
        t = i / steps
        a = a_start + (a_end - a_start) * t
        # Taper cleanly at the tail
        w_scale = math.sin(t * math.pi * 0.5)
        ro = r_outer
        ri = r_outer - (r_outer - r_inner) * w_scale
        outer.append((cx + math.cos(a) * ro, cy + math.sin(a) * ro))
        inner.append((cx + math.cos(a) * ri, cy + math.sin(a) * ri))
    poly = outer + list(reversed(inner))
    draw.polygon(sp(poly), fill=(CREAM[0], CREAM[1], CREAM[2], alpha))
    # Sharp leading ink stroke & outer edge line
    draw_ink_line(draw, outer[steps // 3 :], (AMBER_HOT[0], AMBER_HOT[1], AMBER_HOT[2], min(220, alpha + 40)), 1.5)
    draw_ink_line(draw, outer, (INK[0], INK[1], INK[2], min(190, alpha)), 1.2)


def _draw_pistol(draw: ImageDraw.ImageDraw, gx: float, gy: float, angle: float, firing: bool = False) -> Tuple[float, float]:
    """Top-down brushed gunmetal semi-auto pistol aligned along `angle`."""
    c, s = math.cos(angle), math.sin(angle)
    nx, ny = -s, c
    # Slide body
    len_p = 18.0
    wid = 3.2
    p0 = (gx - c * 1.5, gy - s * 1.5)
    p1 = (gx + c * len_p, gy + s * len_p)
    pts = [
        (p0[0] + nx * wid, p0[1] + ny * wid),
        (p1[0] + nx * (wid * 0.85), p1[1] + ny * (wid * 0.85)),
        (p1[0] - nx * (wid * 0.85), p1[1] - ny * (wid * 0.85)),
        (p0[0] - nx * wid, p0[1] - ny * wid),
    ]
    draw_ink_poly(draw, pts, GUN_METAL, INK, width=2.0, smooth=False)
    # Ejection port & top specular line
    ep = [
        (gx + c * 4.5 + nx * 1.6, gy + s * 4.5 + ny * 1.6),
        (gx + c * 9.5 + nx * 1.6, gy + s * 9.5 + ny * 1.6),
        (gx + c * 9.5 - nx * 1.2, gy + s * 9.5 - ny * 1.2),
        (gx + c * 4.5 - nx * 1.2, gy + s * 4.5 - ny * 1.2),
    ]
    draw.polygon(sp(ep), fill=GUN_DARK)
    draw_ink_line(
        draw,
        [(gx + c * 1.5 + nx * 1.4, gy + s * 1.5 + ny * 1.4), (gx + c * (len_p - 1.5) + nx * 1.2, gy + s * (len_p - 1.5) + ny * 1.2)],
        GUN_LIGHT,
        1.2,
    )
    # Front iron sight
    draw_circle(draw, gx + c * (len_p - 1.8), gy + s * (len_p - 1.8), 1.1, CREAM, outline=(0, 0, 0, 0), width=0)

    if firing:
        mx = p1[0] + c * 1.5
        my = p1[1] + s * 1.5
        # Sharp 1-frame muzzle wedge (no blurry aura, stays cleanly inside +X margin)
        wedge = [
            (mx, my),
            (mx + c * 6.5 + nx * 7.5, my + s * 6.5 + ny * 7.5),
            (mx + c * 9.5 + nx * 2.5, my + s * 9.5 + ny * 2.5),
            (mx + c * 12.5, my + s * 12.5),
            (mx + c * 9.5 - nx * 2.5, my + s * 9.5 - ny * 2.5),
            (mx + c * 6.5 - nx * 7.5, my + s * 6.5 - ny * 7.5),
        ]
        draw_ink_poly(draw, wedge, AMBER_HOT, AMBER, width=1.6, smooth=False)
        core = [
            (mx + c * 0.8, my + s * 0.8),
            (mx + c * 5.0 + nx * 3.0, my + s * 5.0 + ny * 3.0),
            (mx + c * 8.2, my + s * 8.2),
            (mx + c * 5.0 - nx * 3.0, my + s * 5.0 - ny * 3.0),
        ]
        draw.polygon(sp(core), fill=CREAM)
    return p1


def make_player_frame(mode: str, variant: str) -> Image.Image:
    """Build any of the 20 player survivor frames."""
    img, d = make_canvas(CHAR_SIZE, CHAR_SIZE)
    cx, cy = 42.0, 48.0  # slightly aft so forward weapon/hands stay inside cell

    if mode == "hit":
        # Shared recoil flinch: shoulders jolted back/skewed, head tucked slightly, arms flung wide
        cx_r, cy_r = 37.0, 48.5
        _draw_boots_and_jeans(d, cx_r + 3.0, cy_r, -5.0, -0.22)
        draw_capsule(d, cx_r + 1, cy_r - 21, cx_r + 13, cy_r - 30, 6.0, 4.6, SHIRT, INK, 2.2, shade=SHIRT_DARK)
        draw_circle(d, cx_r + 15, cy_r - 31, 4.5, SKIN, INK, 2.0)
        draw_capsule(d, cx_r + 3, cy_r + 21, cx_r + 15, cy_r + 28, 6.0, 4.6, SHIRT, INK, 2.2, shade=SHIRT_DARK)
        draw_circle(d, cx_r + 17, cy_r + 29, 4.5, SKIN, INK, 2.0)
        _draw_player_torso(d, cx_r, cy_r, -0.22, shoulder_half=23.5, depth_half=11.5, recoil=True)
        _draw_player_head(d, cx_r, cy_r, -0.20, head_offset_x=-3.5, head_offset_y=-1.0)
        # Tight inked recoil cut lines at shoulder impact point
        draw_ink_line(d, [(cx_r + 16, cy_r - 12), (cx_r + 23, cy_r - 16)], CREAM, 2.0)
        draw_ink_line(d, [(cx_r + 18, cy_r - 4), (cx_r + 25, cy_r - 5)], AMBER_HOT, 1.8)
        draw_ink_line(d, [(cx_r + 16, cy_r + 4), (cx_r + 22, cy_r + 8)], BLOOD, 2.0)
        img = add_ambient_shadow(img, [(cx_r, cy_r + 1.5, 19.0, 26.0, -0.20)])
        return finish(img, CHAR_SIZE, CHAR_SIZE)

    walk_idx = 0
    if variant.startswith("walk_"):
        walk_idx = int(variant.split("_")[1])
    stride, arm_sw, twist, bob = _walk_params(walk_idx)
    cx += bob

    if mode == "unarmed":
        _draw_boots_and_jeans(d, cx, cy, stride, twist)
        # Compact guard hands tucked forward along +X with natural elbow bend
        lsx, lsy = rot_pt(cx + 1.0, cy - 22.0, cx, cy, twist)
        rsx, rsy = rot_pt(cx + 1.0, cy + 22.0, cx, cy, twist)
        lex, ley = rot_pt(cx + 11.5 + arm_sw * 0.4, cy - 24.0, cx, cy, twist)
        rex, rey = rot_pt(cx + 12.5 - arm_sw * 0.4, cy + 24.0, cx, cy, twist)
        lx, ly = rot_pt(cx + 22.5 + arm_sw * 0.7, cy - 15.0, cx, cy, twist)
        rx, ry = rot_pt(cx + 24.0 - arm_sw * 0.7, cy + 15.0, cx, cy, twist)
        _draw_arm_2seg(d, lsx, lsy, lex, ley, lx, ly, 6.2, 5.4, 4.6, SHIRT, SHIRT_DARK, SHIRT_LIGHT, 2.2)
        _draw_arm_2seg(d, rsx, rsy, rex, rey, rx, ry, 6.2, 5.4, 4.6, SHIRT, SHIRT_DARK, SHIRT_LIGHT, 2.2)
        draw_circle(d, lx + 2.4, ly + 0.8, 4.5, SKIN, INK, 2.0)
        draw_circle(d, rx + 2.4, ry - 0.8, 4.5, SKIN, INK, 2.0)
        draw_ink_line(d, [(rx + 5.0, ry - 2.6), (rx + 6.2, ry + 0.8)], CREAM, 1.4)
        _draw_player_torso(d, cx, cy, twist)
        _draw_player_head(d, cx, cy, twist)

    elif mode == "bat":
        _draw_boots_and_jeans(d, cx, cy, stride, twist)
        if variant == "swing_01":
            # Mid-swing (~110 deg sweep), centered cleanly inside 96x96 safe margins
            scx, scy = cx - 6.0, cy + 4.0
            twist_s = 0.24
            _draw_smear_arc(d, scx + 4.0, scy + 1.0, 40.0, 26.0, 1.05, -0.18, alpha=145)
            lsx, lsy = rot_pt(scx + 2.0, scy - 21.0, scx, scy, twist_s)
            rsx, rsy = rot_pt(scx + 2.0, scy + 21.0, scx, scy, twist_s)
            gx, gy = scx + 17.5, scy + 7.5
            _draw_arm_2seg(d, lsx, lsy, scx + 10.0, scy - 16.0, gx - 2.0, gy - 4.0, 6.0, 5.2, 4.5, SHIRT, SHIRT_DARK, None, 2.2)
            _draw_arm_2seg(d, rsx, rsy, scx + 11.0, scy + 20.0, gx + 1.0, gy + 2.0, 6.2, 5.4, 4.6, SHIRT, SHIRT_DARK, SHIRT_LIGHT, 2.2)
            _draw_bat(d, gx, gy, -0.22, length=31.0)
            draw_circle(d, gx - 1.5, gy - 3.0, 4.3, SKIN, INK, 1.9)
            draw_circle(d, gx + 1.5, gy + 1.5, 4.5, SKIN, INK, 1.9)
            _draw_player_torso(d, scx, scy, twist_s)
            _draw_player_head(d, scx, scy, twist_s)
        elif variant == "swing_02":
            # Full follow-through pulled cleanly inside safe border (zero clipping at any edge)
            scx, scy = cx - 4.0, cy + 5.0
            twist_s = -0.32
            _draw_smear_arc(d, scx + 4.0, scy - 2.0, 41.0, 26.0, 0.48, -1.04, alpha=170)
            lsx, lsy = rot_pt(scx + 2.0, scy - 21.0, scx, scy, twist_s)
            rsx, rsy = rot_pt(scx + 2.0, scy + 21.0, scx, scy, twist_s)
            gx, gy = scx + 19.0, scy - 10.0
            _draw_arm_2seg(d, lsx, lsy, scx + 10.0, scy - 22.0, gx - 1.5, gy - 3.0, 6.0, 5.2, 4.5, SHIRT, SHIRT_DARK, None, 2.2)
            _draw_arm_2seg(d, rsx, rsy, scx + 13.0, scy + 10.0, gx + 1.5, gy + 2.5, 6.2, 5.4, 4.6, SHIRT, SHIRT_DARK, SHIRT_LIGHT, 2.2)
            _draw_bat(d, gx, gy, -0.84, length=33.0)
            draw_circle(d, gx - 1.0, gy - 2.5, 4.3, SKIN, INK, 1.9)
            draw_circle(d, gx + 2.0, gy + 1.8, 4.5, SKIN, INK, 1.9)
            _draw_player_torso(d, scx, scy, twist_s)
            _draw_player_head(d, scx, scy, twist_s)
        else:
            lsx, lsy = rot_pt(cx + 1.0, cy - 22.0, cx, cy, twist)
            rsx, rsy = rot_pt(cx + 1.0, cy + 22.0, cx, cy, twist)
            lex, ley = rot_pt(cx + 10.0 + arm_sw * 0.35, cy - 23.0, cx, cy, twist)
            rex, rey = rot_pt(cx + 10.0 - arm_sw * 0.35, cy + 25.0, cx, cy, twist)
            lx, ly = rot_pt(cx + 19.0 + arm_sw * 0.55, cy - 14.0, cx, cy, twist)
            rx, ry = rot_pt(cx + 17.5 - arm_sw * 0.45, cy + 18.0, cx, cy, twist)
            _draw_arm_2seg(d, lsx, lsy, lex, ley, lx, ly, 6.2, 5.3, 4.5, SHIRT, SHIRT_DARK, SHIRT_LIGHT, 2.2)
            draw_circle(d, lx + 2.0, ly + 0.5, 4.3, SKIN, INK, 1.9)
            _draw_arm_2seg(d, rsx, rsy, rex, rey, rx, ry, 6.2, 5.4, 4.7, SHIRT, SHIRT_DARK, SHIRT_LIGHT, 2.2)
            bat_ang = -0.14 + arm_sw * 0.03
            _draw_bat(d, rx - 8.0, ry + 1.0, bat_ang, length=30.0)
            draw_circle(d, rx + 0.5, ry + 0.5, 4.5, SKIN, INK, 2.0)
            draw_ink_line(d, [(rx + 3.0, ry - 2.0), (rx + 4.4, ry + 1.5)], CREAM, 1.3)
            _draw_player_torso(d, cx, cy, twist)
            _draw_player_head(d, cx, cy, twist)

    elif mode == "pistol":
        is_aim = variant == "aim"
        is_fire = variant == "fire"
        shoulder_half = 21.8 if (is_aim or is_fire) else 24.0
        if is_fire:
            cx -= 5.0
        if is_aim or is_fire:
            twist = 0.0
            stride = 0.0
        _draw_boots_and_jeans(d, cx, cy, stride, twist)
        gun_x = cx + (28.0 if is_aim else (24.0 if is_fire else 24.5))
        gun_y = cy + (0.0 if (is_aim or is_fire) else 2.2)
        lsx, lsy = rot_pt(cx + 2.0, cy - shoulder_half + 1.5, cx, cy, twist)
        rsx, rsy = rot_pt(cx + 2.0, cy + shoulder_half - 1.5, cx, cy, twist)
        lex, ley = rot_pt(cx + 15.0, cy - shoulder_half * 0.72, cx, cy, twist * 0.5)
        rex, rey = rot_pt(cx + 15.0, cy + shoulder_half * 0.72, cx, cy, twist * 0.5)
        _draw_arm_2seg(d, lsx, lsy, lex, ley, gun_x - 1.0, gun_y - 3.2, 5.8, 5.0, 4.3, SHIRT, SHIRT_DARK, SHIRT_LIGHT, 2.2)
        _draw_arm_2seg(d, rsx, rsy, rex, rey, gun_x - 1.0, gun_y + 3.2, 5.8, 5.0, 4.3, SHIRT, SHIRT_DARK, SHIRT_LIGHT, 2.2)
        _draw_pistol(d, gun_x, gun_y, 0.0, firing=is_fire)
        draw_circle(d, gun_x + 1.0, gun_y - 2.8, 4.0, SKIN, INK, 1.9)
        draw_circle(d, gun_x + 1.0, gun_y + 2.8, 4.1, SKIN, INK, 1.9)
        draw_ink_line(d, [(gun_x + 4.0, gun_y - 1.5), (gun_x + 4.0, gun_y + 1.5)], CREAM, 1.2)
        _draw_player_torso(d, cx, cy, twist, shoulder_half=shoulder_half)
        _draw_player_head(d, cx, cy, twist)

    img = add_ambient_shadow(img, [(cx, cy + 1.5, 19.0, 26.0, twist)])
    return finish(img, CHAR_SIZE, CHAR_SIZE)


# ---------------------------------------------------------------------------
# WALKER_A — broad slumped shoulders, both arms reaching +X (96x96 -> 48x48)
# ---------------------------------------------------------------------------

def _draw_zombie_head(
    draw: ImageDraw.ImageDraw,
    hx: float,
    hy: float,
    twist: float,
    skin: Tuple[int, int, int, int],
    skin_light: Tuple[int, int, int, int],
    skin_dark: Tuple[int, int, int, int],
    hair_color: Tuple[int, int, int, int],
    rx: float = 12.2,
    ry: float = 10.6,
    hood: bool = False,
    hood_color: Tuple[int, int, int, int] = Z_HOODIE_B,
    hood_dark: Tuple[int, int, int, int] = Z_HOODIE_B_DARK,
) -> None:
    draw_ellipse(draw, hx, hy, rx, ry, skin, INK, 2.3, angle=twist)
    draw_ellipse(draw, hx + rx * 0.45, hy, rx * 0.36, ry * 0.62, skin_light, outline=(0, 0, 0, 0), width=0, angle=twist)
    # Shadowed aft skull
    draw_ellipse(draw, hx - rx * 0.42, hy, rx * 0.48, ry * 0.80, skin_dark, outline=(0, 0, 0, 0), width=0, angle=twist)

    if hood:
        # Half-torn hoodie hood draped over skull, skewed with ripped tear on one side
        hood_pts = [
            (hx - rx * 1.18, hy - ry * 0.45),
            (hx - rx * 0.62, hy - ry * 1.16),
            (hx + rx * 0.38, hy - ry * 1.12),
            (hx + rx * 0.72, hy - ry * 0.48),
            (hx + rx * 0.12, hy - ry * 0.12),
            (hx + rx * 0.56, hy + ry * 0.46),
            (hx + rx * 0.18, hy + ry * 1.08),
            (hx - rx * 0.75, hy + ry * 1.05),
            (hx - rx * 1.22, hy + ry * 0.38),
        ]
        rpts = [rot_pt(x, y, hx, hy, twist) for x, y in hood_pts]
        draw_ink_poly(draw, rpts, hood_color, INK, width=2.2, smooth=True, samples=6)
        # Hood crease
        draw_ink_line(
            draw,
            [rot_pt(hx - 8.5, hy - 3.5, hx, hy, twist), rot_pt(hx - 1.0, hy - 2.0, hx, hy, twist)],
            hood_dark,
            1.6,
        )
        # Torn ragged rim edge
        draw_ink_line(
            draw,
            [rot_pt(hx + 6.5, hy - 5.0, hx, hy, twist), rot_pt(hx + 1.5, hy - 1.2, hx, hy, twist), rot_pt(hx + 5.8, hy + 4.5, hx, hy, twist)],
            Z_SKIN_B_DARK,
            1.3,
        )
    else:
        # Thinning uneven patches of matte hair
        patch_a = [
            rot_pt(hx - rx * 0.95, hy - ry * 0.4, hx, hy, twist),
            rot_pt(hx - rx * 0.35, hy - ry * 0.95, hx, hy, twist),
            rot_pt(hx + rx * 0.35, hy - ry * 0.78, hx, hy, twist),
            rot_pt(hx + rx * 0.1, hy - ry * 0.1, hx, hy, twist),
            rot_pt(hx - rx * 0.45, hy + ry * 0.2, hx, hy, twist),
            rot_pt(hx - rx * 0.95, hy + ry * 0.4, hx, hy, twist),
        ]
        draw.polygon(sp(patch_a), fill=hair_color)
        patch_b = [
            rot_pt(hx - rx * 0.65, hy + ry * 0.3, hx, hy, twist),
            rot_pt(hx + rx * 0.25, hy + ry * 0.52, hx, hy, twist),
            rot_pt(hx - rx * 0.15, hy + ry * 0.94, hx, hy, twist),
        ]
        draw.polygon(sp(patch_b), fill=hair_color)
        # Subtle brow shadow crease
        draw_ink_line(
            draw,
            [rot_pt(hx + rx * 0.62, hy - 4.5, hx, hy, twist), rot_pt(hx + rx * 0.76, hy, hx, hy, twist), rot_pt(hx + rx * 0.62, hy + 4.5, hx, hy, twist)],
            skin_dark,
            1.3,
        )


def make_walker_a_frame(variant: str) -> Image.Image:
    """Primary threat: broad slumped shoulders, both arms reaching forward +X."""
    img, d = make_canvas(CHAR_SIZE, CHAR_SIZE)
    cx, cy = 38.0, 48.0

    if variant == "down":
        # Prone fallen corpse on ground (depth 1), muted/darkened, dried blood pool
        draw_blood_splatter(d, 48.0, 49.0, seed=101, drops=9, spread=26.0, color=BLOOD_DARK)
        # Legs splayed aft (-X)
        draw_capsule(d, 42, 42, 16, 36, 7.2, 5.2, Z_PANTS_A, INK, 2.2)
        draw_capsule(d, 42, 54, 15, 62, 7.2, 5.2, Z_PANTS_A, INK, 2.2)
        draw_ellipse(d, 13, 35, 5.0, 3.6, BOOT, INK, 1.8, angle=-0.3)
        draw_ellipse(d, 12, 63, 5.0, 3.6, BOOT, INK, 1.8, angle=0.35)
        # Splayed arms
        draw_capsule(d, 58, 36, 78, 22, 6.2, 4.4, Z_JACKET_A, INK, 2.1, shade=Z_JACKET_A_DARK)
        draw_circle(d, 80, 20, 4.0, Z_SKIN_A_DARK, INK, 1.8)
        draw_capsule(d, 56, 60, 74, 72, 6.2, 4.4, Z_JACKET_A, INK, 2.1, shade=Z_JACKET_A_DARK)
        draw_circle(d, 76, 74, 4.0, Z_SKIN_A_DARK, INK, 1.8)
        # Torso slumped
        pts = [(40, 31), (62, 32), (68, 48), (62, 64), (40, 65), (34, 48)]
        draw_ink_poly(d, pts, Z_JACKET_A, INK, width=2.4, smooth=True, samples=6)
        draw_ellipse(d, 46, 48, 9.0, 13.0, Z_JACKET_A_DARK, outline=(0, 0, 0, 0), width=0)
        draw_blood_splatter(d, 56, 46, seed=102, drops=4, spread=10.0, color=BLOOD)
        # Head canted sideways
        _draw_zombie_head(d, 72, 47, 0.55, Z_SKIN_A, Z_SKIN_A_LIGHT, Z_SKIN_A_DARK, rgba("#332b26"), rx=11.0, ry=9.8)
        return finish(apply_muted_pass(img, desat=0.22, darken=0.82), CHAR_SIZE, CHAR_SIZE)

    walk_idx = int(variant.split("_")[1]) if variant.startswith("walk_") else 0
    stride, arm_sw, twist, bob = _walk_params(walk_idx)
    if variant == "lunge":
        cx += 5.5
        twist = 0.08
        reach_l = 35.0
        reach_r = 37.0
        spread_y = 14.5
    elif variant == "hit":
        cx -= 5.0
        twist = -0.26
        reach_l = 16.0
        reach_r = 14.0
        spread_y = 26.0
    else:
        cx += bob
        reach_l = 29.0 + arm_sw * 1.15
        reach_r = 28.0 - arm_sw * 1.15
        spread_y = 17.5

    # Feet
    _draw_boots_and_jeans(d, cx, cy, stride, twist, wide=12.0)

    # Reaching arms (two-segment bent pose for natural undead shamble, both reaching +X)
    lsx, lsy = rot_pt(cx + 2.0, cy - 23.0, cx, cy, twist)
    rsx, rsy = rot_pt(cx + 2.0, cy + 23.0, cx, cy, twist)
    lex, ley = rot_pt(cx + reach_l * 0.50, cy - spread_y * 1.24, cx, cy, twist)
    rex, rey = rot_pt(cx + reach_r * 0.50, cy + spread_y * 1.24, cx, cy, twist)
    lx, ly = rot_pt(cx + reach_l, cy - spread_y * 0.90, cx, cy, twist)
    rx, ry = rot_pt(cx + reach_r, cy + spread_y * 0.90, cx, cy, twist)
    _draw_arm_2seg(d, lsx, lsy, lex, ley, lx, ly, 6.8, 5.5, 4.4, Z_JACKET_A, Z_JACKET_A_DARK, Z_JACKET_A_LIGHT, 2.2)
    _draw_arm_2seg(d, rsx, rsy, rex, rey, rx, ry, 6.8, 5.5, 4.4, Z_JACKET_A, Z_JACKET_A_DARK, Z_JACKET_A_LIGHT, 2.2)
    # Clawed sage-pallor hands reaching forward
    draw_ellipse(d, lx + 3.0, ly + 0.5, 5.0, 3.6, Z_SKIN_A, INK, 1.9, angle=twist)
    draw_ellipse(d, rx + 3.0, ry - 0.5, 5.0, 3.6, Z_SKIN_A, INK, 1.9, angle=twist)
    for fx, fy in ((lx + 6.2, ly), (rx + 6.2, ry)):
        draw_ink_line(d, [(fx - 1, fy - 2.0), (fx + 3.4, fy - 2.6)], Z_SKIN_A_LIGHT, 1.3)
        draw_ink_line(d, [(fx - 1, fy + 2.0), (fx + 3.2, fy + 2.4)], Z_SKIN_A_LIGHT, 1.3)
    # Bloodied right cuff
    draw_circle(d, rx - 3.5, ry, 3.4, BLOOD_DARK, outline=(0, 0, 0, 0), width=0)

    # Broad slumped shoulders (30 world px = 60 source px)
    torso_pts = [
        (cx - 12.0, cy - 22.0),
        (cx + 3.5, cy - 27.5),
        (cx + 15.5, cy - 19.0),
        (cx + 17.5, cy - 5.0),
        (cx + 17.0, cy + 5.5),
        (cx + 15.0, cy + 19.5),
        (cx + 3.0, cy + 27.5),
        (cx - 12.5, cy + 22.0),
        (cx - 17.5, cy + 10.0),
        (cx - 17.5, cy - 10.0),
    ]
    draw_ink_poly(d, [rot_pt(x, y, cx, cy, twist) for x, y in torso_pts], Z_JACKET_A, INK, width=2.6)
    back_pts = [
        (cx - 11.5, cy - 18.0),
        (cx - 1.0, cy - 21.0),
        (cx - 1.5, cy + 21.0),
        (cx - 11.5, cy + 18.0),
        (cx - 15.5, cy + 8.0),
        (cx - 15.5, cy - 8.0),
    ]
    d.polygon(sp([rot_pt(x, y, cx, cy, twist) for x, y in back_pts]), fill=Z_JACKET_A_DARK)
    # Jacket collar & dried crimson smear
    draw_ink_line(
        d,
        [rot_pt(cx + 6.0, cy - 11.0, cx, cy, twist), rot_pt(cx + 15.0, cy - 4.0, cx, cy, twist), rot_pt(cx + 15.0, cy + 4.0, cx, cy, twist), rot_pt(cx + 6.0, cy + 11.0, cx, cy, twist)],
        Z_JACKET_A_LIGHT,
        2.0,
    )
    draw_blood_splatter(d, cx + 10.0, cy + 3.5, seed=200 + walk_idx, drops=4, spread=7.5, color=BLOOD)
    # Canted head offset forward slightly when lunging
    hx, hy = rot_pt(cx + (6.5 if variant == "lunge" else 2.0), cy + 1.5, cx, cy, twist)
    _draw_zombie_head(d, hx, hy, twist + 0.16, Z_SKIN_A, Z_SKIN_A_LIGHT, Z_SKIN_A_DARK, rgba("#332b26"))

    if variant == "hit":
        draw_ink_line(d, [(cx + 18, cy - 11), (cx + 24, cy - 15)], CREAM, 2.0)
        draw_ink_line(d, [(cx + 20, cy - 2), (cx + 26, cy - 3)], AMBER_HOT, 1.8)
        draw_blood_splatter(d, cx + 16, cy + 5, seed=299, drops=4, spread=7.0, color=BLOOD)

    img = add_ambient_shadow(img, [(cx + 2, cy + 1.5, 22.0, 29.0, twist)])
    return finish(img, CHAR_SIZE, CHAR_SIZE)


# ---------------------------------------------------------------------------
# WALKER_B — narrower shoulders, torn hood, 1 dragging arm + 1 claw (96x96 -> 46x46)
# ---------------------------------------------------------------------------

def make_walker_b_frame(variant: str) -> Image.Image:
    """Visual sibling: narrower shoulders, half-torn hood, asymmetric arms."""
    img, d = make_canvas(CHAR_SIZE, CHAR_SIZE)
    cx, cy = 38.0, 48.0

    if variant == "down":
        draw_blood_splatter(d, 48.0, 48.0, seed=301, drops=8, spread=24.0, color=BLOOD_DARK)
        draw_capsule(d, 42, 43, 18, 40, 6.2, 4.6, Z_PANTS_B, INK, 2.1)
        draw_capsule(d, 42, 53, 19, 64, 6.2, 4.6, Z_PANTS_B, INK, 2.1)
        draw_ellipse(d, 15, 39, 4.6, 3.4, BOOT, INK, 1.7)
        draw_ellipse(d, 16, 65, 4.6, 3.4, BOOT, INK, 1.7, angle=0.4)
        draw_capsule(d, 54, 38, 69, 26, 5.4, 4.0, Z_HOODIE_B, INK, 2.0, shade=Z_HOODIE_B_DARK)
        draw_circle(d, 71, 25, 3.8, Z_SKIN_B_DARK, INK, 1.8)
        draw_capsule(d, 52, 59, 42, 74, 5.4, 4.0, Z_HOODIE_B, INK, 2.0, shade=Z_HOODIE_B_DARK)
        draw_circle(d, 40, 76, 3.8, BLOOD_DARK, INK, 1.8)
        pts = [(42, 34), (60, 35), (65, 48), (60, 61), (42, 62), (37, 48)]
        draw_ink_poly(d, pts, Z_HOODIE_B, INK, width=2.3, smooth=True, samples=6)
        draw_blood_splatter(d, 52, 50, seed=302, drops=3, spread=8.0, color=BLOOD)
        _draw_zombie_head(
            d, 69, 47, -0.42, Z_SKIN_B, Z_SKIN_B_LIGHT, Z_SKIN_B_DARK, rgba("#2c2a2a"),
            rx=10.6, ry=9.4, hood=True,
        )
        return finish(apply_muted_pass(img, desat=0.24, darken=0.82), CHAR_SIZE, CHAR_SIZE)

    walk_idx = int(variant.split("_")[1]) if variant.startswith("walk_") else 0
    stride, arm_sw, twist, bob = _walk_params(walk_idx)
    if variant == "lunge":
        cx += 5.0
        twist = -0.10
        claw_x, claw_y = 38.0, -11.0
        drag_x, drag_y = 14.0, 26.0
    elif variant == "hit":
        cx -= 5.0
        twist = 0.28
        claw_x, claw_y = 16.0, -25.0
        drag_x, drag_y = -6.0, 27.0
    else:
        cx += bob
        claw_x, claw_y = 33.0 + arm_sw * 1.1, -13.0
        drag_x, drag_y = 4.0 - arm_sw * 0.9, 25.0

    _draw_boots_and_jeans(d, cx, cy, stride * 0.95, twist, wide=10.5)

    # Asymmetric arms: LEFT arm reaches forward clawing +X (bent elbow), RIGHT arm hangs/drags behind
    lsx, lsy = rot_pt(cx + 2.0, cy - 20.0, cx, cy, twist)
    rsx, rsy = rot_pt(cx - 2.0, cy + 20.0, cx, cy, twist)
    lex, ley = rot_pt(cx + claw_x * 0.48, cy + claw_y * 1.48, cx, cy, twist)
    lx, ly = rot_pt(cx + claw_x, cy + claw_y, cx, cy, twist)
    rx, ry = rot_pt(cx + drag_x, cy + drag_y, cx, cy, twist)
    _draw_arm_2seg(d, lsx, lsy, lex, ley, lx, ly, 5.8, 4.9, 4.1, Z_HOODIE_B, Z_HOODIE_B_DARK, Z_HOODIE_B_LIGHT, 2.1)
    draw_capsule(d, rsx, rsy, rx, ry, 5.6, 4.1, Z_HOODIE_B, INK, 2.1, shade=Z_HOODIE_B_DARK)
    # Bloodied forearms/hands
    draw_ellipse(d, lx + 2.8, ly + 0.2, 4.8, 3.6, Z_SKIN_B, INK, 1.8, angle=twist)
    draw_ellipse(d, rx - 1.0, ry + 1.5, 4.5, 3.4, mix(Z_SKIN_B, BLOOD, 0.35), INK, 1.8, angle=twist + 0.6)
    draw_circle(d, lx - 3.0, ly, 3.0, BLOOD_DARK, outline=(0, 0, 0, 0), width=0)
    draw_ink_line(d, [(lx + 5.5, ly - 1.8), (lx + 9.0, ly - 2.4)], Z_SKIN_B_LIGHT, 1.3)
    draw_ink_line(d, [(lx + 5.5, ly + 1.8), (lx + 8.8, ly + 2.2)], Z_SKIN_B_LIGHT, 1.3)

    # Narrower hunched hoodie torso (26 world px = 52 source px)
    torso_pts = [
        (cx - 10.5, cy - 19.5),
        (cx + 4.5, cy - 24.0),
        (cx + 14.0, cy - 16.0),
        (cx + 15.0, cy - 3.0),
        (cx + 14.0, cy + 16.0),
        (cx + 2.5, cy + 23.0),
        (cx - 12.5, cy + 19.5),
        (cx - 15.5, cy + 7.5),
        (cx - 15.0, cy - 8.5),
    ]
    draw_ink_poly(d, [rot_pt(x, y, cx, cy, twist) for x, y in torso_pts], Z_HOODIE_B, INK, width=2.5)
    back_pts = [
        (cx - 10.0, cy - 16.0),
        (cx - 1.5, cy - 18.0),
        (cx - 2.5, cy + 18.0),
        (cx - 11.0, cy + 15.5),
        (cx - 14.0, cy + 6.0),
        (cx - 14.0, cy - 6.0),
    ]
    d.polygon(sp([rot_pt(x, y, cx, cy, twist) for x, y in back_pts]), fill=Z_HOODIE_B_DARK)
    # Torn hoodie rim & bloodied shoulder
    draw_ink_line(
        draw=d,
        pts=[rot_pt(cx + 3.0, cy - 20.0, cx, cy, twist), rot_pt(cx + 12.5, cy - 12.0, cx, cy, twist)],
        color=Z_HOODIE_B_LIGHT,
        width=1.8,
    )
    draw_blood_splatter(d, cx + 8.0, cy - 7.5, seed=400 + walk_idx, drops=4, spread=7.0, color=BLOOD)

    # Crooked neck & half-torn hood head
    hx, hy = rot_pt(cx + (6.0 if variant == "lunge" else 2.5), cy - 2.0, cx, cy, twist)
    _draw_zombie_head(
        d, hx, hy, twist - 0.22, Z_SKIN_B, Z_SKIN_B_LIGHT, Z_SKIN_B_DARK, rgba("#2c2a2a"),
        rx=11.4, ry=10.0, hood=True,
    )

    if variant == "hit":
        draw_ink_line(d, [(cx + 17, cy - 10), (cx + 23, cy - 14)], CREAM, 2.0)
        draw_blood_splatter(d, cx + 15, cy + 4, seed=499, drops=4, spread=6.5, color=BLOOD)

    img = add_ambient_shadow(img, [(cx + 1.5, cy + 1.5, 20.0, 25.0, twist)])
    return finish(img, CHAR_SIZE, CHAR_SIZE)


# ---------------------------------------------------------------------------
# WALKER_CRAWLER — prone 2:1 elongated silhouette (96x96 -> 52x52)
# ---------------------------------------------------------------------------

def make_crawler_frame(variant: str) -> Image.Image:
    """Sparse ambush crawler: elongated prone ~2:1 body along +X, grasping hands."""
    img, d = make_canvas(CHAR_SIZE, CHAR_SIZE)
    cx, cy = 48.0, 48.0

    if variant == "down":
        draw_blood_splatter(d, 44.0, 48.0, seed=501, drops=12, spread=28.0, color=BLOOD_DARK)
        # Collapsed trailing legs
        draw_capsule(d, 34, 43, 12, 38, 5.2, 3.6, Z_FLANNEL_C_DARK, INK, 2.0)
        draw_capsule(d, 32, 53, 15, 61, 5.0, 3.4, Z_FLANNEL_C_DARK, INK, 2.0)
        # Collapsed body flat with flannel seams & dark wet pool
        draw_ink_poly(d, [(28, 37), (58, 36), (62, 48), (58, 60), (28, 59), (24, 48)], Z_FLANNEL_C, INK, width=2.3)
        draw_ink_line(d, [(32, 48), (56, 48)], Z_FLANNEL_C_DARK, 1.6)
        draw_ink_line(d, [(42, 38), (42, 58)], Z_FLANNEL_C_DARK, 1.4)
        draw_blood_splatter(d, 44, 47, seed=503, drops=5, spread=9.5, color=BLOOD)
        draw_capsule(d, 54, 37, 74, 28, 4.5, 3.2, Z_SKIN_A_DARK, INK, 1.9)
        draw_capsule(d, 55, 59, 71, 67, 4.5, 3.2, Z_SKIN_A_DARK, INK, 1.9)
        _draw_zombie_head(d, 69, 48, 0.45, Z_SKIN_A, Z_SKIN_A_LIGHT, Z_SKIN_A_DARK, rgba("#332b26"), rx=9.6, ry=8.4)
        return finish(apply_muted_pass(img, desat=0.22, darken=0.80), CHAR_SIZE, CHAR_SIZE)

    if variant == "crawl_01":
        l_reach, r_reach, sway = 36.0, 19.0, -4.5
    elif variant == "crawl_02":
        l_reach, r_reach, sway = 26.0, 29.0, 0.0
    elif variant == "crawl_03":
        l_reach, r_reach, sway = 19.0, 36.0, 4.5
    elif variant == "bite":
        l_reach, r_reach, sway = 37.0, 37.0, 0.0
    else:  # idle
        l_reach, r_reach, sway = 28.0, 27.0, 0.0

    shift = 3.5 if variant == "bite" else 0.0
    # Dark blood drag trail behind torn legs (-X)
    draw_blood_splatter(d, 21.0, 48.0 + sway * 0.4, seed=510, drops=8, spread=15.0, color=BLOOD_DARK)
    draw_ink_line(d, [(10, 44), (32, 46 + sway * 0.3)], rgba("#681d1c", 160), 4.5)
    draw_ink_line(d, [(13, 52), (34, 51 + sway * 0.3)], rgba("#521516", 150), 3.6)

    # Torn trailing legs along -X
    draw_capsule(d, 38 + shift, 41 + sway * 0.4, 12 + shift * 0.4, 38 - sway * 0.5, 5.6, 3.6, Z_FLANNEL_C_DARK, INK, 2.0)
    draw_capsule(d, 36 + shift, 55 + sway * 0.4, 15 + shift * 0.4, 59 + sway * 0.5, 5.4, 3.5, Z_FLANNEL_C_DARK, INK, 2.0)
    # Ragged denim edge & exposed ankle
    draw_circle(d, 11 + shift * 0.4, 38 - sway * 0.5, 3.0, BLOOD_DARK, INK, 1.5)
    draw_circle(d, 14 + shift * 0.4, 59 + sway * 0.5, 3.0, Z_SKIN_A_DARK, INK, 1.5)

    # Splayed grasping arms forward along +X
    arm_spread = 17.0 if variant == "bite" else 20.5
    draw_capsule(d, 50 + shift, 36 + sway * 0.3, cx + l_reach + shift * 0.5, cy - arm_spread + sway * 0.4, 5.0, 3.6, Z_SKIN_A, INK, 2.0, shade=Z_SKIN_A_DARK, highlight=Z_SKIN_A_LIGHT)
    draw_capsule(d, 50 + shift, 60 + sway * 0.3, cx + r_reach + shift * 0.5, cy + arm_spread + sway * 0.4, 5.0, 3.6, Z_SKIN_A, INK, 2.0, shade=Z_SKIN_A_DARK, highlight=Z_SKIN_A_LIGHT)
    # Splayed claws
    for hx, hy in ((cx + l_reach + shift * 0.5, cy - arm_spread + sway * 0.4), (cx + r_reach + shift * 0.5, cy + arm_spread + sway * 0.4)):
        draw_circle(d, hx + 2.0, hy, 3.8, Z_SKIN_A, INK, 1.8)
        draw_ink_line(d, [(hx + 3.5, hy - 2.6), (hx + 7.2, hy - 3.6)], Z_SKIN_A_LIGHT, 1.2)
        draw_ink_line(d, [(hx + 3.8, hy), (hx + 7.8, hy)], Z_SKIN_A_LIGHT, 1.2)
        draw_ink_line(d, [(hx + 3.5, hy + 2.6), (hx + 7.2, hy + 3.6)], Z_SKIN_A_LIGHT, 1.2)

    # Elongated prone torso (shredded denim/flannel ~2:1 aspect with head & legs)
    torso_pts = [
        (28 + shift, 37 + sway * 0.3),
        (46 + shift, 33 + sway * 0.2),
        (60 + shift, 35 + sway * 0.2),
        (64 + shift, 48 + sway * 0.1),
        (60 + shift, 61 + sway * 0.2),
        (46 + shift, 63 + sway * 0.2),
        (28 + shift, 59 + sway * 0.3),
        (24 + shift, 48 + sway * 0.3),
    ]
    draw_ink_poly(d, torso_pts, Z_FLANNEL_C, INK, width=2.4, smooth=True, samples=6)
    # Flannel seam / shredded back stripes
    draw_ink_line(d, [(32 + shift, 48 + sway * 0.3), (58 + shift, 48 + sway * 0.15)], Z_FLANNEL_C_DARK, 1.8)
    draw_ink_line(d, [(40 + shift, 35 + sway * 0.2), (40 + shift, 61 + sway * 0.2)], Z_FLANNEL_C_DARK, 1.5)
    draw_ink_line(d, [(50 + shift, 34 + sway * 0.2), (50 + shift, 62 + sway * 0.2)], Z_FLANNEL_C_LIGHT, 1.4)
    draw_blood_splatter(d, 35 + shift, 49 + sway * 0.2, seed=520, drops=5, spread=9.0, color=BLOOD)

    # Head lunging forward
    _draw_zombie_head(
        d, 68 + shift * 1.4, 48 + sway * 0.15, sway * 0.04,
        Z_SKIN_A, Z_SKIN_A_LIGHT, Z_SKIN_A_DARK, rgba("#332b26"),
        rx=10.4, ry=8.8,
    )
    if variant == "bite":
        # Subtle snapping cream arc right ahead of jaws (graphic-novel strike mark)
        draw_ink_line(d, [(79 + shift, 41), (86 + shift, 44)], CREAM, 2.0)
        draw_ink_line(d, [(80 + shift, 48), (88 + shift, 48)], BLOOD, 2.0)
        draw_ink_line(d, [(79 + shift, 55), (86 + shift, 52)], CREAM, 2.0)

    img = add_ambient_shadow(img, [(46 + shift * 0.5, 49, 32.0, 16.0, 0.0)])
    return finish(img, CHAR_SIZE, CHAR_SIZE)


# ---------------------------------------------------------------------------
# BODIES (128x96 source -> 64x48 world px)
# ---------------------------------------------------------------------------

def make_body_neighbor(looted: bool) -> Image.Image:
    """Fallen Neighbor in H9 driveway beside minivan, plaid flannel + denim."""
    img, d = make_canvas(BODY_W, BODY_H)
    skin = COP_SKIN_LOOTED if looted else SKIN

    # Subtle dried blood near torso
    draw_blood_splatter(d, 56, 48, seed=601, drops=6, spread=16.0, color=BLOOD_DARK)

    # Sprawled denim legs extending left (-X)
    draw_capsule(d, 48, 42, 16, 32, 8.2, 6.0, NEIGH_DENIM, INK, 2.4, shade=NEIGH_DENIM_DARK)
    draw_capsule(d, 48, 56, 18, 68, 8.2, 6.0, NEIGH_DENIM, INK, 2.4, shade=NEIGH_DENIM_DARK)
    draw_ellipse(d, 13, 31, 6.0, 4.0, BOOT, INK, 2.0, angle=-0.35)
    draw_ellipse(d, 15, 70, 6.0, 4.0, BOOT, INK, 2.0, angle=0.45)

    # Left arm bent under/beside body, RIGHT arm splayed toward minivan (+X/+Y)
    draw_capsule(d, 64, 34, 82, 22, 6.5, 4.8, NEIGH_FLANNEL, INK, 2.2, shade=NEIGH_FLANNEL_DARK)
    draw_circle(d, 85, 20, 4.4, skin, INK, 1.9)
    draw_capsule(d, 68, 58, 92, 66, 6.5, 4.8, NEIGH_FLANNEL, INK, 2.2, shade=NEIGH_FLANNEL_DARK)
    draw_circle(d, 95, 67, 4.5, skin, INK, 1.9)

    # Plaid flannel torso
    torso_pts = [(46, 30), (74, 31), (82, 48), (74, 65), (46, 66), (40, 48)]
    draw_ink_poly(d, torso_pts, NEIGH_FLANNEL, INK, width=2.6, smooth=True, samples=6)
    # Plaid crosshatch lines (readable graphic-novel flannel pattern)
    for x in (50, 59, 68, 76):
        draw_ink_line(d, [(x, 33), (x, 63)], NEIGH_FLANNEL_DARK, 2.0)
    for y in (38, 48, 58):
        draw_ink_line(d, [(45, y), (77, y)], NEIGH_FLANNEL_LIGHT, 1.6)
    draw_blood_splatter(d, 60, 42, seed=602, drops=4, spread=9.0, color=BLOOD)

    # Head turned slightly toward outstretched hand
    draw_ellipse(d, 87, 46, 11.2, 10.2, skin, INK, 2.4, angle=0.25)
    hair_pts = [(77, 41), (83, 36), (92, 37), (89, 44), (91, 53), (82, 56), (76, 50)]
    draw_ink_poly(d, hair_pts, rgba("#3b302a"), INK, width=2.0)

    if not looted:
        # Small 3x4 canvas daypack resting cleanly beside left shoulder (bright cream straps + amber zipper)
        px, py = 64, 19
        draw_ellipse(d, px + 1.5, py + 2.0, 14.5, 11.5, SHADOW_CAST, outline=(0, 0, 0, 0), width=0)
        d.rounded_rectangle([S(px - 13), S(py - 10), S(px + 13), S(py + 10)], radius=S(4), fill=PACK_CANVAS, outline=INK, width=int(round(2.4 * SS)))
        draw_ink_line(d, [(px - 7, py - 9), (px - 7, py + 9)], CREAM, 2.2)
        draw_ink_line(d, [(px + 7, py - 9), (px + 7, py + 9)], CREAM, 2.2)
        d.rounded_rectangle([S(px - 9), S(py + 1), S(px + 9), S(py + 8)], radius=S(2), fill=PACK_CANVAS_DARK, outline=INK, width=int(round(1.6 * SS)))
        draw_ink_line(d, [(px - 7, py + 2.5), (px + 7, py + 2.5)], AMBER, 2.0)
        draw_circle(d, px, py + 5.0, 1.5, AMBER_HOT, INK, 0.9)

        # Switched-on flashlight beside splayed right hand (baked #ffb347 lens core)
        fx, fy = 102, 70
        draw_capsule(d, fx - 10, fy - 3, fx + 5, fy + 2, 3.6, 3.6, FLASH_BODY, INK, 2.0)
        draw_capsule(d, fx + 4, fy + 2, fx + 10, fy + 4, 5.2, 5.6, FLASH_HEAD, INK, 2.0)
        draw_ellipse(d, fx + 11.5, fy + 4.5, 3.2, 4.8, AMBER_HOT, AMBER, 1.5, angle=0.35)
        draw_circle(d, fx + 11.8, fy + 4.5, 2.0, CREAM, outline=(0, 0, 0, 0), width=0)

    img = add_ambient_shadow(img, [(56, 49, 38.0, 22.0, 0.05)])
    if looted:
        img = apply_muted_pass(img, desat=0.38, darken=0.78)
    return finish(img, BODY_W, BODY_H)


def make_body_cop(looted: bool) -> Image.Image:
    """Dead Cop beside south crash strip: navy uniform, utility belt, cap, badge, pistol."""
    img, d = make_canvas(BODY_W, BODY_H)
    skin = COP_SKIN_LOOTED if looted else COP_SKIN

    draw_blood_splatter(d, 56, 50, seed=701, drops=8, spread=18.0, color=BLOOD_DARK)

    # Dark navy trousers & duty boots extending left (-X)
    draw_capsule(d, 48, 42, 16, 36, 8.2, 6.0, COP_NAVY_DARK, INK, 2.4)
    draw_capsule(d, 48, 56, 17, 63, 8.2, 6.0, COP_NAVY_DARK, INK, 2.4)
    draw_ellipse(d, 13, 35, 6.2, 4.0, BOOT, INK, 2.0, angle=-0.15)
    draw_ellipse(d, 14, 64, 6.2, 4.0, BOOT, INK, 2.0, angle=0.22)

    # Outstretched right arm framing pistol (+X/+Y), left arm angled slightly up
    draw_capsule(d, 64, 34, 80, 21, 6.8, 4.9, COP_NAVY, INK, 2.2, shade=COP_NAVY_DARK)
    draw_circle(d, 82, 19, 4.4, skin, INK, 1.9)
    draw_capsule(d, 66, 60, 89, 68, 6.8, 4.9, COP_NAVY, INK, 2.2, shade=COP_NAVY_DARK)
    draw_circle(d, 92, 69, 4.5, skin, INK, 1.9)

    # Navy uniform torso
    torso_pts = [(46, 29), (75, 30), (83, 48), (75, 66), (46, 67), (40, 48)]
    draw_ink_poly(d, torso_pts, COP_NAVY, INK, width=2.6, smooth=True, samples=6)
    draw_ellipse(d, 50, 48, 9.5, 16.0, COP_NAVY_DARK, outline=(0, 0, 0, 0), width=0)
    # Shoulder epaulette rim highlights
    draw_ink_line(d, [(58, 32), (72, 33)], COP_NAVY_LIGHT, 2.6)
    draw_ink_line(d, [(58, 64), (72, 63)], COP_NAVY_LIGHT, 2.6)

    # Matte utility belt with pouches & buckle
    d.rounded_rectangle([S(46), S(30), S(54), S(66)], radius=S(2.0), fill=COP_BELT, outline=INK, width=int(round(1.8 * SS)))
    d.rounded_rectangle([S(47), S(44), S(53), S(52)], radius=S(1.0), fill=BRASS if not looted else rgba("#5e5642"), outline=INK, width=int(round(1.0 * SS)))
    # Empty holster shape when looted vs filled contour
    d.rounded_rectangle([S(44), S(60), S(56), S(67)], radius=S(2.0), fill=COP_BELT, outline=INK, width=int(round(1.6 * SS)))

    # Chest badge (brass glint when unlooted)
    badge_color = BRASS_LIGHT if not looted else rgba("#6a6149")
    badge_pts = [(69, 39), (74, 37), (76, 41), (73, 44), (69, 43)]
    draw_ink_poly(d, badge_pts, badge_color, INK, width=1.4, smooth=False)
    if not looted:
        draw_circle(d, 72.5, 40.5, 1.4, CREAM, outline=(0, 0, 0, 0), width=0)

    # Head & short dark hair
    draw_ellipse(d, 87, 47, 11.2, 10.0, skin, INK, 2.4, angle=-0.1)
    draw_ink_poly(d, [(76, 42), (83, 37), (91, 39), (87, 47), (90, 55), (81, 57), (76, 51)], rgba("#2c2522"), INK, width=2.0)

    # Knocked-off peaked officer cap resting near top-right corner
    cap_cx, cap_cy = 104, 24
    draw_ellipse(d, cap_cx, cap_cy, 11.5, 9.5, COP_NAVY, INK, 2.2, angle=0.55)
    draw_ellipse(d, cap_cx - 4.5, cap_cy + 5.5, 9.2, 4.8, COP_VISOR, INK, 2.0, angle=0.55)
    draw_circle(d, cap_cx - 1.5, cap_cy + 2.0, 2.2, BRASS if not looted else rgba("#6a6149"), INK, 1.0)

    if not looted:
        # Crisp 18px-scale gunmetal service pistol resting cleanly beside outstretched hand
        _draw_pistol(d, 98, 64, 0.20, firing=False)
        # Loose spare magazine & two brass rounds glinting beside asphalt edge
        mx, my = 103, 52
        d.rounded_rectangle([S(mx - 6), S(my - 3.2), S(mx + 6), S(my + 3.2)], radius=S(1.2), fill=GUN_DARK, outline=INK, width=int(round(1.6 * SS)))
        draw_ink_line(d, [(mx - 4, my - 1.2), (mx + 4, my - 1.2)], GUN_LIGHT, 1.3)
        for rx, ry in ((114, 55), (116, 62)):
            draw_capsule(d, rx - 3.2, ry, rx + 3.2, ry + 0.8, 1.8, 1.5, BRASS, INK, 1.2, highlight=BRASS_LIGHT)

    img = add_ambient_shadow(img, [(56, 49, 38.0, 23.0, -0.05)])
    if looted:
        img = apply_muted_pass(img, desat=0.38, darken=0.78)
    return finish(img, BODY_W, BODY_H)


# ---------------------------------------------------------------------------
# Manifest assembly & packing (matches src/levels/suburbsAtlas.js 1:1)
# ---------------------------------------------------------------------------

def build_all_frames() -> List[Tuple[str, int, int, str, Image.Image]]:
    frames: List[Tuple[str, int, int, str, Image.Image]] = []

    for v in ("idle", "walk_01", "walk_02", "walk_03", "walk_04"):
        frames.append((f"player_unarmed_{v}", CHAR_SIZE, CHAR_SIZE, "character", make_player_frame("unarmed", v)))
    for v in ("idle", "walk_01", "walk_02", "walk_03", "walk_04", "swing_01", "swing_02"):
        frames.append((f"player_bat_{v}", CHAR_SIZE, CHAR_SIZE, "character", make_player_frame("bat", v)))
    for v in ("idle", "walk_01", "walk_02", "walk_03", "walk_04", "aim", "fire"):
        frames.append((f"player_pistol_{v}", CHAR_SIZE, CHAR_SIZE, "character", make_player_frame("pistol", v)))
    frames.append(("player_hit", CHAR_SIZE, CHAR_SIZE, "character", make_player_frame("hit", "hit")))

    for v in ("idle", "walk_01", "walk_02", "walk_03", "walk_04", "lunge", "hit", "down"):
        frames.append((f"walker_a_{v}", CHAR_SIZE, CHAR_SIZE, "character", make_walker_a_frame(v)))
    for v in ("idle", "walk_01", "walk_02", "walk_03", "walk_04", "lunge", "hit", "down"):
        frames.append((f"walker_b_{v}", CHAR_SIZE, CHAR_SIZE, "character", make_walker_b_frame(v)))
    for v in ("idle", "crawl_01", "crawl_02", "crawl_03", "bite", "down"):
        frames.append((f"crawler_{v}", CHAR_SIZE, CHAR_SIZE, "character", make_crawler_frame(v)))

    frames.append(("body_neighbor_unlooted", BODY_W, BODY_H, "body", make_body_neighbor(False)))
    frames.append(("body_neighbor_looted", BODY_W, BODY_H, "body", make_body_neighbor(True)))
    frames.append(("body_cop_unlooted", BODY_W, BODY_H, "body", make_body_cop(False)))
    frames.append(("body_cop_looted", BODY_W, BODY_H, "body", make_body_cop(True)))

    return frames


def pack_sheet(frames: List[Tuple[str, int, int, str, Image.Image]]) -> Tuple[Image.Image, Dict]:
    x = ATLAS_GAP
    y = ATLAS_GAP
    row_h = 0
    placed = []
    for name, w, h, kind, img in frames:
        if x + w + ATLAS_GAP > ATLAS_WIDTH:
            x = ATLAS_GAP
            y += row_h + ATLAS_GAP
            row_h = 0
        placed.append((name, x, y, w, h, kind, img))
        x += w + ATLAS_GAP
        row_h = max(row_h, h)

    sheet_h = y + row_h + ATLAS_GAP
    sheet = Image.new("RGBA", (ATLAS_WIDTH, sheet_h), (0, 0, 0, 0))
    json_frames = {}
    for name, px, py, w, h, kind, img in placed:
        sheet.alpha_composite(img, dest=(px, py))
        json_frames[name] = {
            "frame": {"x": px, "y": py, "w": w, "h": h},
            "rotated": False,
            "trimmed": False,
            "spriteSourceSize": {"x": 0, "y": 0, "w": w, "h": h},
            "sourceSize": {"w": w, "h": h},
            "pivot": {"x": 0.5, "y": 0.5},
            "kind": kind,
        }

    manifest = {
        "frames": json_frames,
        "meta": {
            "app": "tools/art/gen_suburban_characters.py",
            "version": "1.0",
            "image": "suburbs_characters.png",
            "format": "RGBA8888",
            "size": {"w": ATLAS_WIDTH, "h": sheet_h},
            "scale": "1",
        },
    }
    return sheet, manifest


def load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
    ]
    for path in candidates:
        p = Path(path)
        if p.exists():
            return ImageFont.truetype(str(p), size)
    return ImageFont.load_default()


def build_contact_sheet(frames: List[Tuple[str, int, int, str, Image.Image]]) -> Image.Image:
    by_name = {n: img for n, _, _, _, img in frames}
    groups = [
        ("PLAYER — UNARMED (96→48 px)", [f"player_unarmed_{v}" for v in ("idle", "walk_01", "walk_02", "walk_03", "walk_04")]),
        ("PLAYER — BAT (96→48 px)", [f"player_bat_{v}" for v in ("idle", "walk_01", "walk_02", "walk_03", "walk_04", "swing_01", "swing_02")]),
        ("PLAYER — PISTOL + HIT (96→48 px)", [f"player_pistol_{v}" for v in ("idle", "walk_01", "walk_02", "walk_03", "walk_04", "aim", "fire")] + ["player_hit"]),
        ("WALKER A (96→48 px)", [f"walker_a_{v}" for v in ("idle", "walk_01", "walk_02", "walk_03", "walk_04", "lunge", "hit", "down")]),
        ("WALKER B — HOODED (96→46 px)", [f"walker_b_{v}" for v in ("idle", "walk_01", "walk_02", "walk_03", "walk_04", "lunge", "hit", "down")]),
        ("WALKER CRAWLER (96→52 px)", [f"crawler_{v}" for v in ("idle", "crawl_01", "crawl_02", "crawl_03", "bite", "down")]),
        ("BODIES — SET DRESSING (128×96 → 64×48 px)", ["body_neighbor_unlooted", "body_neighbor_looted", "body_cop_unlooted", "body_cop_looted"]),
    ]

    font_title = load_font(20)
    font_group = load_font(13)
    font_label = load_font(10)

    pad = 20
    tile_pad = 12
    header_h = 66
    group_hdr_h = 26
    label_h = 18

    measure_draw = ImageDraw.Draw(Image.new("RGBA", (1, 1)))
    def cell_width_for(name: str, im: Image.Image) -> int:
        bbox = measure_draw.textbbox((0, 0), name, font=font_label)
        text_w = bbox[2] - bbox[0]
        return max(im.width + 8, text_w + 8)

    max_row_w = 0
    total_h = header_h + pad
    for _, names in groups:
        row_w = pad * 2
        row_h = 0
        for n in names:
            im = by_name[n]
            row_w += cell_width_for(n, im) + tile_pad
            row_h = max(row_h, im.height + label_h + 12)
        max_row_w = max(max_row_w, row_w)
        total_h += group_hdr_h + row_h + 16

    # Add in-game scale strip at bottom
    scale_strip_h = 132
    total_h += scale_strip_h + pad
    sheet_w = max(max_row_w, 1280)

    canvas = Image.new("RGBA", (sheet_w, total_h), BG_SHEET)
    draw = ImageDraw.Draw(canvas, "RGBA")

    draw.text((pad, 14), "S13B — SUBURBAN DUSK CHARACTERS & BODIES CONTACT SHEET (46 FRAMES)", font=font_title, fill=CREAM)
    draw.text((pad, 40), "Direction: Graphic-Novel Americana · Facing +X · Pivot (0.5, 0.5) · #0c1018 Ink · 4× Supersampled Pillow/numpy", font=font_label, fill=AMBER)

    y = header_h
    for title, names in groups:
        draw.text((pad, y + 4), title, font=font_group, fill=AMBER)
        y += group_hdr_h
        x = pad
        row_max_h = 0
        for i, n in enumerate(names):
            im = by_name[n]
            tw = im.width + 8
            th = im.height + 8
            cw = cell_width_for(n, im)
            bg = BG_TILE if i % 2 == 0 else BG_TILE_ALT
            tx = x + (cw - tw) // 2
            draw.rounded_rectangle([tx, y, tx + tw, y + th], radius=4, fill=bg, outline=rgba("#2b364a"), width=1)
            canvas.alpha_composite(im, dest=(tx + 4, y + 4))
            bbox = measure_draw.textbbox((0, 0), n, font=font_label)
            lw = bbox[2] - bbox[0]
            draw.text((x + (cw - lw) // 2, y + th + 4), n, font=font_label, fill=CREAM_MID)
            x += cw + tile_pad
            row_max_h = max(row_max_h, th + label_h + 8)
        y += row_max_h + 12

    # In-game scale strip on actual Suburban Dusk asphalt & lawn swatches
    draw.text((pad, y + 4), "IN-GAME SCALE STRIP (1:1 WORLD PX — 48px PLAYER / 48-52px WALKERS / 64×48px BODIES)", font=font_group, fill=AMBER)
    y += 28
    swatch_w = (sheet_w - pad * 2 - 12) // 2
    swatch_h = 84
    draw.rounded_rectangle([pad, y, pad + swatch_w, y + swatch_h], radius=6, fill=SWATCH_ASPHALT, outline=rgba("#3b4458"), width=1)
    draw.rounded_rectangle([pad + swatch_w + 12, y, pad + swatch_w * 2 + 12, y + swatch_h], radius=6, fill=SWATCH_LAWN, outline=rgba("#3f5948"), width=1)
    draw.text((pad + 10, y + 6), "ASPHALT #232a38", font=font_label, fill=rgba("#a6b0c4"))
    draw.text((pad + swatch_w + 22, y + 6), "LAWN #2d4234", font=font_label, fill=rgba("#a8c4b0"))

    preview_items = [
        ("player_unarmed_idle", 48, 48, "unarmed"),
        ("player_bat_idle", 48, 48, "bat"),
        ("player_bat_swing_02", 48, 48, "swing"),
        ("player_pistol_fire", 48, 48, "fire"),
        ("walker_a_walk_01", 48, 48, "walk_a"),
        ("walker_b_lunge", 46, 46, "walk_b"),
        ("crawler_crawl_01", 52, 52, "crawler"),
        ("body_cop_unlooted", 64, 48, "cop"),
    ]
    for swatch_idx, bx0 in enumerate((pad + 10, pad + swatch_w + 22)):
        px = bx0
        items = preview_items if swatch_idx == 0 else [
            ("player_bat_idle", 48, 48, "bat"),
            ("player_pistol_aim", 48, 48, "aim"),
            ("walker_a_idle", 48, 48, "walk_a"),
            ("walker_b_walk_01", 46, 46, "walk_b"),
            ("crawler_bite", 52, 52, "crawler"),
            ("body_neighbor_unlooted", 64, 48, "neigh"),
            ("body_neighbor_looted", 64, 48, "looted"),
        ]
        for name, dw, dh, short in items:
            thumb = by_name[name].resize((dw, dh), Image.Resampling.LANCZOS)
            ty = y + 20 + (48 - dh) // 2
            canvas.alpha_composite(thumb, dest=(px, ty))
            draw.text((px + 2, y + swatch_h - 14), short, font=font_label, fill=CREAM_MID)
            px += dw + 10

    return canvas


def main() -> None:
    frames = build_all_frames()
    sheet, manifest = pack_sheet(frames)
    contact = build_contact_sheet(frames)

    SHEET_PNG.parent.mkdir(parents=True, exist_ok=True)
    CONTACT_PNG.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(SHEET_PNG, "PNG")
    SHEET_JSON.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    contact.save(CONTACT_PNG, "PNG")

    print(f"Wrote {len(frames)} frames:")
    print(f"  {SHEET_PNG.relative_to(REPO_ROOT)} ({sheet.width}x{sheet.height}, {SHEET_PNG.stat().st_size} bytes)")
    print(f"  {SHEET_JSON.relative_to(REPO_ROOT)} ({len(manifest['frames'])} entries)")
    print(f"  {CONTACT_PNG.relative_to(REPO_ROOT)} ({contact.width}x{contact.height}, {CONTACT_PNG.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
