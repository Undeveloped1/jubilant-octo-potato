/**
 * src/levels/suburbsAtlas.js
 *
 * ONE runtime-generated packed sprite atlas (`suburbs_atlas`) for every
 * interactive Suburbs interior prop: searchable containers (storage totes,
 * cardboard boxes, car trunk/cabin markers, bookshelf, med cabinet, toy chest,
 * bedroom safe, …) and one-way interior door panels (closed / locked / open).
 *
 * Layer 2 of docs/ARCHITECTURE_RENDER_AND_ENTITIES.md:
 *   - Built once at boot with Canvas2D → `scene.textures.addCanvas(...)`.
 *   - Frames are added with explicit rects so every container/door is a single
 *     `Phaser.Image` that swaps frames / tints on state change.
 *   - ZERO per-frame `Phaser.Graphics` redraws for containers or doors.
 *
 * The layout/frame tables and naming helpers are pure data (unit testable in
 * Node). Only `buildAtlasCanvas` / `registerSuburbsAtlas` touch a 2D canvas.
 */

import { CONTAINER_DEFS } from './roomArchetypes.js';
import { CHARACTER_FRAMES, BODY_FRAMES } from './suburbsSprites.js';

export const ATLAS_KEY = 'suburbs_atlas';
export const CHARACTER_SHEET_KEY = 'suburbs_characters_sheet';
export const CHARACTER_SHEET_PATH = 'assets/sprites/suburbs_characters.png';

/* ------------------------------------------------------------------------- *
 * Palette helpers + 2D primitives (kept tiny + stub-friendly for node tests)
 * ------------------------------------------------------------------------- */

function hexCss(color, fallback = '#5a4636') {
    if (typeof color === 'string') return color;
    if (typeof color !== 'number' || !Number.isFinite(color)) return fallback;
    return `#${((color >>> 0) & 0xffffff).toString(16).padStart(6, '0')}`;
}

function roundRectPath(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r || 0, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
}

function fillRR(ctx, x, y, w, h, r, fill, stroke, lineWidth = 2) {
    roundRectPath(ctx, x, y, w, h, r);
    if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
    }
    if (stroke) {
        ctx.lineWidth = lineWidth;
        ctx.strokeStyle = stroke;
        ctx.stroke();
    }
}

function strokeLine(ctx, x1, y1, x2, y2, color, width = 2) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
}

function fillCircle(ctx, cx, cy, r, fill, stroke, lineWidth = 2) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
    }
    if (stroke) {
        ctx.lineWidth = lineWidth;
        ctx.strokeStyle = stroke;
        ctx.stroke();
    }
}

/* ------------------------------------------------------------------------- *
 * Container sprite palette (first CONTAINER_DEFS entry for each sprite key)
 * ------------------------------------------------------------------------- */

const FALLBACK_STYLE = Object.freeze({ fill: 0x5a4636, stroke: 0x2e2418, accent: 0xe2a447 });

const STYLE_BY_SPRITE = {};
for (const def of Object.values(CONTAINER_DEFS)) {
    if (def && def.sprite && !STYLE_BY_SPRITE[def.sprite]) {
        STYLE_BY_SPRITE[def.sprite] = def.style || FALLBACK_STYLE;
    }
}

/** Unique container sprite keys in CONTAINER_DEFS declaration order. */
export const CONTAINER_SPRITES = Object.freeze(Object.keys(STYLE_BY_SPRITE));

/** Ground-pickup prop sprite keys (L01 tutorial gear breadcrumbs). */
export const PICKUP_SPRITES = Object.freeze([
    'pickup_daypack',
    'pickup_flashlight',
    'pickup_bat',
    'pickup_headset',
    'pickup_extinguisher',
]);

/* ------------------------------------------------------------------------- *
 * Frame definitions + deterministic shelf packing
 * ------------------------------------------------------------------------- */

const CHAR_CELL = 96;
const BODY_W = 128;
const BODY_H = 96;
const CONTAINER_CELL = 48;
const PICKUP_CELL = 48;
const DOOR_W = 64;
const DOOR_H = 16;
const ATLAS_WIDTH = 1024;
const ATLAS_GAP = 4;

