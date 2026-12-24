/**
 * src/levels/suburbsGeometry.js
 *
 * PURE collision / wall-extraction / portal-interaction geometry for the
 * Level 01 Suburbs walkthrough (overworld + Allen Edwin house interiors).
 *
 * No Phaser dependency — everything here is plain math so the walkability of
 * every room, doorway, stairwell and cul-de-sac door can be unit tested in
 * Node and shared by SuburbsScene.
 *
 * Interior units: floor plans are authored in FEET; this module scales them
 * to pixels with INTERIOR_SCALE (px per ft) at geometry-build time.
 * Overworld units are already world pixels (2400 x 2400).
 */

import {
    OBSTACLES,
    OVERWORLD_PORTALS,
    VEHICLES,
    SUBURBS_DIMENSIONS,
} from './suburbsCulDeSac.js';
import { pointInRoom } from './floorPlans.js';

/* ------------------------------------------------------------------------- *
 * Locked Suburban Dusk palette + tuning constants
 * ------------------------------------------------------------------------- */

export const SUBURBAN_DUSK_PALETTE = Object.freeze({
    indigo: 0x141b29,        // twilight indigo (fog / sky / void)
    amber: 0xe8a245,         // warm sodium-vapor amber (lamps, doors, HUD)
    amberHot: 0xffb347,      // fire / lamp core
    fire: 0xff7a2a,          // jet-fuel flame
    lawn: 0x2d4234,          // faded suburban lawn
    lawnDark: 0x223427,      // shaded lawn / yard
    lawnLit: 0x36523d,       // center island grass
    forest: 0x0f1a15,        // dense forest floor
    forestCanopy: 0x1b3327,  // tree canopy
    forestCanopyLit: 0x264633,
    asphalt: 0x232a38,       // keyhole road
    asphaltLit: 0x2b3345,    // road center / curb detail
    curb: 0x46506a,          // concrete curb
    concrete: 0x2f3542,      // driveways / porches
    siding: 0x39415a,        // house siding
    roof: 0x1b2233,          // house roof
    interiorVoid: 0x0b0f17,  // outside the interior walls
});

export const INTERIOR_SCALE = 18;        // pixels per foot
export const PLAYER_RADIUS = 10;         // collision clearance radius (world pixels)
export const WALL_THICKNESS_FT = 0.4;    // interior wall half-thickness anchor (ft)
export const OVERWORLD_PORTAL_REACH = 78; // px from an exterior doorstep
export const INTERIOR_PORTAL_REACH = 56;  // px from an interior portal stand point
export const INTERIOR_DOOR_REACH = 46;    // px from either side of a one-way interior door
export const INTERIOR_CONTAINER_REACH = 54; // px from a container's walkable access point

const EPS = 1e-6;
const LINE_EPS = 0.02;

/* ------------------------------------------------------------------------- *
 * Small helpers
 * ------------------------------------------------------------------------- */

export function partsOf(room) {
    return room && room.parts && room.parts.length ? room.parts : [[room.x, room.y, room.w, room.h]];
}

/** Room under a plan-space point (feet), or null. */
export function roomAt(floor, fx, fy) {
    for (const room of floor.rooms) {
        if (pointInRoom(room, fx, fy, 0)) return room;
    }
    return null;
}

/** Room under a pixel-space point in an interior geometry, or null. */
export function roomAtPixel(geom, xPx, yPx) {
    return roomAt(geom.floor, xPx / geom.scale, yPx / geom.scale);
}

export function circleHitsRect(cx, cy, r, rect) {
    const nx = Math.max(rect.x, Math.min(cx, rect.x + rect.width));
    const ny = Math.max(rect.y, Math.min(cy, rect.y + rect.height));
    const dx = cx - nx;
    const dy = cy - ny;
    return dx * dx + dy * dy < r * r;
}

export function circleHitsRects(cx, cy, r, rects) {
    for (const rect of rects) {
        if (circleHitsRect(cx, cy, r, rect)) return true;
    }
    return false;
}

/* ------------------------------------------------------------------------- *
 * Opening classification (doors / archways / exterior doors)
 * ------------------------------------------------------------------------- */

/**
 * Decide whether a door marker at (x, y) in plan feet sits on a horizontal or
 * vertical wall, returning the opening span along that wall.
 *
 * Door `width` runs ALONG the wall (centered on x for horizontal walls,
 * centered on y for vertical walls).
 */
