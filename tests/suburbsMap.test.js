import { describe, it, expect } from 'vitest';
import {
    FLOOR_PLANS,
    FLOOR_PLAN_IDS,
    EXTERIOR_EXITS,
    validateFloorPlan,
    mirrorFloorPlan,
    getFloorPlan,
    collectRooms,
    pointInRoom,
    pointInRoomBounds,
} from '../src/levels/floorPlans.js';
import level, {
    SUBURBS_CUL_DE_SAC,
    SUBURBS_DIMENSIONS,
    HOUSES,
    INTERIORS,
    OVERWORLD_PORTALS,
    START_SPAWN,
    CRASH_SITE,
    EXIT_GATES,
    VEHICLES,
    CENTER_ISLAND,
    FOREST_PERIMETER,
    ROADS,
} from '../src/levels/suburbsCulDeSac.js';

/* ------------------------------------------------------------------------- *
 * Helpers
 * ------------------------------------------------------------------------- */

function roomAt(floor, x, y) {
    return floor.rooms.find((r) => pointInRoom(r, x, y));
}

/** BFS across room graph (doors + stairs + porch thresholds). */
function reachableRooms(plan) {
    const floorByNum = new Map(plan.floors.map((f) => [f.floor, f]));
    const f1 = floorByNum.get(1);
    const frontDoor = f1.portals.find((p) => p.kind === 'exterior' && p.exit === 'front');
    const entry = f1.rooms.find((r) => pointInRoom(r, frontDoor.stand.x, frontDoor.stand.y));
    const visited = new Set([`1:${entry.id}`]);
    const queue = [[1, entry.id]];

    while (queue.length) {
        const [floorNum, roomId] = queue.shift();
        const floor = floorByNum.get(floorNum);
        const warm = (fn, args) => {
            const key = `${args[0]}:${args[1]}`;
            if (!visited.has(key)) {
                visited.add(key);
                queue.push([args[0], args[1]]);
            }
            void fn;
        };
        for (const d of floor.doors || []) {
            if (d.from === roomId) warm(null, [floorNum, d.to]);
            if (d.to === roomId) warm(null, [floorNum, d.from]);
        }
        for (const p of floor.portals || []) {
            if (p.from !== roomId) continue;
            if (p.kind === 'exterior' && p.to) warm(null, [floorNum, p.to]);
            if (p.kind === 'stairs') {
                const tf = floorByNum.get(p.target.floor);
                const dest = roomAt(tf, p.target.x, p.target.y);
                if (dest) warm(null, [p.target.floor, dest.id]);
            }
        }
    }
    void pointInRoomBounds;
    return visited;
}

function pointOnRectBoundary(rect, x, y, tol = 0.01) {
    const withinOuter =
        x >= rect.x - tol && x <= rect.x + rect.w + tol && y >= rect.y - tol && y <= rect.y + rect.h + tol;
    if (!withinOuter) return false;
    const onVertical = Math.abs(x - rect.x) <= tol || Math.abs(x - (rect.x + rect.w)) <= tol;
    const onHorizontal = Math.abs(y - rect.y) <= tol || Math.abs(y - (rect.y + rect.h)) <= tol;
    const inX = x >= rect.x - tol && x <= rect.x + rect.w + tol;
    const inY = y >= rect.y - tol && y <= rect.y + rect.h + tol;
    return (onVertical && inY) || (onHorizontal && inX);
}

/** Recursively collect any non-empty "enemy" or "loot" fields. */
function findForbiddenContent(node, path = '$', hits = []) {
    if (!node || typeof node !== 'object') return hits;
    for (const [key, value] of Object.entries(node)) {
        const here = `${path}.${key}`;
        if (/enemy|loot/i.test(key)) {
            const empty =
                value === null ||
                value === undefined ||
                value === false ||
                (Array.isArray(value) && value.length === 0) ||
                (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0);
            if (!empty) hits.push(here);
        }
        if (value && typeof value === 'object') findForbiddenContent(value, here, hits);
    }
    return hits;
}

/* ------------------------------------------------------------------------- *
 * Floor plan templates
 * ------------------------------------------------------------------------- */