function frameDefs() {
    const defs = [];
    // S13b character & body frames come first so they match suburbs_characters.png 1:1.
    for (const name of CHARACTER_FRAMES) {
        defs.push({ name, w: CHAR_CELL, h: CHAR_CELL, kind: 'character', sprite: name });
    }
    for (const name of BODY_FRAMES) {
        defs.push({ name, w: BODY_W, h: BODY_H, kind: 'body', sprite: name });
    }
    for (const sprite of CONTAINER_SPRITES) {
        defs.push({ name: sprite, w: CONTAINER_CELL, h: CONTAINER_CELL, kind: 'container', sprite, state: 'unsearched' });
    }
    for (const sprite of CONTAINER_SPRITES) {
        defs.push({ name: `${sprite}_open`, w: CONTAINER_CELL, h: CONTAINER_CELL, kind: 'container', sprite, state: 'opened' });
    }
    defs.push({ name: 'door_closed', w: DOOR_W, h: DOOR_H, kind: 'door', state: 'closed' });
    defs.push({ name: 'door_locked', w: DOOR_W, h: DOOR_H, kind: 'door', state: 'locked' });
    defs.push({ name: 'door_open', w: DOOR_W, h: DOOR_H, kind: 'door', state: 'open' });
    for (const sprite of PICKUP_SPRITES) {
        defs.push({ name: sprite, w: PICKUP_CELL, h: PICKUP_CELL, kind: 'pickup', sprite });
    }
    return defs;
}

function packFrames(defs) {
    let x = ATLAS_GAP;
    let y = ATLAS_GAP;
    let rowH = 0;
    const frames = [];
    for (const def of defs) {
        if (x + def.w + ATLAS_GAP > ATLAS_WIDTH) {
            x = ATLAS_GAP;
            y += rowH + ATLAS_GAP;
            rowH = 0;
        }
        frames.push({ ...def, x, y });
        x += def.w + ATLAS_GAP;
        rowH = Math.max(rowH, def.h);
    }
    return { width: ATLAS_WIDTH, height: y + rowH + ATLAS_GAP, frames };
}

export const ATLAS_LAYOUT = Object.freeze(packFrames(frameDefs()));
export const ATLAS_FRAMES = ATLAS_LAYOUT.frames;
export const ATLAS_FRAME_NAMES = Object.freeze(ATLAS_FRAMES.map((f) => f.name));

const FRAME_BY_NAME = new Map(ATLAS_FRAMES.map((f) => [f.name, f]));
const FRAME_NAME_SET = new Set(ATLAS_FRAME_NAMES);

export function getAtlasFrame(name) {
    return FRAME_BY_NAME.get(name) || null;
}

/* ------------------------------------------------------------------------- *
 * Container / door frame naming + state tint helpers
 * ------------------------------------------------------------------------- */

export function containerFrameName(container, stateOverride) {
    const rawSprite = container && typeof container === 'object' ? container.sprite : null;
    const sprite = rawSprite && STYLE_BY_SPRITE[rawSprite] ? rawSprite : 'boxes';
    const state = stateOverride || (container && container.state) || 'unsearched';
    const opened = state === 'searched' || state === 'empty' || (container && container.opened);
    const name = opened ? `${sprite}_open` : sprite;
    return FRAME_NAME_SET.has(name) ? name : 'boxes';
}

/**
 * Tint multiplier for a container sprite: unsearched = untouched, searched =
 * slightly muted, empty = dim grey. Applied with `image.setTint(...)`.
 */
export function containerTint(container) {
    if (!container) return 0xffffff;
    if (container.state === 'empty') return 0x6f7682;
    if (container.state === 'searched' || container.opened) return 0xc9c2b2;
    return 0xffffff;
}

export function doorFrameName(doorOrState) {
    const state = typeof doorOrState === 'string'
        ? doorOrState
        : (doorOrState && doorOrState.state) || 'closed';
    if (state === 'locked') return 'door_locked';
    if (state === 'open') return 'door_open';
    return 'door_closed';
}