export function classifyOpening(floor, door) {
    const tryRoom = (roomId) => {
        const room = floor.rooms.find((r) => r.id === roomId);
        if (!room) return null;
        const half = (door.width || 2) / 2;
        const candidates = [];
        for (const [rx, ry, rw, rh] of partsOf(room)) {
            // Horizontal edge (wall runs along x at y = ry or ry+rh)
            if ((Math.abs(door.y - ry) <= LINE_EPS || Math.abs(door.y - (ry + rh)) <= LINE_EPS)) {
                if (door.x >= rx - LINE_EPS && door.x <= rx + rw + LINE_EPS) {
                    const a = door.x - half;
                    const b = door.x + half;
                    const fits = a >= rx - LINE_EPS && b <= rx + rw + LINE_EPS;
                    candidates.push({ orient: 'h', line: Math.round(door.y * 1000) / 1000, a, b, fits });
                }
            }
            // Vertical edge (wall runs along y at x = rx or rx+rw)
            if ((Math.abs(door.x - rx) <= LINE_EPS || Math.abs(door.x - (rx + rw)) <= LINE_EPS)) {
                if (door.y >= ry - LINE_EPS && door.y <= ry + rh + LINE_EPS) {
                    const a = door.y - half;
                    const b = door.y + half;
                    const fits = a >= ry - LINE_EPS && b <= ry + rh + LINE_EPS;
                    candidates.push({ orient: 'v', line: Math.round(door.x * 1000) / 1000, a, b, fits });
                }
            }
        }
        if (!candidates.length) return null;
        const best = candidates.find((c) => c.fits) || candidates[0];
        return { orient: best.orient, line: best.line, a: best.a, b: best.b };
    };

    return tryRoom(door.from) || (door.to ? tryRoom(door.to) : null);
}

/* ------------------------------------------------------------------------- *
 * Interior floor geometry
 * ------------------------------------------------------------------------- */

/**
 * Build collision + vision + rendering geometry for one floor of a plan.
 *
 * @param {object} plan    floor plan from floorPlans.js (already mirrored if needed)
 * @param {number} floorNumber  1 or 2
 * @param {number} [scale] px per foot
 */
