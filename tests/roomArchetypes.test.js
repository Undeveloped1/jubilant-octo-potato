import { describe, it, expect } from 'vitest';
import { HOUSES } from '../src/levels/suburbsCulDeSac.js';
import { getFloorPlan } from '../src/levels/floorPlans.js';
import {
    buildFloorGeometry,
    isFloorWalkable,
    circleHitsRects,
    PLAYER_RADIUS,
} from '../src/levels/suburbsGeometry.js';
import {
    populateHouseFloor,
    resolveHouseAccess,
    archetypeForRoom,
    buildPopulationCollisionGeom,
    checkFloorConnectivity,
    isDoorBlocking,
    doorRects,
    doorPrompt,
    openDoor,
    ROOM_ARCHETYPES,
    CORE_ROOM_ARCHETYPES,
    FURNITURE_DEFS,
    CONTAINER_DEFS,
    LOOT_ITEMS,
    LOOT_POOLS,
    HOUSE_ACCESS_TIERS,
    OCCUPANCY_PROFILES,
    DOOR_STATES,
    NOISE_RADIUS,
    HERO_LAYOUTS,
} from '../src/levels/roomArchetypes.js';

const H1 = HOUSES.find((h) => h.id === 'H1');
const H9 = HOUSES.find((h) => h.id === 'H9');

const h1Plan = getFloorPlan(H1.template, H1.mirrored);
const h1Geom = buildFloorGeometry(h1Plan, 1);
const h1Pop = populateHouseFloor(H1, h1Geom, 1);

const allHouseCases = [];
for (const house of HOUSES) {
    const plan = getFloorPlan(house.template, house.mirrored);
    for (const f of plan.floors) {
        const geom = buildFloorGeometry(plan, f.floor);
        allHouseCases.push({ house, plan, floorNumber: f.floor, geom, pop: populateHouseFloor(house, geom, f.floor) });
    }
}

const h1Solids = [...h1Pop.furnitureRects, ...h1Pop.containers]
    .filter((p) => p.solid)
    .map((p) => ({ x: p.x, y: p.y, width: p.width, height: p.height, id: p.id }));

const h1CollisionGeom = buildPopulationCollisionGeom(h1Geom, h1Pop, { includeDoors: false });

function overlaps(a, b, gap = 0) {
    return (
        a.x < b.x + b.width + gap &&
        a.x + a.width + gap > b.x &&
        a.y < b.y + b.height + gap &&
        a.y + a.height + gap > b.y
    );
}

/** Independent flood fill over the collision geometry (walls + furniture solids). */
function floodFloor(collisionGeom, startPx, step = 6) {
    const cols = Math.floor(collisionGeom.widthPx / step);
    const rows = Math.floor(collisionGeom.heightPx / step);
    const seen = new Uint8Array(cols * rows);
    const key = (c, r) => r * cols + c;
    const queue = [];
    const push = (c, r) => {
        if (c < 0 || r < 0 || c >= cols || r >= rows) return;
        const k = key(c, r);
        if (seen[k]) return;
        if (!isFloorWalkable(collisionGeom, c * step + step / 2, r * step + step / 2, PLAYER_RADIUS)) return;
        seen[k] = 1;
        queue.push([c, r]);
    };
    const ec = Math.floor(startPx.x / step);
    const er = Math.floor(startPx.y / step);
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) push(ec + dc, er + dr);
    let head = 0;
    while (head < queue.length) {
        const [c, r] = queue[head++];
        push(c + 1, r);
        push(c - 1, r);
        push(c, r + 1);
        push(c, r - 1);
    }
    return {
        cols,
        rows,
        step,
        seen,
        reached(x, y) {
            const c = Math.floor(x / step);
            const r = Math.floor(y / step);
            for (let dr = -1; dr <= 1; dr++) {
                for (let dc = -1; dc <= 1; dc++) {
                    const cc = c + dc;
                    const rr = r + dr;
                    if (cc >= 0 && rr >= 0 && cc < cols && rr < rows && seen[key(cc, rr)]) return true;
                }
            }
            return false;
        },
        roomTouched(room) {
            for (const [x, y, w, h] of room.partsPx) {
                const c0 = Math.max(0, Math.floor(x / step));
                const c1 = Math.min(cols - 1, Math.floor((x + w) / step));
                const r0 = Math.max(0, Math.floor(y / step));
                const r1 = Math.min(rows - 1, Math.floor((y + h) / step));
                for (let r = r0; r <= r1; r++) {
                    for (let c = c0; c <= c1; c++) {
                        if (seen[key(c, r)]) return true;
                    }
                }
            }
            return false;
        },
    };
}

function containerCanYield(container, itemId) {
    return (
        container.lootTable.includes(itemId) ||
        (container.guaranteed || []).includes(itemId) ||
        container.loot.items.some((it) => it.id === itemId)
    );
}

function containersInRoom(pop, roomId) {
    return pop.containers.filter((c) => c.roomId === roomId);
}

/* ========================================================================= *
 * 1. Room archetype definitions
 * ========================================================================= */