export function pickupFrameName(pickupOrName) {
    const raw = typeof pickupOrName === 'string'
        ? pickupOrName
        : (pickupOrName && pickupOrName.atlasFrame) || '';
    return FRAME_NAME_SET.has(raw) ? raw : 'pickup_daypack';
}

/* ------------------------------------------------------------------------- *
 * Canvas2D drawing — containers
 * ------------------------------------------------------------------------- */

function drawGlyph(ctx, sprite, stroke, accent) {
    const dark = 'rgba(15, 20, 28, 0.85)';
    switch (sprite) {
        case 'totes':
            strokeLine(ctx, 12, 26, 36, 26, stroke, 2);
            strokeLine(ctx, 12, 33, 36, 33, stroke, 2);
            strokeLine(ctx, 17, 21, 31, 21, accent, 2);
            fillCircle(ctx, 24, 38, 1.8, accent);
            break;
        case 'boxes':
            fillRR(ctx, 22, 9, 4, 30, 1, accent, stroke, 1);
            strokeLine(ctx, 9, 20, 39, 20, stroke, 1.5);
            strokeLine(ctx, 9, 30, 39, 30, stroke, 1.5);
            break;
        case 'toolchest':
            strokeLine(ctx, 12, 22, 36, 22, stroke, 1.5);
            strokeLine(ctx, 12, 30, 36, 30, stroke, 1.5);
            fillRR(ctx, 18, 24, 12, 2.5, 1, accent, null, 0);
            fillRR(ctx, 18, 33, 12, 2.5, 1, accent, null, 0);
            break;
        case 'trunk':
            fillRR(ctx, 12, 21, 24, 14, 3, null, accent, 2);
            fillCircle(ctx, 24, 28, 3, accent, stroke, 1);
            strokeLine(ctx, 24, 30, 24, 34, stroke, 2);
            break;
        case 'carcabin':
            strokeLine(ctx, 11, 34, 19, 25, accent, 1.5);
            strokeLine(ctx, 19, 25, 25, 33, accent, 1.5);
            strokeLine(ctx, 25, 33, 32, 23, accent, 1.5);
            fillCircle(ctx, 24, 30, 6, null, stroke, 2);
            break;
        case 'bench':
            fillRR(ctx, 12, 20, 7, 7, 1, null, stroke, 1.5);
            fillRR(ctx, 21, 20, 7, 7, 1, null, stroke, 1.5);
            fillRR(ctx, 30, 20, 7, 7, 1, null, stroke, 1.5);
            fillRR(ctx, 12, 29, 25, 8, 2, accent, stroke, 1.5);
            break;
        case 'coatrack':
            strokeLine(ctx, 24, 18, 24, 36, stroke, 2);
            strokeLine(ctx, 14, 24, 34, 24, stroke, 2);
            fillCircle(ctx, 14, 27, 2.5, accent);
            fillCircle(ctx, 34, 27, 2.5, accent);
            break;
        case 'sink':
            fillRR(ctx, 12, 23, 24, 13, 5, null, stroke, 2);
            fillCircle(ctx, 24, 29.5, 2.2, accent);
            strokeLine(ctx, 24, 20, 24, 24, accent, 2.5);
            break;
        case 'fridge':
            strokeLine(ctx, 24, 12, 24, 36, stroke, 2);
            strokeLine(ctx, 18, 18, 18, 28, accent, 2.5);
            strokeLine(ctx, 30, 18, 30, 28, accent, 2.5);
            break;
        case 'cabinet':
            strokeLine(ctx, 24, 12, 24, 36, stroke, 2);
            fillCircle(ctx, 20, 26, 2, accent);
            fillCircle(ctx, 28, 26, 2, accent);
            break;
        case 'knifeblock':
            strokeLine(ctx, 17, 20, 21, 33, accent, 2);
            strokeLine(ctx, 24, 19, 24, 33, accent, 2);
            strokeLine(ctx, 31, 20, 27, 33, accent, 2);
            break;
        case 'bookshelf':
            for (const yy of [20, 28, 36]) {
                strokeLine(ctx, 11, yy, 37, yy, stroke, 2);
            }
            fillRR(ctx, 14, 14, 4, 6, 0.5, accent, null, 0);
            fillRR(ctx, 20, 15, 3, 5, 0.5, '#d9544f', null, 0);
            fillRR(ctx, 26, 22, 4, 6, 0.5, '#69c0c9', null, 0);
            fillRR(ctx, 32, 21, 3, 7, 0.5, accent, null, 0);
            break;
        case 'tvconsole':
            fillRR(ctx, 13, 17, 22, 13, 2, dark, accent, 1.5);
            strokeLine(ctx, 16, 32, 32, 32, stroke, 2);
            fillRR(ctx, 21, 31, 6, 4, 1, stroke, null, 0);
            break;
        case 'endtable':
            fillRR(ctx, 13, 18, 22, 18, 2, accent, stroke, 1.5);
            fillCircle(ctx, 24, 27, 2.2, stroke);
            strokeLine(ctx, 15, 37, 15, 40, stroke, 2);
            strokeLine(ctx, 33, 37, 33, 40, stroke, 2);
            break;
        case 'medcabinet':
            fillRR(ctx, 13, 15, 22, 22, 2, null, stroke, 1.5);
            fillRR(ctx, 22, 18, 4, 16, 1, accent, null, 0);
            fillRR(ctx, 16, 24, 16, 4, 1, accent, null, 0);
            break;
        case 'vanity':
            fillRR(ctx, 13, 16, 22, 10, 2, null, stroke, 1.5);
            fillRR(ctx, 15, 29, 18, 7, 3, accent, stroke, 1.5);
            fillCircle(ctx, 24, 19, 2, accent);
            break;
        case 'toychest':
            strokeLine(ctx, 11, 20, 37, 20, stroke, 2);
            fillRR(ctx, 22, 23, 4, 10, 1, stroke, null, 0);
            fillRR(ctx, 19, 26, 10, 4, 1, stroke, null, 0);
            fillCircle(ctx, 24, 35, 2, accent);
            break;
        case 'desk':
            fillRR(ctx, 11, 17, 26, 8, 2, accent, stroke, 1.5);
            strokeLine(ctx, 13, 28, 35, 28, stroke, 2);
            fillRR(ctx, 20, 29, 8, 3, 1, accent, null, 0);
            strokeLine(ctx, 15, 37, 15, 40, stroke, 2);
            strokeLine(ctx, 33, 37, 33, 40, stroke, 2);
            break;
        case 'wardrobe':
            strokeLine(ctx, 24, 11, 24, 37, stroke, 2);
            strokeLine(ctx, 18, 16, 18, 26, accent, 2);
            strokeLine(ctx, 30, 16, 30, 26, accent, 2);
            strokeLine(ctx, 14, 22, 34, 22, stroke, 1.5);
            break;
        case 'nightstand':
            strokeLine(ctx, 13, 27, 35, 27, stroke, 2);
            fillCircle(ctx, 24, 22, 2.4, accent, stroke, 1);
            fillCircle(ctx, 24, 33, 2, stroke);
            break;
        case 'dresser':
            strokeLine(ctx, 13, 20, 35, 20, stroke, 1.5);
            strokeLine(ctx, 13, 28, 35, 28, stroke, 1.5);
            fillCircle(ctx, 21, 16, 1.6, accent);
            fillCircle(ctx, 27, 24, 1.6, accent);
            fillCircle(ctx, 21, 32, 1.6, accent);
            break;
        case 'safe':
            fillRR(ctx, 14, 16, 20, 20, 2, null, stroke, 2);
            fillCircle(ctx, 24, 25, 5.5, null, accent, 2.5);
            strokeLine(ctx, 24, 25, 28, 21, accent, 2);
            fillCircle(ctx, 24, 25, 1.8, accent);
            break;
        case 'bins':
            fillRR(ctx, 13, 16, 22, 6, 1.5, null, stroke, 1.5);
            fillRR(ctx, 13, 24, 22, 6, 1.5, accent, stroke, 1.5);
            fillRR(ctx, 13, 32, 22, 6, 1.5, null, stroke, 1.5);
            break;
        case 'shelf':
            for (const yy of [18, 27, 36]) {
                strokeLine(ctx, 11, yy, 37, yy, stroke, 2);
            }
            fillRR(ctx, 14, 12, 8, 6, 1, accent, null, 0);
            fillRR(ctx, 26, 20, 8, 7, 1, accent, null, 0);
            fillRR(ctx, 15, 29, 9, 7, 1, accent, null, 0);
            break;
        case 'console':
            fillRR(ctx, 12, 20, 24, 10, 2, accent, stroke, 1.5);
            fillCircle(ctx, 24, 25, 3, stroke);
            strokeLine(ctx, 15, 30, 15, 39, stroke, 2);
            strokeLine(ctx, 33, 30, 33, 39, stroke, 2);
            break;
        case 'buffet':
            strokeLine(ctx, 24, 13, 24, 36, stroke, 2);
            strokeLine(ctx, 12, 21, 36, 21, stroke, 1.5);
            fillCircle(ctx, 20, 27, 1.8, accent);
            fillCircle(ctx, 28, 27, 1.8, accent);
            break;
        default:
            strokeLine(ctx, 14, 24, 34, 24, stroke, 2);
            fillCircle(ctx, 24, 29, 2.4, accent);
            break;
    }
}

