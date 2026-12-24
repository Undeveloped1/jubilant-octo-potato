/**
 * src/levels/suburbsCulDeSac.js
 *
 * LEVEL 01 — THE SUBURBS (Cul-de-Sac Tutorial) — overworld hub data.
 *
 * PURE ARCHITECTURE & PLACEMENT DATA (Build Phase 1):
 * roads, forest perimeter, center island, 9 Allen Edwin house plots with
 * driveway polygons + front/garage/back portals linked to floor plans,
 * the south plane-crash debris field and 3-stage jet-fuel exit barrier,
 * and 3 parked vehicles. NO enemies, NO loot tables — those fields are
 * explicitly empty arrays and are populated in Phase 2.
 *
 * Coordinate system: world pixels, origin top-left, +x east, +y south
 * (north = small y, south = large y). Final renderer scales as needed.
 *
 * Reference: docs/levels/L01_SUBURBS_CUL_DE_SAC.md
 */

import { getFloorPlan, collectRooms } from './floorPlans.js';

export const SUBURBS_LEVEL_ID = 'L01_suburbs_cul_de_sac';
export const SUBURBS_DIMENSIONS = Object.freeze({ width: 2400, height: 2400 });

/* ------------------------------------------------------------------------- *
 * Deterministic helpers (pure data generation, no runtime randomness)
 * ------------------------------------------------------------------------- */

function makeRng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

function circlePolygon(cx, cy, radius, segments = 44) {
    const pts = [];
    for (let i = 0; i < segments; i++) {
        const a = (i / segments) * Math.PI * 2;
        pts.push([Math.round(cx + Math.cos(a) * radius), Math.round(cy + Math.sin(a) * radius)]);
    }
    return pts;
}

function rectPolygon(x, y, w, h) {
    return [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
    ];
}

/** Scatter dense forest trees inside `bandRect`, avoiding `keepOut` rects. */
function scatterTrees(seed, bandRect, count, keepOut = []) {
    const [bx, by, bw, bh] = bandRect;
    const rng = makeRng(seed);
    const trees = [];
    const margin = 18;
    let guard = 0;
    while (trees.length < count && guard < count * 20) {
        guard++;
        const x = Math.round(bx + margin + rng() * Math.max(1, bw - margin * 2));
        const y = Math.round(by + margin + rng() * Math.max(1, bh - margin * 2));
        const r = 22 + Math.round(rng() * 22);
        const blocked = keepOut.some(([kx, ky, kw, kh]) => x + r > kx && x - r < kx + kw && y + r > ky && y - r < ky + kh);
        if (blocked) continue;
        trees.push({ x, y, r, kind: rng() < 0.35 ? 'pine' : 'oak' });
    }
    return trees;
}

/* ------------------------------------------------------------------------- *
 * Roads — keyhole cul-de-sac + south cross-road
 * ------------------------------------------------------------------------- */

const BULB = { id: 'cul-de-sac-bulb', type: 'circle', x: 1200, y: 1060, radius: 540 };

export const ROADS = Object.freeze([
    {
        id: 'cul-de-sac-bulb',
        label: 'Cul-de-Sac Turnaround Bulb',
        type: 'circle',
        x: BULB.x,
        y: BULB.y,
        radius: BULB.radius,
        material: 'asphalt',
        poly: circlePolygon(BULB.x, BULB.y, BULB.radius, 48),
    },
    {
        id: 'entrance-stem',
        label: 'Entrance Stem',
        type: 'rect',
        rect: { x: 1080, y: 1480, w: 240, h: 850 },
        material: 'asphalt',
        poly: rectPolygon(1080, 1480, 240, 850),
    },
    {
        id: 'south-cross-road',
        label: 'South Cross-Road (Zone 2 Connection)',
        type: 'rect',
        rect: { x: 0, y: 2180, w: 2400, h: 150 },
        material: 'asphalt',
        poly: rectPolygon(0, 2180, 2400, 150),
    },
]);

/* ------------------------------------------------------------------------- *
 * Forest perimeter (West, North, East) — natural hard boundary
 * ------------------------------------------------------------------------- */

