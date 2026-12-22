import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HOUSES, OVERWORLD_PORTALS, START_SPAWN, SUBURBS_DIMENSIONS } from '../src/levels/suburbsCulDeSac.js';
import { getFloorPlan, validateFloorPlan } from '../src/levels/floorPlans.js';
import {
    SUBURBAN_DUSK_PALETTE,
    INTERIOR_SCALE,
    PLAYER_RADIUS,
    OVERWORLD_PORTAL_REACH,
    INTERIOR_PORTAL_REACH,
    WALL_THICKNESS_FT,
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
    exteriorExitPoint,
    findExteriorExitPoint,
    circleHitsRect,
    classifyOpening,
} from '../src/levels/suburbsGeometry.js';

const read = (p) => readFileSync(resolve(process.cwd(), p), 'utf8');

/* ------------------------------------------------------------------------- *
 * Flood-fill reachability on a sampled grid
 * ------------------------------------------------------------------------- */

function floodFloor(geom, startPx, step = 8) {
    const cols = Math.floor(geom.widthPx / step);
    const rows = Math.floor(geom.heightPx / step);
    const key = (c, r) => r * cols + c;
    const walkable = new Uint8Array(cols * rows);
    const toCell = (x, y) => [Math.floor(x / step), Math.floor(y / step)];

    const [sc, sr] = toCell(startPx.x, startPx.y);
    const seen = new Uint8Array(cols * rows);
    const queue = [];
    const tryPush = (c, r) => {
        if (c < 0 || r < 0 || c >= cols || r >= rows) return;
        const k = key(c, r);
        if (seen[k]) return;
        if (walkable[k] === 0 && !isFloorWalkable(geom, c * step + step / 2, r * step + step / 2, PLAYER_RADIUS)) {
            walkable[k] = 2;
            return;
        }
        walkable[k] = 1;
        seen[k] = 1;
        queue.push([c, r]);
    };
    tryPush(sc, sr);
    let head = 0;
    while (head < queue.length) {
        const [c, r] = queue[head++];
        tryPush(c + 1, r);
        tryPush(c - 1, r);
        tryPush(c, r + 1);
        tryPush(c, r - 1);
    }
    return { cols, rows, step, seen };
}

function roomReachable(geom, flood, room) {
    const { cols, rows, step, seen } = flood;
    for (const [x, y, w, h] of room.partsPx) {
        const c0 = Math.max(0, Math.floor(x / step));
        const c1 = Math.min(cols - 1, Math.floor((x + w) / step));
        const r0 = Math.max(0, Math.floor(y / step));
        const r1 = Math.min(rows - 1, Math.floor((y + h) / step));
        for (let r = r0; r <= r1; r++) {
            for (let c = c0; c <= c1; c++) {
                if (seen[r * cols + c]) return true;
            }
        }
    }
    return false;
}

/* ------------------------------------------------------------------------- *
 * Palette + constants
 * ------------------------------------------------------------------------- */

describe('Suburban Dusk palette lock', () => {
    it('locks the three required hex values', () => {
        expect(SUBURBAN_DUSK_PALETTE.indigo).toBe(0x141b29);
        expect(SUBURBAN_DUSK_PALETTE.amber).toBe(0xe8a245);
        expect(SUBURBAN_DUSK_PALETTE.lawn).toBe(0x2d4234);
        expect(INTERIOR_SCALE).toBeGreaterThan(10);
        expect(PLAYER_RADIUS).toBeLessThan(INTERIOR_SCALE * 2.5);
        expect(WALL_THICKNESS_FT).toBeGreaterThan(0);
    });
});

/* ------------------------------------------------------------------------- *
 * Interior geometry — all 9 houses, every floor
 * ------------------------------------------------------------------------- */