function drawContainerFrame(ctx, frame) {
    const style = STYLE_BY_SPRITE[frame.sprite] || FALLBACK_STYLE;
    const fill = hexCss(style.fill, '#5a4636');
    const stroke = hexCss(style.stroke, '#2e2014');
    const accent = hexCss(style.accent, '#e2a447');
    const opened = frame.state === 'opened';

    ctx.save();
    ctx.translate(frame.x, frame.y);

    // soft ground drop shadow
    fillRR(ctx, 8, 9, 32, 31, 5, 'rgba(0,0,0,0.35)');

    // body
    fillRR(ctx, 7, 8, 34, 31, 5, fill, stroke, 2.5);

    if (opened) {
        // open lid / dark interior cut showing contents
        fillRR(ctx, 10, 10, 28, 10, 3, 'rgba(12, 16, 22, 0.88)', stroke, 1.5);
        fillCircle(ctx, 16, 15, 2, accent);
        fillCircle(ctx, 24, 14, 1.7, 'rgba(244, 233, 212, 0.8)');
        fillCircle(ctx, 32, 15, 2, accent);
        ctx.globalAlpha = 0.55;
        drawGlyph(ctx, frame.sprite, stroke, accent);
        ctx.globalAlpha = 1;
    } else {
        // closed lid seam + latch
        strokeLine(ctx, 10, 19, 38, 19, stroke, 1.6);
        fillRR(ctx, 21, 17, 6, 4, 1.5, accent, stroke, 1);
        drawGlyph(ctx, frame.sprite, stroke, accent);
    }

    // rim highlight
    strokeLine(ctx, 11, 10.5, 31, 10.5, 'rgba(255,255,255,0.12)', 1.5);

    ctx.restore();
}