export const FOREST_PERIMETER = {
    west: { x: 0, y: 0, w: 200, h: 2400 },
    north: { x: 0, y: 0, w: 2400, h: 140 },
    east: { x: 2200, y: 0, w: 200, h: 2400 },
    treeDensity: 'dense',
    treeCount: 0,
};

const WEST_BAND = [0, 0, 200, 2400];
const NORTH_BAND = [0, 0, 2400, 140];
const EAST_BAND = [2200, 0, 200, 2400];

// Keep trees out of anything built near the border (H3/H7 lots sit close to the side bands).
const FOREST_KEEP_OUT = [
    [230, 780, 300, 230], // H3
    [1830, 780, 300, 230], // H7
];

const WEST_TREES = scatterTrees(0x51a7, WEST_BAND, 120, FOREST_KEEP_OUT);
const NORTH_TREES = scatterTrees(0x51a8, NORTH_BAND, 110, FOREST_KEEP_OUT);
const EAST_TREES = scatterTrees(0x51a9, EAST_BAND, 120, FOREST_KEEP_OUT);

// Secondary yard clumps behind the top-row houses (blocks corner sightlines).
const YARD_TREES = [
    ...scatterTrees(0x51aa, [200, 150, 300, 600], 16),
    ...scatterTrees(0x51ab, [1900, 150, 300, 600], 16),
    ...scatterTrees(0x51ac, [200, 1050, 260, 300], 10),
    ...scatterTrees(0x51ad, [1940, 1050, 260, 300], 10),
];

FOREST_PERIMETER.treeCount = WEST_TREES.length + NORTH_TREES.length + EAST_TREES.length;

/* ------------------------------------------------------------------------- *
 * Cul-de-Sac Center Island — sightline breaker
 * ------------------------------------------------------------------------- */

export const CENTER_ISLAND = Object.freeze({
    id: 'cul-de-sac-island',
    label: 'Cul-de-Sac Center Island',
    type: 'landscaped-island',
    x: 1200,
    y: 1060,
    radius: 170,
    poly: circlePolygon(1200, 1060, 170, 28),
    sightlineBreaker: true,
    features: {
        oakTree: { id: 'island-oak', label: 'Mature Oak Tree', x: 1180, y: 1030, trunkRadius: 22, canopyRadius: 78 },
        hedges: [
            { id: 'hedge-nw', x: 1090, y: 980, w: 95, h: 26, rotationDeg: -35 },
            { id: 'hedge-ne', x: 1245, y: 985, w: 95, h: 26, rotationDeg: 35 },
            { id: 'hedge-s', x: 1120, y: 1110, w: 170, h: 26, rotationDeg: 0 },
        ],
        mailboxes: [
            { id: 'mailbox-h4', label: 'Brick Mailbox (H4)', x: 1330, y: 1040, brick: true },
            { id: 'mailbox-h5', label: 'Brick Mailbox (H5)', x: 1352, y: 1062, brick: true },
            { id: 'mailbox-h6', label: 'Brick Mailbox (H6)', x: 1330, y: 1084, brick: true },
        ],
        streetlamp: { id: 'island-lamp', label: 'Warm Streetlamp', x: 1120, y: 1005, color: 0xe8a245, warm: true, flicker: true },
        scrap: [
            { id: 'island-scrap-luggage', label: 'Fallen Suitcase', x: 1215, y: 1135, rotationDeg: 22 },
            { id: 'island-scrap-wing', label: 'Wing Panel Scrap', x: 1100, y: 1080, rotationDeg: -12 },
        ],
    },
    obstacles: [
        { id: 'island-oak-trunk', kind: 'circle', x: 1180, y: 1030, radius: 26 },
        { id: 'island-hedge-nw', kind: 'rect', x: 1080, y: 962, w: 110, h: 44 },
        { id: 'island-hedge-ne', kind: 'rect', x: 1232, y: 966, w: 110, h: 44 },
        { id: 'island-hedge-s', kind: 'rect', x: 1118, y: 1108, w: 174, h: 34 },
        { id: 'island-lamp-post', kind: 'circle', x: 1120, y: 1005, radius: 10 },
        { id: 'island-mailboxes', kind: 'rect', x: 1318, y: 1028, w: 46, h: 68 },
    ],
});