describe('Allen Edwin interior geometry (all 9 houses)', () => {
    const cases = [];
    for (const house of HOUSES) {
        const plan = getFloorPlan(house.template, house.mirrored);
        for (const floor of plan.floors) cases.push({ house, plan, floorNum: floor.floor });
    }

    it('covers all 9 houses and both floors of the 2-story colonial', () => {
        expect(HOUSES.length).toBe(9);
        expect(cases.length).toBe(14);
        expect(cases.filter((c) => c.floorNum === 2).length).toBe(5);
    });

    it.each(cases.map((c) => [`${c.house.id} f${c.floorNum}`, c]))('%s extracts walls and openings', (_label, { plan, floorNum }) => {
        const geom = buildFloorGeometry(plan, floorNum);
        expect(geom.wallRects.length).toBeGreaterThan(10);
        expect(geom.wallSegments.length).toBe(geom.wallRects.length);
        for (const r of geom.wallRects) {
            expect(r.width).toBeGreaterThan(0);
            expect(r.height).toBeGreaterThan(0);
            expect(Number.isFinite(r.x)).toBe(true);
            expect(Number.isFinite(r.y)).toBe(true);
        }
        // Every floor with doors/openings gets its door markers
        const floor = plan.floors.find((f) => f.floor === floorNum);
        expect(geom.openings.length).toBe((floor.doors || []).length + floor.portals.filter((p) => p.kind === 'exterior').length);
        expect(geom.portals.length).toBe((floor.portals || []).length);
    });

    it.each(cases.map((c) => [`${c.house.id} f${c.floorNum}`, c]))('%s every room is reachable from its floor entry', (_label, { plan, floorNum }) => {
        const geom = buildFloorGeometry(plan, floorNum);
        let start;
        if (floorNum === 1) {
            const front = geom.portals.find((p) => p.kind === 'exterior' && p.exit === 'front');
            expect(front).toBeTruthy();
            start = front.standPx;
        } else {
            const down = geom.portals.find((p) => p.kind === 'stairs');
            expect(down).toBeTruthy();
            start = down.standPx;
        }
        expect(isFloorWalkable(geom, start.x, start.y, PLAYER_RADIUS)).toBe(true);
        const flood = floodFloor(geom, start);
        for (const room of geom.rooms) {
            expect(roomReachable(geom, flood, room), `${plan.id} f${floorNum} room ${room.id} (${room.label}) unreachable`).toBe(true);
        }
    });

    it.each(cases.map((c) => [`${c.house.id} f${c.floorNum}`, c]))('%s every doorway is passable with player radius and walls still block', (_label, { plan, floorNum }) => {
        const geom = buildFloorGeometry(plan, floorNum);
        for (const o of geom.openings) {
            expect(isFloorWalkable(geom, o.cx, o.cy, PLAYER_RADIUS), `${plan.id} f${floorNum} opening ${o.id} blocked`).toBe(true);
            // Just past the jamb, the wall must block.
            const half = o.spanPx / 2;
            const off = half + 6;
            if (o.orient === 'h') {
                expect(isFloorWalkable(geom, o.cx + off, o.cy, PLAYER_RADIUS), `${plan.id} f${floorNum} jamb ${o.id}`).toBe(false);
            } else {
                expect(isFloorWalkable(geom, o.cx, o.cy + off, PLAYER_RADIUS), `${plan.id} f${floorNum} jamb ${o.id}`).toBe(false);
            }
        }
    });

    it.each(cases.map((c) => [`${c.house.id} f${c.floorNum}`, c]))('%s every portal stand point is walkable and findable', (_label, { plan, floorNum }) => {
        const geom = buildFloorGeometry(plan, floorNum);
        for (const p of geom.portals) {
            expect(isFloorWalkable(geom, p.standPx.x, p.standPx.y, PLAYER_RADIUS), `${plan.id} f${floorNum} portal ${p.id} stand`).toBe(true);
            const near = findNearbyFloorPortal(geom, p.standPx.x, p.standPx.y, INTERIOR_PORTAL_REACH);
            expect(near && near.id).toBe(p.id);
            expect(roomAtPixel(geom, p.standPx.x, p.standPx.y).id).toBe(p.from);
        }
    });

    it('2-story stair portals link floors at the matching landing and are walkable on both ends', () => {
        for (const house of HOUSES.filter((h) => h.floors === 2)) {
            const plan = getFloorPlan(house.template, house.mirrored);
            expect(validateFloorPlan(plan)).toEqual([]);
            const g1 = buildFloorGeometry(plan, 1);
            const g2 = buildFloorGeometry(plan, 2);
            const up = g1.portals.find((p) => p.kind === 'stairs' && p.direction === 'up');
            const down = g2.portals.find((p) => p.kind === 'stairs' && p.direction === 'down');
            expect(up && down).toBeTruthy();
            expect(up.target.floor).toBe(2);
            expect(up.target.portalId).toBe(down.id);
            expect(down.target.floor).toBe(1);
            expect(down.target.portalId).toBe(up.id);
            expect(up.targetPx).toBeTruthy();
            expect(down.targetPx).toBeTruthy();
            expect(isFloorWalkable(g2, up.targetPx.x, up.targetPx.y, PLAYER_RADIUS)).toBe(true);
            expect(isFloorWalkable(g1, down.targetPx.x, down.targetPx.y, PLAYER_RADIUS)).toBe(true);
            // Arrival on 2F is right beside the DOWN marker so the player can immediately go back.
            const back = findNearbyFloorPortal(g2, up.targetPx.x, up.targetPx.y, INTERIOR_PORTAL_REACH);
            expect(back && back.id).toBe(down.id);
        }
    });

    it('walls occlude movement: walking into a solid wall does not pass through', () => {
        const plan = getFloorPlan('integrity_1520', false);
        const geom = buildFloorGeometry(plan, 1);
        // Great Room's east edge x=16ft is a solid wall against the coat closet /
        // foyer (no doorway there). Walk straight east and confirm we stop.
        const great = geom.rooms.find((r) => r.id === 'great-room');
        const start = { x: 8 * geom.scale, y: 20 * geom.scale };
        expect(roomAtPixel(geom, start.x, start.y).id).toBe('great-room');
        expect(isFloorWalkable(geom, start.x, start.y)).toBe(true);
        let pos = { ...start };
        for (let i = 0; i < 80; i++) {
            pos = moveOnFloor(geom, pos.x, pos.y, 4, 0, PLAYER_RADIUS);
        }
        expect(roomAtPixel(geom, pos.x, pos.y).id).toBe('great-room');
        expect(pos.x).toBeLessThanOrEqual(16 * geom.scale - PLAYER_RADIUS + 0.01);
        expect(pos.x).toBeGreaterThan(great.px.x);
    });

    it('classifyOpening resolves horizontal and vertical door walls', () => {
        const plan = getFloorPlan('integrity_1250', false);
        const floor = plan.floors[0];
        const d = floor.doors.find((x) => x.id === 'd-primary-hall');
        const c = classifyOpening(floor, d);
        expect(c.orient).toBe('v');
        expect(c.line).toBe(15);
        expect(c.a).toBe(8.5);
        expect(c.b).toBe(11.5);
        const arch = floor.doors.find((x) => x.id === 'o-great-kitchen');
        const ca = classifyOpening(floor, arch);
        expect(ca.orient).toBe('h');
        expect(ca.line).toBe(12);
        expect(ca.a).toBe(24);
        expect(ca.b).toBe(32);
    });

    it('mirrored plans extract the same wall count as their source template', () => {
        for (const id of ['integrity_1250', 'integrity_1605', 'integrity_1520']) {
            const a = buildFloorGeometry(getFloorPlan(id, false), 1);
            const b = buildFloorGeometry(getFloorPlan(id, true), 1);
            expect(b.wallRects.length).toBe(a.wallRects.length);
            expect(b.rooms.length).toBe(a.rooms.length);
        }
    });
});