/* ------------------------------------------------------------------------- *
 * Canvas2D drawing — door panels (64 x 16 horizontal slab)
 * ------------------------------------------------------------------------- */

function drawDoorFrame(ctx, frame) {
    ctx.save();
    ctx.translate(frame.x, frame.y);
    if (frame.state === 'locked') {
        fillRR(ctx, 1, 2, 62, 12, 3, '#4a3324', '#1e140c', 2);
        fillRR(ctx, 26, 4, 12, 8, 2, '#e2a447', '#2e2014', 1.2);
        fillCircle(ctx, 32, 8.5, 1.6, '#2e2014');
        fillCircle(ctx, 54, 8, 2.4, '#d94b4b', '#2e2014', 1);
    } else if (frame.state === 'open') {
        // swung-open doorway: faint threshold + edge leaf
        strokeLine(ctx, 2, 8, 62, 8, 'rgba(226, 164, 71, 0.45)', 2);
        fillRR(ctx, 1, 11, 15, 3.5, 1, 'rgba(106, 74, 50, 0.6)', 'rgba(46, 32, 20, 0.55)', 1);
        fillCircle(ctx, 58, 8, 2, 'rgba(226, 164, 71, 0.55)');
    } else {
        fillRR(ctx, 1, 2, 62, 12, 3, '#6a4a32', '#2e2014', 2);
        strokeLine(ctx, 22, 4, 22, 12, 'rgba(0,0,0,0.35)', 1);
        strokeLine(ctx, 42, 4, 42, 12, 'rgba(0,0,0,0.35)', 1);
        fillCircle(ctx, 53, 8, 2.4, '#e2a447', '#2e2014', 1);
    }
    ctx.restore();
}