/* ------------------------------------------------------------------------- *
 * The 9 houses (Allen Edwin templates, linked to floorPlans.js)
 * ------------------------------------------------------------------------- */

/**
 * House plot schema:
 *   id, name, template, mirrored, floors, role,
 *   footprint { x, y, w, h }, facing: 'north'|'south'|'east'|'west',
 *   driveway: polygon, portals: { front, garage, back }
 *     each portal: { x, y, floor: 1, spawn: { x, y } }
 *     - (x, y) is the overworld doorstep coordinate on the footprint edge
 *     - spawn is the interior floor-1 coordinate (plan space, mirrored if
 *       `mirrored` is true) and must equal the plan's portal `stand` point
 *   flags: optional structural/world-state flags (e.g. debrisDamaged)
 */
export const HOUSES = Object.freeze([
    {
        id: 'H1',
        name: 'Starter Ranch (H1)',
        template: 'integrity_1250',
        mirrored: false,
        floors: 1,
        role: 'intro-starter-house',
        footprint: { x: 680, y: 1840, w: 300, h: 220 },
        facing: 'east',
        driveway: [[820, 2060], [980, 2060], [1040, 2180], [900, 2180]],
        portals: {
            front: { x: 980, y: 1950, floor: 1, spawn: { x: 28, y: 29 } },
            garage: { x: 830, y: 2060, floor: 1, spawn: { x: 55, y: 29 } },
            back: { x: 680, y: 1910, floor: 1, spawn: { x: 39.5, y: 2.5 } },
        },
        flags: [],
    },
    {
        id: 'H2',
        name: 'Yuppie Colonial (H2)',
        template: 'integrity_1520',
        mirrored: false,
        floors: 2,
        role: 'door-peeking-and-stairs-teacher',
        footprint: { x: 300, y: 1420, w: 300, h: 230 },
        facing: 'east',
        driveway: [[600, 1500], [980, 1610], [960, 1690], [600, 1620]],
        portals: {
            front: { x: 600, y: 1535, floor: 1, spawn: { x: 22, y: 25 } },
            garage: { x: 450, y: 1650, floor: 1, spawn: { x: 45, y: 27 } },
            back: { x: 300, y: 1480, floor: 1, spawn: { x: 4, y: 2.5 } },
        },
        flags: [],
    },
    {
        id: 'H3',
        name: 'Mid-Suburb Ranch (H3)',
        template: 'integrity_1605',
        mirrored: false,
        floors: 1,
        role: 'central-spine-hallway-house',
        footprint: { x: 230, y: 780, w: 300, h: 230 },
        facing: 'east',
        driveway: [[530, 850], [760, 940], [740, 1020], [530, 940]],
        portals: {
            front: { x: 530, y: 895, floor: 1, spawn: { x: 37, y: 29 } },
            garage: { x: 380, y: 1010, floor: 1, spawn: { x: 65, y: 29 } },
            back: { x: 230, y: 840, floor: 1, spawn: { x: 37, y: 2.5 } },
        },
        flags: [],
    },
    {
        id: 'H4',
        name: 'Corner Colonial (H4, mirrored)',
        template: 'integrity_1520',
        mirrored: true,
        floors: 2,
        role: 'tight-2-story-clearing',
        footprint: { x: 520, y: 190, w: 300, h: 230 },
        facing: 'south',
        driveway: [[600, 420], [720, 420], [660, 560], [540, 560]],
        portals: {
            front: { x: 670, y: 420, floor: 1, spawn: { x: 34, y: 25 } },
            garage: { x: 600, y: 420, floor: 1, spawn: { x: 11, y: 27 } },
            back: { x: 670, y: 190, floor: 1, spawn: { x: 52, y: 2.5 } },
        },
        flags: [],
    },
    {
        id: 'H5',
        name: 'Anchor Colonial (H5)',
        template: 'integrity_1520',
        mirrored: false,
        floors: 2,
        role: 'anchor-crown-house',
        footprint: { x: 1050, y: 170, w: 300, h: 230 },
        facing: 'south',
        driveway: [[1260, 400], [1380, 400], [1420, 540], [1300, 540]],
        portals: {
            front: { x: 1200, y: 400, floor: 1, spawn: { x: 22, y: 25 } },
            garage: { x: 1120, y: 400, floor: 1, spawn: { x: 45, y: 27 } },
            back: { x: 1200, y: 170, floor: 1, spawn: { x: 4, y: 2.5 } },
        },
        flags: ['anchor'],
    },
    {
        id: 'H6',
        name: 'Corner Ranch (H6, mirrored, damaged)',
        template: 'integrity_1605',
        mirrored: true,
        floors: 1,
        role: 'quick-garage-porch-grab',
        footprint: { x: 1580, y: 190, w: 300, h: 230 },
        facing: 'south',
        driveway: [[1680, 420], [1800, 420], [1900, 560], [1780, 560]],
        portals: {
            front: { x: 1730, y: 420, floor: 1, spawn: { x: 39, y: 29 } },
            garage: { x: 1650, y: 420, floor: 1, spawn: { x: 11, y: 29 } },
            back: { x: 1730, y: 190, floor: 1, spawn: { x: 39, y: 2.5 } },
        },
        flags: ['roof-debris-damaged'],
    },
    {
        id: 'H7',
        name: 'Debris-Hit Colonial (H7)',
        template: 'integrity_1520',
        mirrored: false,
        floors: 2,
        role: 'high-value-garage-and-yard-shed',
        footprint: { x: 1830, y: 780, w: 300, h: 230 },
        facing: 'west',
        driveway: [[1610, 900], [1830, 840], [1830, 950], [1630, 1000]],
        portals: {
            front: { x: 1830, y: 895, floor: 1, spawn: { x: 22, y: 25 } },
            garage: { x: 1980, y: 1010, floor: 1, spawn: { x: 45, y: 27 } },
            back: { x: 2130, y: 840, floor: 1, spawn: { x: 4, y: 2.5 } },
        },
        flags: ['plane-debris-damaged'],
    },
    {
        id: 'H8',
        name: 'Yuppie Colonial (H8, mirrored)',
        template: 'integrity_1520',
        mirrored: true,
        floors: 2,
        role: 'tactical-headset-candidate-house',
        footprint: { x: 1800, y: 1420, w: 300, h: 230 },
        facing: 'west',
        driveway: [[1450, 1560], [1800, 1480], [1800, 1600], [1430, 1670]],
        portals: {
            front: { x: 1800, y: 1535, floor: 1, spawn: { x: 34, y: 25 } },
            garage: { x: 1950, y: 1650, floor: 1, spawn: { x: 11, y: 27 } },
            back: { x: 2100, y: 1480, floor: 1, spawn: { x: 52, y: 2.5 } },
        },
        flags: [],
    },
    {
        id: 'H9',
        name: 'Starter Ranch (H9, mirrored)',
        template: 'integrity_1250',
        mirrored: true,
        floors: 1,
        role: 'intro-house-with-driveway-minivan',
        footprint: { x: 1420, y: 1840, w: 300, h: 220 },
        facing: 'west',
        driveway: [[1420, 2060], [1580, 2060], [1500, 2180], [1360, 2180]],
        portals: {
            front: { x: 1420, y: 1950, floor: 1, spawn: { x: 38, y: 29 } },
            garage: { x: 1570, y: 2060, floor: 1, spawn: { x: 11, y: 29 } },
            back: { x: 1720, y: 1910, floor: 1, spawn: { x: 26.5, y: 2.5 } },
        },
        flags: [],
    },
]);