export function buildFloorGeometry(plan, floorNumber, scale = INTERIOR_SCALE) {
    const floor = plan.floors.find((f) => f.floor === floorNumber);
    if (!floor) throw new Error(`buildFloorGeometry: plan ${plan.id} has no floor ${floorNumber}`);

    // ---- openings (doors + exterior portals cut gaps; stairs are floor marks)
    const openings = [];
    for (const d of floor.doors || []) {
        const c = classifyOpening(floor, d);
        if (!c) continue;
        openings.push({
            id: d.id,
            kind: d.kind || 'door',
            group: 'door',
            from: d.from,
            to: d.to,
            label: null,
            exit: null,
            orient: c.orient,
            line: c.line,
            a: c.a,
            b: c.b,
        });
    }
    const portals = [];
    for (const p of floor.portals || []) {
        const px = { x: p.x * scale, y: p.y * scale };
        const standPx = { x: p.stand.x * scale, y: p.stand.y * scale };
        const enrich = {
            ...p,
            px,
            standPx,
            targetPx:
                p.target && p.target.scope === 'interior'
                    ? { x: p.target.x * scale, y: p.target.y * scale }
                    : null,
        };
        portals.push(enrich);
        if (p.kind === 'exterior') {
            const c = classifyOpening(floor, { ...p, from: p.from, to: p.to });
            if (!c) continue;
            openings.push({
                id: p.id,
                kind: 'exterior',
                group: 'exterior',
                from: p.from,
                to: p.to || null,
                label: p.label || 'Exit',
                exit: p.exit || null,
                orient: c.orient,
                line: c.line,
                a: c.a,
                b: c.b,
            });
        }
    }

    // ---- wall extraction: sample both sides of every room boundary line
    const hLines = new Map();
    const vLines = new Map();
    const addEdge = (map, line, a, b) => {
        const key = Math.round(line * 1000) / 1000;
        if (!map.has(key)) map.set(key, { line, edges: [] });
        map.get(key).edges.push({ a, b });
    };
    for (const room of floor.rooms) {
        for (const [x, y, w, h] of partsOf(room)) {
            addEdge(hLines, y, x, x + w);
            addEdge(hLines, y + h, x, x + w);
            addEdge(vLines, x, y, y + h);
            addEdge(vLines, x + w, y, y + h);
        }
    }

    const wallSegmentsFt = [];
    const carve = (map, orient) => {
        const openList = openings.filter((o) => o.orient === orient);
        for (const { line, edges } of map.values()) {
            const breaks = new Set();
            for (const e of edges) {
                breaks.add(Math.round(e.a * 1000) / 1000);
                breaks.add(Math.round(e.b * 1000) / 1000);
            }
            for (const o of openList) {
                if (Math.abs(o.line - line) <= LINE_EPS) {
                    breaks.add(Math.round(o.a * 1000) / 1000);
                    breaks.add(Math.round(o.b * 1000) / 1000);
                }
            }
            const pts = [...breaks].sort((p, q) => p - q);
            for (let i = 0; i < pts.length - 1; i++) {
                const p = pts[i];
                const q = pts[i + 1];
                if (q - p < 1e-4) continue;
                const mid = (p + q) / 2;
                let roomA;
                let roomB;
                if (orient === 'h') {
                    roomA = roomAt(floor, mid, line - LINE_EPS);
                    roomB = roomAt(floor, mid, line + LINE_EPS);
                } else {
                    roomA = roomAt(floor, line - LINE_EPS, mid);
                    roomB = roomAt(floor, line + LINE_EPS, mid);
                }
                const idA = roomA ? roomA.id : null;
                const idB = roomB ? roomB.id : null;
                if (idA === idB) continue; // same room (L-part seam) or both outside
                if (!idA && !idB) continue;
                const open = openList.find(
                    (o) =>
                        Math.abs(o.line - line) <= LINE_EPS &&
                        mid >= o.a - 1e-4 &&
                        mid <= o.b + 1e-4
                );
                if (open) continue;
                wallSegmentsFt.push({ orient, line, a: p, b: q, roomA: idA, roomB: idB });
            }
        }
    };
    carve(hLines, 'h');
    carve(vLines, 'v');

    // ---- convert to pixels
    const widthPx = plan.width * scale;
    const heightPx = plan.height * scale;
    const wallSegments = wallSegmentsFt.map((s) => ({
        orient: s.orient,
        roomA: s.roomA,
        roomB: s.roomB,
        x1: (s.orient === 'h' ? s.a : s.line) * scale,
        y1: (s.orient === 'h' ? s.line : s.a) * scale,
        x2: (s.orient === 'h' ? s.b : s.line) * scale,
        y2: (s.orient === 'h' ? s.line : s.b) * scale,
    }));

    const halfT = (WALL_THICKNESS_FT * scale) / 2;
    const wallRects = wallSegments.map((seg) => {
        if (seg.orient === 'h') {
            const x = Math.min(seg.x1, seg.x2);
            const y = seg.y1 - halfT;
            const w = Math.abs(seg.x2 - seg.x1);
            const h = halfT * 2;
            return { x, y, width: w, height: h, w, h };
        }
        const x = seg.x1 - halfT;
        const y = Math.min(seg.y1, seg.y2);
        const w = halfT * 2;
        const h = Math.abs(seg.y2 - seg.y1);
        return { x, y, width: w, height: h, w, h };
    });

    const pxOpenings = openings.map((o) => {
        const along = { a: o.a * scale, b: o.b * scale, line: o.line * scale };
        return {
            ...o,
            px: along,
            cx: o.orient === 'h' ? ((o.a + o.b) / 2) * scale : o.line * scale,
            cy: o.orient === 'h' ? o.line * scale : ((o.a + o.b) / 2) * scale,
            spanPx: (o.b - o.a) * scale,
        };
    });

    const rooms = floor.rooms.map((room) => ({
        ...room,
        px: { x: room.x * scale, y: room.y * scale, w: room.w * scale, h: room.h * scale },
        partsPx: partsOf(room).map(([x, y, w, h]) => [x * scale, y * scale, w * scale, h * scale]),
    }));

    return {
        planId: plan.id,
        floorNumber,
        label: floor.label || `Floor ${floorNumber}`,
        scale,
        widthPx,
        heightPx,
        floor,
        rooms,
        portals,
        openings: pxOpenings,
        wallSegments,
        wallRects,
    };
}

/* ------------------------------------------------------------------------- *
 * Walkability + movement
 * ------------------------------------------------------------------------- */

export function isInsideFloorRooms(geom, xPx, yPx) {
    return !!roomAt(geom.floor, xPx / geom.scale, yPx / geom.scale);
}

/** True when a circle of radius `r` can stand at (xPx, yPx) on this floor. */
export function isFloorWalkable(geom, xPx, yPx, r = PLAYER_RADIUS) {
    if (xPx < 0 || yPx < 0 || xPx > geom.widthPx || yPx > geom.heightPx) return false;
    if (!isInsideFloorRooms(geom, xPx, yPx)) return false;
    return !circleHitsRects(xPx, yPx, r, geom.wallRects);
}