/* ------------------------------------------------------------------------- *
 * Canvas2D drawing — ground pickup props (48 x 48, Suburban Dusk inked)
 * ------------------------------------------------------------------------- */

function drawPickupFrame(ctx, frame) {
    const ink = '#0c1018';
    const shadow = 'rgba(0, 0, 0, 0.38)';
    const cream = '#f0e4cc';
    const amber = '#e8a245';
    const amberHot = '#ffb347';

    ctx.save();
    ctx.translate(frame.x, frame.y);

    switch (frame.sprite) {
        case 'pickup_daypack': {
            fillRR(ctx, 11, 13, 28, 28, 7, shadow, null, 0);
            fillRR(ctx, 18, 6, 12, 8, 4, null, ink, 2.5);
            fillRR(ctx, 10, 11, 28, 27, 6, '#7a7456', ink, 2.5);
            strokeLine(ctx, 15, 13, 15, 36, cream, 2.4);
            strokeLine(ctx, 33, 13, 33, 36, cream, 2.4);
            fillRR(ctx, 15, 22, 18, 12, 3, '#645f46', ink, 1.8);
            strokeLine(ctx, 17, 25, 31, 25, amber, 2.2);
            fillCircle(ctx, 24, 29, 2, amber, ink, 1);
            break;
        }
        case 'pickup_flashlight': {
            fillRR(ctx, 8, 21, 34, 12, 5, shadow, null, 0);
            fillRR(ctx, 7, 19, 24, 10, 4, '#39415a', ink, 2.2);
            strokeLine(ctx, 13, 20, 13, 28, ink, 1.6);
            strokeLine(ctx, 18, 20, 18, 28, ink, 1.6);
            strokeLine(ctx, 23, 20, 23, 28, ink, 1.6);
            fillRR(ctx, 28, 15, 12, 18, 3, '#4c5670', ink, 2.2);
            fillRR(ctx, 36, 16, 5, 16, 2, amber, ink, 1.4);
            fillCircle(ctx, 39, 24, 4.2, amberHot, amber, 1.4);
            strokeLine(ctx, 10, 21.5, 26, 21.5, 'rgba(240, 228, 204, 0.35)', 1.5);
            break;
        }
        case 'pickup_bat': {
            // Stub-friendly angled ash bat (uses strokeLine/fillCircle, no ctx.rotate).
            strokeLine(ctx, 11, 37, 39, 13, shadow, 9);
            strokeLine(ctx, 9, 36, 19, 27, ink, 7.5);
            strokeLine(ctx, 9, 36, 19, 27, '#1a1f29', 4.5);
            fillCircle(ctx, 9, 36, 3.6, '#2c3545', ink, 1.8);
            strokeLine(ctx, 18, 28, 37, 11, ink, 11);
            strokeLine(ctx, 18, 28, 37, 11, '#c9a878', 7);
            strokeLine(ctx, 19, 25.5, 35, 11.5, cream, 1.8);
            fillCircle(ctx, 37, 11, 3.8, '#c9a878', ink, 1.6);
            break;
        }
        case 'pickup_headset': {
            fillCircle(ctx, 24, 27, 15, shadow, null, 0);
            ctx.beginPath();
            ctx.arc(24, 23, 13, Math.PI * 0.92, Math.PI * 2.08);
            ctx.lineWidth = 6;
            ctx.strokeStyle = ink;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(24, 23, 13, Math.PI * 0.92, Math.PI * 2.08);
            ctx.lineWidth = 3.2;
            ctx.strokeStyle = '#39415a';
            ctx.stroke();
            fillRR(ctx, 7, 21, 9, 14, 4, '#2c3545', ink, 2);
            fillRR(ctx, 32, 21, 9, 14, 4, '#2c3545', ink, 2);
            fillRR(ctx, 11, 23, 4, 10, 2, '#18202c', null, 0);
            fillRR(ctx, 33, 23, 4, 10, 2, '#18202c', null, 0);
            strokeLine(ctx, 12, 33, 24, 39, ink, 2.4);
            fillCircle(ctx, 25, 39, 2.2, amber, ink, 1);
            fillCircle(ctx, 37, 26, 1.8, amber, null, 0);
            break;
        }
        case 'pickup_extinguisher': {
            fillRR(ctx, 15, 13, 20, 30, 6, shadow, null, 0);
            fillRR(ctx, 19, 6, 10, 7, 2, '#c8d0dc', ink, 1.8);
            strokeLine(ctx, 24, 8, 35, 6, '#d0d5dd', 2.4);
            strokeLine(ctx, 24, 9, 36, 18, '#1a1f29', 2.4);
            fillRR(ctx, 33, 17, 5, 6, 1.5, '#1a1f29', ink, 1);
            fillRR(ctx, 14, 12, 20, 29, 7, '#b83a32', ink, 2.4);
            fillRR(ctx, 16, 21, 16, 9, 1.5, cream, ink, 1.2);
            strokeLine(ctx, 18, 25.5, 30, 25.5, '#b83a32', 1.6);
            fillCircle(ctx, 24, 10, 2.4, amber, ink, 1);
            strokeLine(ctx, 18, 15, 18, 37, 'rgba(255, 255, 255, 0.22)', 1.8);
            break;
        }
        default: {
            fillCircle(ctx, 24, 24, 12, amber, ink, 2);
            break;
        }
    }

    ctx.restore();
}