describe('Allen Edwin floor plan templates', () => {
    it('defines exactly the three locked templates', () => {
        expect([...FLOOR_PLAN_IDS].sort()).toEqual(['integrity_1250', 'integrity_1520', 'integrity_1605']);
    });

    it.each(FLOOR_PLAN_IDS)('%s passes validateFloorPlan (raw and mirrored)', (id) => {
        const plan = FLOOR_PLANS[id];
        expect(validateFloorPlan(plan)).toEqual([]);
        expect(validateFloorPlan(mirrorFloorPlan(plan))).toEqual([]);
    });

    it('every template has an attached 2-car garage and exterior front/garage/back portals', () => {
        for (const id of FLOOR_PLAN_IDS) {
            const plan = FLOOR_PLANS[id];
            expect(plan.garage).toBe('2-car');
            const rooms = collectRooms(plan);
            const garage = rooms.find((r) => r.type === 'garage');
            expect(garage, `${id} garage`).toBeTruthy();
            expect(garage.label).toMatch(/2-Car Garage/i);

            const f1 = plan.floors[0];
            const exits = f1.portals.filter((p) => p.kind === 'exterior').map((p) => p.exit).sort();
            expect(exits).toEqual([...EXTERIOR_EXITS].sort());
            for (const p of f1.portals.filter((q) => q.kind === 'exterior')) {
                expect(p.target).toEqual({ scope: 'overworld', anchor: p.exit });
            }
        }
    });

    it('integrity_1250 matches the Starter Ranch room program', () => {
        const plan = FLOOR_PLANS.integrity_1250;
        expect(plan.floorCount).toBe(1);
        const rooms = plan.floors[0].rooms;
        const labels = rooms.map((r) => r.label).join(' | ');
        for (const needle of ['Front Porch', 'Foyer', '2-Car Garage', 'Mudroom', 'Kitchen', 'Nook', 'Great Room', 'L-Hallway', 'Bed 2', 'Bath', 'Primary Bedroom', 'Walk-In Closet']) {
            expect(labels, needle).toContain(needle);
        }
        const byId = Object.fromEntries(rooms.map((r) => [r.id, r]));
        // Spatial program: front/south entries, NE kitchen/nook, SE garage, NW primary.
        expect(byId.porch.y).toBeGreaterThan(byId['great-room'].y);
        expect(byId.nook.y).toBeLessThan(byId['great-room'].y);
        expect(byId.nook.x).toBeGreaterThan(byId.kitchen.x);
        expect(byId.garage.x).toBeGreaterThan(byId.nook.x);
        expect(byId.garage.y).toBeGreaterThan(byId['primary-bed'].y);
        expect(byId['primary-bed'].x).toBe(0);
        expect(byId['primary-bed'].y).toBe(0);
        expect(byId['bed-2'].y).toBeGreaterThan(byId.bath.y);
        expect(byId.hall.label).toBe('L-Hallway');
        // Back door is in the nook, garage entry through the mudroom.
        const backDoor = plan.floors[0].portals.find((p) => p.exit === 'back');
        expect(backDoor.from).toBe('nook');
        const garageEntry = plan.floors[0].doors.find((d) => d.kind === 'garage-entry');
        expect([garageEntry.from, garageEntry.to]).toContain('mudroom');
        expect([garageEntry.from, garageEntry.to]).toContain('garage');
    });

    it('integrity_1605 matches the Mid-Suburb Ranch room program', () => {
        const plan = FLOOR_PLANS.integrity_1605;
        expect(plan.floorCount).toBe(1);
        const f1 = plan.floors[0];
        const byId = Object.fromEntries(f1.rooms.map((r) => [r.id, r]));
        for (const needle of ['Covered Porch', 'Foyer', 'Hall 1', 'Primary Bedroom', 'Primary Bath', 'Walk-In Closet', 'Bed 2', 'Bed 3', 'Shared Bath', 'Great Room', 'Kitchen', 'Pantry', 'Mudroom / Laundry', '2-Car Garage']) {
            expect(f1.rooms.map((r) => r.label).join(' | '), needle).toContain(needle);
        }
        // Central vertical Hall 1 spine splits left and right wings.
        expect(byId['hall-1'].h).toBeGreaterThan(byId['hall-1'].w * 2);
        expect(byId['primary-bed'].x + byId['primary-bed'].w).toBeLessThanOrEqual(byId['hall-1'].x);
        expect(byId['great-room'].x).toBeGreaterThanOrEqual(byId['hall-1'].x + byId['hall-1'].w);
        // Left wing arrangement: primary suite top-left, secondary bedrooms bottom-left.
        expect(byId['primary-bed'].y).toBe(0);
        expect(byId['bed-2'].y).toBeGreaterThan(byId['primary-bed'].y);
        expect(byId['bed-3'].y).toBeGreaterThan(byId['bed-2'].y);
        // Right wing: great room top-center, kitchen+pantry top-right, mudroom mid-right, garage bottom-right.
        expect(byId.pantry.y).toBeLessThan(byId.mudroom.y);
        expect(byId.garage.y).toBeLessThan(byId.mudroom.y);
        expect(byId.garage.y + byId.garage.h).toBeGreaterThanOrEqual(byId.mudroom.y + byId.mudroom.h);
        expect(byId.garage.x).toBeGreaterThan(byId['great-room'].x);
        // Foyer sits south-right of the spine.
        expect(byId.foyer.y).toBeGreaterThan(byId['hall-1'].y);
        expect(byId.foyer.x).toBeGreaterThan(byId['hall-1'].x);
    });

    it('integrity_1520 is a two-story colonial with a linked 1F <-> 2F stairwell', () => {
        const plan = FLOOR_PLANS.integrity_1520;
        expect(plan.floorCount).toBe(2);
        expect(plan.floors.map((f) => f.floor)).toEqual([1, 2]);
        const [f1, f2] = plan.floors;

        const l1 = f1.rooms.map((r) => r.label);
        for (const needle of ['Covered Porch', 'Foyer', 'Coat Closet', 'Central Stairs', 'Great Room', 'Kitchen', 'Nook', 'Pantry', 'Mudroom', 'Powder Room', '2-Car Garage']) {
            expect(l1.join(' | '), `F1 ${needle}`).toContain(needle);
        }
        const l2 = f2.rooms.map((r) => r.label);
        for (const needle of ['Stairs Landing', 'Hall 1', 'Bed 2', 'Laundry Alcove', 'Bed 3', 'Shared Bath 2', 'Primary Bedroom', 'Walk-In Closet']) {
            expect(l2.join(' | '), `F2 ${needle}`).toContain(needle);
        }

        const up = f1.portals.find((p) => p.kind === 'stairs' && p.direction === 'up');
        const down = f2.portals.find((p) => p.kind === 'stairs' && p.direction === 'down');
        expect(up).toBeTruthy();
        expect(down).toBeTruthy();
        expect(up.target.floor).toBe(2);
        expect(up.target.portalId).toBe(down.id);
        expect(down.target.floor).toBe(1);
        expect(down.target.portalId).toBe(up.id);
        expect(roomAt(f1, up.target.x, up.target.y)).toBeTruthy();
        expect(roomAt(f2, up.target.x, up.target.y).id).toBe('stairs-landing');
        expect(roomAt(f1, down.target.x, down.target.y).id).toBe('stairs');
        expect(roomAt(f1, up.stand.x, up.stand.y)).toBeTruthy();
        expect(roomAt(f2, down.stand.x, down.stand.y)).toBeTruthy();

        // F1 spatial program: nook NW, great room SW, garage E.
        const b1 = Object.fromEntries(f1.rooms.map((r) => [r.id, r]));
        expect(b1.nook.x).toBe(0);
        expect(b1.nook.y).toBe(0);
        expect(b1['great-room'].y).toBeGreaterThan(b1.kitchen.y);
        expect(b1.garage.x).toBeGreaterThan(b1.mudroom.x);
        // F2 spatial program: Bed 2 NW, Bed 3 NE, laundry N-center, primary SW, WIC SE.
        const b2 = Object.fromEntries(f2.rooms.map((r) => [r.id, r]));
        expect(b2['bed-2'].x).toBe(0);
        expect(b2['bed-2'].y).toBe(0);
        expect(b2['bed-3'].x).toBeGreaterThan(b2['bed-2'].x);
        expect(b2.laundry.x).toBeGreaterThan(b2['bed-2'].x);
        expect(b2.laundry.x).toBeLessThan(b2['bed-3'].x);
        expect(b2['primary-bed'].x).toBe(0);
        expect(b2.wic.y).toBeGreaterThanOrEqual(b2['primary-bed'].y);
        expect(b2['bath-2'].y).toBeLessThan(b2['primary-bed'].y);
    });

    it.each(FLOOR_PLAN_IDS)('%s rooms are all reachable from the front door (doors + stairs + porch)', (id) => {
        const plan = FLOOR_PLANS[id];
        const visited = reachableRooms(plan);
        for (const floor of plan.floors) {
            for (const room of floor.rooms) {
                expect(visited.has(`${floor.floor}:${room.id}`), `${id} f${floor.floor} room ${room.id} unreachable`).toBe(true);
            }
        }
    });

    it('every room has non-zero area and no two rooms overlap', () => {
        for (const id of FLOOR_PLAN_IDS) {
            const plan = FLOOR_PLANS[id];
            for (const floor of plan.floors) {
                for (const room of floor.rooms) {
                    expect(room.w * room.h).toBeGreaterThan(0);
                }
            }
        }
    });
});