describe('Room archetypes — definitions', () => {
    it('defines all nine core archetypes', () => {
        expect(CORE_ROOM_ARCHETYPES).toEqual([
            'garage', 'mudroom', 'kitchen', 'nook', 'living', 'bathroom', 'kids_room', 'primary_bedroom', 'closet',
        ]);
        for (const id of CORE_ROOM_ARCHETYPES) {
            expect(ROOM_ARCHETYPES[id], `missing archetype ${id}`).toBeTruthy();
            expect(ROOM_ARCHETYPES[id].id).toBe(id);
        }
    });

    it('gives every core archetype a distinct floor tint + pattern and valid style fields', () => {
        const tints = CORE_ROOM_ARCHETYPES.map((id) => ROOM_ARCHETYPES[id].style.floorTint);
        expect(new Set(tints).size).toBe(CORE_ROOM_ARCHETYPES.length);
        for (const id of CORE_ROOM_ARCHETYPES) {
            const a = ROOM_ARCHETYPES[id];
            expect(typeof a.style.floorTint).toBe('number');
            expect(typeof a.style.floorAlt).toBe('number');
            expect(typeof a.style.pattern).toBe('string');
            expect(a.style.pattern.length).toBeGreaterThan(2);
        }
    });

    it('kids_room carries wall posters and its own rug; living/primary/bath/garage have rugs or unique identity', () => {
        expect(ROOM_ARCHETYPES.kids_room.style.wallAccents.length).toBeGreaterThanOrEqual(3);
        for (const acc of ROOM_ARCHETYPES.kids_room.style.wallAccents) {
            expect(acc.kind).toBe('poster');
            expect(typeof acc.color).toBe('number');
        }
        for (const id of ['mudroom', 'kitchen', 'nook', 'living', 'bathroom', 'kids_room', 'primary_bedroom']) {
            expect(ROOM_ARCHETYPES[id].style.rug, `${id} rug`).toBeTruthy();
        }
        expect(ROOM_ARCHETYPES.garage.style.rug).toBeNull();
    });

    it('every archetype references valid furniture/container defs and valid loot pools', () => {
        for (const [id, arch] of Object.entries(ROOM_ARCHETYPES)) {
            for (const spec of arch.furniture || []) {
                expect(FURNITURE_DEFS[spec.def], `${id} furniture ${spec.def}`).toBeTruthy();
            }
            if (!['porch', 'stairs'].includes(id)) {
                expect((arch.containers || []).length, `${id} should define containers`).toBeGreaterThan(0);
            }
            for (const spec of arch.containers || []) {
                const def = CONTAINER_DEFS[spec.def];
                expect(def, `${id} container ${spec.def}`).toBeTruthy();
                const table = LOOT_POOLS[def.lootPool];
                expect(table, `${id} lootPool ${def.lootPool}`).toBeTruthy();
                expect(table.length).toBeGreaterThan(2);
                for (const entry of table) expect(LOOT_ITEMS[entry.id], `pool item ${entry.id}`).toBeTruthy();
                for (const g of def.guaranteed || []) expect(LOOT_ITEMS[g], `guaranteed item ${g}`).toBeTruthy();
            }
        }
    });

    it('defines the key solid furniture footprints players must walk around', () => {
        for (const defKey of ['car', 'workbench', 'kitchen_counter', 'kitchen_island', 'couch', 'bed_queen', 'bed_twin', 'bathtub', 'toilet', 'dining_table']) {
            const def = FURNITURE_DEFS[defKey];
            expect(def, `furniture ${defKey}`).toBeTruthy();
        }
        expect(FURNITURE_DEFS.car.solid).toBe(true);
        expect(FURNITURE_DEFS.car.blocksSight).toBe(true);
        expect(FURNITURE_DEFS.car.size[0] * FURNITURE_DEFS.car.size[1]).toBeGreaterThan(80); // ~6.2 x 15 ft
        for (const k of ['couch', 'kitchen_island', 'bed_queen', 'bed_twin', 'dining_table', 'bathtub', 'toilet', 'workbench']) {
            expect(FURNITURE_DEFS[k].solid, `${k} must be solid`).toBe(true);
        }
        expect(CONTAINER_DEFS.bookshelf.solid).toBe(true);
        expect(CONTAINER_DEFS.bookshelf.blocksSight).toBe(true);
    });

    it('container defs carry explicit interact verbs, noise radii and locked state', () => {
        expect(CONTAINER_DEFS.car_cabin.verb).toBe('BREAK IN');
        expect(CONTAINER_DEFS.car_cabin.noiseRadius).toBe(420);
        expect(NOISE_RADIUS.carCabinBreakIn).toBe(420);
        expect(CONTAINER_DEFS.bedroom_safe.verb).toBe('UNLOCK');
        expect(CONTAINER_DEFS.bedroom_safe.locked).toBe(true);
        expect(CONTAINER_DEFS.bedroom_safe.noiseRadius).toBe(300);
        expect(NOISE_RADIUS.crackSafe).toBe(300);
        expect(NOISE_RADIUS.forceLockedDoor).toBe(520);
        expect(CONTAINER_DEFS.under_sink.guaranteed).toBeUndefined();
        expect(CONTAINER_DEFS.bookshelf.lootPool).toBe('living_bookshelf');
        expect(CONTAINER_DEFS.med_cabinet.lootPool).toBe('bath_med');
        expect(CONTAINER_DEFS.toy_chest.lootPool).toBe('kids_toychest');
    });

    it('access tiers lock the exact loot multipliers and occupancy profiles', () => {
        expect(HOUSE_ACCESS_TIERS.open.lootMultiplier).toBe(0.55);
        expect(HOUSE_ACCESS_TIERS.closed.lootMultiplier).toBe(0.85);
        expect(HOUSE_ACCESS_TIERS.locked.lootMultiplier).toBe(1.35);
        expect(OCCUPANCY_PROFILES).toEqual(['empty', 'infected_sealed', 'survivor_holdout']);
    });

    it('maps floor-plan room types to archetypes', () => {
        const room = (id, type, label = '') => ({ id, type, label });
        expect(archetypeForRoom(room('garage', 'garage'))).toBe('garage');
        expect(archetypeForRoom(room('kitchen', 'kitchen'))).toBe('kitchen');
        expect(archetypeForRoom(room('nook', 'nook'))).toBe('nook');
        expect(archetypeForRoom(room('great-room', 'living'))).toBe('living');
        expect(archetypeForRoom(room('bath', 'bathroom'))).toBe('bathroom');
        expect(archetypeForRoom(room('wic', 'closet'))).toBe('closet');
        expect(archetypeForRoom(room('mudroom', 'utility'))).toBe('mudroom');
        expect(archetypeForRoom(room('laundry', 'utility'))).toBe('laundry');
        expect(archetypeForRoom(room('bed-2', 'bedroom'))).toBe('kids_room');
        expect(archetypeForRoom(room('bed-3', 'bedroom'))).toBe('kids_room');
        expect(archetypeForRoom(room('primary-bed', 'bedroom', 'Primary Bedroom'))).toBe('primary_bedroom');
        expect(archetypeForRoom(room('attic-access', 'utility'))).toBe('storage');
    });
});

/* ========================================================================= *
 * 2. H1 (integrity_1250) hero population
 * ========================================================================= */