/* ------------------------------------------------------------------------- *
 * Canvas2D fallback drawing — characters & bodies (stub-safe for node tests)
 * Used only if the pre-rendered PNG sheet was not preloaded.
 * ------------------------------------------------------------------------- */

function drawCharacterFallbackFrame(ctx, frame) {
    const cx = frame.w / 2;
    const cy = frame.h / 2;
    const isWalkerA = frame.name.startsWith('walker_a_');
    const isWalkerB = frame.name.startsWith('walker_b_');
    const isCrawler = frame.name.startsWith('crawler_');
    const bodyFill = isWalkerA ? '#5c3b3a' : (isWalkerB ? '#344a4c' : (isCrawler ? '#3e4a59' : '#4d5b68'));
    const headFill = (isWalkerA || isWalkerB || isCrawler) ? '#7f8f7a' : '#c9a282';
    ctx.save();
    ctx.translate(frame.x, frame.y);
    fillRR(ctx, cx - 16, cy - 22, 32, 44, 12, bodyFill, '#0c1018', 2.5);
    fillCircle(ctx, cx + 2, cy, 11, headFill, '#0c1018', 2.2);
    strokeLine(ctx, cx + 10, cy, cx + 24, cy, '#f0e4cc', 2);
    ctx.restore();
}

function drawBodyFallbackFrame(ctx, frame) {
    const isCop = frame.name.startsWith('body_cop_');
    const fill = isCop ? '#1e2d44' : '#6e3d35';
    ctx.save();
    ctx.translate(frame.x, frame.y);
    fillRR(ctx, 22, 28, 68, 40, 12, fill, '#0c1018', 2.5);
    fillCircle(ctx, 88, 48, 10, '#c2ad96', '#0c1018', 2.2);
    strokeLine(ctx, 48, 30, 48, 66, '#0c1018', 2);
    ctx.restore();
}