/* ------------------------------------------------------------------------- *
 * Player spawn, crash debris field & 3-stage fire exit barrier
 * ------------------------------------------------------------------------- */

export const START_SPAWN = Object.freeze({
    id: 'Start X',
    label: 'Start X',
    x: 1200,
    y: 2040,
    facing: 'north',
    description: 'Entrance stem between H1 and H9, immediately north of the south exit.',
    betweenHouses: ['H1', 'H9'],
    northOfExit: true,
});

export const CRASH_SITE = Object.freeze({
    id: 'plane-crash-strip',
    label: 'Plane Crash Debris Field',
    center: { x: 1200, y: 2255 },
    exitCircle: { x: 1200, y: 2255, radius: 110 },
    tail: {
        id: 'crash-tail',
        label: 'Tail Section (Left)',
        x: 620,
        y: 2240,
        rotationDeg: 18,
        poly: [[430, 2190], [810, 2210], [840, 2290], [470, 2310]],
        obstacles: [
            { id: 'tail-fin', kind: 'rect', x: 450, y: 2160, w: 90, h: 120 },
            { id: 'tail-fuselage', kind: 'rect', x: 560, y: 2210, w: 250, h: 80 },
        ],
    },
    fuselage: {
        id: 'crash-fuselage',
        label: 'Fuselage (Center — blocks exit circle)',
        x: 1200,
        y: 2255,
        w: 360,
        h: 118,
        poly: [[1020, 2200], [1380, 2200], [1410, 2255], [1380, 2312], [1020, 2312], [990, 2255]],
        burning: true,
    },
    nose: {
        id: 'crash-nose',
        label: 'Nose & Debris (Right)',
        x: 1810,
        y: 2260,
        rotationDeg: -26,
        poly: [[1630, 2225], [1930, 2190], [2000, 2245], [1940, 2305], [1680, 2310]],
        debris: [
            { id: 'debris-1', x: 2070, y: 2210, kind: 'wing-panel', rotationDeg: 40 },
            { id: 'debris-2', x: 1560, y: 2330, kind: 'engine-cowl', rotationDeg: -15 },
            { id: 'debris-3', x: 980, y: 2160, kind: 'luggage-scatter', rotationDeg: 0 },
        ],
    },
    fireBarrier: {
        id: 'jet-fuel-fire-barrier',
        label: '3-Stage Jet-Fuel Fire Barrier',
        material: 'jet-fuel',
        acrossExitCircle: true,
        stages: [
            { id: 'fire-stage-1', index: 1, x: 1040, y: 2255, radius: 74, cleared: false },
            { id: 'fire-stage-2', index: 2, x: 1200, y: 2255, radius: 86, cleared: false },
            { id: 'fire-stage-3', index: 3, x: 1360, y: 2255, radius: 74, cleared: false },
        ],
        extinguishedBy: 'fire-extinguisher',
        clearsWithExtinguisherCount: 3,
        stageCount: 3,
    },
});