describe('H1 (integrity_1250) population', () => {
    it('populates without warnings and uses the hero override', () => {
        expect(h1Pop.warnings).toEqual([]);
        expect(HERO_LAYOUTS.integrity_1250[1]).toBeTruthy();
        expect(h1Pop.houseId).toBe('H1');
        expect(h1Pop.templateId).toBe('integrity_1250');
        expect(h1Pop.floorNumber).toBe(1);
        expect(h1Pop.furnitureRects.length).toBeGreaterThanOrEqual(15);
        expect(h1Pop.containers.length).toBeGreaterThanOrEqual(25);
        expect(h1Pop.doors.length).toBe(13);
        expect(h1Pop.roomDecor.length).toBeGreaterThan(20);
    });

    it('every interior H1 room has solid furniture/containers and at least one searchable container', () => {
        for (const room of h1Geom.rooms) {
            const roomLabel = `${room.id} (${room.label})`;
            const solids = [
                ...h1Pop.furnitureRects.filter((f) => f.roomId === room.id && f.solid),
                ...h1Pop.containers.filter((c) => c.roomId === room.id && c.solid),
            ];
            const containers = h1Pop.containers.filter((c) => c.roomId === room.id);
            if (room.type === 'porch') {
                expect(containers.length, `${roomLabel} porch should stay clear`).toBe(0);
                continue;
            }
            expect(solids.length, `${roomLabel} has no solid furniture/containers`).toBeGreaterThan(0);
            expect(containers.length, `${roomLabel} has no searchable containers`).toBeGreaterThan(0);
        }
    });

    it('places the hero rooms with their expected solid furniture and containers', () => {
        const byKey = (roomId, key) => [
            ...h1Pop.furnitureRects.filter((f) => f.roomId === roomId && f.key === key),
            ...h1Pop.containers.filter((c) => c.roomId === roomId && c.key === key),
        ];

        // Garage: parked car + totes + boxes + workbench + tool chest + trunk/cabin
        const car = byKey('garage', 'car');
        expect(car.length).toBe(1);
        expect(car[0].solid).toBe(true);
        expect(car[0].blocksSight).toBe(true);
        expect(byKey('garage', 'workbench').length).toBe(1);
        expect(byKey('garage', 'storage_totes').length).toBeGreaterThanOrEqual(2);
        expect(byKey('garage', 'cardboard_boxes').length).toBe(1);
        expect(byKey('garage', 'tool_chest').length).toBe(1);
        expect(byKey('garage', 'car_trunk').length).toBe(1);
        expect(byKey('garage', 'car_cabin').length).toBe(1);

        // Mudroom
        expect(byKey('mudroom', 'cubby_bench').length).toBe(1);
        expect(byKey('mudroom', 'coat_rack').length).toBe(1);

        // Kitchen / Nook
        expect(byKey('kitchen', 'kitchen_island').length).toBe(1);
        expect(byKey('kitchen', 'kitchen_counter').length).toBeGreaterThanOrEqual(3);
        expect(byKey('kitchen', 'under_sink').length).toBe(1);
        expect(byKey('kitchen', 'fridge').length).toBe(1);
        expect(byKey('kitchen', 'knife_block').length).toBe(1);
        expect(byKey('kitchen', 'pantry_cabinets').length).toBe(1);
        expect(byKey('nook', 'dining_table').length).toBe(1);
        expect(byKey('nook', 'nook_bench').length).toBe(1);

        // Great Room
        expect(byKey('great-room', 'couch').length).toBe(1);
        expect(byKey('great-room', 'coffee_table').length).toBe(1);
        expect(byKey('great-room', 'bookshelf').length).toBe(1);
        expect(byKey('great-room', 'tv_console').length).toBe(1);
        expect(byKey('great-room', 'end_table').length).toBe(1);

        // Bath
        expect(byKey('bath', 'bathtub').length).toBe(1);
        expect(byKey('bath', 'toilet').length).toBe(1);
        expect(byKey('bath', 'vanity').length).toBe(1);
        expect(byKey('bath', 'med_cabinet').length).toBe(1);

        // Kids Room (Bed 2)
        expect(byKey('bed-2', 'bed_twin').length).toBe(1);
        expect(byKey('bed-2', 'toy_chest').length).toBe(1);
        expect(byKey('bed-2', 'kids_desk').length).toBe(1);
        expect(byKey('bed-2', 'closet_wardrobe').length).toBe(1);

        // Primary Bedroom + WIC
        expect(byKey('primary-bed', 'bed_queen').length).toBe(1);
        expect(byKey('primary-bed', 'nightstand').length).toBe(2);
        expect(byKey('primary-bed', 'dresser').length).toBe(1);
        expect(byKey('primary-bed', 'bedroom_safe').length).toBe(1);
        expect(byKey('wic', 'closet_bins').length).toBe(1);

        // Laundry / Foyer / Hall
        expect(byKey('laundry', 'washer_dryer').length).toBe(1);
        expect(byKey('laundry', 'laundry_shelf').length).toBe(1);
        expect(byKey('foyer', 'entry_console').length).toBe(1);
        expect(byKey('hall', 'hall_cabinet').length).toBe(1);
    });

    it('exposes the exact spec interact prompts in H1', () => {
        const prompts = h1Pop.containers.map((c) => c.promptText);
        const expected = [
            'SEARCH · STORAGE TOTES',
            'SEARCH · CARDBOARD BOXES',
            'SEARCH · TOOL CHEST',
            'SEARCH · CAR TRUNK',
            'BREAK IN · CAR CABIN',
            'SEARCH · CUBBY BENCH',
            'SEARCH · COAT RACK',
            'SEARCH · UNDER SINK',
            'SEARCH · PANTRY / CABINETS',
            'SEARCH · FRIDGE',
            'SEARCH · KNIFE BLOCK',
            'SEARCH · BOOKSHELF',
            'SEARCH · TV CONSOLE',
            'SEARCH · END TABLE',
            'SEARCH · MED CABINET',
            'SEARCH · VANITY',
            'SEARCH · TOY CHEST',
            'SEARCH · KIDS DESK',
            'SEARCH · CLOSET',
            'SEARCH · NIGHTSTAND',
            'SEARCH · DRESSER',
            'UNLOCK · BEDROOM SAFE',
            'SEARCH · CLOSET BINS',
            'SEARCH · LAUNDRY SHELF',
        ];
        for (const p of expected) expect(prompts, `missing prompt ${p}`).toContain(p);
        expect(prompts.filter((p) => p === 'SEARCH · STORAGE TOTES').length).toBeGreaterThanOrEqual(2);
        expect(prompts.filter((p) => p === 'SEARCH · NIGHTSTAND').length).toBe(2);

        // Every promptText is composed from verb + upper-cased label.
        for (const c of h1Pop.containers) {
            expect(c.promptText).toBe(`${c.verb} · ${c.label.toUpperCase()}`);
            expect(c.state).toBe('unsearched');
            expect(c.solid === true || c.solid === false).toBe(true);
        }
    });

    it('BREAK IN · CAR CABIN and UNLOCK · BEDROOM SAFE carry locked/noisy flags', () => {
        const cabin = h1Pop.containers.find((c) => c.key === 'car_cabin');
        expect(cabin.verb).toBe('BREAK IN');
        expect(cabin.noiseRadius).toBe(420);
        expect(cabin.solid).toBe(false);

        const safe = h1Pop.containers.find((c) => c.key === 'bedroom_safe');
        expect(safe.verb).toBe('UNLOCK');
        expect(safe.locked).toBe(true);
        expect(safe.noiseRadius).toBe(300);
        expect(safe.loot.items.some((it) => it.id === 'pistol')).toBe(true);
        expect(safe.guaranteed).toContain('pistol');
    });

    it('uses realistic room-specific loot pools in H1', () => {
        const allIn = (roomId) => containersInRoom(h1Pop, roomId);
        const yieldsAny = (containers, ids) => ids.some((id) => containers.some((c) => containerCanYield(c, id)));

        // Garage: tools / melee / camping gear (fire_extinguisher lives as 3 physical L01 pickups)
        const garage = allIn('garage');
        expect(yieldsAny(garage, ['fire_extinguisher'])).toBe(false);
        expect(yieldsAny(garage, ['claw_hammer', 'crowbar', 'machete', 'baseball_bat'])).toBe(true);
        expect(yieldsAny(garage, ['camping_gear', 'duct_tape', 'work_gloves', 'extension_cord'])).toBe(true);
        expect(yieldsAny(garage, ['spare_keys', 'car_keys'])).toBe(true);

        // Kitchen: knives / rolling pin / food / water (no container extinguisher — physical pickups only)
        const kitchen = allIn('kitchen');
        expect(yieldsAny(kitchen, ['kitchen_knife'])).toBe(true);
        expect(yieldsAny(kitchen, ['rolling_pin'])).toBe(true);
        expect(yieldsAny(kitchen, ['canned_food'])).toBe(true);
        expect(yieldsAny(kitchen, ['bottled_water'])).toBe(true);
        expect(yieldsAny(kitchen, ['fire_extinguisher'])).toBe(false);
        const sink = kitchen.find((c) => c.key === 'under_sink');
        expect(sink.loot.items.some((it) => it.id === 'fire_extinguisher')).toBe(false);

        // Bath: meds
        const bath = allIn('bath');
        expect(yieldsAny(bath, ['bandage', 'antiseptic', 'painkillers', 'medkit', 'first_aid_kit', 'surgical_tape'])).toBe(true);
        const med = bath.find((c) => c.key === 'med_cabinet');
        expect(med.loot.items.length).toBeGreaterThan(0);
        expect(med.loot.items.every((it) => it.category === 'medical')).toBe(true);

        // Kids room: toys / electronics / daypack / flashlight
        const kids = allIn('bed-2');
        expect(yieldsAny(kids, ['toy_bundle', 'action_figure', 'crayons', 'board_game'])).toBe(true);
        expect(yieldsAny(kids, ['walkie_talkie', 'handheld_console'])).toBe(true);
        expect(yieldsAny(kids, ['daypack_small'])).toBe(true);
        expect(yieldsAny(kids, ['flashlight'])).toBe(true);
        expect(yieldsAny(kids, ['aluminum_bat'])).toBe(true);

        // Primary bedroom: valuables + locked gun safe
        const primary = allIn('primary-bed');
        expect(yieldsAny(primary, ['watch', 'cash', 'jewelry_box', 'silverware', 'coin_jar'])).toBe(true);
        const safe = primary.find((c) => c.key === 'bedroom_safe');
        expect(containerCanYield(safe, 'pistol')).toBe(true);
        expect(containerCanYield(safe, 'ammo_9mm')).toBe(true);

        // Living: battery/radio/notes/books
        const living = allIn('great-room');
        expect(yieldsAny(living, ['batteries', 'flashlight', 'lighter', 'book'])).toBe(true);
        expect(yieldsAny(living, ['radio_parts', 'walkie_talkie', 'handheld_console', 'neighbor_note'])).toBe(true);
    });

    it('resolves every container loot table against the item registry and rolls non-empty loot', () => {
        for (const c of h1Pop.containers) {
            for (const id of c.lootTable) expect(LOOT_ITEMS[id], `${c.id} table id ${id}`).toBeTruthy();
            expect(c.loot.items.length, `${c.id} rolled no loot`).toBeGreaterThan(0);
            for (const it of c.loot.items) {
                expect(LOOT_ITEMS[it.id]).toBeTruthy();
                expect(it.qty).toBeGreaterThanOrEqual(1);
                expect(it.size).toHaveLength(2);
                expect(it.label.length).toBeGreaterThan(0);
            }
            expect(c.loot.totalValue).toBeGreaterThan(0);
            expect(c.lootRichness).toBeGreaterThan(0);
        }
    });

    it('is deterministic for a given house + floor', () => {
        const again = populateHouseFloor(H1, h1Geom, 1);
        expect(JSON.stringify(again)).toBe(JSON.stringify(h1Pop));
        // Overload form (house, floorNumber) builds the same geometry on the fly.
        const overload = populateHouseFloor(H1, 1);
        expect(JSON.stringify(overload)).toBe(JSON.stringify(h1Pop));
    });

    it('emits distinct room decor: floors for every room, rugs, and kids-room posters', () => {
        for (const room of h1Geom.rooms) {
            const floor = h1Pop.roomDecor.find((d) => d.kind === 'floor' && d.roomId === room.id);
            expect(floor, `${room.id} floor decor`).toBeTruthy();
            expect(floor.archetype).toBe(archetypeForRoom(room));
            expect(typeof floor.floorTint).toBe('number');
            const style = ROOM_ARCHETYPES[floor.archetype].style;
            expect(floor.floorTint).toBe(style.floorTint);
        }
        const posters = h1Pop.roomDecor.filter((d) => d.kind === 'poster' && d.roomId === 'bed-2');
        expect(posters.length).toBeGreaterThanOrEqual(3);
        for (const p of posters) {
            expect(p.width).toBeGreaterThan(0);
            expect(p.height).toBeGreaterThan(0);
        }
        const kidsFloor = h1Pop.roomDecor.find((d) => d.kind === 'floor' && d.roomId === 'bed-2');
        const livingFloor = h1Pop.roomDecor.find((d) => d.kind === 'floor' && d.roomId === 'great-room');
        expect(kidsFloor.floorTint).not.toBe(livingFloor.floorTint);

        const rugs = h1Pop.roomDecor.filter((d) => d.kind === 'rug');
        expect(rugs.length).toBeGreaterThanOrEqual(6);
        for (const rug of rugs) {
            expect(rug.width).toBeGreaterThan(0);
            expect(rug.height).toBeGreaterThan(0);
            expect(typeof rug.color).toBe('number');
        }
        expect(rugs.some((r) => r.roomId === 'great-room')).toBe(true);
        expect(rugs.some((r) => r.roomId === 'bed-2')).toBe(true);
        expect(rugs.some((r) => r.roomId === 'primary-bed')).toBe(true);
    });
});