/* ------------------------------------------------------------------------- *
 * Canvas generation + Phaser texture registration
 * ------------------------------------------------------------------------- */

/** Build the packed atlas offscreen Canvas (Canvas2D + optional pre-rendered sheet). */
export function buildAtlasCanvas(doc, characterSheetImg = null) {
    const d = doc || (typeof document !== 'undefined' ? document : null);
    if (!d || typeof d.createElement !== 'function') return null;
    const canvas = d.createElement('canvas');
    canvas.width = ATLAS_LAYOUT.width;
    canvas.height = ATLAS_LAYOUT.height;
    const ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return canvas;

    const hasSheet = !!(characterSheetImg && typeof ctx.drawImage === 'function');
    if (hasSheet) {
        ctx.drawImage(characterSheetImg, 0, 0);
    }

    for (const frame of ATLAS_FRAMES) {
        if (frame.kind === 'character') {
            if (!hasSheet) drawCharacterFallbackFrame(ctx, frame);
        } else if (frame.kind === 'body') {
            if (!hasSheet) drawBodyFallbackFrame(ctx, frame);
        } else if (frame.kind === 'door') {
            drawDoorFrame(ctx, frame);
        } else if (frame.kind === 'pickup') {
            drawPickupFrame(ctx, frame);
        } else {
            drawContainerFrame(ctx, frame);
        }
    }
    return canvas;
}

/**
 * Idempotently register the runtime atlas on a Phaser scene's TextureManager.
 * Composites the preloaded Pillow character sheet onto the single `suburbs_atlas`
 * texture when available, keeping Layer 2/3 on ONE batched WebGL texture.
 */
export function registerSuburbsAtlas(scene) {
    if (!scene || !scene.textures) return null;
    if (typeof scene.textures.exists === 'function' && scene.textures.exists(ATLAS_KEY)) {
        return typeof scene.textures.get === 'function' ? scene.textures.get(ATLAS_KEY) : null;
    }
    const gameCanvas = scene.sys && scene.sys.game && scene.sys.game.canvas;
    const doc = (gameCanvas && gameCanvas.ownerDocument) || (typeof document !== 'undefined' ? document : null);
    if (!doc) return null;

    let sheetImg = null;
    const sheetLoaded = typeof scene.textures.exists === 'function' && scene.textures.exists(CHARACTER_SHEET_KEY);
    if (sheetLoaded && typeof scene.textures.get === 'function') {
        const sheetTex = scene.textures.get(CHARACTER_SHEET_KEY);
        if (sheetTex && typeof sheetTex.getSourceImage === 'function') {
            sheetImg = sheetTex.getSourceImage();
        }
    }

    const canvas = buildAtlasCanvas(doc, sheetImg);
    if (!canvas || typeof scene.textures.addCanvas !== 'function') return null;
    const tex = scene.textures.addCanvas(ATLAS_KEY, canvas);
    if (tex && typeof tex.add === 'function') {
        for (const f of ATLAS_FRAMES) tex.add(f.name, 0, f.x, f.y, f.w, f.h);
    }
    // Free the temporary source texture so GPU VRAM holds only ONE suburbs_atlas.
    if (sheetLoaded && sheetImg && typeof scene.textures.remove === 'function') {
        try { scene.textures.remove(CHARACTER_SHEET_KEY); } catch (e) { /* ignore */ }
    }
    return tex;
}

export default {
    ATLAS_KEY,
    CHARACTER_SHEET_KEY,
    CHARACTER_SHEET_PATH,
    ATLAS_LAYOUT,
    ATLAS_FRAMES,
    ATLAS_FRAME_NAMES,
    CONTAINER_SPRITES,
    PICKUP_SPRITES,
    getAtlasFrame,
    containerFrameName,
    containerTint,
    doorFrameName,
    pickupFrameName,
    buildAtlasCanvas,
    registerSuburbsAtlas,
};