export const EXIT_GATES = Object.freeze([
    {
        id: 'south-exit',
        label: 'South Exit — Plane Crash Barrier',
        type: 'fire-barrier',
        circle: { x: 1200, y: 2255, radius: 110 },
        blockedBy: 'jet-fuel-fire',
        fireBarrierId: 'jet-fuel-fire-barrier',
        stageIds: ['fire-stage-1', 'fire-stage-2', 'fire-stage-3'],
        opensWhen: 'all-fire-stages-extinguished',
        leadsTo: 'Zone 2 — Main Road',
        zone: 2,
    },
]);

/* ------------------------------------------------------------------------- *
 * Parked vehicles (props, not loot containers)
 * ------------------------------------------------------------------------- */

export const VEHICLES = Object.freeze([
    {
        id: 'curb-car-h2',
        label: 'Curb Car — Left Neck (by H2)',
        kind: 'sedan',
        x: 750,
        y: 1610,
        rotationDeg: -72,
        onCurb: true,
        burning: false,
        nearHouse: 'H2',
    },
    {
        id: 'curb-car-h8',
        label: 'Curb Car — Lower-Right Curve (by H8)',
        kind: 'hatchback',
        x: 1660,
        y: 1470,
        rotationDeg: 108,
        onCurb: true,
        burning: false,
        nearHouse: 'H8',
    },
    {
        id: 'driveway-minivan-h9',
        label: 'Driveway Minivan (by H9)',
        kind: 'minivan',
        x: 1490,
        y: 2100,
        rotationDeg: -18,
        onCurb: false,
        burning: false,
        nearHouse: 'H9',
        drivewayOf: 'H9',
        // Phase 2 breadcrumb anchor only — no loot hardcoded here.
        breadcrumbAnchor: 'starter-daypack-and-lit-flashlight',
    },
]);