/** Move on a floor with axis-separated wall sliding. Returns new {x, y}. */
export function moveOnFloor(geom, x, y, dx, dy, r = PLAYER_RADIUS) {
    let nx = x;
    let ny = y;
    if (dx !== 0) {
        const cand = nx + dx;
        if (isFloorWalkable(geom, cand, ny, r)) nx = cand;
    }
    if (dy !== 0) {
        const cand = ny + dy;
        if (isFloorWalkable(geom, nx, cand, r)) ny = cand;
    }
    return { x: nx, y: ny };
}

/* ------------------------------------------------------------------------- *
 * Overworld colliders
 * ------------------------------------------------------------------------- */

/** Build movement colliders + vision-occlusion rects for the cul-de-sac. */
export function buildOverworldGeometry() {
    const rects = [];
    const circles = [];
    const sightRects = [];

    for (const o of OBSTACLES) {
        if (o.kind === 'rect') {
            const rect = {
                x: o.x,
                y: o.y,
                width: o.w,
                height: o.h,
                w: o.w,
                h: o.h,
                id: o.id,
            };
            if (o.blocksMovement !== false) rects.push(rect);
            if (o.blocksSight) sightRects.push(rect);
        } else if (o.kind === 'circle') {
            const c = { x: o.x, y: o.y, r: o.radius, id: o.id };
            if (o.blocksMovement !== false) circles.push(c);
            if (o.blocksSight) {
                const half = o.radius * 0.85;
                sightRects.push({
                    x: o.x - half,
                    y: o.y - half,
                    width: half * 2,
                    height: half * 2,
                    w: half * 2,
                    h: half * 2,
                    id: o.id,
                });
            }
        }
    }

    // Parked vehicles block movement + vision (curb cars + H9 minivan).
    for (const v of VEHICLES || []) {
        const r = v.kind === 'minivan' ? 40 : 30;
        circles.push({ x: v.x, y: v.y, r, id: v.id, vehicle: true });
        const half = r * 0.85;
        sightRects.push({
            x: v.x - half,
            y: v.y - half,
            width: half * 2,
            height: half * 2,
            w: half * 2,
            h: half * 2,
            id: v.id,
        });
    }

    return {
        width: SUBURBS_DIMENSIONS.width,
        height: SUBURBS_DIMENSIONS.height,
        rects,
        circles,
        sightRects,
    };
}

export function isOverworldWalkable(geom, x, y, r = PLAYER_RADIUS) {
    if (x < r || y < r || x > geom.width - r || y > geom.height - r) return false;
    if (circleHitsRects(x, y, r, geom.rects)) return false;
    for (const c of geom.circles) {
        const dx = x - c.x;
        const dy = y - c.y;
        const rr = r + c.r;
        if (dx * dx + dy * dy < rr * rr) return false;
    }
    return true;
}

/** Move on the cul-de-sac with axis-separated sliding. Returns new {x, y}. */
export function moveOnOverworld(geom, x, y, dx, dy, r = PLAYER_RADIUS) {
    let nx = x;
    let ny = y;
    if (dx !== 0) {
        const cand = nx + dx;
        if (isOverworldWalkable(geom, cand, ny, r)) nx = cand;
    }
    if (dy !== 0) {
        const cand = ny + dy;
        if (isOverworldWalkable(geom, nx, cand, r)) ny = cand;
    }
    return { x: nx, y: ny };
}

/* ------------------------------------------------------------------------- *
 * Portal interaction
 * ------------------------------------------------------------------------- */

/** Nearest overworld doorstep portal within reach, or null. */
export function findNearbyOverworldPortal(x, y, reach = OVERWORLD_PORTAL_REACH) {
    let best = null;
    let bestD = Infinity;
    for (const p of OVERWORLD_PORTALS) {
        const d = Math.hypot(x - p.x, y - p.y);
        if (d <= reach && d < bestD) {
            bestD = d;
            best = p;
        }
    }
    return best;
}

/** Nearest interior portal (door / stairwell) within reach of its stand point. */
export function findNearbyFloorPortal(geom, xPx, yPx, reach = INTERIOR_PORTAL_REACH) {
    let best = null;
    let bestD = Infinity;
    for (const p of geom.portals) {
        const d = Math.hypot(xPx - p.standPx.x, yPx - p.standPx.y);
        if (d <= reach && d < bestD) {
            bestD = d;
            best = p;
        }
    }
    return best;
}