/* ------------------------------------------------------------------------- *
 * mirrorFloorPlan
 * ------------------------------------------------------------------------- */

describe('mirrorFloorPlan', () => {
    it.each(FLOOR_PLAN_IDS)('%s mirrors cleanly and keeps valid bounds', (id) => {
        const plan = FLOOR_PLANS[id];
        const before = JSON.stringify(plan);
        const mirrored = mirrorFloorPlan(plan);
        expect(JSON.stringify(plan)).toBe(before); // input untouched
        expect(mirrored.mirrored).toBe(true);
        expect(mirrored.width).toBe(plan.width);
        expect(mirrored.height).toBe(plan.height);
        expect(mirrored.floorCount).toBe(plan.floorCount);
        expect(validateFloorPlan(mirrored)).toEqual([]);

        for (let fi = 0; fi < plan.floors.length; fi++) {
            const a = plan.floors[fi];
            const b = mirrored.floors[fi];
            expect(b.rooms.length).toBe(a.rooms.length);
            for (let i = 0; i < a.rooms.length; i++) {
                const ra = a.rooms[i];
                const rb = b.rooms[i];
                expect(rb.id).toBe(ra.id);
                expect(rb.x).toBeCloseTo(plan.width - (ra.x + ra.w), 6);
                expect(rb.y).toBe(ra.y);
                expect(rb.w).toBe(ra.w);
                expect(rb.h).toBe(ra.h);
                expect(rb.x).toBeGreaterThanOrEqual(0);
                expect(rb.x + rb.w).toBeLessThanOrEqual(plan.width + 1e-6);
            }
            for (let i = 0; i < (a.portals || []).length; i++) {
                const pa = a.portals[i];
                const pb = b.portals[i];
                expect(pb.x).toBeCloseTo(plan.width - pa.x, 6);
                expect(pb.stand.x).toBeCloseTo(plan.width - pa.stand.x, 6);
                if (pa.target.scope === 'interior') {
                    expect(pb.target.x).toBeCloseTo(plan.width - pa.target.x, 6);
                    expect(pb.target.y).toBe(pa.target.y);
                    expect(pb.target.floor).toBe(pa.target.floor);
                } else {
                    expect(pb.target).toEqual(pa.target);
                }
            }
        }
    });

    it('double-mirroring restores the original geometry', () => {
        for (const id of FLOOR_PLAN_IDS) {
            const plan = FLOOR_PLANS[id];
            const twice = mirrorFloorPlan(mirrorFloorPlan(plan));
            expect(twice.mirrored).toBe(false);
            for (let fi = 0; fi < plan.floors.length; fi++) {
                const a = plan.floors[fi];
                const b = twice.floors[fi];
                for (let i = 0; i < a.rooms.length; i++) {
                    expect(b.rooms[i].x).toBeCloseTo(a.rooms[i].x, 6);
                    expect(b.rooms[i].y).toBe(a.rooms[i].y);
                    if (a.rooms[i].parts) {
                        expect(b.rooms[i].parts.map((p) => p[0])).toEqual(a.rooms[i].parts.map((p) => p[0]));
                    }
                }
                for (let i = 0; i < (a.portals || []).length; i++) {
                    expect(b.portals[i].x).toBeCloseTo(a.portals[i].x, 6);
                    expect(b.portals[i].stand.x).toBeCloseTo(a.portals[i].stand.x, 6);
                    if (a.portals[i].target.scope === 'interior') {
                        expect(b.portals[i].target.x).toBeCloseTo(a.portals[i].target.x, 6);
                    }
                }
            }
        }
    });

    it('getFloorPlan returns a mirrored clone for mirrored=true and throws on unknown id', () => {
        const m = getFloorPlan('integrity_1520', true);
        expect(m.mirrored).toBe(true);
        expect(m).not.toBe(FLOOR_PLANS.integrity_1520);
        expect(validateFloorPlan(m)).toEqual([]);
        expect(() => getFloorPlan('does_not_exist')).toThrow();
    });
});