/* ------------------------------------------------------------------------- *
 * Light pools (ambient lighting data)
 * ------------------------------------------------------------------------- */

export const LIGHT_POOLS = Object.freeze([
    { id: 'island-streetlamp', kind: 'streetlamp', x: 1120, y: 1005, radius: 240, color: 0xe8a245, intensity: 0.9 },
    { id: 'crash-fire-glow', kind: 'fire', x: 1200, y: 2255, radius: 300, color: 0xff7a2a, intensity: 1.0, flicker: true },
    { id: 'h1-porch', kind: 'porch-light', x: 980, y: 1950, radius: 120, color: 0xe8a245, intensity: 0.55 },
    { id: 'h9-porch', kind: 'porch-light', x: 1420, y: 1950, radius: 120, color: 0xe8a245, intensity: 0.55 },
    { id: 'h5-porch', kind: 'porch-light', x: 1200, y: 400, radius: 120, color: 0xe8a245, intensity: 0.45 },
]);

/* ------------------------------------------------------------------------- *
 * Interior records (spec §6) — one per house plot
 * ------------------------------------------------------------------------- */

export const INTERIORS = Object.freeze(
    HOUSES.map((house) => {
        const plan = getFloorPlan(house.template, house.mirrored);
        const rooms = collectRooms(plan).map((r) => ({
            id: r.id,
            label: r.label,
            type: r.type,
            floor: r.floor,
            x: r.x,
            y: r.y,
            w: r.w,
            h: r.h,
        }));
        return {
            id: house.id,
            housePlot: house.id,
            name: house.name,
            floorPlanTemplate: house.template,
            mirrored: house.mirrored,
            floorCount: plan.floorCount,
            lockedBy: null,
            rooms,
            lootTables: [],
            enemySpawns: [],
        };
    })
);

/* ------------------------------------------------------------------------- *
 * Overworld portals — flattened from house plots for renderer/engine use
 * ------------------------------------------------------------------------- */

export const OVERWORLD_PORTALS = Object.freeze(
    HOUSES.flatMap((house) =>
        ['front', 'garage', 'back'].map((exit) => {
            const p = house.portals[exit];
            return {
                id: `${house.id}.${exit}`,
                house: house.id,
                exit,
                template: house.template,
                mirrored: house.mirrored,
                floor: p.floor,
                x: p.x,
                y: p.y,
                spawn: { x: p.spawn.x, y: p.spawn.y },
            };
        })
    )
);

/* ------------------------------------------------------------------------- *
 * Obstacles (movement blockers, derived purely from architecture)
 * ------------------------------------------------------------------------- */

export const OBSTACLES = Object.freeze([
    { id: 'forest-west', kind: 'rect', x: 0, y: 0, w: 200, h: 2400, blocksMovement: true, blocksSight: true },
    { id: 'forest-north', kind: 'rect', x: 0, y: 0, w: 2400, h: 140, blocksMovement: true, blocksSight: true },
    { id: 'forest-east', kind: 'rect', x: 2200, y: 0, w: 200, h: 2400, blocksMovement: true, blocksSight: true },
    ...CENTER_ISLAND.obstacles.map((o) => ({ ...o, blocksMovement: true, blocksSight: o.kind !== 'circle' || o.radius > 10 })),
    ...HOUSES.map((h) => ({
        id: `${h.id}-exterior`,
        kind: 'rect',
        x: h.footprint.x,
        y: h.footprint.y,
        w: h.footprint.w,
        h: h.footprint.h,
        blocksMovement: true,
        blocksSight: true,
        house: h.id,
    })),
    ...CRASH_SITE.tail.obstacles.map((o) => ({ ...o, blocksMovement: true, blocksSight: true })),
    { id: 'crash-fuselage', kind: 'rect', x: 990, y: 2200, w: 420, h: 112, blocksMovement: true, blocksSight: true },
    { id: 'exit-fire-barrier', kind: 'circle', x: 1200, y: 2255, radius: 120, blocksMovement: true, blocksSight: true, dynamic: 'fire-stages' },
]);