/** Distance from (x, y) to the closest walkable side of an interior door. */
export function doorSideDistance(door, xPx, yPx) {
    if (!door) return Infinity;
    let best = Infinity;
    if (Array.isArray(door.sides)) {
        for (const s of door.sides) {
            if (!s) continue;
            const d = Math.hypot(xPx - s.x, yPx - s.y);
            if (d < best) best = d;
        }
    }
    if (!Number.isFinite(best)) best = Math.hypot(xPx - door.cx, yPx - door.cy);
    return best;
}

/**
 * Nearest closed/locked one-way interior door whose walkable side point is
 * within `reach` of (xPx, yPx). Returns `{ door, dist }` or null.
 */
export function findNearbyInteriorDoor(population, xPx, yPx, reach = INTERIOR_DOOR_REACH) {
    if (!population || !Array.isArray(population.doors)) return null;
    let best = null;
    let bestD = Infinity;
    for (const door of population.doors) {
        if (!door || !door.operable || door.state === 'open') continue;
        const dist = doorSideDistance(door, xPx, yPx);
        if (dist <= reach && dist < bestD) {
            bestD = dist;
            best = { door, dist };
        }
    }
    return best;
}

/**
 * Nearest searchable container (with loot left) whose access point is within
 * `reach` of (xPx, yPx). Returns `{ container, dist }` or null.
 */
export function findNearbyContainer(population, xPx, yPx, reach = INTERIOR_CONTAINER_REACH) {
    if (!population || !Array.isArray(population.containers)) return null;
    let best = null;
    let bestD = Infinity;
    for (const container of population.containers) {
        if (!container || container.state === 'empty') continue;
        if (!container.access) continue;
        const dist = Math.hypot(xPx - container.access.x, yPx - container.access.y);
        if (dist <= reach && dist < bestD) {
            bestD = dist;
            best = { container, dist };
        }
    }
    return best;
}

/**
 * Where the player lands on the overworld after stepping out of a house door:
 * just outside the footprint edge that hosts that door.
 */
export function exteriorExitPoint(house, exit, r = PLAYER_RADIUS) {
    const p = house.portals[exit];
    if (!p) return null;
    const f = house.footprint;
    const pad = r + 4;
    const onLeft = Math.abs(p.x - f.x) <= 1;
    const onRight = Math.abs(p.x - (f.x + f.w)) <= 1;
    const onTop = Math.abs(p.y - f.y) <= 1;
    const onBottom = Math.abs(p.y - (f.y + f.h)) <= 1;
    if (onLeft) return { x: f.x - pad, y: p.y };
    if (onRight) return { x: f.x + f.w + pad, y: p.y };
    if (onTop) return { x: p.x, y: f.y - pad };
    if (onBottom) return { x: p.x, y: f.y + f.h + pad };
    return { x: p.x, y: p.y };
}

/**
 * Walkable landing spot just outside a house door. Falls back to sliding along
 * the footprint edge when the direct spot is pinched against the forest border
 * (H3/H7 back doors sit close to the tree line).
 */
export function findExteriorExitPoint(geom, house, exit, r = PLAYER_RADIUS) {
    const base = exteriorExitPoint(house, exit, r);
    if (!base) return null;
    if (isOverworldWalkable(geom, base.x, base.y, r)) return base;
    const p = house.portals[exit];
    const f = house.footprint;
    const onLeft = Math.abs(p.x - f.x) <= 1;
    const onRight = Math.abs(p.x - (f.x + f.w)) <= 1;
    const horizontalEdge = onTop || onBottom;
    const candidates = [];
    for (const slide of [12, -12, 24, -24, 36, -36, 48, -48]) {
        for (const extra of [0, 6, 12]) {
            if (horizontalEdge) {
                candidates.push({ x: p.x + slide, y: base.y + (onTop ? -extra : extra) });
            } else {
                candidates.push({ x: base.x + (onLeft ? -extra : extra), y: p.y + slide });
            }
        }
    }
    for (const c of candidates) {
        if (isOverworldWalkable(geom, c.x, c.y, r)) return c;
    }
    return base;
}

export default {
    SUBURBAN_DUSK_PALETTE,
    INTERIOR_SCALE,
    PLAYER_RADIUS,
    buildFloorGeometry,
    buildOverworldGeometry,
    roomAt,
    roomAtPixel,
    isFloorWalkable,
    isOverworldWalkable,
    moveOnFloor,
    moveOnOverworld,
    findNearbyOverworldPortal,
    findNearbyFloorPortal,
    findNearbyInteriorDoor,
    findNearbyContainer,
    doorSideDistance,
    exteriorExitPoint,
    findExteriorExitPoint,
};