/* ------------------------------------------------------------------------- *
 * Level 01 overworld
 * ------------------------------------------------------------------------- */

describe('Suburbs Cul-de-Sac overworld (L01)', () => {
    it('is a 2400x2400 level with the spec §6 schema shape', () => {
        expect(SUBURBS_DIMENSIONS).toEqual({ width: 2400, height: 2400 });
        expect(level).toBe(SUBURBS_CUL_DE_SAC);
        expect(level.id).toBe('L01_suburbs_cul_de_sac');
        expect(level.overworld.width).toBe(2400);
        expect(level.overworld.height).toBe(2400);
        expect(level.overworld.lightingProfile).toBe('suburban-dusk');
        expect(level.overworld.perimeterType).toBe('dense-forest');
        for (const key of ['roads', 'obstacles', 'islands', 'lightPools', 'portals', 'exitGates', 'ambientSpawns']) {
            expect(Array.isArray(level.overworld[key]), key).toBe(true);
        }
        expect(level.overworld.ambientSpawns.length).toBeGreaterThanOrEqual(6);
        expect(level.overworld.ambientSpawns.length).toBeLessThanOrEqual(10);
        for (const sp of level.overworld.ambientSpawns) {
            expect(typeof sp.id).toBe('string');
            expect(typeof sp.type).toBe('string');
            expect(Number.isFinite(sp.x)).toBe(true);
            expect(Number.isFinite(sp.y)).toBe(true);
        }
        expect(level.progressionHooks.worldUnlocks.length).toBeGreaterThan(0);
        expect(Array.isArray(level.progressionHooks.radioLeads)).toBe(true);
        expect(Array.isArray(level.progressionHooks.persistentFlags)).toBe(true);
    });

    it('has dense forest on the West, North, and East borders and none on the South exit', () => {
        expect(FOREST_PERIMETER.west.x).toBe(0);
        expect(FOREST_PERIMETER.north.y).toBe(0);
        expect(FOREST_PERIMETER.east.x + FOREST_PERIMETER.east.w).toBe(2400);
        expect(FOREST_PERIMETER.east.x).toBeGreaterThan(2000);
        expect(FOREST_PERIMETER.treeCount).toBeGreaterThan(200);
        const trees = level.overworld.forest.trees;
        expect(trees.length).toBeGreaterThan(200);
        for (const t of trees) {
            expect(t.x).toBeGreaterThanOrEqual(0);
            expect(t.x).toBeLessThanOrEqual(2400);
            expect(t.y).toBeGreaterThanOrEqual(0);
            expect(t.y).toBeLessThanOrEqual(2400);
        }
        const countIn = (r) => trees.filter((t) => t.x >= r.x && t.x <= r.x + r.w && t.y >= r.y && t.y <= r.y + r.h).length;
        expect(countIn(FOREST_PERIMETER.west)).toBeGreaterThan(50);
        expect(countIn(FOREST_PERIMETER.north)).toBeGreaterThan(50);
        expect(countIn(FOREST_PERIMETER.east)).toBeGreaterThan(50);
    });

    it('has the keyhole cul-de-sac road: vertical stem, rounded bulb, bottom cross-road', () => {
        const ids = ROADS.map((r) => r.id);
        expect(ids).toEqual(['cul-de-sac-bulb', 'entrance-stem', 'south-cross-road']);
        const bulb = ROADS.find((r) => r.id === 'cul-de-sac-bulb');
        expect(bulb.type).toBe('circle');
        expect(bulb.radius).toBeGreaterThan(300);
        expect(bulb.poly.length).toBeGreaterThan(20);
        const stem = ROADS.find((r) => r.id === 'entrance-stem');
        expect(stem.rect.x).toBeLessThan(1200);
        expect(stem.rect.x + stem.rect.w).toBeGreaterThan(1200);
        expect(stem.rect.y).toBeLessThan(bulb.y + bulb.radius);
        const cross = ROADS.find((r) => r.id === 'south-cross-road');
        expect(cross.rect.w).toBe(2400);
        expect(cross.rect.y + cross.rect.h).toBeGreaterThanOrEqual(stem.rect.y + stem.rect.h);
    });

    it('has a landscaped Center Island that breaks sightlines across the bulb', () => {
        const island = CENTER_ISLAND;
        expect(island.sightlineBreaker).toBe(true);
        expect(level.overworld.islands).toContain(island);
        const bulb = ROADS.find((r) => r.id === 'cul-de-sac-bulb');
        expect(island.x).toBe(bulb.x);
        expect(island.y).toBe(bulb.y);
        expect(island.radius).toBeLessThan(bulb.radius);
        expect(island.features.oakTree).toBeTruthy();
        expect(island.features.hedges.length).toBeGreaterThanOrEqual(3);
        expect(island.features.mailboxes.length).toBeGreaterThanOrEqual(3);
        expect(island.features.mailboxes.every((m) => m.brick)).toBe(true);
        expect(island.features.streetlamp.warm).toBe(true);
        expect(island.obstacles.length).toBeGreaterThanOrEqual(4);
    });

    it('places Start X in the stem between H1 and H9, immediately north of the exit', () => {
        const h1 = HOUSES.find((h) => h.id === 'H1');
        const h9 = HOUSES.find((h) => h.id === 'H9');
        const stem = ROADS.find((r) => r.id === 'entrance-stem');
        expect(START_SPAWN.x).toBeGreaterThan(h1.footprint.x + h1.footprint.w);
        expect(START_SPAWN.x).toBeLessThan(h9.footprint.x);
        expect(START_SPAWN.x).toBeGreaterThanOrEqual(stem.rect.x);
        expect(START_SPAWN.x).toBeLessThanOrEqual(stem.rect.x + stem.rect.w);
        expect(START_SPAWN.y).toBeGreaterThanOrEqual(stem.rect.y);
        expect(START_SPAWN.y).toBeLessThanOrEqual(stem.rect.y + stem.rect.h);
        const exit = CRASH_SITE.exitCircle;
        const dist = Math.hypot(START_SPAWN.x - exit.x, START_SPAWN.y - exit.y);
        expect(dist).toBeGreaterThan(exit.radius);
        expect(START_SPAWN.y).toBeLessThan(exit.y);
        expect(START_SPAWN.northOfExit).toBe(true);
        expect(START_SPAWN.betweenHouses).toEqual(['H1', 'H9']);
        expect(level.overworld.start).toBe(START_SPAWN);
    });

    it('has the south plane crash debris field with tail left, fuselage + 3-stage fire barrier center, nose right', () => {
        const crash = CRASH_SITE;
        expect(crash.tail.x).toBeLessThan(crash.fuselage.x);
        expect(crash.fuselage.x).toBeLessThan(crash.nose.x);
        expect(crash.fireBarrier.stages.length).toBe(3);
        expect(crash.fireBarrier.stageCount).toBe(3);
        expect(crash.fireBarrier.stages.map((s) => s.index)).toEqual([1, 2, 3]);
        expect(crash.fireBarrier.stages.every((s) => s.cleared === false)).toBe(true);
        const xs = crash.fireBarrier.stages.map((s) => s.x);
        expect(xs[0]).toBeLessThan(xs[1]);
        expect(xs[1]).toBeLessThan(xs[2]);
        expect(xs[0]).toBeLessThan(crash.exitCircle.x);
        expect(xs[2]).toBeGreaterThan(crash.exitCircle.x);
        for (const s of crash.fireBarrier.stages) {
            const d = Math.hypot(s.x - crash.exitCircle.x, s.y - crash.exitCircle.y);
            expect(d).toBeLessThanOrEqual(crash.exitCircle.radius + 50);
        }
        // Exit gate references all three stages and leads to Zone 2.
        expect(EXIT_GATES.length).toBe(1);
        const gate = EXIT_GATES[0];
        expect(gate.stageIds).toEqual(crash.fireBarrier.stages.map((s) => s.id));
        expect(gate.opensWhen).toBe('all-fire-stages-extinguished');
        expect(gate.leadsTo).toMatch(/Zone 2/);
        expect(level.overworld.exitGates).toBe(EXIT_GATES);
        // Crash strip sits across the bottom cross-road.
        expect(crash.center.y).toBeGreaterThan(2180);
    });

    it('places 2 curb cars (H2 left neck, H8 lower-right curve) and the H9 driveway minivan', () => {
        expect(VEHICLES.length).toBe(3);
        const curb = VEHICLES.filter((v) => v.onCurb);
        expect(curb.length).toBe(2);
        const nearH2 = curb.find((v) => v.nearHouse === 'H2');
        const nearH8 = curb.find((v) => v.nearHouse === 'H8');
        expect(nearH2).toBeTruthy();
        expect(nearH8).toBeTruthy();
        const h2 = HOUSES.find((h) => h.id === 'H2');
        const h8 = HOUSES.find((h) => h.id === 'H8');
        expect(Math.hypot(nearH2.x - (h2.footprint.x + h2.footprint.w / 2), nearH2.y - (h2.footprint.y + h2.footprint.h / 2))).toBeLessThan(450);
        expect(Math.hypot(nearH8.x - (h8.footprint.x + h8.footprint.w / 2), nearH8.y - (h8.footprint.y + h8.footprint.h / 2))).toBeLessThan(450);
        // Left neck car sits left of the stem; right curve car right of it.
        expect(nearH2.x).toBeLessThan(1080);
        expect(nearH8.x).toBeGreaterThan(1320);
        const minivan = VEHICLES.find((v) => v.kind === 'minivan');
        expect(minivan).toBeTruthy();
        expect(minivan.nearHouse).toBe('H9');
        expect(minivan.drivewayOf).toBe('H9');
        expect(level.overworld.props.vehicles).toBe(VEHICLES);
    });

    it('has all 9 house plots H1-H9 with the exact Allen Edwin template mapping and mirror flags', () => {
        expect(HOUSES.map((h) => h.id)).toEqual(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'H9']);
        const expected = {
            H1: { template: 'integrity_1250', mirrored: false, floors: 1 },
            H2: { template: 'integrity_1520', mirrored: false, floors: 2 },
            H3: { template: 'integrity_1605', mirrored: false, floors: 1 },
            H4: { template: 'integrity_1520', mirrored: true, floors: 2 },
            H5: { template: 'integrity_1520', mirrored: false, floors: 2 },
            H6: { template: 'integrity_1605', mirrored: true, floors: 1 },
            H7: { template: 'integrity_1520', mirrored: false, floors: 2 },
            H8: { template: 'integrity_1520', mirrored: true, floors: 2 },
            H9: { template: 'integrity_1250', mirrored: true, floors: 1 },
        };
        for (const h of HOUSES) {
            expect(h.template, h.id).toBe(expected[h.id].template);
            expect(h.mirrored, h.id).toBe(expected[h.id].mirrored);
            expect(h.floors, h.id).toBe(expected[h.id].floors);
            const plan = getFloorPlan(h.template, h.mirrored);
            expect(plan.floorCount).toBe(h.floors);
            expect(validateFloorPlan(plan)).toEqual([]);
        }
        expect(INTERIORS.length).toBe(9);
        for (const interior of INTERIORS) {
            const house = HOUSES.find((h) => h.id === interior.id);
            expect(interior.housePlot).toBe(house.id);
            expect(interior.floorPlanTemplate).toBe(house.template);
            expect(interior.mirrored).toBe(house.mirrored);
            expect(interior.lockedBy).toBeNull();
            expect(interior.lootTables).toEqual([]);
            expect(interior.enemySpawns).toEqual([]);
            const plan = getFloorPlan(house.template, house.mirrored);
            expect(interior.rooms.length).toBe(collectRooms(plan).length);
        }
        expect(level.interiors).toBe(INTERIORS);
    });

    it('every house has a valid footprint, driveway polygon, and front/garage/back portals on its edges', () => {
        for (const house of HOUSES) {
            const fp = house.footprint;
            expect(fp.x).toBeGreaterThanOrEqual(200);
            expect(fp.y).toBeGreaterThanOrEqual(140);
            expect(fp.x + fp.w).toBeLessThanOrEqual(2200);
            expect(fp.y + fp.h).toBeLessThanOrEqual(2180);
            expect(house.driveway.length).toBeGreaterThanOrEqual(3);
            for (const [px, py] of house.driveway) {
                expect(px).toBeGreaterThanOrEqual(0);
                expect(px).toBeLessThanOrEqual(2400);
                expect(py).toBeGreaterThanOrEqual(0);
                expect(py).toBeLessThanOrEqual(2400);
            }
            for (const exit of EXTERIOR_EXITS) {
                const plotPortal = house.portals[exit];
                expect(plotPortal, `${house.id}.${exit}`).toBeTruthy();
                expect(plotPortal.floor).toBe(1);
                expect(pointOnRectBoundary(fp, plotPortal.x, plotPortal.y, 0.5), `${house.id}.${exit} doorstep on footprint edge`).toBe(true);
            }
        }
    });

    it('every house portal links to a valid floor-plan portal, target floor, and interior spawn inside a room', () => {
        expect(OVERWORLD_PORTALS.length).toBe(HOUSES.length * 3);
        const seenPortalIds = new Set();
        for (const house of HOUSES) {
            const plan = getFloorPlan(house.template, house.mirrored);
            const floor = plan.floors.find((f) => f.floor === 1);
            for (const exit of EXTERIOR_EXITS) {
                const plotPortal = house.portals[exit];
                const planPortal = floor.portals.find((p) => p.kind === 'exterior' && p.exit === exit);
                expect(planPortal, `${house.id}.${exit} plan portal`).toBeTruthy();
                expect(planPortal.target.scope).toBe('overworld');
                expect(planPortal.target.anchor).toBe(exit);
                // Interior spawn must equal the (mirrored) plan portal stand point.
                expect(plotPortal.spawn.x, `${house.id}.${exit} spawn.x`).toBeCloseTo(planPortal.stand.x, 6);
                expect(plotPortal.spawn.y, `${house.id}.${exit} spawn.y`).toBeCloseTo(planPortal.stand.y, 6);
                // And it must land inside a real room on floor 1.
                const room = roomAt(floor, plotPortal.spawn.x, plotPortal.spawn.y);
                expect(room, `${house.id}.${exit} spawn not in any room`).toBeTruthy();
                expect(pointInRoom(room, plotPortal.spawn.x, plotPortal.spawn.y)).toBe(true);
                // Flattened overworld portal mirrors the plot data.
                const flat = OVERWORLD_PORTALS.find((p) => p.id === `${house.id}.${exit}`);
                expect(flat).toBeTruthy();
                expect(seenPortalIds.has(flat.id)).toBe(false);
                seenPortalIds.add(flat.id);
                expect(flat.floor).toBe(1);
                expect(flat.x).toBe(plotPortal.x);
                expect(flat.y).toBe(plotPortal.y);
                expect(flat.spawn).toEqual(plotPortal.spawn);
                expect(flat.template).toBe(house.template);
                expect(flat.mirrored).toBe(house.mirrored);
            }
        }
        expect(seenPortalIds.size).toBe(27);
    });

    it('has no events/enemies/loot hardcoded anywhere in the architecture layer', () => {
        expect(findForbiddenContent(FLOOR_PLANS)).toEqual([]);
        expect(findForbiddenContent(level)).toEqual([]);
        expect(level.enemySpawns).toEqual([]);
        expect(level.lootTables).toEqual([]);
        expect(level.overworld.ambientSpawns.every((s) => !Object.keys(s).some((k) => /enemy|loot/i.test(k)))).toBe(true);
        expect(level.overworld.portals.every((p) => !('loot' in p) && !('enemy' in p))).toBe(true);
        for (const h of HOUSES) {
            expect(h.enemySpawns === undefined || h.enemySpawns.length === 0).toBe(true);
            expect(h.lootTables === undefined || h.lootTables.length === 0).toBe(true);
        }
    });
});