/* ------------------------------------------------------------------------- *
 * Overworld ambient walker spawns (L01 §6 — Phase 2 first walkers)
 *
 * 7 upright walkers (walker_a / walker_b) across the bulb, far side of the
 * center island, and curb-car ambush shoulders + 1 walker_crawler near the
 * east crash strip nose. Zero spawns in the entrance stem near Start X so
 * the player can always leave the driveway calmly.
 * ------------------------------------------------------------------------- */

export const AMBIENT_SPAWNS = Object.freeze([
    Object.freeze({ id: 'ambient-bulb-nw', type: 'walker_a', x: 860, y: 720, facing: 0.6, patrolRadius: 70, zone: 'bulb-nw' }),
    Object.freeze({ id: 'ambient-bulb-n', type: 'walker_b', x: 1200, y: 620, facing: Math.PI / 2, patrolRadius: 80, zone: 'bulb-n' }),
    Object.freeze({ id: 'ambient-bulb-ne', type: 'walker_a', x: 1540, y: 740, facing: 2.4, patrolRadius: 70, zone: 'bulb-ne' }),
    Object.freeze({ id: 'ambient-bulb-w', type: 'walker_b', x: 760, y: 1080, facing: 0.1, patrolRadius: 65, zone: 'bulb-w' }),
    Object.freeze({ id: 'ambient-bulb-e', type: 'walker_a', x: 1640, y: 1080, facing: Math.PI, patrolRadius: 65, zone: 'bulb-e' }),
    Object.freeze({ id: 'ambient-shoulder-w', type: 'walker_b', x: 680, y: 1520, facing: 0.4, patrolRadius: 55, zone: 'shoulder-w' }),
    Object.freeze({ id: 'ambient-shoulder-e', type: 'walker_a', x: 1700, y: 1340, facing: 2.2, patrolRadius: 55, zone: 'shoulder-e' }),
    Object.freeze({ id: 'ambient-crash-east', type: 'walker_crawler', x: 1860, y: 2140, facing: Math.PI, patrolRadius: 45, zone: 'crash-east' }),
]);

/* ------------------------------------------------------------------------- *
 * Level definition (spec §6 schema)
 * ------------------------------------------------------------------------- */

export const SUBURBS_CUL_DE_SAC = Object.freeze({
    id: SUBURBS_LEVEL_ID,
    level: 1,
    name: 'The Suburbs — Cul-de-Sac',
    schemaVersion: 1,
    status: 'architecture-phase-1',
    overworld: {
        width: SUBURBS_DIMENSIONS.width,
        height: SUBURBS_DIMENSIONS.height,
        lightingProfile: 'suburban-dusk',
        perimeterType: 'dense-forest',
        forest: {
            ...FOREST_PERIMETER,
            trees: [...WEST_TREES, ...NORTH_TREES, ...EAST_TREES, ...YARD_TREES],
        },
        roads: ROADS,
        islands: [CENTER_ISLAND],
        obstacles: OBSTACLES,
        props: {
            vehicles: VEHICLES,
            streetlamp: CENTER_ISLAND.features.streetlamp,
            mailboxes: CENTER_ISLAND.features.mailboxes,
            hedges: CENTER_ISLAND.features.hedges,
            oakTree: CENTER_ISLAND.features.oakTree,
            islandScrap: CENTER_ISLAND.features.scrap,
        },
        lightPools: LIGHT_POOLS,
        portals: OVERWORLD_PORTALS,
        houses: HOUSES,
        start: START_SPAWN,
        crashSite: CRASH_SITE,
        exitGates: EXIT_GATES,
        ambientSpawns: AMBIENT_SPAWNS,
    },
    interiors: INTERIORS,
    progressionHooks: {
        worldUnlocks: [
            { id: 'zone-2-main-road', requires: 'fire-stages-extinguished:3', leadsTo: 'Zone 2 — Main Road' },
        ],
        radioLeads: [],
        persistentFlags: ['fire-stage-1-cleared', 'fire-stage-2-cleared', 'fire-stage-3-cleared', 'house-door-unlocked'],
    },
    // Explicitly empty in Phase 1 — populated later, never in the architecture layer.
    enemySpawns: [],
    lootTables: [],
});

export default SUBURBS_CUL_DE_SAC;
