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

export const ATLAS_KEY = 'suburbs_atlas';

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

/* ------------------------------------------------------------------------- *
 * Frame definitions + deterministic shelf packing
 * ------------------------------------------------------------------------- */

const CONTAINER_CELL = 48;
const DOOR_W = 64;
const DOOR_H = 16;
const ATLAS_WIDTH = 420;
const ATLAS_GAP = 4;

function frameDefs() {
    const defs = [];
    for (const sprite of CONTAINER_SPRITES) {
        defs.push({ name: sprite, w: CONTAINER_CELL, h: CONTAINER_CELL, kind: 'container', sprite, state: 'unsearched' });
    }
    for (const sprite of CONTAINER_SPRITES) {
        defs.push({ name: `${sprite}_open`, w: CONTAINER_CELL, h: CONTAINER_CELL, kind: 'container', sprite, state: 'opened' });
    }
    defs.push({ name: 'door_closed', w: DOOR_W, h: DOOR_H, kind: 'door', state: 'closed' });
    defs.push({ name: 'door_locked', w: DOOR_W, h: DOOR_H, kind: 'door', state: 'locked' });
    defs.push({ name: 'door_open', w: DOOR_W, h: DOOR_H, kind: 'door', state: 'open' });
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
 * Canvas generation + Phaser texture registration
 * ------------------------------------------------------------------------- */

/** Build the packed atlas offscreen Canvas (Canvas2D). */
export function buildAtlasCanvas(doc) {
    const d = doc || (typeof document !== 'undefined' ? document : null);
    if (!d || typeof d.createElement !== 'function') return null;
    const canvas = d.createElement('canvas');
    canvas.width = ATLAS_LAYOUT.width;
    canvas.height = ATLAS_LAYOUT.height;
    const ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return canvas;
    for (const frame of ATLAS_FRAMES) {
        if (frame.kind === 'door') drawDoorFrame(ctx, frame);
        else drawContainerFrame(ctx, frame);
    }
    return canvas;
}

/**
 * Idempotently register the runtime atlas on a Phaser scene's TextureManager.
 * Returns the registered texture (with all named frames added).
 */
export function registerSuburbsAtlas(scene) {
    if (!scene || !scene.textures) return null;
    if (typeof scene.textures.exists === 'function' && scene.textures.exists(ATLAS_KEY)) {
        return typeof scene.textures.get === 'function' ? scene.textures.get(ATLAS_KEY) : null;
    }
    const gameCanvas = scene.sys && scene.sys.game && scene.sys.game.canvas;
    const doc = (gameCanvas && gameCanvas.ownerDocument) || (typeof document !== 'undefined' ? document : null);
    if (!doc) return null;
    const canvas = buildAtlasCanvas(doc);
    if (!canvas || typeof scene.textures.addCanvas !== 'function') return null;
    const tex = scene.textures.addCanvas(ATLAS_KEY, canvas);
    if (tex && typeof tex.add === 'function') {
        for (const f of ATLAS_FRAMES) tex.add(f.name, 0, f.x, f.y, f.w, f.h);
    }
    return tex;
}

export default {
    ATLAS_KEY,
    ATLAS_LAYOUT,
    ATLAS_FRAMES,
    ATLAS_FRAME_NAMES,
    CONTAINER_SPRITES,
    getAtlasFrame,
    containerFrameName,
    containerTint,
    doorFrameName,
    buildAtlasCanvas,
    registerSuburbsAtlas,
};