/* ========================================================================= *
 * 3. Walkability — furniture & containers never block doorways / portals
 * ========================================================================= */

describe('H1 furniture/containers respect doorways, portals and walkability', () => {
    it('every portal stand point stays walkable with all solid furniture/containers in place', () => {
        for (const p of h1Geom.portals) {
            expect(
                isFloorWalkable(h1CollisionGeom, p.standPx.x, p.standPx.y, PLAYER_RADIUS),
                `portal ${p.id} stand blocked`
            ).toBe(true);
        }
    });

    it('every doorway / arch / exterior opening centre stays walkable', () => {
        for (const o of h1Geom.openings) {
            expect(
                isFloorWalkable(h1CollisionGeom, o.cx, o.cy, PLAYER_RADIUS),
                `opening ${o.id} blocked`
            ).toBe(true);
        }
    });

    it('doorway approach lanes on both sides of every opening stay clear of furniture', () => {
        const scale = h1Geom.scale;
        const spanOffsets = [-0.3, 0, 0.3];
        const normalOffsets = [0.8, 1.5];
        for (const o of h1Geom.openings) {
            const roomIds = new Set([o.from, o.to].filter(Boolean));
            for (const sf of spanOffsets) {
                for (const nf of normalOffsets) {
                    for (const dir of [-1, 1]) {
                        const along = sf * o.spanPx;
                        const normal = dir * nf * scale;
                        const x = o.orient === 'h' ? o.cx + along : o.px.line + normal;
                        const y = o.orient === 'h' ? o.px.line + normal : o.cy + along;
                        // only test points that land inside one of the connecting rooms
                        const fx = x / scale;
                        const fy = y / scale;
                        const inside = h1Geom.rooms.some(
                            (r) => roomIds.has(r.id) && (r.parts || [[r.x, r.y, r.w, r.h]]).some(([rx, ry, rw, rh]) => fx >= rx && fx <= rx + rw && fy >= ry && fy <= ry + rh)
                        );
                        if (!inside) continue;
                        expect(
                            isFloorWalkable(h1CollisionGeom, x, y, PLAYER_RADIUS),
                            `opening ${o.id} approach (${along.toFixed(0)},${normal.toFixed(0)}) blocked`
                        ).toBe(true);
                    }
                }
            }
        }
    });

    it('no furniture/container overlaps a wall rect, another piece (except vehicle containers on the car), or sits outside its room', () => {
        const wallRects = h1Geom.wallRects;
        const pieces = [...h1Pop.furnitureRects, ...h1Pop.containers];
        const anchorOf = (p) => (p.type === 'container' && CONTAINER_DEFS[p.key] ? CONTAINER_DEFS[p.key].anchor : null);

        for (const p of pieces) {
            const rect = { x: p.x, y: p.y, width: p.width, height: p.height };
            expect(p.width, `${p.id} width`).toBeGreaterThan(0);
            expect(p.height, `${p.id} height`).toBeGreaterThan(0);
            // inside its room geometry (px)
            const room = h1Geom.rooms.find((r) => r.id === p.roomId);
            const insideRoom = room.partsPx.some(
                ([x, y, w, h]) => rect.x >= x - 0.5 && rect.y >= y - 0.5 && rect.x + rect.width <= x + w + 0.5 && rect.y + rect.height <= y + h + 0.5
            );
            expect(insideRoom, `${p.id} not inside room ${p.roomId}`).toBe(true);
            // never intersects a wall slab
            for (const w of wallRects) {
                expect(overlaps(rect, w), `${p.id} intersects wall`).toBe(false);
            }
        }
        // pairwise non-overlap
        for (let i = 0; i < pieces.length; i++) {
            for (let j = i + 1; j < pieces.length; j++) {
                const a = pieces[i];
                const b = pieces[j];
                if (anchorOf(a) === b.key || anchorOf(b) === a.key) continue; // trunk/cabin sit on the car
                const ra = { x: a.x, y: a.y, width: a.width, height: a.height };
                const rb = { x: b.x, y: b.y, width: b.width, height: b.height };
                expect(overlaps(ra, rb, 0), `${a.id} overlaps ${b.id}`).toBe(false);
            }
        }
    });

    it('every room, portal stand and container access point is reachable on foot around the furniture', () => {
        const front = h1Geom.portals.find((p) => p.kind === 'exterior' && p.exit === 'front');
        const flood = floodFloor(h1CollisionGeom, front.standPx);
        for (const room of h1Geom.rooms) {
            expect(flood.roomTouched(room), `room ${room.id} unreachable with furniture`).toBe(true);
        }
        for (const p of h1Geom.portals) {
            expect(flood.reached(p.standPx.x, p.standPx.y), `portal ${p.id} unreachable`).toBe(true);
        }
        expect(checkFloorConnectivity(h1Geom, h1Solids).ok).toBe(true);
        for (const c of h1Pop.containers) {
            expect(c.access, `${c.id} has no access point`).toBeTruthy();
            expect(flood.reached(c.access.x, c.access.y), `${c.id} access unreachable`).toBe(true);
        }
    });

    it('every container has a walkable standing point adjacent to it', () => {
        for (const c of h1Pop.containers) {
            expect(c.access, `${c.id} access`).toBeTruthy();
            expect(
                isFloorWalkable(h1CollisionGeom, c.access.x, c.access.y, PLAYER_RADIUS),
                `${c.id} access not walkable (solid)` 
            ).toBe(true);
            expect(circleHitsRects(c.access.x, c.access.y, PLAYER_RADIUS, h1Solids), `${c.id} access inside a solid`).toBe(false);
            // access point is actually near the container (<= 3 ft from its rect edge)
            const dx = Math.max(c.x - c.access.x, 0, c.access.x - (c.x + c.width));
            const dy = Math.max(c.y - c.access.y, 0, c.access.y - (c.y + c.height));
            const distFt = Math.hypot(dx, dy) / h1Geom.scale;
            expect(distFt, `${c.id} access too far`).toBeLessThanOrEqual(3.0);
        }
    });

    it('solid furniture physically blocks movement — walking into the parked car stops the player', () => {
        const car = h1Pop.furnitureRects.find((f) => f.roomId === 'garage' && f.key === 'car');
        expect(car).toBeTruthy();
        const scale = h1Geom.scale;
        let pos = { x: 45.6 * scale, y: 18.0 * scale };
        expect(isFloorWalkable(h1CollisionGeom, pos.x, pos.y, PLAYER_RADIUS)).toBe(true);
        // Drive straight east toward the car for plenty of frames.
        for (let i = 0; i < 120; i++) {
            const nx = pos.x + 3;
            if (isFloorWalkable(h1CollisionGeom, nx, pos.y, PLAYER_RADIUS)) pos.x = nx;
        }
        expect(pos.x).toBeLessThanOrEqual(car.x - PLAYER_RADIUS + 0.01);
        expect(pos.x).toBeGreaterThan(car.x - 40);
        // Without furniture collision the same walk sails straight through the car.
        expect(isFloorWalkable(h1Geom, car.x + car.width / 2, car.y + car.height / 2, PLAYER_RADIUS)).toBe(true);
        expect(isFloorWalkable(h1CollisionGeom, car.x + car.width / 2, car.y + car.height / 2, PLAYER_RADIUS)).toBe(false);
    });
});