/* ------------------------------------------------------------------------- *
 * Overworld geometry
 * ------------------------------------------------------------------------- */

describe('Cul-de-sac overworld geometry', () => {
    const geom = buildOverworldGeometry();

    it('matches the 2400x2400 level and has collision + sight blockers', () => {
        expect(geom.width).toBe(SUBURBS_DIMENSIONS.width);
        expect(geom.height).toBe(SUBURBS_DIMENSIONS.height);
        expect(geom.rects.length).toBeGreaterThan(10);
        expect(geom.circles.length).toBeGreaterThan(3);
        expect(geom.sightRects.length).toBeGreaterThanOrEqual(geom.rects.length);
        // 3 parked vehicles add colliders
        expect(geom.circles.filter((c) => c.vehicle).length).toBe(3);
    });

    it('Start X spawn is walkable', () => {
        expect(isOverworldWalkable(geom, START_SPAWN.x, START_SPAWN.y, PLAYER_RADIUS)).toBe(true);
    });

    it('every house door has a walkable exterior exit point within reach of its portal', () => {
        for (const house of HOUSES) {
            for (const exit of ['front', 'garage', 'back']) {
                const pt = findExteriorExitPoint(geom, house, exit, PLAYER_RADIUS);
                expect(pt, `${house.id}.${exit}`).toBeTruthy();
                expect(
                    isOverworldWalkable(geom, pt.x, pt.y, PLAYER_RADIUS),
                    `${house.id}.${exit} exit point (${pt.x},${pt.y}) blocked`
                ).toBe(true);
                const portal = OVERWORLD_PORTALS.find((p) => p.house === house.id && p.exit === exit);
                const d = Math.hypot(pt.x - portal.x, pt.y - portal.y);
                expect(d, `${house.id}.${exit} reach`).toBeLessThanOrEqual(OVERWORLD_PORTAL_REACH);
                const near = findNearbyOverworldPortal(pt.x, pt.y, OVERWORLD_PORTAL_REACH);
                expect(near && `${near.house}.${near.exit}`).toBe(`${house.id}.${exit}`);
            }
        }
    });

    it('all 27 doorsteps are reachable on foot from Start X', () => {
        const step = 8;
        const cols = Math.floor(geom.width / step);
        const rows = Math.floor(geom.height / step);
        const seen = new Uint8Array(cols * rows);
        const key = (c, r) => r * cols + c;
        const queue = [];
        const push = (c, r) => {
            if (c < 0 || r < 0 || c >= cols || r >= rows) return;
            const k = key(c, r);
            if (seen[k]) return;
            if (!isOverworldWalkable(geom, c * step + step / 2, r * step + step / 2, PLAYER_RADIUS)) return;
            seen[k] = 1;
            queue.push([c, r]);
        };
        push(Math.floor(START_SPAWN.x / step), Math.floor(START_SPAWN.y / step));
        let head = 0;
        while (head < queue.length) {
            const [c, r] = queue[head++];
            push(c + 1, r);
            push(c - 1, r);
            push(c, r + 1);
            push(c, r - 1);
        }
        let reached = 0;
        for (const portal of OVERWORLD_PORTALS) {
            const house = HOUSES.find((h) => h.id === portal.house);
            const pt = findExteriorExitPoint(geom, house, portal.exit, PLAYER_RADIUS);
            const c = Math.floor(pt.x / step);
            const r = Math.floor(pt.y / step);
            let ok = false;
            for (let dr = -1; dr <= 1 && !ok; dr++) {
                for (let dc = -1; dc <= 1 && !ok; dc++) {
                    const cc = c + dc;
                    const rr = r + dr;
                    if (cc >= 0 && rr >= 0 && cc < cols && rr < rows && seen[key(cc, rr)]) ok = true;
                }
            }
            if (ok) reached++;
        }
        expect(reached).toBe(OVERWORLD_PORTALS.length);
        expect(OVERWORLD_PORTALS.length).toBe(27);
    });

    it('houses, forest and crash fuselage block movement and sight', () => {
        const h5 = HOUSES.find((h) => h.id === 'H5');
        const cx = h5.footprint.x + h5.footprint.w / 2;
        const cy = h5.footprint.y + h5.footprint.h / 2;
        expect(isOverworldWalkable(geom, cx, cy, PLAYER_RADIUS)).toBe(false);
        expect(circleHitsRect(cx, cy, 1, geom.rects.find((r) => r.id === 'H5-exterior'))).toBe(true);
        // Dense west forest band blocks
        expect(isOverworldWalkable(geom, 100, 1200, PLAYER_RADIUS)).toBe(false);
        // Crash fuselage blocks the exit circle
        expect(isOverworldWalkable(geom, 1200, 2255, PLAYER_RADIUS)).toBe(false);
        // Sight rects include houses + island hedges
        expect(geom.sightRects.some((r) => r.id === 'H5-exterior')).toBe(true);
        expect(geom.sightRects.some((r) => r.id === 'island-hedge-s')).toBe(true);
    });

    it('walking into a house wall does not pass through and slides along it', () => {
        const h1 = HOUSES.find((h) => h.id === 'H1');
        // Stand just east of H1 footprint, walk west into the wall.
        let pos = { x: h1.footprint.x + h1.footprint.w + 30, y: h1.footprint.y + 60 };
        expect(isOverworldWalkable(geom, pos.x, pos.y, PLAYER_RADIUS)).toBe(true);
        for (let i = 0; i < 100; i++) pos = moveOnOverworld(geom, pos.x, pos.y, -3, 0, PLAYER_RADIUS);
        expect(pos.x).toBeGreaterThanOrEqual(h1.footprint.x + h1.footprint.w + PLAYER_RADIUS - 0.01);
        // Slide diagonally along the east wall (north component still moves)
        const before = pos.y;
        for (let i = 0; i < 10; i++) pos = moveOnOverworld(geom, pos.x, pos.y, -3, -3, PLAYER_RADIUS);
        expect(pos.y).toBeLessThan(before);
    });

    it('roomAt reports the correct room in plan space', () => {
        const plan = getFloorPlan('integrity_1520', false);
        const floor = plan.floors[0];
        expect(roomAt(floor, 4, 3).id).toBe('nook');
        expect(roomAt(floor, 20, 10).id).toBe('stairs');
        expect(roomAt(floor, 45, 20).id).toBe('garage');
    });
});

/* ------------------------------------------------------------------------- *
 * Architecture-pass invariants (no enemies / no loot in new modules)
 * ------------------------------------------------------------------------- */

describe('Architecture pass invariants', () => {
    it('suburbsGeometry.js and suburbsScene.js contain no enemy or loot spawn code', () => {
        for (const file of ['src/levels/suburbsGeometry.js', 'src/levels/suburbsScene.js']) {
            let src;
            try {
                src = read(file);
            } catch (e) {
                // Scene file may not exist yet at the time geometry tests are authored.
                if (file.endsWith('suburbsScene.js')) continue;
                throw e;
            }
            expect(src).not.toMatch(/enemySpawns\s*:\s*\[[^\]]+\]/);
            expect(src).not.toMatch(/lootTables\s*:\s*\[[^\]]+\]/);
        }
    });
});