/* ========================================================================= *
 * 4. House access tiering
 * ========================================================================= */

describe('House access tiering', () => {
    const openPop = populateHouseFloor({ ...H1, access: 'open' }, h1Geom, 1);
    const closedPop = populateHouseFloor({ ...H1, access: 'closed' }, h1Geom, 1);
    const lockedPop = populateHouseFloor({ ...H1, access: 'locked' }, h1Geom, 1);

    it('applies the exact 0.55 / 0.85 / 1.35 loot multipliers', () => {
        expect(openPop.access.state).toBe('open');
        expect(openPop.access.lootMultiplier).toBe(0.55);
        expect(closedPop.access.lootMultiplier).toBe(0.85);
        expect(lockedPop.access.lootMultiplier).toBe(1.35);
        expect(openPop.occupancyProfile.lootMultiplier).toBe(0.55);
        expect(lockedPop.occupancyProfile.lootMultiplier).toBe(1.35);
    });

    it('locked house tier yields higher average loot richness than closed, which beats open', () => {
        const avg = (pop) => {
            const vals = pop.containers.map((c) => c.lootRichness);
            return vals.reduce((s, v) => s + v, 0) / vals.length;
        };
        const openAvg = avg(openPop);
        const closedAvg = avg(closedPop);
        const lockedAvg = avg(lockedPop);
        expect(closedAvg).toBeGreaterThan(openAvg);
        expect(lockedAvg).toBeGreaterThan(closedAvg);
        expect(lockedAvg / openAvg).toBeCloseTo(1.35 / 0.55, 3);
        // Container-by-container comparison holds too.
        for (let i = 0; i < openPop.containers.length; i++) {
            expect(lockedPop.containers[i].lootRichness).toBeGreaterThan(openPop.containers[i].lootRichness);
        }
        // Rolled loot is also richer on average (picked-over houses give fewer rolls).
        const totalRolls = (pop) => pop.containers.reduce((s, c) => s + c.rolls, 0);
        expect(totalRolls(lockedPop)).toBeGreaterThan(totalRolls(openPop));
    });

    it('tiering changes loot, not the furniture layout or door states', () => {
        const layout = (pop) => JSON.stringify(pop.furnitureRects.map((f) => [f.id, f.x, f.y, f.width, f.height]));
        expect(layout(openPop)).toBe(layout(lockedPop));
        const doorStates = (pop) => JSON.stringify(pop.doors.map((d) => [d.doorId, d.state]));
        expect(doorStates(openPop)).toBe(doorStates(lockedPop));
    });

    it('carries occupancyProfile metadata with a valid occupancy hint', () => {
        for (const pop of [openPop, closedPop, lockedPop]) {
            expect(OCCUPANCY_PROFILES).toContain(pop.occupancyProfile.occupancyHint);
            expect(pop.occupancyProfile.state).toBe(pop.access.state);
            expect(pop.occupancyProfile.noiseEvents.breakCarCabin).toBe(420);
            expect(pop.occupancyProfile.noiseEvents.forceLockedDoor).toBe(520);
            expect(pop.occupancyProfile.noiseEvents.crackSafe).toBe(300);
        }
        expect(resolveHouseAccess({ id: 'H1' }).occupancyHint).toBe('empty');
        expect(resolveHouseAccess({ ...H1, access: { state: 'locked', occupancyHint: 'survivor_holdout' } }).occupancyProfile.occupancyHint).toBe('survivor_holdout');
    });

    it('all 9 cul-de-sac houses resolve to a valid tier deterministically', () => {
        for (const house of HOUSES) {
            const a = resolveHouseAccess(house);
            const b = resolveHouseAccess(house);
            expect(a).toEqual(b);
            expect(Object.keys(HOUSE_ACCESS_TIERS)).toContain(a.state);
            expect(a.lootMultiplier).toBe(HOUSE_ACCESS_TIERS[a.state].lootMultiplier);
            expect(OCCUPANCY_PROFILES).toContain(a.occupancyHint);
        }
        const tiers = new Set(HOUSES.map((h) => resolveHouseAccess(h).state));
        expect(tiers.has('open')).toBe(true);
        expect(tiers.has('closed')).toBe(true);
        expect(tiers.has('locked')).toBe(true);
        // Unknown house ids still resolve deterministically.
        const unk1 = resolveHouseAccess({ id: 'H-unknown-99' });
        expect(unk1).toEqual(resolveHouseAccess({ id: 'H-unknown-99' }));
        expect(Object.keys(HOUSE_ACCESS_TIERS)).toContain(unk1.state);
    });
});

/* ========================================================================= *
 * 5. One-way interior doors
 * ========================================================================= */

describe('One-way interior doors', () => {
    const operable = h1Pop.doors.filter((d) => d.operable);
    const arches = h1Pop.doors.filter((d) => !d.operable);

    it('open-concept arches and openings stay open and non-blocking', () => {
        expect(arches.length).toBe(6); // o-hall-foyer + 5 arches in H1
        for (const d of arches) {
            expect(['arch', 'opening']).toContain(d.kind);
            expect(d.state).toBe('open');
            expect(d.blocking).toBe(false);
            expect(d.collisionRect).toBeNull();
            expect(d.sightRect).toBeNull();
            expect(d.promptText).toBeNull();
            expect(doorPrompt(d)).toBeNull();
            expect(isDoorBlocking(d)).toBe(false);
        }
    });

    it('real doors (bedrooms, bath, closets, mudroom-garage) carry valid states and mix open/closed/locked in H1', () => {
        for (const d of h1Pop.doors) {
            expect(DOOR_STATES).toContain(d.state);
            expect(d.oneWay).toBe(true);
            expect(d.reClosable).toBe(false);
        }
        expect(operable.length).toBe(7);
        for (const d of operable) {
            expect(['door', 'garage-entry', 'slider']).toContain(d.kind);
            expect(d.label.length).toBeGreaterThan(0);
        }
        const states = operable.map((d) => d.state);
        expect(states).toContain('open');
        expect(states).toContain('closed');
        expect(states).toContain('locked');

        const byDoor = (id) => operable.find((d) => d.doorId === id);
        expect(byDoor('d-primary-hall').state).toBe('closed');
        expect(byDoor('d-bath-hall').state).toBe('closed');
        expect(byDoor('d-mudroom-garage').state).toBe('locked');
        expect(byDoor('d-bed2-hall').state).toBe('open');
        expect(byDoor('d-primary-wic').state).toBe('open');
    });

    it('closed and locked doors expose collision + sightline rects; open doors do not', () => {
        for (const d of h1Pop.doors) {
            if (d.state === 'closed' || d.state === 'locked') {
                expect(d.blocking).toBe(true);
                expect(isDoorBlocking(d)).toBe(true);
                expect(d.collisionRect, `${d.id} collisionRect`).toBeTruthy();
                expect(d.sightRect, `${d.id} sightRect`).toBeTruthy();
                const rects = doorRects(d);
                expect(rects.collisionRect).toEqual(d.collisionRect);
                expect(rects.sightRect).toEqual(d.sightRect);
                // Slab spans the doorway gap and is thin across the wall.
                const along = d.orient === 'h' ? d.collisionRect.width : d.collisionRect.height;
                const across = d.orient === 'h' ? d.collisionRect.height : d.collisionRect.width;
                expect(along).toBeCloseTo(d.spanPx, 1);
                expect(across).toBeGreaterThan(2);
                expect(across).toBeLessThan(12);
                expect(d.sightRect.width).toBeGreaterThan(0);
                expect(d.sightRect.height).toBeGreaterThan(0);
            } else {
                expect(d.blocking).toBe(false);
                expect(d.collisionRect).toBeNull();
                expect(d.sightRect).toBeNull();
                expect(doorRects(d)).toEqual({ collisionRect: null, sightRect: null });
            }
        }
    });

    it('prompts: closed doors say OPEN, locked doors say FORCE OPEN with the 520px noise radius', () => {
        for (const d of operable) {
            const p = doorPrompt(d);
            if (d.state === 'closed') {
                expect(p).toBeTruthy();
                expect(p.verb).toBe('OPEN');
                expect(p.promptText).toMatch(/^OPEN · /);
                expect(p.promptText).toBe(`OPEN · ${d.label.toUpperCase()}`);
                expect(p.noiseRadius).toBe(0);
            } else if (d.state === 'locked') {
                expect(p).toBeTruthy();
                expect(p.verb).toBe('FORCE OPEN');
                expect(p.promptText).toMatch(/^FORCE OPEN · LOCKED /);
                expect(p.promptText).toBe(`FORCE OPEN · LOCKED ${d.label.toUpperCase()}`);
                expect(p.noiseRadius).toBe(520);
            } else {
                expect(p).toBeNull();
            }
        }
        const garageDoor = operable.find((d) => d.doorId === 'd-mudroom-garage');
        expect(garageDoor.promptText).toBe('FORCE OPEN · LOCKED GARAGE ENTRY DOOR');
    });

    it('one-way open: opening a closed/locked door is permanent and never re-closable', () => {
        const closed = operable.find((d) => d.state === 'closed');
        const locked = operable.find((d) => d.state === 'locked');

        const pushed = openDoor(closed);
        expect(pushed.state).toBe('open');
        expect(pushed.blocking).toBe(false);
        expect(pushed.locked).toBe(false);
        expect(pushed.collisionRect).toBeNull();
        expect(pushed.sightRect).toBeNull();
        expect(doorPrompt(pushed)).toBeNull();
        expect(pushed.openedBy).toBe('push');
        expect(pushed.forced).toBe(false);
        expect(pushed.oneWay).toBe(true);
        expect(pushed.reClosable).toBe(false);
        // Already-open door is a no-op (stays open).
        expect(openDoor(pushed)).toBe(pushed);
        expect(openDoor(pushed).state).toBe('open');

        const forced = openDoor(locked);
        expect(forced.state).toBe('open');
        expect(forced.wasLocked).toBe(true);
        expect(forced.openedBy).toBe('force');
        expect(forced.forced).toBe(true);
        expect(forced.collisionRect).toBeNull();
        expect(forced.sightRect).toBeNull();
        expect(forced.noiseRadius).toBe(0);
        // Original door object is not mutated (pure).
        expect(locked.state).toBe('locked');
        expect(closed.state).toBe('closed');
        // Arches are returned untouched.
        expect(openDoor(arches[0])).toBe(arches[0]);
    });

    it('closed doors genuinely block movement & sight until opened', () => {
        const door = h1Pop.doors.find((d) => d.doorId === 'd-primary-hall');
        expect(door.state).toBe('closed');
        // Doorway centre is passable without the door slab ...
        expect(isFloorWalkable(h1CollisionGeom, door.cx, door.cy, PLAYER_RADIUS)).toBe(true);
        // ... and blocked when blocked doors are merged into collision.
        const doorCollision = buildPopulationCollisionGeom(h1Geom, h1Pop, { includeDoors: true });
        expect(isFloorWalkable(doorCollision, door.cx, door.cy, PLAYER_RADIUS)).toBe(false);
        // Sight colliders include the closed door slab (vision blocker).
        expect(h1Pop.colliders.doorSight.some((r) => r.id === door.id)).toBe(true);
        expect(h1Pop.colliders.sight.some((r) => r.id === door.id)).toBe(true);
        // Open doors / arches add no door colliders.
        const openIds = new Set(h1Pop.doors.filter((d) => !d.blocking).map((d) => d.id));
        for (const r of h1Pop.colliders.doorMovement) expect(openIds.has(r.id)).toBe(false);
        // After opening, the slab is gone from the door collider list.
        const opened = openDoor(door);
        expect(opened.collisionRect).toBeNull();
        expect(isDoorBlocking(opened)).toBe(false);
    });

    it('2-story houses link door records for every floor and never produce invalid states', () => {
        for (const { house, floorNumber, pop } of allHouseCases) {
            for (const d of pop.doors) {
                expect(DOOR_STATES, `${house.id} f${floorNumber} ${d.doorId}`).toContain(d.state);
                expect(d.oneWay).toBe(true);
                expect(d.reClosable).toBe(false);
                if (!d.operable) {
                    expect(d.state).toBe('open');
                    expect(d.blocking).toBe(false);
                }
                if (d.state === 'locked') {
                    expect(d.locked).toBe(true);
                    expect(d.noiseRadius).toBe(520);
                    expect(d.promptText).toMatch(/^FORCE OPEN · LOCKED /);
                }
                if (d.state === 'closed') {
                    expect(d.blocking).toBe(true);
                    expect(d.collisionRect).toBeTruthy();
                    expect(d.sightRect).toBeTruthy();
                }
                if (d.state === 'open') {
                    expect(d.blocking).toBe(false);
                    expect(d.collisionRect).toBeNull();
                    expect(d.sightRect).toBeNull();
                }
            }
        }
    });
});

/* ========================================================================= *
 * 6. All 9 houses / 14 floors
 * ========================================================================= */

describe('All Allen Edwin houses / floors populate cleanly', () => {
    it('covers 9 houses and 14 floors', () => {
        expect(HOUSES.length).toBe(9);
        expect(allHouseCases.length).toBe(14);
    });

    it.each(allHouseCases.map((c) => [`${c.house.id} f${c.floorNumber}`, c]))('%s populates every room with decor + containers and valid loot', (_label, { plan, floorNumber, geom, pop }) => {
        expect(pop.warnings, `warnings for ${pop.houseId}`).toEqual([]);
        expect(pop.furnitureRects.length).toBeGreaterThan(0);
        expect(pop.containers.length).toBeGreaterThan(0);
        expect(pop.doors.length).toBe((plan.floors.find((f) => f.floor === floorNumber).doors || []).length);

        // Room archetypes resolve + every interior room gets a floor decor entry.
        for (const room of geom.rooms) {
            const floorDecor = pop.roomDecor.find((d) => d.kind === 'floor' && d.roomId === room.id);
            expect(floorDecor, `${pop.houseId} f${floorNumber} ${room.id} floor decor`).toBeTruthy();
            expect(floorDecor.archetype).toBe(archetypeForRoom(room));
            if (room.type !== 'porch' && room.type !== 'stairs') {
                expect(
                    pop.containers.some((c) => c.roomId === room.id),
                    `${pop.houseId} f${floorNumber} ${room.id} has no container`
                ).toBe(true);
            }
        }

        // Containers: prompt format, loot table valid, rolled loot non-empty, access point present.
        for (const c of pop.containers) {
            expect(c.promptText).toBe(`${c.verb} · ${c.label.toUpperCase()}`);
            for (const id of c.lootTable) expect(LOOT_ITEMS[id]).toBeTruthy();
            expect(c.loot.items.length).toBeGreaterThan(0);
            expect(c.access, `${c.id} access`).toBeTruthy();
            expect(c.lootRichness).toBeGreaterThan(0);
        }
    });

    it.each(allHouseCases.map((c) => [`${c.house.id} f${c.floorNumber}`, c]))('%s furniture/containers never block portals or doorways and every room stays reachable', (_label, { geom, pop }) => {
        const solids = [...pop.furnitureRects, ...pop.containers].filter((p) => p.solid).map((p) => ({ x: p.x, y: p.y, width: p.width, height: p.height }));
        const collisionGeom = buildPopulationCollisionGeom(geom, pop, { includeDoors: false });

        for (const portal of geom.portals) {
            expect(
                isFloorWalkable(collisionGeom, portal.standPx.x, portal.standPx.y, PLAYER_RADIUS),
                `${pop.houseId} f${pop.floorNumber} portal ${portal.id} stand blocked`
            ).toBe(true);
        }
        for (const o of geom.openings) {
            expect(
                isFloorWalkable(collisionGeom, o.cx, o.cy, PLAYER_RADIUS),
                `${pop.houseId} f${pop.floorNumber} opening ${o.id} blocked`
            ).toBe(true);
        }
        expect(checkFloorConnectivity(geom, solids).ok, `${pop.houseId} f${pop.floorNumber} disconnected`).toBe(true);

        // Independent flood from the floor entry reaches every room and every portal stand.
        let start;
        if (geom.floorNumber === 1) start = geom.portals.find((p) => p.kind === 'exterior' && p.exit === 'front').standPx;
        else start = geom.portals.find((p) => p.kind === 'stairs').standPx;
        const flood = floodFloor(collisionGeom, start);
        for (const room of geom.rooms) {
            expect(flood.roomTouched(room), `${pop.houseId} f${pop.floorNumber} room ${room.id} unreachable`).toBe(true);
        }
        for (const p of geom.portals) {
            expect(flood.reached(p.standPx.x, p.standPx.y), `${pop.houseId} f${pop.floorNumber} portal ${p.id} unreachable`).toBe(true);
        }
        for (const c of pop.containers) {
            expect(
                isFloorWalkable(collisionGeom, c.access.x, c.access.y, PLAYER_RADIUS),
                `${pop.houseId} f${pop.floorNumber} ${c.id} access blocked`
            ).toBe(true);
            expect(flood.reached(c.access.x, c.access.y), `${pop.houseId} f${pop.floorNumber} ${c.id} access unreachable`).toBe(true);
        }
    });

    it('H9 uses the mirrored integrity_1250 hero layout', () => {
        const h9Plan = getFloorPlan(H9.template, H9.mirrored);
        const h9Geom = buildFloorGeometry(h9Plan, 1);
        const h9Pop = populateHouseFloor(H9, h9Geom, 1);
        expect(h9Pop.warnings).toEqual([]);
        const h1Car = h1Pop.furnitureRects.find((f) => f.roomId === 'garage' && f.key === 'car');
        const h9Car = h9Pop.furnitureRects.find((f) => f.roomId === 'garage' && f.key === 'car');
        const planPx = h9Plan.width * h9Geom.scale;
        expect(h9Car.x).toBeCloseTo(planPx - (h1Car.x + h1Car.width), 1);
        expect(h9Car.y).toBeCloseTo(h1Car.y, 1);
        // Same hero door states as H1, different house access tier (closed by default).
        const h9States = Object.fromEntries(h9Pop.doors.filter((d) => d.operable).map((d) => [d.doorId, d.state]));
        const h1States = Object.fromEntries(h1Pop.doors.filter((d) => d.operable).map((d) => [d.doorId, d.state]));
        expect(h9States).toEqual(h1States);
        expect(h9Pop.access.state).toBe('closed');
        expect(h1Pop.access.state).toBe('open');
    });

    it('door starting states vary deterministically per house (generic generator)', () => {
        const stateSignature = (houseId) => {
            const c = allHouseCases.filter((x) => x.house.id === houseId).flatMap((x) => x.pop.doors.filter((d) => d.operable).map((d) => `${d.doorId}:${d.state}`));
            return c.join('|');
        };
        // H2/H8 share the same template (mirrored) but have different house ids → different seeds.
        expect(stateSignature('H2')).not.toBe(stateSignature('H8'));
        // Deterministic across repeated runs.
        const h2 = allHouseCases.find((x) => x.house.id === 'H2' && x.floorNumber === 1);
        const again = populateHouseFloor(h2.house, h2.geom, 1);
        expect(JSON.stringify(again)).toBe(JSON.stringify(h2.pop));
    });

    it('colliders expose separate furniture/container/door movement + sight sets', () => {
        const c = h1Pop.colliders;
        expect(Array.isArray(c.movement)).toBe(true);
        expect(Array.isArray(c.sight)).toBe(true);
        expect(c.movement.length).toBeGreaterThan(20);
        expect(c.sight.length).toBeGreaterThan(5);
        // Sight is a subset-shaped list: every sight collider is either a tall piece or a blocked door.
        const ids = new Set([...h1Pop.furnitureRects, ...h1Pop.containers, ...h1Pop.doors].map((p) => p.id));
        for (const r of c.sight) expect(ids.has(r.id)).toBe(true);
        // Movement includes every solid furniture + container + blocked door.
        const solidPieces = [...h1Pop.furnitureRects, ...h1Pop.containers].filter((p) => p.solid);
        const blockedDoors = h1Pop.doors.filter((d) => d.blocking);
        expect(c.movement.length).toBe(solidPieces.length + blockedDoors.length);
        // Tall pieces are marked as sight blockers: car, fridge, bookshelf, safe?
        expect(c.furnitureSight.some((r) => r.id.includes('-car-'))).toBe(true);
        expect(c.containerSight.some((r) => r.id.includes('-bookshelf-'))).toBe(true);
        expect(c.containerSight.some((r) => r.id.includes('-fridge-'))).toBe(true);
    });
});
