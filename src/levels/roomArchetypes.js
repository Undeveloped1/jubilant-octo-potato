/**
 * src/levels/roomArchetypes.js
 *
 * Reusable Room Archetype population engine for the Suburbs house interiors.
 *
 * PURE DATA + DETERMINISTIC GENERATOR — no Phaser, no DOM.
 *
 * For every Allen Edwin house floor this module produces:
 *   { furnitureRects[], containers[], doors[], roomDecor[] }
 *
 * - Room Archetypes (`garage`, `mudroom`, `kitchen`, `nook`, `living`,
 *   `bathroom`, `kids_room`, `primary_bedroom`, `closet` + a few supporting
 *   archetypes) define visual identity (floor tint / rug / wall posters),
 *   solid-collision furniture footprints, searchable containers with explicit
 *   interact verbs + room-specific loot tables, and occupancy metadata.
 * - Furniture and containers are placed inside room parts, clear of every
 *   doorway / arch / exterior portal stand point, and validated with a
 *   flood-fill pass so every room stays reachable.
 * - Interior doors are ONE-WAY OPEN (never re-closable). Open-concept arches
 *   stay open; real doors start `open` (~40%) / `closed` (~45%) / `locked`
 *   (~15%) from a deterministic per-house seed. Closed and locked doors
 *   expose collision + sightline rects.
 * - House access tiering: `open` = 0.55 loot richness (picked-over),
 *   `closed` = 0.85, `locked` = 1.35 (intact). Each population also carries
 *   `occupancyProfile` metadata (`empty | infected_sealed | survivor_holdout`).
 * - H1 (`integrity_1250`) has explicit hero layout overrides (also applied
 *   mirrored to H9, which shares the template).
 *
 * Units: floor plans are authored in FEET. Geometry outputs are PIXELS
 * (scale = INTERIOR_SCALE = 18 px/ft) so they merge straight into
 * `suburbsGeometry` collision / vision rects. Every rect carries `x/y/width/
 * height/w/h` (px) plus `ft: { x, y, w, h }`.
 *
 * Spec: docs/levels/ROOM_ARCHETYPES_AND_TENSION.md
 *       docs/ARCHITECTURE_RENDER_AND_ENTITIES.md
 */

import { getFloorPlan } from './floorPlans.js';
import {
    buildFloorGeometry,
    isFloorWalkable,
    circleHitsRect,
    circleHitsRects,
    PLAYER_RADIUS,
    INTERIOR_SCALE,
} from './suburbsGeometry.js';

export const ROOM_ARCHETYPE_SCHEMA_VERSION = 1;

/** The nine core room archetypes named by the design spec. */
export const CORE_ROOM_ARCHETYPES = Object.freeze([
    'garage',
    'mudroom',
    'kitchen',
    'nook',
    'living',
    'bathroom',
    'kids_room',
    'primary_bedroom',
    'closet',
]);

/* ------------------------------------------------------------------------- *
 * Noise radii, access tiers & occupancy profiles
 * ------------------------------------------------------------------------- */

export const NOISE_RADIUS = Object.freeze({
    carCabinBreakIn: 420, // BREAK IN · CAR CABIN glass smash
    forceLockedDoor: 520, // FORCE OPEN · LOCKED DOOR
    crackSafe: 300,       // UNLOCK · BEDROOM SAFE
});

export const HOUSE_ACCESS_STATES = Object.freeze(['open', 'closed', 'locked']);

export const HOUSE_ACCESS_TIERS = Object.freeze({
    open: Object.freeze({ state: 'open', lootMultiplier: 0.55, label: 'Open / Picked-Over' }),
    closed: Object.freeze({ state: 'closed', lootMultiplier: 0.85, label: 'Closed' }),
    locked: Object.freeze({ state: 'locked', lootMultiplier: 1.35, label: 'Locked / Barricaded' }),
});

export const OCCUPANCY_PROFILES = Object.freeze(['empty', 'infected_sealed', 'survivor_holdout']);

/**
 * Default house access + occupancy hints for the 9 cul-de-sac plots.
 * `access` can be overridden per call via `house.access` ('open' | 'closed' |
 * 'locked' or `{ state, occupancyHint }`).
 */
export const DEFAULT_HOUSE_ACCESS = Object.freeze({
    H1: Object.freeze({ state: 'open', occupancyHint: 'empty' }),
    H2: Object.freeze({ state: 'closed', occupancyHint: 'empty' }),
    H3: Object.freeze({ state: 'closed', occupancyHint: 'infected_sealed' }),
    H4: Object.freeze({ state: 'locked', occupancyHint: 'survivor_holdout' }),
    H5: Object.freeze({ state: 'locked', occupancyHint: 'infected_sealed' }),
    H6: Object.freeze({ state: 'open', occupancyHint: 'empty' }),
    H7: Object.freeze({ state: 'locked', occupancyHint: 'survivor_holdout' }),
    H8: Object.freeze({ state: 'closed', occupancyHint: 'empty' }),
    H9: Object.freeze({ state: 'closed', occupancyHint: 'empty' }),
});

export const DOOR_STATES = Object.freeze(['open', 'closed', 'locked']);

/* ------------------------------------------------------------------------- *
 * Tuning constants (feet unless noted)
 * ------------------------------------------------------------------------- */

const DOOR_THICKNESS_FT = 0.3;
const CLEAR_DEPTH_FT = 2.1;     // doorway approach depth kept free both sides
const CLEAR_LATERAL_FT = 0.5;   // lateral expansion past each door jamb
const STAND_CLEAR_FT = 1.4;     // portal stand-point clearance radius
const WALL_INSET_FT = 0.45;     // furniture wall gap
const PIECE_GAP_FT = 0.15;      // gap between furniture pieces
const ACCESS_REACH_FT = 0.9;    // standing point distance from a container edge

/* ------------------------------------------------------------------------- *
 * Deterministic RNG helpers
 * ------------------------------------------------------------------------- */

function hashString(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
}

function makeRng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* ------------------------------------------------------------------------- *
 * LOOT ITEMS + POOLS
 * ------------------------------------------------------------------------- */

/**
 * Loot item registry. `size` is [w, h] inventory cells (matches the
 * inventory grid conventions — extinguisher 1×2, daypack 3×4, medkit 1×2).
 * `value` is a scarcity/barter value used to score container loot richness.
 */
export const LOOT_ITEMS = Object.freeze({
    // --- tools / melee
    claw_hammer: Object.freeze({ label: 'Claw Hammer', size: [1, 2], category: 'tool', value: 3 }),
    crowbar: Object.freeze({ label: 'Crowbar', size: [1, 3], category: 'tool', value: 5 }),
    machete: Object.freeze({ label: 'Machete', size: [1, 3], category: 'weapon', value: 7 }),
    baseball_bat: Object.freeze({ label: 'Baseball Bat', size: [1, 3], category: 'weapon', value: 4 }),
    aluminum_bat: Object.freeze({ label: 'Aluminum Bat', size: [1, 3], category: 'weapon', value: 5 }),
    kitchen_knife: Object.freeze({ label: 'Kitchen Knife', size: [1, 1], category: 'weapon', value: 4 }),
    rolling_pin: Object.freeze({ label: 'Rolling Pin', size: [1, 2], category: 'weapon', value: 2 }),
    screwdriver: Object.freeze({ label: 'Screwdriver', size: [1, 1], category: 'tool', value: 1 }),
    duct_tape: Object.freeze({ label: 'Duct Tape', size: [1, 1], category: 'gear', value: 2 }),
    fire_extinguisher: Object.freeze({ label: 'Fire Extinguisher', size: [1, 2], category: 'gear', value: 8 }),
    camping_gear: Object.freeze({ label: 'Camping Gear', size: [2, 2], category: 'gear', value: 5 }),
    work_gloves: Object.freeze({ label: 'Work Gloves', size: [1, 1], category: 'gear', value: 1 }),
    extension_cord: Object.freeze({ label: 'Extension Cord', size: [1, 2], category: 'tool', value: 2 }),
    scrap: Object.freeze({ label: 'Scrap', size: [1, 1], category: 'misc', value: 1 }),
    batteries: Object.freeze({ label: 'Batteries', size: [1, 1], category: 'misc', value: 1 }),
    flashlight: Object.freeze({ label: 'Flashlight', size: [1, 1], category: 'weapon', value: 4 }),
    spare_keys: Object.freeze({ label: 'Spare Keys', size: [1, 1], category: 'key', value: 3 }),
    car_keys: Object.freeze({ label: 'Car Keys', size: [1, 1], category: 'key', value: 3 }),
    house_key: Object.freeze({ label: 'House Key', size: [1, 1], category: 'key', value: 2 }),
    // --- bags / clothing
    daypack_small: Object.freeze({ label: 'School Daypack', size: [3, 4], category: 'gear', value: 6 }),
    gym_bag: Object.freeze({ label: 'Gym Bag', size: [2, 2], category: 'gear', value: 3 }),
    light_jacket: Object.freeze({ label: 'Light Jacket', size: [2, 2], category: 'gear', value: 2 }),
    sturdy_jacket: Object.freeze({ label: 'Sturdy Jacket', size: [2, 2], category: 'gear', value: 3 }),
    // --- food / water / consumables
    canned_food: Object.freeze({ label: 'Canned Food', size: [1, 1], category: 'food', value: 2 }),
    bottled_water: Object.freeze({ label: 'Bottled Water', size: [1, 2], category: 'water', value: 2 }),
    soda_can: Object.freeze({ label: 'Soda Can', size: [1, 1], category: 'food', value: 1 }),
    lighter: Object.freeze({ label: 'Lighter', size: [1, 1], category: 'misc', value: 1 }),
    matches: Object.freeze({ label: 'Matches', size: [1, 1], category: 'misc', value: 1 }),
    cigarettes: Object.freeze({ label: 'Cigarettes', size: [1, 1], category: 'misc', value: 1 }),
    rags: Object.freeze({ label: 'Rags', size: [1, 1], category: 'misc', value: 1 }),
    // --- medical
    bandage: Object.freeze({ label: 'Bandage', size: [1, 1], category: 'medical', value: 2 }),
    antiseptic: Object.freeze({ label: 'Antiseptic', size: [1, 1], category: 'medical', value: 2 }),
    painkillers: Object.freeze({ label: 'Painkillers', size: [1, 1], category: 'medical', value: 2 }),
    surgical_tape: Object.freeze({ label: 'Surgical Tape', size: [1, 1], category: 'medical', value: 1 }),
    medkit: Object.freeze({ label: 'Medkit', size: [1, 2], category: 'medical', value: 6 }),
    first_aid_kit: Object.freeze({ label: 'First-Aid Kit', size: [2, 2], category: 'medical', value: 7 }),
    // --- electronics
    walkie_talkie: Object.freeze({ label: 'Walkie-Talkie', size: [1, 2], category: 'electronics', value: 4 }),
    radio_parts: Object.freeze({ label: 'Radio Parts', size: [1, 2], category: 'electronics', value: 4 }),
    handheld_console: Object.freeze({ label: 'Handheld Console', size: [1, 2], category: 'electronics', value: 3 }),
    // --- toys
    toy_bundle: Object.freeze({ label: 'Toy Bundle', size: [2, 2], category: 'toy', value: 1 }),
    action_figure: Object.freeze({ label: 'Action Figure', size: [1, 2], category: 'toy', value: 1 }),
    crayons: Object.freeze({ label: 'Crayons', size: [1, 1], category: 'toy', value: 1 }),
    board_game: Object.freeze({ label: 'Board Game', size: [2, 2], category: 'toy', value: 1 }),
    // --- valuables / barter
    watch: Object.freeze({ label: 'Wristwatch', size: [1, 1], category: 'valuable', value: 6 }),
    cash: Object.freeze({ label: 'Cash Roll', size: [1, 1], category: 'valuable', value: 5 }),
    jewelry_box: Object.freeze({ label: 'Jewelry Box', size: [1, 2], category: 'valuable', value: 9 }),
    silverware: Object.freeze({ label: 'Silverware', size: [2, 2], category: 'valuable', value: 5 }),
    camera: Object.freeze({ label: 'Camera', size: [1, 2], category: 'valuable', value: 4 }),
    coin_jar: Object.freeze({ label: 'Coin Jar', size: [1, 1], category: 'valuable', value: 3 }),
    // --- weapons / ammo / leads
    pistol: Object.freeze({ label: 'Pistol', size: [1, 1], category: 'weapon', value: 10 }),
    ammo_9mm: Object.freeze({ label: '9mm Rounds', size: [1, 1], category: 'ammo', value: 3 }),
    neighbor_note: Object.freeze({ label: 'Neighbor Note', size: [1, 1], category: 'lead', value: 1 }),
    book: Object.freeze({ label: 'Paperback Book', size: [1, 2], category: 'misc', value: 1 }),
});

const pool = (...entries) => Object.freeze(entries.map(([id, weight, min, max]) => Object.freeze({ id, weight, min: min ?? 1, max: max ?? min ?? 1 })));

/**
 * Room-specific loot pools. Every id must exist in LOOT_ITEMS.
 * Weights are relative; `min/max` give the rolled stack quantity.
 */
export const LOOT_POOLS = Object.freeze({
    // garage
    garage_totes: pool(
        ['duct_tape', 3], ['camping_gear', 2], ['work_gloves', 2], ['extension_cord', 2], ['batteries', 2],
        ['flashlight', 2], ['scrap', 2, 1, 3], ['spare_keys', 1], ['light_jacket', 1], ['canned_food', 1, 1, 2], ['bottled_water', 1]
    ),
    garage_boxes: pool(
        ['scrap', 3, 1, 3], ['duct_tape', 2], ['extension_cord', 2], ['camping_gear', 2], ['batteries', 2, 1, 2],
        ['work_gloves', 2], ['spare_keys', 1], ['house_key', 1], ['canned_food', 1, 1, 2]
    ),
    garage_toolchest: pool(
        ['claw_hammer', 3], ['crowbar', 2], ['machete', 1], ['baseball_bat', 2], ['screwdriver', 2], ['duct_tape', 2],
        ['work_gloves', 2], ['fire_extinguisher', 2], ['scrap', 2, 1, 2], ['spare_keys', 1]
    ),
    garage_trunk: pool(
        ['camping_gear', 3], ['gym_bag', 2], ['duct_tape', 2], ['flashlight', 2], ['batteries', 2, 1, 2], ['spare_keys', 1],
        ['car_keys', 2], ['scrap', 2, 1, 2], ['bottled_water', 1], ['light_jacket', 1]
    ),
    garage_cabin: pool(
        ['flashlight', 2], ['car_keys', 2], ['lighter', 2], ['walkie_talkie', 1], ['cigarettes', 2, 1, 2], ['cash', 1],
        ['batteries', 2, 1, 2], ['neighbor_note', 1]
    ),
    // mudroom
    mudroom_cubby: pool(
        ['spare_keys', 2], ['house_key', 2], ['car_keys', 2], ['rags', 2], ['light_jacket', 2], ['gym_bag', 1],
        ['bandage', 1], ['flashlight', 1], ['batteries', 1]
    ),
    mudroom_coatrack: pool(
        ['light_jacket', 3], ['sturdy_jacket', 1], ['rags', 2], ['spare_keys', 1], ['lighter', 1], ['house_key', 1],
        ['flashlight', 1], ['bandage', 1]
    ),
    // kitchen
    kitchen_sink: pool(
        ['duct_tape', 2], ['rags', 2], ['scrap', 1, 1, 2], ['lighter', 1], ['matches', 1], ['screwdriver', 1]
    ),
    kitchen_pantry: pool(
        ['canned_food', 4, 1, 2], ['bottled_water', 3], ['lighter', 2], ['matches', 2], ['rolling_pin', 1], ['duct_tape', 1],
        ['kitchen_knife', 1], ['batteries', 1], ['bandage', 1]
    ),
    kitchen_fridge: pool(
        ['bottled_water', 3, 1, 2], ['canned_food', 2, 1, 2], ['soda_can', 3, 1, 2]
    ),
    kitchen_knifeblock: pool(
        ['kitchen_knife', 3], ['rolling_pin', 2], ['screwdriver', 1], ['lighter', 1]
    ),
    kitchen_cabinets: pool(
        ['canned_food', 3, 1, 2], ['rolling_pin', 2], ['matches', 2], ['kitchen_knife', 1], ['duct_tape', 1],
        ['lighter', 1], ['batteries', 1], ['silverware', 1]
    ),
    nook_bench: pool(
        ['board_game', 2], ['batteries', 2, 1, 2], ['flashlight', 1], ['lighter', 1], ['canned_food', 1, 1, 2],
        ['book', 2], ['crayons', 1], ['toy_bundle', 1]
    ),
    // living
    living_bookshelf: pool(
        ['book', 3], ['batteries', 2, 1, 2], ['flashlight', 2], ['lighter', 2], ['neighbor_note', 2], ['radio_parts', 1],
        ['scrap', 1], ['matches', 1], ['walkie_talkie', 1]
    ),
    living_tv_console: pool(
        ['radio_parts', 2], ['batteries', 2, 1, 2], ['handheld_console', 2], ['walkie_talkie', 1], ['extension_cord', 2],
        ['screwdriver', 1], ['scrap', 1], ['neighbor_note', 1]
    ),
    living_endtable: pool(
        ['batteries', 2], ['lighter', 2], ['flashlight', 1], ['neighbor_note', 2], ['cash', 1], ['watch', 1], ['book', 2]
    ),
    // bathroom
    bath_med: pool(
        ['bandage', 3], ['antiseptic', 3], ['painkillers', 3], ['surgical_tape', 2], ['medkit', 2], ['first_aid_kit', 1]
    ),
    bath_vanity: pool(
        ['bandage', 2], ['painkillers', 2], ['antiseptic', 1], ['surgical_tape', 2], ['watch', 1], ['cash', 1]
    ),
    // kids room
    kids_toychest: pool(
        ['toy_bundle', 3], ['action_figure', 3], ['crayons', 3, 1, 2], ['board_game', 2], ['batteries', 2],
        ['handheld_console', 1], ['flashlight', 1], ['walkie_talkie', 1]
    ),
    kids_desk: pool(
        ['crayons', 3], ['walkie_talkie', 2], ['batteries', 2], ['flashlight', 2], ['handheld_console', 2], ['book', 2],
        ['neighbor_note', 1], ['daypack_small', 1]
    ),
    kids_closet: pool(
        ['aluminum_bat', 2], ['daypack_small', 1], ['light_jacket', 2], ['toy_bundle', 1], ['batteries', 1], ['gym_bag', 1],
        ['crayons', 1]
    ),
    // primary bedroom
    primary_nightstand: pool(
        ['watch', 2], ['cash', 2], ['batteries', 1], ['flashlight', 1], ['neighbor_note', 1], ['book', 2], ['painkillers', 1],
        ['lighter', 1]
    ),
    primary_dresser: pool(
        ['watch', 2], ['cash', 2], ['jewelry_box', 1], ['silverware', 1], ['sturdy_jacket', 2], ['camera', 1], ['coin_jar', 2],
        ['rags', 1]
    ),
    primary_safe: pool(
        ['pistol', 2], ['ammo_9mm', 3, 1, 3], ['cash', 2], ['jewelry_box', 2], ['watch', 2], ['coin_jar', 1], ['spare_keys', 1]
    ),
    primary_wic_bins: pool(
        ['sturdy_jacket', 2], ['silverware', 1], ['jewelry_box', 1], ['watch', 1], ['rags', 2], ['gym_bag', 1],
        ['light_jacket', 1], ['cash', 1]
    ),
    // supporting rooms
    laundry_shelf: pool(
        ['rags', 3], ['duct_tape', 2], ['surgical_tape', 1], ['batteries', 2], ['screwdriver', 1], ['scrap', 2, 1, 2],
        ['bandage', 1], ['light_jacket', 1]
    ),
    foyer_console: pool(
        ['spare_keys', 2], ['house_key', 2], ['car_keys', 1], ['neighbor_note', 2], ['flashlight', 1], ['batteries', 1],
        ['lighter', 1], ['cash', 1]
    ),
    hall_cabinet: pool(
        ['flashlight', 2], ['batteries', 2], ['neighbor_note', 2], ['lighter', 1], ['bandage', 1], ['spare_keys', 1],
        ['book', 1]
    ),
    pantry_shelves: pool(
        ['canned_food', 4, 1, 2], ['bottled_water', 3], ['matches', 2], ['lighter', 1]
    ),
    dining_buffet: pool(
        ['silverware', 2], ['watch', 1], ['canned_food', 1], ['lighter', 1], ['cash', 1], ['book', 1]
    ),
    storage_shelves: pool(
        ['scrap', 2, 1, 3], ['duct_tape', 2], ['batteries', 2], ['extension_cord', 2], ['canned_food', 1], ['bottled_water', 1],
        ['camping_gear', 2]
    ),
});

/* ------------------------------------------------------------------------- *
 * FURNITURE DEFINITIONS (solid footprints players MUST walk around)
 * ------------------------------------------------------------------------- */

const STYLE = {
    wood: Object.freeze({ fill: 0x6a4a32, stroke: 0x33230f, accent: 0x9a7a52 }),
    woodDark: Object.freeze({ fill: 0x5a3f2c, stroke: 0x2e2014, accent: 0x8a6a48 }),
    counter: Object.freeze({ fill: 0x8a7a66, stroke: 0x4a3e32, accent: 0xb8a88e }),
    porcelain: Object.freeze({ fill: 0xb9c6c9, stroke: 0x5d7074, accent: 0x7d9599 }),
    appliance: Object.freeze({ fill: 0xaab4b8, stroke: 0x55646a, accent: 0x6d8088 }),
    upholstery: Object.freeze({ fill: 0x5a4a3e, stroke: 0x2e2620, accent: 0x8a6d4f }),
    car: Object.freeze({ fill: 0x3a4a5c, stroke: 0x8fa0b2, accent: 0x18202b }),
};

/**
 * Furniture catalog. `size` is [w, h] in FEET in the archetype's default
 * orientation (the generator rotates wall pieces). `blocksSight` marks tall
 * pieces that occlude the 32-ray vision cone.
 */
export const FURNITURE_DEFS = Object.freeze({
    car: Object.freeze({ label: 'Parked Sedan', size: [6.2, 15.0], mount: 'wall', solid: true, blocksSight: true, silhouette: 'car', style: STYLE.car }),
    workbench: Object.freeze({ label: 'Workbench', size: [1.8, 5.8], mount: 'wall', solid: true, blocksSight: false, silhouette: 'workbench', style: STYLE.wood }),
    kitchen_counter: Object.freeze({ label: 'Kitchen Counter', size: [4.6, 2.2], mount: 'wall', solid: true, blocksSight: false, silhouette: 'counter', style: STYLE.counter }),
    kitchen_island: Object.freeze({ label: 'Kitchen Island', size: [6.6, 2.8], mount: 'center', solid: true, blocksSight: false, silhouette: 'island', style: STYLE.counter }),
    bathtub: Object.freeze({ label: 'Bathtub', size: [5.0, 2.6], mount: 'wall', solid: true, blocksSight: false, silhouette: 'bathtub', style: STYLE.porcelain }),
    toilet: Object.freeze({ label: 'Toilet', size: [1.6, 1.6], mount: 'wall', solid: true, blocksSight: false, silhouette: 'toilet', style: STYLE.porcelain }),
    bed_twin: Object.freeze({ label: 'Twin Bed', size: [3.6, 6.4], mount: 'wall', solid: true, blocksSight: false, silhouette: 'bed', style: Object.freeze({ fill: 0x4f7d86, stroke: 0x2c4750, accent: 0xd7c36a }) }),
    bed_queen: Object.freeze({ label: 'Queen Bed', size: [5.2, 6.6], mount: 'wall', solid: true, blocksSight: false, silhouette: 'bed', style: Object.freeze({ fill: 0x6b2f3a, stroke: 0x3a1a20, accent: 0x8a7a4a }) }),
    couch: Object.freeze({ label: 'Couch', size: [2.6, 7.0], mount: 'wall', solid: true, blocksSight: false, silhouette: 'couch', style: STYLE.upholstery }),
    coffee_table: Object.freeze({ label: 'Coffee Table', size: [3.4, 1.7], mount: 'center', solid: true, blocksSight: false, silhouette: 'table', style: STYLE.woodDark }),
    dining_table: Object.freeze({ label: 'Dining Table', size: [3.6, 2.4], mount: 'center', solid: true, blocksSight: false, silhouette: 'table', style: STYLE.wood }),
    console_table: Object.freeze({ label: 'Console Table', size: [1.2, 2.8], mount: 'wall', solid: true, blocksSight: false, silhouette: 'table', style: STYLE.woodDark }),
    washer_dryer: Object.freeze({ label: 'Washer / Dryer', size: [1.7, 3.6], mount: 'wall', solid: true, blocksSight: false, silhouette: 'appliance', style: STYLE.appliance }),
});

/* ------------------------------------------------------------------------- *
 * CONTAINER DEFINITIONS (searchable, explicit interact verbs)
 * ------------------------------------------------------------------------- */

const cStyle = (fill, stroke, accent) => Object.freeze({ fill, stroke, accent });

/**
 * Container catalog.
 *   verb          — 'SEARCH' (default) | 'BREAK IN' | 'UNLOCK'
 *   promptText    — `${verb} · ${label.toUpperCase()}`
 *   lootPool      — key into LOOT_POOLS
 *   rolls         — base loot rolls before access-tier scaling
 *   guaranteed    — item ids always present when the container is looted
 *   locked        — starts locked (UNLOCK verb)
 *   noiseRadius   — feet? no — world px alert radius emitted on interact
 *   anchor/zone   — vehicle-mounted containers attached to a `car` furniture rect
 */
export const CONTAINER_DEFS = Object.freeze({
    storage_totes: Object.freeze({ label: 'Storage Totes', size: [2.4, 1.5], sprite: 'totes', lootPool: 'garage_totes', rolls: 2, solid: true, blocksSight: false, style: cStyle(0x3f6f8a, 0x1f3a4a, 0xd9d2c0) }),
    cardboard_boxes: Object.freeze({ label: 'Cardboard Boxes', size: [2.6, 1.7], sprite: 'boxes', lootPool: 'garage_boxes', rolls: 2, solid: true, blocksSight: false, style: cStyle(0x9a7b52, 0x5a4630, 0xc4a470) }),
    tool_chest: Object.freeze({ label: 'Tool Chest', size: [1.7, 2.2], sprite: 'toolchest', lootPool: 'garage_toolchest', rolls: 2, solid: true, blocksSight: false, style: cStyle(0xa64032, 0x4a1a14, 0xd0d0d0) }),
    car_trunk: Object.freeze({ label: 'Car Trunk', size: [2.4, 2.0], sprite: 'trunk', lootPool: 'garage_trunk', rolls: 2, solid: false, blocksSight: false, anchor: 'car', zone: 'trunk', style: cStyle(0x2f4250, 0x8fa0b2, 0xd9d2c0) }),
    car_cabin: Object.freeze({ label: 'Car Cabin', verb: 'BREAK IN', size: [2.6, 2.4], sprite: 'carcabin', lootPool: 'garage_cabin', rolls: 2, solid: false, blocksSight: false, anchor: 'car', zone: 'cabin', noiseRadius: NOISE_RADIUS.carCabinBreakIn, style: cStyle(0x2f4250, 0xc9a24a, 0xd9d2c0) }),
    cubby_bench: Object.freeze({ label: 'Cubby Bench', size: [1.8, 2.0], sprite: 'bench', lootPool: 'mudroom_cubby', rolls: 2, solid: true, blocksSight: false, style: cStyle(0x5a4636, 0x2e2418, 0x8a6d4f) }),
    coat_rack: Object.freeze({ label: 'Coat Rack', size: [1.8, 1.2], sprite: 'coatrack', lootPool: 'mudroom_coatrack', rolls: 1, solid: true, blocksSight: false, style: cStyle(0x4a3b30, 0x241a12, 0x8a6d4f) }),
    under_sink: Object.freeze({ label: 'Under Sink', size: [2.4, 2.2], sprite: 'sink', lootPool: 'kitchen_sink', rolls: 2, solid: true, blocksSight: false, guaranteed: Object.freeze(['fire_extinguisher']), style: cStyle(0x8a7a66, 0x4a3e32, 0xb8503a) }),
    fridge: Object.freeze({ label: 'Fridge', size: [2.2, 2.9], sprite: 'fridge', lootPool: 'kitchen_fridge', rolls: 2, solid: true, blocksSight: true, style: cStyle(0xb8c2c4, 0x5d6c70, 0x7d8f93) }),
    pantry_cabinets: Object.freeze({ label: 'Pantry / Cabinets', size: [1.3, 2.0], sprite: 'cabinet', lootPool: 'kitchen_cabinets', rolls: 2, solid: true, blocksSight: false, style: cStyle(0x7a6a56, 0x3e3428, 0xb8a88e) }),
    knife_block: Object.freeze({ label: 'Knife Block', size: [1.4, 1.4], sprite: 'knifeblock', lootPool: 'kitchen_knifeblock', rolls: 1, solid: true, blocksSight: false, style: cStyle(0x4a3526, 0x22160c, 0xd0d0d0) }),
    nook_bench: Object.freeze({ label: 'Nook Bench', size: [1.5, 2.4], sprite: 'bench', lootPool: 'nook_bench', rolls: 1, solid: true, blocksSight: false, style: cStyle(0x6a4a3a, 0x33200f, 0x9a7a5a) }),
    bookshelf: Object.freeze({ label: 'Bookshelf', size: [1.3, 3.6], sprite: 'bookshelf', lootPool: 'living_bookshelf', rolls: 2, solid: true, blocksSight: true, style: cStyle(0x5a3f2c, 0x2e2014, 0xb08d57) }),
    tv_console: Object.freeze({ label: 'TV Console', size: [1.9, 1.4], sprite: 'tvconsole', lootPool: 'living_tv_console', rolls: 2, solid: true, blocksSight: false, style: cStyle(0x3a3f4a, 0x1b1f27, 0x8a99b2) }),
    end_table: Object.freeze({ label: 'End Table', size: [1.5, 1.5], sprite: 'endtable', lootPool: 'living_endtable', rolls: 1, solid: true, blocksSight: false, style: cStyle(0x5a3f2c, 0x2e2014, 0x8a6a48) }),
    med_cabinet: Object.freeze({ label: 'Med Cabinet', size: [1.1, 0.9], sprite: 'medcabinet', lootPool: 'bath_med', rolls: 2, solid: false, blocksSight: false, mounted: true, style: cStyle(0xc4d0d2, 0x5d7074, 0xcc4444) }),
    vanity: Object.freeze({ label: 'Vanity', size: [1.7, 3.2], sprite: 'vanity', lootPool: 'bath_vanity', rolls: 2, solid: true, blocksSight: false, style: cStyle(0x6a7a80, 0x33454a, 0xb9c6c9) }),
    toy_chest: Object.freeze({ label: 'Toy Chest', size: [2.6, 1.4], sprite: 'toychest', lootPool: 'kids_toychest', rolls: 2, solid: true, blocksSight: false, style: cStyle(0x3d8f96, 0x1f4a50, 0xd7c36a) }),
    kids_desk: Object.freeze({ label: 'Kids Desk', size: [3.8, 1.6], sprite: 'desk', lootPool: 'kids_desk', rolls: 2, solid: true, blocksSight: false, style: cStyle(0x4f7d86, 0x2c4750, 0xe8a245) }),
    closet_wardrobe: Object.freeze({ label: 'Closet', size: [2.8, 1.4], sprite: 'wardrobe', lootPool: 'kids_closet', rolls: 2, solid: true, blocksSight: true, style: cStyle(0x47717a, 0x244046, 0x69c0c9) }),
    nightstand: Object.freeze({ label: 'Nightstand', size: [1.5, 1.5], sprite: 'nightstand', lootPool: 'primary_nightstand', rolls: 1, solid: true, blocksSight: false, style: cStyle(0x5a4638, 0x2e2218, 0x8a7a4a) }),
    dresser: Object.freeze({ label: 'Dresser', size: [4.0, 1.2], sprite: 'dresser', lootPool: 'primary_dresser', rolls: 2, solid: true, blocksSight: false, style: cStyle(0x5a4638, 0x2e2218, 0x8a7a4a) }),
    bedroom_safe: Object.freeze({ label: 'Bedroom Safe', verb: 'UNLOCK', size: [2.4, 1.5], sprite: 'safe', lootPool: 'primary_safe', rolls: 2, solid: true, blocksSight: false, locked: true, noiseRadius: NOISE_RADIUS.crackSafe, guaranteed: Object.freeze(['pistol']), style: cStyle(0x2f343c, 0x15181d, 0xc9a24a) }),
    closet_bins: Object.freeze({ label: 'Closet Bins', size: [1.2, 3.0], sprite: 'bins', lootPool: 'primary_wic_bins', rolls: 2, solid: true, blocksSight: false, style: cStyle(0x6a6f75, 0x33373c, 0xb0a48a) }),
    laundry_shelf: Object.freeze({ label: 'Laundry Shelf', size: [1.4, 3.0], sprite: 'shelf', lootPool: 'laundry_shelf', rolls: 2, solid: true, blocksSight: false, style: cStyle(0x7d8079, 0x3e403c, 0xb0b4aa) }),
    entry_console: Object.freeze({ label: 'Entry Console', size: [2.2, 1.4], sprite: 'console', lootPool: 'foyer_console', rolls: 1, solid: true, blocksSight: false, style: cStyle(0x5a3f2c, 0x2e2014, 0x8a6a48) }),
    hall_cabinet: Object.freeze({ label: 'Hall Cabinet', size: [1.2, 2.6], sprite: 'cabinet', lootPool: 'hall_cabinet', rolls: 1, solid: true, blocksSight: false, style: cStyle(0x6a5844, 0x3a2c1e, 0x9a8a6a) }),
    pantry_shelves: Object.freeze({ label: 'Pantry Shelves', size: [1.4, 3.0], sprite: 'shelf', lootPool: 'pantry_shelves', rolls: 2, solid: true, blocksSight: false, style: cStyle(0x74695c, 0x3e362c, 0xa89a82) }),
    dining_buffet: Object.freeze({ label: 'Buffet', size: [1.6, 3.2], sprite: 'buffet', lootPool: 'dining_buffet', rolls: 1, solid: true, blocksSight: false, style: cStyle(0x5a4634, 0x2e2218, 0x8a7a4a) }),
    storage_shelves: Object.freeze({ label: 'Storage Shelves', size: [1.5, 3.2], sprite: 'shelf', lootPool: 'storage_shelves', rolls: 2, solid: true, blocksSight: true, style: cStyle(0x5c5952, 0x2e2c28, 0x9a8f7a) }),
});

/* ------------------------------------------------------------------------- *
 * ROOM ARCHETYPES
 * ------------------------------------------------------------------------- */

/**
 * Archetype schema:
 *   style: { floorTint, floorAlt, pattern, rug:{ color, border, accent, maxW, maxH }, wallAccents:[{kind,color,accent,label}] }
 *   furniture: [{ def, count, priority }]       (lower priority = placed first, dropped last)
 *   containers: [{ def, count, priority, anchor? }]
 *   coverage: max fraction of room area that may be filled with furniture
 */
export const ROOM_ARCHETYPES = Object.freeze({
    garage: Object.freeze({
        id: 'garage',
        label: 'Garage',
        coverage: 0.55,
        style: Object.freeze({ floorTint: 0x2b2f36, floorAlt: 0x24282e, pattern: 'concrete', rug: null, wallAccents: [] }),
        furniture: Object.freeze([
            { def: 'car', count: 1, priority: 1 },
            { def: 'workbench', count: 1, priority: 2 },
        ]),
        containers: Object.freeze([
            { def: 'car_trunk', count: 1, priority: 2 },
            { def: 'car_cabin', count: 1, priority: 2 },
            { def: 'storage_totes', count: 2, priority: 3 },
            { def: 'cardboard_boxes', count: 1, priority: 4 },
            { def: 'tool_chest', count: 1, priority: 4 },
        ]),
    }),

    mudroom: Object.freeze({
        id: 'mudroom',
        label: 'Mudroom',
        coverage: 0.4,
        style: Object.freeze({
            floorTint: 0x393d45, floorAlt: 0x33373e, pattern: 'slate',
            rug: Object.freeze({ color: 0x4a4136, border: 0x7a6a52, accent: 0x2f2a22, maxW: 4.4, maxH: 2.0 }),
            wallAccents: [],
        }),
        furniture: Object.freeze([]),
        containers: Object.freeze([
            { def: 'cubby_bench', count: 1, priority: 1 },
            { def: 'coat_rack', count: 1, priority: 2 },
        ]),
    }),

    kitchen: Object.freeze({
        id: 'kitchen',
        label: 'Kitchen',
        coverage: 0.5,
        style: Object.freeze({
            floorTint: 0x9a9a8e, floorAlt: 0x7d7f76, pattern: 'checker',
            rug: Object.freeze({ color: 0x4f5a55, border: 0x8a9a8e, accent: 0x33403c, maxW: 2.4, maxH: 1.4 }),
            wallAccents: [],
        }),
        furniture: Object.freeze([
            { def: 'kitchen_counter', count: 2, priority: 1 },
            { def: 'kitchen_island', count: 1, priority: 2 },
        ]),
        containers: Object.freeze([
            { def: 'under_sink', count: 1, priority: 2 },
            { def: 'fridge', count: 1, priority: 2 },
            { def: 'pantry_cabinets', count: 1, priority: 3 },
            { def: 'knife_block', count: 1, priority: 4 },
        ]),
    }),

    nook: Object.freeze({
        id: 'nook',
        label: 'Nook',
        coverage: 0.42,
        style: Object.freeze({
            floorTint: 0x6e5a44, floorAlt: 0x5a4836, pattern: 'hardwood',
            rug: Object.freeze({ color: 0x7a4e3c, border: 0xb08d57, accent: 0x4a2a20, maxW: 5.8, maxH: 4.6 }),
            wallAccents: [],
        }),
        furniture: Object.freeze([
            { def: 'dining_table', count: 1, priority: 1 },
        ]),
        containers: Object.freeze([
            { def: 'nook_bench', count: 1, priority: 2 },
        ]),
    }),

    living: Object.freeze({
        id: 'living',
        label: 'Great Room',
        coverage: 0.42,
        style: Object.freeze({
            floorTint: 0x6b4f38, floorAlt: 0x5e4531, pattern: 'hardwood',
            rug: Object.freeze({ color: 0x7b3f36, border: 0xb08d57, accent: 0x4b2a26, maxW: 7.0, maxH: 8.4 }),
            wallAccents: [],
        }),
        furniture: Object.freeze([
            { def: 'couch', count: 1, priority: 1 },
            { def: 'coffee_table', count: 1, priority: 2 },
        ]),
        containers: Object.freeze([
            { def: 'bookshelf', count: 1, priority: 1 },
            { def: 'tv_console', count: 1, priority: 2 },
            { def: 'end_table', count: 1, priority: 3 },
        ]),
    }),

    bathroom: Object.freeze({
        id: 'bathroom',
        label: 'Bathroom',
        coverage: 0.48,
        style: Object.freeze({
            floorTint: 0x93a3a8, floorAlt: 0x83949a, pattern: 'tile',
            rug: Object.freeze({ color: 0x3f5a60, border: 0x7a9aa0, accent: 0x2b3d42, maxW: 2.4, maxH: 1.6 }),
            wallAccents: [],
        }),
        furniture: Object.freeze([
            { def: 'bathtub', count: 1, priority: 1 },
            { def: 'toilet', count: 1, priority: 2 },
        ]),
        containers: Object.freeze([
            { def: 'vanity', count: 1, priority: 1 },
            { def: 'med_cabinet', count: 1, priority: 2 },
        ]),
    }),

    kids_room: Object.freeze({
        id: 'kids_room',
        label: 'Kids Room',
        coverage: 0.46,
        style: Object.freeze({
            floorTint: 0x4f7d86, floorAlt: 0x47717a, pattern: 'carpet',
            rug: Object.freeze({ color: 0x3d8f96, border: 0xd7c36a, accent: 0x69c0c9, maxW: 7.2, maxH: 5.0 }),
            wallAccents: Object.freeze([
                Object.freeze({ kind: 'poster', color: 0xe8a245, accent: 0x2b2f4a, label: 'Rocket Poster' }),
                Object.freeze({ kind: 'poster', color: 0xd8544f, accent: 0x1f2937, label: 'Skate Poster' }),
                Object.freeze({ kind: 'poster', color: 0x69c0c9, accent: 0x1f2937, label: 'Dinosaur Poster' }),
            ]),
        }),
        furniture: Object.freeze([
            { def: 'bed_twin', count: 1, priority: 1 },
        ]),
        containers: Object.freeze([
            { def: 'toy_chest', count: 1, priority: 1 },
            { def: 'kids_desk', count: 1, priority: 2 },
            { def: 'closet_wardrobe', count: 1, priority: 3 },
        ]),
    }),

    primary_bedroom: Object.freeze({
        id: 'primary_bedroom',
        label: 'Primary Bedroom',
        coverage: 0.46,
        style: Object.freeze({
            floorTint: 0x5a4a44, floorAlt: 0x51423d, pattern: 'carpet',
            rug: Object.freeze({ color: 0x6b2f3a, border: 0x8a7a4a, accent: 0x4a3a2a, maxW: 6.4, maxH: 6.4 }),
            wallAccents: [],
        }),
        furniture: Object.freeze([
            { def: 'bed_queen', count: 1, priority: 1 },
        ]),
        containers: Object.freeze([
            { def: 'nightstand', count: 2, priority: 1 },
            { def: 'dresser', count: 1, priority: 2 },
            { def: 'bedroom_safe', count: 1, priority: 3 },
        ]),
    }),

    closet: Object.freeze({
        id: 'closet',
        label: 'Closet',
        coverage: 0.4,
        style: Object.freeze({
            floorTint: 0x5c5148, floorAlt: 0x51473f, pattern: 'carpet',
            rug: null,
            wallAccents: [],
        }),
        furniture: Object.freeze([]),
        containers: Object.freeze([
            { def: 'closet_bins', count: 1, priority: 1 },
        ]),
    }),

    // ---- supporting archetypes (foyer / hall / laundry / pantry / dining / storage / porch / stairs)
    foyer: Object.freeze({
        id: 'foyer',
        label: 'Foyer',
        coverage: 0.36,
        style: Object.freeze({
            floorTint: 0x6a5844, floorAlt: 0x5d4c3a, pattern: 'hardwood',
            rug: Object.freeze({ color: 0x2f3b45, border: 0x8a6d4f, accent: 0x1e2830, maxW: 2.6, maxH: 2.0 }),
            wallAccents: [],
        }),
        furniture: Object.freeze([{ def: 'console_table', count: 1, priority: 2 }]),
        containers: Object.freeze([{ def: 'entry_console', count: 1, priority: 1 }]),
    }),

    hall: Object.freeze({
        id: 'hall',
        label: 'Hallway',
        coverage: 0.3,
        style: Object.freeze({
            floorTint: 0x6a5844, floorAlt: 0x5d4c3a, pattern: 'hardwood',
            rug: Object.freeze({ color: 0x5a2f33, border: 0x8a6d4f, accent: 0x3a1d20, maxW: 1.6, maxH: 24.0 }),
            wallAccents: [],
        }),
        furniture: Object.freeze([]),
        containers: Object.freeze([{ def: 'hall_cabinet', count: 1, priority: 2 }]),
    }),

    laundry: Object.freeze({
        id: 'laundry',
        label: 'Laundry',
        coverage: 0.42,
        style: Object.freeze({
            floorTint: 0x7d8079, floorAlt: 0x71746d, pattern: 'tile',
            rug: null,
            wallAccents: [],
        }),
        furniture: Object.freeze([{ def: 'washer_dryer', count: 1, priority: 1 }]),
        containers: Object.freeze([{ def: 'laundry_shelf', count: 1, priority: 2 }]),
    }),

    pantry: Object.freeze({
        id: 'pantry',
        label: 'Pantry',
        coverage: 0.4,
        style: Object.freeze({
            floorTint: 0x74695c, floorAlt: 0x685e52, pattern: 'tile',
            rug: null,
            wallAccents: [],
        }),
        furniture: Object.freeze([]),
        containers: Object.freeze([{ def: 'pantry_shelves', count: 1, priority: 1 }]),
    }),

    dining: Object.freeze({
        id: 'dining',
        label: 'Dining Room',
        coverage: 0.42,
        style: Object.freeze({
            floorTint: 0x674c37, floorAlt: 0x5a4230, pattern: 'hardwood',
            rug: Object.freeze({ color: 0x6b2f3a, border: 0xb08d57, accent: 0x4a3a2a, maxW: 6.0, maxH: 5.0 }),
            wallAccents: [],
        }),
        furniture: Object.freeze([{ def: 'dining_table', count: 1, priority: 1 }]),
        containers: Object.freeze([{ def: 'dining_buffet', count: 1, priority: 2 }]),
    }),

    storage: Object.freeze({
        id: 'storage',
        label: 'Storage',
        coverage: 0.5,
        style: Object.freeze({
            floorTint: 0x4c4a46, floorAlt: 0x43413d, pattern: 'concrete',
            rug: null,
            wallAccents: [],
        }),
        furniture: Object.freeze([]),
        containers: Object.freeze([
            { def: 'storage_totes', count: 1, priority: 1 },
            { def: 'storage_shelves', count: 1, priority: 2 },
        ]),
    }),

    porch: Object.freeze({
        id: 'porch',
        label: 'Porch',
        coverage: 0.2,
        style: Object.freeze({
            floorTint: 0x4b5359, floorAlt: 0x424a50, pattern: 'concrete',
            rug: Object.freeze({ color: 0x3a3324, border: 0x8a6d4f, accent: 0x262218, maxW: 2.6, maxH: 1.6 }),
            wallAccents: [],
        }),
        furniture: Object.freeze([]),
        containers: Object.freeze([]),
    }),

    stairs: Object.freeze({
        id: 'stairs',
        label: 'Stairs',
        coverage: 0.1,
        style: Object.freeze({
            floorTint: 0x5c4a3a, floorAlt: 0x514135, pattern: 'hardwood',
            rug: null,
            wallAccents: [],
        }),
        furniture: Object.freeze([]),
        containers: Object.freeze([]),
    }),
});

export const ARCHETYPE_IDS = Object.freeze(Object.keys(ROOM_ARCHETYPES));

/**
 * Map a floor-plan room (`{ id, label, type }`) to an archetype id.
 * Bedrooms become `primary_bedroom` when the id/label says "primary",
 * otherwise `kids_room`. Utility rooms split into mudroom / laundry / storage.
 */
export function archetypeForRoom(room) {
    if (!room) return 'hall';
    const id = String(room.id || '').toLowerCase();
    const label = String(room.label || '').toLowerCase();
    const type = room.type;
    if (type === 'bedroom') {
        if (id.includes('primary') || label.includes('primary')) return 'primary_bedroom';
        return 'kids_room';
    }
    if (type === 'utility') {
        if (id.includes('attic') || id.includes('storage')) return 'storage';
        if (id.includes('laundry') && !id.includes('mud')) return 'laundry';
        return 'mudroom';
    }
    if (type === 'closet') return 'closet';
    if (type === 'bathroom') return 'bathroom';
    if (type === 'living') return 'living';
    if (type === 'kitchen') return 'kitchen';
    if (type === 'nook') return 'nook';
    if (type === 'dining') return 'dining';
    if (type === 'pantry') return 'pantry';
    if (type === 'garage') return 'garage';
    if (type === 'foyer') return 'foyer';
    if (type === 'hall') return 'hall';
    if (type === 'porch') return 'porch';
    if (type === 'stairs') return 'stairs';
    if (type === 'storage') return 'storage';
    return 'hall';
}

/* ------------------------------------------------------------------------- *
 * Household access tiering
 * ------------------------------------------------------------------------- */

/**
 * Resolve a house's access tier + occupancy metadata.
 * Accepts `house.access` as a string or `{ state, occupancyHint }`; falls back
 * to the built-in 9-plot table, then a deterministic seed for unknown ids.
 */
export function resolveHouseAccess(house) {
    const id = house && house.id ? house.id : 'unknown';
    const def = DEFAULT_HOUSE_ACCESS[id];
    const raw = house ? house.access : undefined;
    let state = typeof raw === 'string' ? raw : raw && raw.state ? raw.state : (house && (house.accessState || house.lockState)) || (def && def.state);
    let hint = raw && typeof raw === 'object' ? raw.occupancyHint || raw.hint : (house && house.occupancyHint) || (def && def.occupancyHint);

    if (!HOUSE_ACCESS_STATES.includes(state)) {
        const rng = makeRng(hashString(`${id}:access`));
        const r = rng();
        state = r < 0.34 ? 'open' : r < 0.72 ? 'closed' : 'locked';
    }
    if (!OCCUPANCY_PROFILES.includes(hint)) {
        const rng = makeRng(hashString(`${id}:occupancy`));
        hint = OCCUPANCY_PROFILES[Math.floor(rng() * OCCUPANCY_PROFILES.length)];
    }
    const tier = HOUSE_ACCESS_TIERS[state];
    return {
        state,
        lootMultiplier: tier.lootMultiplier,
        occupancyHint: hint,
        occupancyProfile: {
            state,
            lootMultiplier: tier.lootMultiplier,
            occupancyHint: hint,
            noiseEvents: {
                breakCarCabin: NOISE_RADIUS.carCabinBreakIn,
                forceLockedDoor: NOISE_RADIUS.forceLockedDoor,
                crackSafe: NOISE_RADIUS.crackSafe,
            },
            npcHooks: 'data-only',
        },
    };
}

/* ------------------------------------------------------------------------- *
 * Loot helpers
 * ------------------------------------------------------------------------- */

function poolTable(poolId) {
    const table = LOOT_POOLS[poolId];
    if (!table) throw new Error(`roomArchetypes: unknown loot pool "${poolId}"`);
    return table;
}

function expectedPerRoll(table) {
    const totalW = table.reduce((s, e) => s + e.weight, 0);
    return table.reduce((s, e) => {
        const item = LOOT_ITEMS[e.id];
        if (!item) throw new Error(`roomArchetypes: unknown loot item "${e.id}"`);
        const avgQty = ((e.min ?? 1) + (e.max ?? 1)) / 2;
        return s + (e.weight / totalW) * avgQty * item.value;
    }, 0);
}

/** Base (un-tiered) expected loot richness value for a container def. */
export function containerBaseRichness(def) {
    const table = poolTable(def.lootPool);
    let base = expectedPerRoll(table) * (def.rolls ?? 2);
    for (const g of def.guaranteed || []) base += LOOT_ITEMS[g].value;
    return base;
}

function weightedPick(table, rng) {
    const total = table.reduce((s, e) => s + e.weight, 0);
    let r = rng() * total;
    for (const e of table) {
        r -= e.weight;
        if (r <= 0) return e;
    }
    return table[table.length - 1];
}

function rollContainerLoot(def, tierMultiplier, rng) {
    const table = poolTable(def.lootPool);
    const rolls = Math.max(1, Math.round((def.rolls ?? 2) * tierMultiplier));
    const items = [];
    const add = (id, qty) => {
        const item = LOOT_ITEMS[id];
        if (!item) throw new Error(`roomArchetypes: unknown loot item "${id}"`);
        const existing = items.find((it) => it.id === id);
        if (existing) existing.qty += qty;
        else {
            items.push({
                id,
                label: item.label,
                size: [item.size[0], item.size[1]],
                category: item.category,
                value: item.value,
                qty,
            });
        }
    };
    for (const g of def.guaranteed || []) add(g, 1);
    for (let i = 0; i < rolls; i++) {
        const e = weightedPick(table, rng);
        const lo = e.min ?? 1;
        const hi = e.max ?? lo;
        const qty = lo + Math.floor(rng() * (hi - lo + 1));
        add(e.id, Math.max(1, qty));
    }
    const totalValue = items.reduce((s, it) => s + it.value * it.qty, 0);
    return { rolls, items, totalValue };
}

/* ------------------------------------------------------------------------- *
 * Geometry helpers
 * ------------------------------------------------------------------------- */

function rectsOverlap(a, b, gap = 0) {
    return (
        a.x < b.x + b.width + gap &&
        a.x + a.width + gap > b.x &&
        a.y < b.y + b.height + gap &&
        a.y + a.height + gap > b.y
    );
}

function overlapsAny(rect, list, gap = 0) {
    for (const b of list) {
        if (rectsOverlap(rect, b, gap)) return true;
    }
    return false;
}

function containsRect(outer, inner, tol = 0.01) {
    return (
        inner.x >= outer.x - tol &&
        inner.y >= outer.y - tol &&
        inner.x + inner.width <= outer.x + outer.width + tol &&
        inner.y + inner.height <= outer.y + outer.height + tol
    );
}

function pxRectToFt(rect, scale) {
    return {
        x: round3(rect.x / scale),
        y: round3(rect.y / scale),
        w: round3(rect.width / scale),
        h: round3(rect.height / scale),
    };
}

function toBlockRect(piece) {
    return {
        x: piece.x,
        y: piece.y,
        width: piece.width ?? piece.w,
        height: piece.height ?? piece.h,
        id: piece.id,
    };
}

/**
 * Clearance zones that NO furniture or container may occupy: every doorway /
 * arch / exterior opening (both sides of the wall) + every portal stand point
 * (and stairwell marker).
 */
function buildKeepouts(floorGeom, scale) {
    const out = [];
    const depth = CLEAR_DEPTH_FT * scale;
    const lat = CLEAR_LATERAL_FT * scale;
    for (const o of floorGeom.openings || []) {
        const a = o.px.a;
        const b = o.px.b;
        const line = o.px.line;
        if (o.orient === 'h') {
            out.push({ id: `ko-${o.id}`, x: a - lat, y: line - depth, width: b - a + lat * 2, height: depth * 2 });
        } else {
            out.push({ id: `ko-${o.id}`, x: line - depth, y: a - lat, width: depth * 2, height: b - a + lat * 2 });
        }
    }
    for (const p of floorGeom.portals || []) {
        const h = STAND_CLEAR_FT * scale;
        out.push({ id: `ko-stand-${p.id}`, x: p.standPx.x - h, y: p.standPx.y - h, width: h * 2, height: h * 2 });
        if (p.kind === 'stairs') {
            const halfW = (p.width * scale) / 2 + 0.4 * scale;
            out.push({
                id: `ko-stair-${p.id}`,
                x: p.px.x - halfW,
                y: p.px.y - 1.0 * scale,
                width: halfW * 2,
                height: 2.0 * scale,
            });
        }
    }
    return out;
}

function isAccessPointValid(pt, floorGeom, solidRects, avoidRects) {
    if (!isFloorWalkable(floorGeom, pt.x, pt.y, PLAYER_RADIUS)) return false;
    if (circleHitsRects(pt.x, pt.y, PLAYER_RADIUS, solidRects)) return false;
    if (avoidRects && circleHitsRects(pt.x, pt.y, PLAYER_RADIUS, avoidRects)) return false;
    return true;
}

function findAccessPoint(rect, floorGeom, solidRects, keepouts, scale) {
    const fracs = [0.5, 0.32, 0.68, 0.18, 0.82];
    const reaches = [ACCESS_REACH_FT, 1.3, 1.7, 2.2, 2.8].map((ft) => ft * scale);
    for (const avoid of [keepouts, null]) {
        for (const reach of reaches) {
            const cands = [];
            for (const f of fracs) {
                cands.push({ x: rect.x + rect.width * f, y: rect.y - reach });
                cands.push({ x: rect.x + rect.width * f, y: rect.y + rect.height + reach });
                cands.push({ x: rect.x - reach, y: rect.y + rect.height * f });
                cands.push({ x: rect.x + rect.width + reach, y: rect.y + rect.height * f });
            }
            for (const pt of cands) {
                if (isAccessPointValid(pt, floorGeom, solidRects, avoid)) {
                    return { x: round2(pt.x), y: round2(pt.y) };
                }
            }
        }
    }
    return null;
}

/* ------------------------------------------------------------------------- *
 * Floor connectivity (flood fill over px geometry + blockers)
 * ------------------------------------------------------------------------- */

/**
 * Flood-fill the floor with extra blocker rects merged into `wallRects`.
 * Verifies every portal stand point, every opening centre, every extra point
 * and every room remains reachable from the floor entry.
 *
 * @param {object} floorGeom   geometry from buildFloorGeometry
 * @param {Array}  [blockers]  [{ x, y, width, height }] solid blocker rects (px)
 * @param {Array}  [extraPoints] [{ x, y, label? }]
 * @returns {{ ok: boolean, unreachable: string[] }}
 */
export function checkFloorConnectivity(floorGeom, blockers = [], extraPoints = [], step = 6) {
    const stepPx = step;
    const cols = Math.floor(floorGeom.widthPx / stepPx);
    const rows = Math.floor(floorGeom.heightPx / stepPx);
    const cells = cols * rows;
    const scale = floorGeom.scale || INTERIOR_SCALE;

    // Rasterise the grid once: cell centre inside a room part + not within
    // PLAYER_RADIUS of any wall/blocker rect (exact circle-rect test).
    const walkableGrid = new Uint8Array(cells);
    const floorRooms = (floorGeom.floor && floorGeom.floor.rooms) || [];
    for (let r = 0; r < rows; r++) {
        const y = r * stepPx + stepPx / 2;
        const fy = y / scale;
        for (let c = 0; c < cols; c++) {
            const x = c * stepPx + stepPx / 2;
            const fx = x / scale;
            let inside = false;
            for (const room of floorRooms) {
                const parts = room.parts && room.parts.length ? room.parts : [[room.x, room.y, room.w, room.h]];
                for (const [rx, ry, rw, rh] of parts) {
                    if (fx >= rx && fx <= rx + rw && fy >= ry && fy <= ry + rh) {
                        inside = true;
                        break;
                    }
                }
                if (inside) break;
            }
            if (inside) walkableGrid[r * cols + c] = 1;
        }
    }
    const rects = [
        ...floorGeom.wallRects,
        ...blockers.map((b) => ({
            x: b.x,
            y: b.y,
            width: b.width ?? b.w,
            height: b.height ?? b.h,
        })),
    ];
    const rad = PLAYER_RADIUS;
    for (const rect of rects) {
        const rw = rect.width;
        const rh = rect.height;
        const c0 = Math.max(0, Math.floor((rect.x - rad) / stepPx));
        const c1 = Math.min(cols - 1, Math.floor((rect.x + rw + rad) / stepPx));
        const r0 = Math.max(0, Math.floor((rect.y - rad) / stepPx));
        const r1 = Math.min(rows - 1, Math.floor((rect.y + rh + rad) / stepPx));
        for (let r = r0; r <= r1; r++) {
            const y = r * stepPx + stepPx / 2;
            for (let c = c0; c <= c1; c++) {
                const k = r * cols + c;
                if (!walkableGrid[k]) continue;
                const x = c * stepPx + stepPx / 2;
                if (circleHitsRect(x, y, rad, { x: rect.x, y: rect.y, width: rw, height: rh })) {
                    walkableGrid[k] = 0;
                }
            }
        }
    }

    const seen = new Uint8Array(cells);
    const queue = [];
    const key = (c, r) => r * cols + c;
    const push = (c, r) => {
        if (c < 0 || r < 0 || c >= cols || r >= rows) return;
        const k = key(c, r);
        if (seen[k] || !walkableGrid[k]) return;
        seen[k] = 1;
        queue.push([c, r]);
    };

    let entry = null;
    if (floorGeom.floorNumber === 1) {
        const front = (floorGeom.portals || []).find((p) => p.kind === 'exterior' && p.exit === 'front');
        entry = (front || (floorGeom.portals || [])[0] || null)?.standPx || null;
    }
    if (!entry) {
        const stairs = (floorGeom.portals || []).find((p) => p.kind === 'stairs');
        entry = (stairs || (floorGeom.portals || [])[0] || null)?.standPx || null;
    }
    if (!entry) return { ok: false, unreachable: ['no floor entry portal'] };

    const ec = Math.floor(entry.x / stepPx);
    const er = Math.floor(entry.y / stepPx);
    for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) push(ec + dc, er + dr);
    }
    let head = 0;
    while (head < queue.length) {
        const [c, r] = queue[head++];
        push(c + 1, r);
        push(c - 1, r);
        push(c, r + 1);
        push(c, r - 1);
    }

    const reached = (x, y) => {
        const c = Math.floor(x / stepPx);
        const r = Math.floor(y / stepPx);
        for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
                const cc = c + dc;
                const rr = r + dr;
                if (cc >= 0 && rr >= 0 && cc < cols && rr < rows && seen[key(cc, rr)]) return true;
            }
        }
        return false;
    };

    const unreachable = [];
    for (const p of floorGeom.portals || []) {
        if (!reached(p.standPx.x, p.standPx.y)) unreachable.push(`portal stand ${p.id}`);
    }
    for (const o of floorGeom.openings || []) {
        if (!reached(o.cx, o.cy)) unreachable.push(`opening ${o.id}`);
    }
    for (const pt of extraPoints) {
        if (!reached(pt.x, pt.y)) unreachable.push(pt.label || 'extra point');
    }
    for (const room of floorGeom.rooms) {
        let okRoom = false;
        for (const [x, y, w, h] of room.partsPx) {
            const c0 = Math.max(0, Math.floor(x / stepPx));
            const c1 = Math.min(cols - 1, Math.floor((x + w) / stepPx));
            const r0 = Math.max(0, Math.floor(y / stepPx));
            const r1 = Math.min(rows - 1, Math.floor((y + h) / stepPx));
            for (let r = r0; r <= r1 && !okRoom; r++) {
                for (let c = c0; c <= c1; c++) {
                    if (seen[key(c, r)]) {
                        okRoom = true;
                        break;
                    }
                }
            }
            if (okRoom) break;
        }
        if (!okRoom) unreachable.push(`room ${room.id}`);
    }
    return { ok: unreachable.length === 0, unreachable };
}

/* ------------------------------------------------------------------------- *
 * Piece builders
 * ------------------------------------------------------------------------- */

function buildFurniturePiece(ctx, room, archId, defKey, rectPx, meta) {
    const def = FURNITURE_DEFS[defKey];
    if (!def) throw new Error(`roomArchetypes: unknown furniture def "${defKey}"`);
    const { houseId, floorNumber, scale } = ctx;
    return {
        id: `${houseId}-f${floorNumber}-${room.id}-${defKey}-${meta.index}`,
        type: 'furniture',
        key: defKey,
        roomId: room.id,
        roomLabel: room.label,
        archetype: archId,
        houseId,
        floorNumber,
        label: meta.label || def.label,
        silhouette: def.silhouette || defKey,
        mount: def.mount || 'wall',
        solid: def.solid !== false,
        blocksSight: !!def.blocksSight,
        ft: pxRectToFt(rectPx, scale),
        x: round2(rectPx.x),
        y: round2(rectPx.y),
        width: round2(rectPx.width),
        height: round2(rectPx.height),
        w: round2(rectPx.width),
        h: round2(rectPx.height),
        style: { ...def.style },
        priority: meta.priority ?? 5,
        hero: !!meta.hero,
    };
}

function buildContainerPiece(ctx, room, archId, defKey, rectPx, meta) {
    const def = CONTAINER_DEFS[defKey];
    if (!def) throw new Error(`roomArchetypes: unknown container def "${defKey}"`);
    const { houseId, floorNumber, scale, access } = ctx;
    const verb = def.verb || 'SEARCH';
    const label = def.label;
    const lootTable = poolTable(def.lootPool);
    const rng = makeRng(hashString(`${houseId}:f${floorNumber}:${room.id}:${defKey}:${meta.index}:loot`));
    const loot = rollContainerLoot(def, access.lootMultiplier, rng);
    const baseRichness = containerBaseRichness(def);
    return {
        id: `${houseId}-f${floorNumber}-${room.id}-${defKey}-${meta.index}`,
        type: 'container',
        key: defKey,
        roomId: room.id,
        roomLabel: room.label,
        archetype: archId,
        houseId,
        floorNumber,
        label,
        verb,
        promptText: `${verb} · ${label.toUpperCase()}`,
        state: 'unsearched',
        searched: false,
        locked: !!def.locked,
        opened: false,
        noiseRadius: def.noiseRadius || 0,
        lootPool: def.lootPool,
        lootTable: lootTable.map((e) => e.id),
        rolls: loot.rolls,
        lootRichness: round3(baseRichness * access.lootMultiplier),
        lootRichnessBase: round3(baseRichness),
        loot,
        guaranteed: def.guaranteed ? [...def.guaranteed] : [],
        sprite: def.sprite || defKey,
        solid: def.solid !== false,
        blocksSight: !!def.blocksSight,
        mounted: !!def.mounted,
        ft: pxRectToFt(rectPx, scale),
        x: round2(rectPx.x),
        y: round2(rectPx.y),
        width: round2(rectPx.width),
        height: round2(rectPx.height),
        w: round2(rectPx.width),
        h: round2(rectPx.height),
        style: { ...def.style },
        access: null,
        priority: meta.priority ?? 5,
        hero: !!meta.hero,
    };
}

/* ------------------------------------------------------------------------- *
 * Generic candidate placement
 * ------------------------------------------------------------------------- */

function scoreCandidate(rect, part, anchor, mount, inset, rng) {
    const jitter = rng() * 0.35;
    if (mount === 'center' || anchor === 'c') {
        const pcx = part.x + part.width / 2;
        const pcy = part.y + part.height / 2;
        const dx = (rect.x + rect.width / 2 - pcx) / (part.width / 2 || 1);
        const dy = (rect.y + rect.height / 2 - pcy) / (part.height / 2 || 1);
        return Math.hypot(dx, dy) + jitter * 0.6;
    }
    if (anchor === 'n' || anchor === 's') {
        const left = rect.x - (part.x + inset);
        const right = part.x + part.width - inset - (rect.x + rect.width);
        const denom = Math.max(1, left + right);
        return Math.min(left, right) / denom + jitter;
    }
    const top = rect.y - (part.y + inset);
    const bottom = part.y + part.height - inset - (rect.y + rect.height);
    const denom = Math.max(1, top + bottom);
    return Math.min(top, bottom) / denom + jitter;
}

/**
 * Try to place one generic piece for an archetype spec inside a room.
 * Returns the placed piece rect candidate `{ rect, anchor }` or null.
 */
function findGenericSlot(roomCtx, def, mount, opts, ctxBase) {
    const scale = ctxBase.scale;
    const [sw, sh] = def.size;
    const variants = [[sw, sh], [sh, sw]];
    const step = Math.max(4, Math.round(0.5 * scale));
    const inset = WALL_INSET_FT * scale;
    const gap = PIECE_GAP_FT * scale;
    const rng = makeRng(hashString(`${ctxBase.houseId}:f${ctxBase.floorNumber}:${roomCtx.room.id}:${def.key || ''}:${opts.key}:${opts.index}`));
    const coverage = roomCtx.arch.coverage ?? 0.42;
    const cap = coverage * roomCtx.roomArea;
    const used = opts.usedArea.get(roomCtx.room.id) || 0;

    let best = null;
    for (const part of roomCtx.partsPx) {
        const x0 = part.x + inset;
        const y0 = part.y + inset;
        const x1 = part.x + part.width - inset;
        const y1 = part.y + part.height - inset;
        if (x1 - x0 < 2 || y1 - y0 < 2) continue;
        for (const [vw, vh] of variants) {
            const w = vw * scale;
            const h = vh * scale;
            if (w > x1 - x0 + 0.01 || h > y1 - y0 + 0.01) continue;
            if (used + w * h > cap + 0.01) continue;
            const tryRect = (x, y, anchor) => {
                const rect = { x: round2(x), y: round2(y), width: round2(w), height: round2(h) };
                if (overlapsAny(rect, opts.occupiedAll, gap)) return;
                if (overlapsAny(rect, ctxBase.keepouts, 0)) return;
                const score = scoreCandidate(rect, part, anchor, mount, inset, rng);
                if (!best || score < best.score) best = { rect, anchor, score };
            };
            if (mount === 'center') {
                const cx = (x0 + x1) / 2;
                const cy = (y0 + y1) / 2;
                const offs = [-1.5, -1, -0.5, 0, 0.5, 1, 1.5];
                for (const fx of offs) {
                    for (const fy of offs) {
                        const x = clamp(cx + fx * step - w / 2, x0, x1 - w);
                        const y = clamp(cy + fy * step - h / 2, y0, y1 - h);
                        tryRect(x, y, 'c');
                    }
                }
            } else {
                for (let x = x0; x <= x1 - w + 0.01; x += step) {
                    tryRect(x, y0, 'n');
                    tryRect(x, y1 - h, 's');
                }
                for (let y = y0; y <= y1 - h + 0.01; y += step) {
                    tryRect(x0, y, 'w');
                    tryRect(x1 - w, y, 'e');
                }
            }
        }
    }
    return best;
}

/* ------------------------------------------------------------------------- *
 * Hero layout for H1 (integrity_1250) — authored in template feet
 * ------------------------------------------------------------------------- */

/**
 * Explicit high-polish hero overrides. `at` is `[x, y, w, h]` in the
 * UNMIRRORED template's feet; the engine mirrors x automatically when the
 * plan is flipped (H9 uses the same template mirrored).
 */
export const HERO_LAYOUTS = Object.freeze({
    integrity_1250: Object.freeze({
        1: Object.freeze({
            doorStates: Object.freeze({
                'd-primary-hall': 'closed',
                'd-primary-wic': 'open',
                'd-bath-hall': 'closed',
                'd-bed2-hall': 'open',
                'd-nook-mudroom': 'closed',
                'd-mudroom-laundry': 'closed',
                'd-mudroom-garage': 'locked',
            }),
            rooms: Object.freeze({
                garage: Object.freeze({
                    furniture: Object.freeze([
                        Object.freeze({ def: 'car', at: [47.4, 11.6, 6.2, 15.0] }),
                        Object.freeze({ def: 'workbench', at: [63.8, 12.8, 1.8, 5.8] }),
                    ]),
                    containers: Object.freeze([
                        Object.freeze({ def: 'storage_totes', at: [49.6, 8.4, 2.4, 1.5] }),
                        Object.freeze({ def: 'storage_totes', at: [52.6, 8.4, 2.4, 1.5] }),
                        Object.freeze({ def: 'cardboard_boxes', at: [56.0, 8.4, 2.8, 1.7] }),
                        Object.freeze({ def: 'tool_chest', at: [63.9, 10.4, 1.7, 2.2] }),
                        Object.freeze({ def: 'car_trunk', at: [49.3, 24.4, 2.4, 2.0], accessAt: [50.5, 27.9] }),
                        Object.freeze({ def: 'car_cabin', at: [49.2, 13.6, 2.6, 3.2], accessAt: [46.6, 14.6] }),
                    ]),
                    decor: Object.freeze([
                        Object.freeze({ kind: 'stain', at: [46.9, 11.2, 7.2, 16.0], color: 0x1b1e24 }),
                    ]),
                }),

                mudroom: Object.freeze({
                    furniture: Object.freeze([]),
                    containers: Object.freeze([
                        Object.freeze({ def: 'cubby_bench', at: [42.0, 12.3, 1.8, 2.0] }),
                        Object.freeze({ def: 'coat_rack', at: [35.3, 20.4, 1.8, 1.2] }),
                    ]),
                    rugs: Object.freeze([
                        Object.freeze({ at: [37.4, 14.2, 4.2, 1.6], color: 0x4a4136, border: 0x7a6a52 }),
                    ]),
                }),

                kitchen: Object.freeze({
                    furniture: Object.freeze([
                        Object.freeze({ def: 'kitchen_counter', at: [21.4, 0.4, 4.6, 2.2] }),
                        Object.freeze({ def: 'kitchen_counter', at: [29.0, 0.4, 1.4, 2.2] }),
                        Object.freeze({ def: 'kitchen_counter', at: [21.4, 2.8, 2.2, 4.4] }),
                        Object.freeze({ def: 'kitchen_island', at: [25.8, 5.4, 6.6, 2.8] }),
                    ]),
                    containers: Object.freeze([
                        Object.freeze({ def: 'under_sink', at: [26.4, 0.4, 2.4, 2.2] }),
                        Object.freeze({ def: 'fridge', at: [30.6, 0.4, 2.2, 2.9] }),
                        Object.freeze({ def: 'knife_block', at: [21.5, 7.4, 1.5, 1.5] }),
                        Object.freeze({ def: 'pantry_cabinets', at: [33.3, 9.7, 1.3, 2.0] }),
                    ]),
                    rugs: Object.freeze([
                        Object.freeze({ at: [26.4, 3.0, 2.4, 1.3], color: 0x4f5a55, border: 0x8a9a8e }),
                    ]),
                }),

                nook: Object.freeze({
                    furniture: Object.freeze([
                        Object.freeze({ def: 'dining_table', at: [38.6, 5.2, 3.4, 2.4] }),
                    ]),
                    containers: Object.freeze([
                        Object.freeze({ def: 'nook_bench', at: [42.3, 9.0, 1.4, 2.4] }),
                    ]),
                    rugs: Object.freeze([
                        Object.freeze({ at: [37.6, 4.4, 5.8, 4.2], color: 0x7a4e3c, border: 0xb08d57 }),
                    ]),
                }),

                'great-room': Object.freeze({
                    furniture: Object.freeze([
                        Object.freeze({ def: 'couch', at: [23.2, 14.2, 2.6, 7.0] }),
                        Object.freeze({ def: 'coffee_table', at: [27.8, 17.2, 3.4, 1.7] }),
                    ]),
                    containers: Object.freeze([
                        Object.freeze({ def: 'bookshelf', at: [33.5, 19.6, 1.3, 3.6] }),
                        Object.freeze({ def: 'tv_console', at: [32.8, 12.4, 1.9, 1.4] }),
                        Object.freeze({ def: 'end_table', at: [21.4, 22.2, 1.5, 1.5] }),
                    ]),
                    rugs: Object.freeze([
                        Object.freeze({ at: [26.6, 14.6, 6.4, 8.2], color: 0x7b3f36, border: 0xb08d57 }),
                    ]),
                }),

                bath: Object.freeze({
                    furniture: Object.freeze([
                        Object.freeze({ def: 'bathtub', at: [0.4, 13.4, 5.0, 2.6] }),
                        Object.freeze({ def: 'toilet', at: [6.6, 20.0, 1.6, 1.6] }),
                    ]),
                    containers: Object.freeze([
                        Object.freeze({ def: 'vanity', at: [0.4, 17.0, 1.7, 3.2] }),
                        Object.freeze({ def: 'med_cabinet', at: [0.4, 16.05, 1.1, 0.9], accessAt: [3.2, 18.6] }),
                    ]),
                    rugs: Object.freeze([
                        Object.freeze({ at: [4.2, 19.4, 2.0, 1.4], color: 0x3f5a60, border: 0x7a9aa0 }),
                    ]),
                }),

                'bed-2': Object.freeze({
                    furniture: Object.freeze([
                        Object.freeze({ def: 'bed_twin', at: [0.4, 22.4, 3.6, 6.4] }),
                    ]),
                    containers: Object.freeze([
                        Object.freeze({ def: 'kids_desk', at: [9.4, 22.4, 3.8, 1.6] }),
                        Object.freeze({ def: 'toy_chest', at: [5.0, 30.2, 2.6, 1.4] }),
                        Object.freeze({ def: 'closet_wardrobe', at: [8.6, 30.2, 2.8, 1.4] }),
                    ]),
                    rugs: Object.freeze([
                        Object.freeze({ at: [4.6, 24.8, 7.0, 4.6], color: 0x3d8f96, border: 0xd7c36a }),
                    ]),
                    posters: Object.freeze([
                        Object.freeze({ at: [5.2, 22.06, 1.5, 0.26], color: 0xe8a245, accent: 0x2b2f4a, label: 'Rocket Poster' }),
                        Object.freeze({ at: [7.0, 22.06, 1.3, 0.26], color: 0xd8544f, accent: 0x1f2937, label: 'Skate Poster' }),
                        Object.freeze({ at: [11.6, 22.06, 1.5, 0.26], color: 0x69c0c9, accent: 0x1f2937, label: 'Dinosaur Poster' }),
                    ]),
                }),

                'primary-bed': Object.freeze({
                    furniture: Object.freeze([
                        Object.freeze({ def: 'bed_queen', at: [1.9, 0.4, 5.2, 6.6] }),
                    ]),
                    containers: Object.freeze([
                        Object.freeze({ def: 'nightstand', at: [0.3, 0.4, 1.5, 1.5] }),
                        Object.freeze({ def: 'nightstand', at: [7.3, 0.4, 1.5, 1.5] }),
                        Object.freeze({ def: 'dresser', at: [2.0, 11.5, 4.0, 1.2] }),
                        Object.freeze({ def: 'bedroom_safe', at: [9.6, 11.2, 2.4, 1.5] }),
                    ]),
                    rugs: Object.freeze([
                        Object.freeze({ at: [8.2, 3.2, 4.4, 5.8], color: 0x6b2f3a, border: 0x8a7a4a }),
                    ]),
                    posters: Object.freeze([
                        Object.freeze({ at: [8.6, 0.06, 1.4, 0.26], color: 0x8a7a4a, accent: 0x2a2118, label: 'Canvas Print' }),
                    ]),
                }),

                wic: Object.freeze({
                    furniture: Object.freeze([]),
                    containers: Object.freeze([
                        Object.freeze({ def: 'closet_bins', at: [19.4, 0.5, 1.2, 4.2] }),
                    ]),
                }),

                laundry: Object.freeze({
                    furniture: Object.freeze([
                        Object.freeze({ def: 'washer_dryer', at: [42.0, 24.2, 1.7, 3.6] }),
                    ]),
                    containers: Object.freeze([
                        Object.freeze({ def: 'laundry_shelf', at: [35.4, 25.0, 1.4, 3.0] }),
                    ]),
                }),

                foyer: Object.freeze({
                    furniture: Object.freeze([
                        Object.freeze({ def: 'console_table', at: [33.4, 25.6, 1.2, 2.8] }),
                    ]),
                    containers: Object.freeze([
                        Object.freeze({ def: 'entry_console', at: [23.3, 30.2, 2.2, 1.4] }),
                    ]),
                    rugs: Object.freeze([
                        Object.freeze({ at: [26.8, 29.0, 2.4, 1.8], color: 0x2f3b45, border: 0x8a6d4f }),
                    ]),
                }),

                hall: Object.freeze({
                    furniture: Object.freeze([]),
                    containers: Object.freeze([
                        Object.freeze({ def: 'hall_cabinet', at: [19.4, 22.0, 1.2, 2.6] }),
                    ]),
                    rugs: Object.freeze([
                        Object.freeze({ at: [17.2, 7.8, 1.5, 23.6], color: 0x5a2f33, border: 0x8a6d4f }),
                    ]),
                }),

                porch: Object.freeze({
                    furniture: Object.freeze([]),
                    containers: Object.freeze([]),
                    rugs: Object.freeze([
                        Object.freeze({ at: [26.8, 32.4, 2.4, 1.4], color: 0x3a3324, border: 0x8a6d4f }),
                    ]),
                }),
            }),
        }),
    }),
});

function heroAtToPx(at, scale, planWidth, isMirrored) {
    const [x, y, w, h] = at;
    const fx = isMirrored ? planWidth - (x + w) : x;
    return { x: fx * scale, y: y * scale, width: w * scale, height: h * scale };
}

function heroPointToPx(at, scale, planWidth, isMirrored) {
    const [x, y] = at;
    const fx = isMirrored ? planWidth - x : x;
    return { x: fx * scale, y: y * scale };
}

/* ------------------------------------------------------------------------- *
 * Door labels + helpers
 * ------------------------------------------------------------------------- */

const DOOR_LABEL_BY_ID = Object.freeze({
    'd-primary-hall': 'Primary Bedroom Door',
    'd-primary-wic': 'Walk-In Closet Door',
    'd-bath-hall': 'Bath Door',
    'd-bed2-hall': 'Bed 2 Door',
    'd-nook-mudroom': 'Mudroom Door',
    'd-mudroom-laundry': 'Laundry Closet Door',
    'd-mudroom-garage': 'Garage Entry Door',
    'd-kitchen-pantry': 'Pantry Door',
    'd-pantry-mudroom': 'Pantry Door',
    'd-mudroom-great': 'Mudroom Door',
    'd-foyer-coat': 'Coat Closet Door',
    'd-dining-mudroom': 'Mudroom Door',
    'd-mudroom-powder': 'Powder Room Door',
    'd-linen-landing': 'Linen Closet Door',
    'd-bed3-landing': 'Bed 3 Door',
    'd-attic-landing': 'Attic Access Door',
    'd-laundry-hall': 'Laundry Alcove Door',
    'd-bath2-hall': 'Shared Bath Door',
    'd-primary-dressing': 'Dressing Passage Door',
    'd-dressing-wic': 'Walk-In Closet Door',
    'd-pbath-hall': 'Primary Bath Door',
    'd-pbath-pbed': 'Primary Bath Door',
    'd-pbed-wic': 'Walk-In Closet Door',
    'd-sbath-hall': 'Shared Bath Door',
    'd-bed3-hall': 'Bed 3 Door',
    'd-mudroom-foyer': 'Mudroom Door',
});

function doorLabel(door, floor, kind) {
    if (kind === 'arch') return 'Open Arch';
    if (kind === 'opening') return 'Open Passage';
    if (DOOR_LABEL_BY_ID[door.id]) return DOOR_LABEL_BY_ID[door.id];
    const rooms = floor.rooms || [];
    const from = rooms.find((r) => r.id === door.from);
    const to = rooms.find((r) => r.id === door.to);
    const pick = [from, to].find((r) => r && r.type !== 'hall' && r.type !== 'foyer') || to || from;
    return `${pick ? pick.label : 'Interior'} Door`;
}

/** True when a door currently blocks movement + sight (closed or locked). */
export function isDoorBlocking(door) {
    return !!door && (door.state === 'closed' || door.state === 'locked');
}

/** Collision + sightline rects for a door (null when open / an open arch). */
export function doorRects(door) {
    if (!isDoorBlocking(door)) return { collisionRect: null, sightRect: null };
    return { collisionRect: door.collisionRect || null, sightRect: door.sightRect || null };
}

/** The interact prompt for a door, or null when it is already open. */
export function doorPrompt(door) {
    if (!door || !door.operable || door.state === 'open') return null;
    return {
        verb: door.verb,
        promptText: door.promptText,
        noiseRadius: door.noiseRadius || 0,
        blocking: isDoorBlocking(door),
    };
}

/**
 * Open a one-way door — permanently. Closed doors are pushed open (quiet);
 * locked doors are forced (noisy, `noiseRadius` 520). NEVER re-closable.
 */
export function openDoor(door, { forced = false } = {}) {
    if (!door || !door.operable || door.state === 'open') return door;
    const wasLocked = door.state === 'locked';
    return {
        ...door,
        state: 'open',
        locked: false,
        blocking: false,
        wasLocked,
        openedBy: forced || wasLocked ? 'force' : 'push',
        forced: !!(forced || wasLocked),
        oneWay: true,
        reClosable: false,
        verb: null,
        promptText: null,
        noiseRadius: 0,
        collisionRect: null,
        sightRect: null,
        rect: null,
    };
}

/* ------------------------------------------------------------------------- *
 * populateHouseFloor
 * ------------------------------------------------------------------------- */

function buildDoorsForFloor(ctx) {
    const { floor, floorGeom, scale, houseId, floorNumber, heroFloor } = ctx;
    const openingById = new Map((floorGeom.openings || []).map((o) => [o.id, o]));
    const out = [];

    for (const d of floor.doors || []) {
        const op = openingById.get(d.id);
        if (!op) continue;
        const kind = d.kind || 'door';
        const operable = kind === 'door' || kind === 'garage-entry' || kind === 'slider';

        let state = 'open';
        if (operable) {
            const heroState = heroFloor && heroFloor.doorStates ? heroFloor.doorStates[d.id] : null;
            if (heroState && DOOR_STATES.includes(heroState)) {
                state = heroState;
            } else {
                const rng = makeRng(hashString(`${houseId}:f${floorNumber}:door:${d.id}`));
                const r = rng();
                state = r < 0.4 ? 'open' : r < 0.85 ? 'closed' : 'locked';
            }
        }

        const label = doorLabel(d, floor, kind);
        const thick = DOOR_THICKNESS_FT * scale;
        let slab;
        if (op.orient === 'h') {
            slab = { x: op.px.a, y: op.px.line - thick / 2, width: op.px.b - op.px.a, height: thick };
        } else {
            slab = { x: op.px.line - thick / 2, y: op.px.a, width: thick, height: op.px.b - op.px.a };
        }
        slab = { x: round2(slab.x), y: round2(slab.y), width: round2(slab.width), height: round2(slab.height) };

        const blocking = operable && (state === 'closed' || state === 'locked');
        const rect = blocking
            ? { x: slab.x, y: slab.y, width: slab.width, height: slab.height, w: slab.width, h: slab.height }
            : null;

        let verb = null;
        let promptText = null;
        let noiseRadius = 0;
        if (operable && state === 'closed') {
            verb = 'OPEN';
            promptText = `OPEN · ${label.toUpperCase()}`;
        } else if (operable && state === 'locked') {
            verb = 'FORCE OPEN';
            promptText = `FORCE OPEN · LOCKED ${label.toUpperCase()}`;
            noiseRadius = NOISE_RADIUS.forceLockedDoor;
        }

        const sideOff = 1.2 * scale;
        const sides = op.orient === 'h'
            ? [
                { x: round2(op.cx), y: round2(op.px.line - sideOff) },
                { x: round2(op.cx), y: round2(op.px.line + sideOff) },
            ]
            : [
                { x: round2(op.px.line - sideOff), y: round2(op.cy) },
                { x: round2(op.px.line + sideOff), y: round2(op.cy) },
            ];

        out.push({
            id: `${houseId}-f${floorNumber}-${d.id}`,
            doorId: d.id,
            type: 'door',
            houseId,
            floorNumber,
            from: d.from,
            to: d.to,
            kind,
            operable,
            label,
            state,
            oneWay: true,
            reClosable: false,
            locked: state === 'locked',
            blocking,
            orient: op.orient,
            line: op.line,
            a: op.a,
            b: op.b,
            cx: round2(op.cx),
            cy: round2(op.cy),
            spanPx: round2(op.spanPx),
            ft: pxRectToFt(slab, scale),
            x: slab.x,
            y: slab.y,
            width: slab.width,
            height: slab.height,
            w: slab.width,
            h: slab.height,
            collisionRect: rect,
            sightRect: rect,
            rect,
            sides,
            verb,
            promptText,
            noiseRadius,
        });
    }
    return out;
}

/**
 * Populate one floor of a house with furniture, containers, one-way doors
 * and room decor.
 *
 * @param {object} house            overworld house record (`{ id, template, mirrored, access? }`)
 * @param {object|number} floorGeomArg  floor geometry from buildFloorGeometry
 *                                      (or a floor number to build geometry on the fly)
 * @param {number} [floorNumberArg]
 * @returns {{ furnitureRects: Array, containers: Array, doors: Array, roomDecor: Array, ... }}
 */
export function populateHouseFloor(house, floorGeomArg, floorNumberArg) {
    if (!house || (!house.template && !house.floorPlanTemplate && !house.id)) {
        throw new Error('populateHouseFloor: house object with a template is required');
    }
    let floorNumber = floorNumberArg;
    let floorGeom = floorGeomArg;
    if (typeof floorGeomArg === 'number') {
        floorNumber = floorGeomArg;
        floorGeom = null;
    }
    if (floorNumber == null) floorNumber = 1;

    const templateId = house.template || house.floorPlanTemplate || house.id;
    const isMirrored = !!house.mirrored;
    const plan = getFloorPlan(templateId, isMirrored);
    if (!floorGeom) floorGeom = buildFloorGeometry(plan, floorNumber, INTERIOR_SCALE);
    const scale = floorGeom.scale || INTERIOR_SCALE;
    const houseId = house.id || templateId;
    const access = resolveHouseAccess(house);
    const heroFloor = HERO_LAYOUTS[templateId] && HERO_LAYOUTS[templateId][floorNumber] ? HERO_LAYOUTS[templateId][floorNumber] : null;
    const floor = floorGeom.floor;
    const keepouts = buildKeepouts(floorGeom, scale);
    const warnings = [];

    const baseCtx = { houseId, floorNumber, scale, plan, floor, floorGeom, access, keepouts, isMirrored };

    const furniture = [];
    const containers = [];
    const occupiedAll = []; // every placed rect (for overlap rejection)
    const usedArea = new Map();

    /* ---------------- 1) furniture ---------------- */
    for (const room of floorGeom.rooms) {
        const archId = archetypeForRoom(room);
        const arch = ROOM_ARCHETYPES[archId] || ROOM_ARCHETYPES.hall;
        const partsPx = room.partsPx.map(([x, y, w, h]) => ({ x, y, width: w, height: h }));
        const roomArea = partsPx.reduce((s, p) => s + p.width * p.height, 0);
        const heroRoom = heroFloor && heroFloor.rooms ? heroFloor.rooms[room.id] : null;
        const roomCtx = { room, arch, archId, partsPx, roomArea, heroRoom };

        if (heroRoom) {
            const counters = {};
            for (const spec of heroRoom.furniture || []) {
                const def = FURNITURE_DEFS[spec.def];
                if (!def) throw new Error(`roomArchetypes: hero furniture unknown def "${spec.def}"`);
                const idx = (counters[`f-${spec.def}`] = (counters[`f-${spec.def}`] || 0) + 1);
                const rectPx = heroAtToPx(spec.at, scale, plan.width, isMirrored);
                const piece = buildFurniturePiece(baseCtx, room, archId, spec.def, rectPx, { index: idx, priority: 0, hero: true, label: spec.label });
                const issue = validateHeroRect(piece, roomCtx, occupiedAll, keepouts);
                if (issue) warnings.push(`${houseId} f${floorNumber} room ${room.id} furniture ${spec.def}: ${issue}`);
                furniture.push(piece);
                occupiedAll.push(piece);
                if (piece.solid) usedArea.set(room.id, (usedArea.get(room.id) || 0) + piece.width * piece.height);
            }
        } else {
            const counters = {};
            for (const spec of arch.furniture || []) {
                const def = FURNITURE_DEFS[spec.def];
                if (!def) throw new Error(`roomArchetypes: archetype ${archId} unknown furniture def "${spec.def}"`);
                const count = spec.count ?? 1;
                for (let i = 0; i < count; i++) {
                    const key = `${archId}-f-${spec.def}`;
                    const idx = (counters[key] = (counters[key] || 0) + 1);
                    const slot = findGenericSlot(roomCtx, def, def.mount || 'wall', {
                        key: `f-${spec.def}`,
                        index: idx,
                        occupiedAll,
                        usedArea,
                    }, baseCtx);
                    if (!slot) continue;
                    const piece = buildFurniturePiece(baseCtx, room, archId, spec.def, slot.rect, {
                        index: idx,
                        priority: spec.priority ?? 5,
                        hero: false,
                    });
                    furniture.push(piece);
                    occupiedAll.push(piece);
                    usedArea.set(room.id, (usedArea.get(room.id) || 0) + piece.width * piece.height);
                }
            }
        }
    }

    /* ---------------- 2) containers ---------------- */
    for (const room of floorGeom.rooms) {
        const archId = archetypeForRoom(room);
        const arch = ROOM_ARCHETYPES[archId] || ROOM_ARCHETYPES.hall;
        const partsPx = room.partsPx.map(([x, y, w, h]) => ({ x, y, width: w, height: h }));
        const roomArea = partsPx.reduce((s, p) => s + p.width * p.height, 0);
        const heroRoom = heroFloor && heroFloor.rooms ? heroFloor.rooms[room.id] : null;
        const roomCtx = { room, arch, archId, partsPx, roomArea, heroRoom };

        if (heroRoom) {
            const counters = {};
            for (const spec of heroRoom.containers || []) {
                const def = CONTAINER_DEFS[spec.def];
                if (!def) throw new Error(`roomArchetypes: hero container unknown def "${spec.def}"`);
                const idx = (counters[`c-${spec.def}`] = (counters[`c-${spec.def}`] || 0) + 1);
                const rectPx = heroAtToPx(spec.at, scale, plan.width, isMirrored);
                const piece = buildContainerPiece(baseCtx, room, archId, spec.def, rectPx, {
                    index: idx,
                    priority: 0,
                    hero: true,
                });
                const issue = validateHeroRect(piece, roomCtx, occupiedAll, keepouts);
                if (issue) warnings.push(`${houseId} f${floorNumber} room ${room.id} container ${spec.def}: ${issue}`);
                if (spec.accessAt) piece._heroAccessFt = spec.accessAt;
                containers.push(piece);
                occupiedAll.push(piece);
                if (piece.solid) usedArea.set(room.id, (usedArea.get(room.id) || 0) + piece.width * piece.height);
            }
        } else {
            const counters = {};
            // regular containers
            for (const spec of arch.containers || []) {
                const def = CONTAINER_DEFS[spec.def];
                if (!def) throw new Error(`roomArchetypes: archetype ${archId} unknown container def "${spec.def}"`);
                if (def.anchor) continue; // vehicle-mounted handled below
                const count = spec.count ?? 1;
                for (let i = 0; i < count; i++) {
                    const key = `${archId}-c-${spec.def}`;
                    const idx = (counters[key] = (counters[key] || 0) + 1);
                    const slot = findGenericSlot(roomCtx, { size: def.size }, 'wall', {
                        key: `c-${spec.def}`,
                        index: idx,
                        occupiedAll,
                        usedArea,
                    }, baseCtx);
                    if (!slot) continue;
                    const piece = buildContainerPiece(baseCtx, room, archId, spec.def, slot.rect, {
                        index: idx,
                        priority: spec.priority ?? 4,
                        hero: false,
                    });
                    containers.push(piece);
                    occupiedAll.push(piece);
                    if (piece.solid) usedArea.set(room.id, (usedArea.get(room.id) || 0) + piece.width * piece.height);
                }
            }
            // anchored containers (car trunk / car cabin)
            for (const spec of arch.containers || []) {
                const def = CONTAINER_DEFS[spec.def];
                if (!def || !def.anchor) continue;
                const count = spec.count ?? 1;
                for (let i = 0; i < count; i++) {
                    const key = `${archId}-c-${spec.def}`;
                    const idx = (counters[key] = (counters[key] || 0) + 1);
                    const anchorPiece = furniture.find((p) => p.roomId === room.id && p.key === def.anchor);
                    if (!anchorPiece) continue;
                    const rect = anchoredContainerRect(anchorPiece, def, scale);
                    const piece = buildContainerPiece(baseCtx, room, archId, spec.def, rect, {
                        index: idx,
                        priority: spec.priority ?? 4,
                        hero: false,
                    });
                    containers.push(piece);
                    occupiedAll.push(piece);
                }
            }
        }
    }

    /* ---------------- 3) container access points ---------------- */
    const solidBlockerRects = [...furniture, ...containers]
        .filter((p) => p.solid)
        .map(toBlockRect);
    const accessible = [];
    for (const c of containers) {
        let pt = null;
        if (c._heroAccessFt) {
            const p = heroPointToPx(c._heroAccessFt, scale, plan.width, isMirrored);
            if (isAccessPointValid(p, floorGeom, solidBlockerRects, null)) {
                pt = { x: round2(p.x), y: round2(p.y) };
            }
            delete c._heroAccessFt;
        }
        if (!pt) pt = findAccessPoint(c, floorGeom, solidBlockerRects, keepouts, scale);
        if (!pt) {
            if (c.hero) {
                warnings.push(`${houseId} f${floorNumber} room ${c.roomId} container ${c.key}: no walkable access point`);
            }
            c.access = null;
            if (c.hero) accessible.push(c);
            // non-hero containers without access are dropped
            continue;
        }
        c.access = pt;
        accessible.push(c);
    }

    /* ---------------- 4) connectivity prune (generic pieces only) ---------------- */
    const dedupedAccessible = accessible;
    const dropped = pruneDisconnected(floorGeom, [...furniture, ...dedupedAccessible]);
    const liveFurniture = dropped.pieces.filter((p) => p.type === 'furniture');
    const liveContainers = dropped.pieces.filter((p) => p.type === 'container');

    /* ---------------- 5) decor ---------------- */
    const roomDecor = [];
    for (const room of floorGeom.rooms) {
        const archId = archetypeForRoom(room);
        const arch = ROOM_ARCHETYPES[archId] || ROOM_ARCHETYPES.hall;
        const heroRoom = heroFloor && heroFloor.rooms ? heroFloor.rooms[room.id] : null;
        const partsPx = room.partsPx.map(([x, y, w, h]) => ({ x, y, width: w, height: h }));
        roomDecor.push({
            id: `${houseId}-f${floorNumber}-${room.id}-floor`,
            kind: 'floor',
            type: 'decor',
            roomId: room.id,
            archetype: archId,
            floorTint: arch.style.floorTint,
            floorAlt: arch.style.floorAlt,
            pattern: arch.style.pattern,
            rects: partsPx,
            x: round2(room.px.x),
            y: round2(room.px.y),
            width: round2(room.px.w),
            height: round2(room.px.h),
        });

        // rugs
        if (heroRoom && heroRoom.rugs) {
            heroRoom.rugs.forEach((spec, i) => {
                const r = heroAtToPx(spec.at, scale, plan.width, isMirrored);
                roomDecor.push({
                    id: `${houseId}-f${floorNumber}-${room.id}-rug-${i + 1}`,
                    kind: 'rug',
                    type: 'decor',
                    roomId: room.id,
                    label: 'Area Rug',
                    color: spec.color ?? (arch.style.rug ? arch.style.rug.color : 0x5a4a3e),
                    border: spec.border ?? (arch.style.rug ? arch.style.rug.border : 0x8a6d4f),
                    accent: arch.style.rug ? arch.style.rug.accent : 0x3a2e24,
                    x: round2(r.x),
                    y: round2(r.y),
                    width: round2(r.width),
                    height: round2(r.height),
                    w: round2(r.width),
                    h: round2(r.height),
                    ft: pxRectToFt(r, scale),
                });
            });
        } else if (arch.style.rug) {
            const rug = arch.style.rug;
            const part = partsPx.reduce((best, p) => (!best || p.width * p.height > best.width * best.height ? p : best), null);
            if (part) {
                const inset = 0.6 * scale;
                const maxW = (rug.maxW ?? 6) * scale;
                const maxH = (rug.maxH ?? 5) * scale;
                const rw = Math.min(maxW, Math.max(1.0 * scale, part.width - inset * 2));
                const rh = Math.min(maxH, Math.max(1.0 * scale, part.height - inset * 2));
                const rx = part.x + (part.width - rw) / 2;
                const ry = part.y + (part.height - rh) / 2;
                roomDecor.push({
                    id: `${houseId}-f${floorNumber}-${room.id}-rug-1`,
                    kind: 'rug',
                    type: 'decor',
                    roomId: room.id,
                    label: 'Area Rug',
                    color: rug.color,
                    border: rug.border,
                    accent: rug.accent,
                    x: round2(rx),
                    y: round2(ry),
                    width: round2(rw),
                    height: round2(rh),
                    w: round2(rw),
                    h: round2(rh),
                    ft: pxRectToFt({ x: rx, y: ry, width: rw, height: rh }, scale),
                });
            }
        }

        // wall posters / wall accents
        if (heroRoom && heroRoom.posters) {
            heroRoom.posters.forEach((spec, i) => {
                const r = heroAtToPx(spec.at, scale, plan.width, isMirrored);
                roomDecor.push({
                    id: `${houseId}-f${floorNumber}-${room.id}-poster-${i + 1}`,
                    kind: 'poster',
                    type: 'decor',
                    roomId: room.id,
                    label: spec.label || 'Wall Poster',
                    color: spec.color ?? 0xe8a245,
                    accent: spec.accent ?? 0x1f2937,
                    x: round2(r.x),
                    y: round2(r.y),
                    width: round2(r.width),
                    height: round2(r.height),
                    w: round2(r.width),
                    h: round2(r.height),
                    ft: pxRectToFt(r, scale),
                });
            });
        } else if (arch.style.wallAccents && arch.style.wallAccents.length) {
            const part = partsPx.reduce((best, p) => (!best || p.width * p.height > best.width * best.height ? p : best), null);
            if (part) {
                const accents = arch.style.wallAccents;
                const pw = 1.4 * scale;
                const ph = 0.26 * scale;
                const fracs = [0.18, 0.45, 0.72, 0.3, 0.6];
                accents.forEach((acc, i) => {
                    if (acc.kind !== 'poster') return;
                    const px = part.x + part.width * fracs[i % fracs.length] - pw / 2;
                    const rect = { x: round2(px), y: round2(part.y + 0.06 * scale), width: round2(pw), height: round2(ph) };
                    if (overlapsAny(rect, keepouts, 0)) return;
                    if (rect.x < part.x || rect.x + rect.width > part.x + part.width) return;
                    roomDecor.push({
                        id: `${houseId}-f${floorNumber}-${room.id}-poster-${i + 1}`,
                        kind: 'poster',
                        type: 'decor',
                        roomId: room.id,
                        label: acc.label || 'Wall Poster',
                        color: acc.color,
                        accent: acc.accent,
                        x: rect.x,
                        y: rect.y,
                        width: rect.width,
                        height: rect.height,
                        w: rect.width,
                        h: rect.height,
                        ft: pxRectToFt(rect, scale),
                    });
                });
            }
        }

        // explicit hero decor (oil stains etc.)
        if (heroRoom && heroRoom.decor) {
            heroRoom.decor.forEach((spec, i) => {
                const r = heroAtToPx(spec.at, scale, plan.width, isMirrored);
                roomDecor.push({
                    id: `${houseId}-f${floorNumber}-${room.id}-${spec.kind}-${i + 1}`,
                    kind: spec.kind || 'decor',
                    type: 'decor',
                    roomId: room.id,
                    label: spec.label || (spec.kind === 'stain' ? 'Oil Stain' : 'Decor'),
                    color: spec.color ?? 0x1b1e24,
                    x: round2(r.x),
                    y: round2(r.y),
                    width: round2(r.width),
                    height: round2(r.height),
                    w: round2(r.width),
                    h: round2(r.height),
                    ft: pxRectToFt(r, scale),
                });
            });
        }
    }

    /* ---------------- 6) doors ---------------- */
    const doors = buildDoorsForFloor({
        floor,
        floorGeom,
        scale,
        houseId,
        floorNumber,
        heroFloor,
    });

    /* ---------------- 7) room summaries + stats + colliders ---------------- */
    const rooms = floorGeom.rooms.map((room) => {
        const archId = archetypeForRoom(room);
        const fIds = liveFurniture.filter((p) => p.roomId === room.id).map((p) => p.id);
        const cIds = liveContainers.filter((p) => p.roomId === room.id).map((p) => p.id);
        const dIds = roomDecor.filter((p) => p.roomId === room.id && (p.kind === 'rug' || p.kind === 'poster')).map((p) => p.id);
        return {
            id: room.id,
            label: room.label,
            type: room.type,
            archetype: archId,
            floorNumber,
            furnitureIds: fIds,
            containerIds: cIds,
            decorIds: dIds,
        };
    });

    const operableDoors = doors.filter((d) => d.operable);
    const totalRichness = liveContainers.reduce((s, c) => s + c.lootRichness, 0);
    const totalLootValue = liveContainers.reduce((s, c) => s + (c.loot ? c.loot.totalValue : 0), 0);

    const doorMovement = doors.filter((d) => d.blocking).map(toBlockRect);
    const doorSight = doors.filter((d) => d.blocking).map(toBlockRect);
    const furnitureMovement = liveFurniture.filter((p) => p.solid).map(toBlockRect);
    const furnitureSight = liveFurniture.filter((p) => p.solid && p.blocksSight).map(toBlockRect);
    const containerMovement = liveContainers.filter((p) => p.solid).map(toBlockRect);
    const containerSight = liveContainers.filter((p) => p.solid && p.blocksSight).map(toBlockRect);

    return {
        houseId,
        templateId,
        floorNumber,
        scale,
        mirrored: isMirrored,
        access,
        occupancyProfile: access.occupancyProfile,
        furnitureRects: liveFurniture,
        containers: liveContainers,
        doors,
        roomDecor,
        rooms,
        colliders: {
            movement: [...furnitureMovement, ...containerMovement, ...doorMovement],
            sight: [...furnitureSight, ...containerSight, ...doorSight],
            furnitureMovement,
            furnitureSight,
            containerMovement,
            containerSight,
            doorMovement,
            doorSight,
        },
        stats: {
            furnitureCount: liveFurniture.length,
            solidFurnitureCount: liveFurniture.filter((p) => p.solid).length,
            containerCount: liveContainers.length,
            lockedContainerCount: liveContainers.filter((c) => c.locked).length,
            doorCount: doors.length,
            operableDoorCount: operableDoors.length,
            openDoorCount: operableDoors.filter((d) => d.state === 'open').length,
            closedDoorCount: operableDoors.filter((d) => d.state === 'closed').length,
            lockedDoorCount: operableDoors.filter((d) => d.state === 'locked').length,
            decorCount: roomDecor.length,
            totalLootRichness: round3(totalRichness),
            averageLootRichness: liveContainers.length ? round3(totalRichness / liveContainers.length) : 0,
            totalLootValue,
            prunedPieceIds: dropped.dropped,
        },
        warnings,
    };
}

/* ------------------------------------------------------------------------- *
 * Hero validation / anchored containers / pruning
 * ------------------------------------------------------------------------- */

function validateHeroRect(piece, roomCtx, occupiedAll, keepouts) {
    const rect = { x: piece.x, y: piece.y, width: piece.width, height: piece.height };
    const inside = roomCtx.partsPx.some((part) => containsRect(part, rect, 0.05));
    if (!inside) return 'not fully inside a room part';
    if (overlapsAny(rect, keepouts, 0)) return 'overlaps a doorway/portal clearance zone';
    // Vehicle-mounted containers (car trunk / car cabin) intentionally sit on
    // top of their anchor furniture's silhouette.
    const anchorKey = piece.type === 'container' && CONTAINER_DEFS[piece.key] ? CONTAINER_DEFS[piece.key].anchor : null;
    const blockers = anchorKey ? occupiedAll.filter((b) => !(b.type === 'furniture' && b.key === anchorKey)) : occupiedAll;
    if (overlapsAny(rect, blockers, 0)) {
        const hit = blockers.find((b) => rectsOverlap(rect, b, 0));
        return `overlaps ${hit ? hit.id || 'another piece' : 'another piece'}`;
    }
    return null;
}

function anchoredContainerRect(anchorPiece, def, scale) {
    const ax = anchorPiece.x;
    const ay = anchorPiece.y;
    const aw = anchorPiece.width;
    const ah = anchorPiece.height;
    const horizontal = aw >= ah;
    const long = horizontal ? aw : ah;
    const short = horizontal ? ah : aw;
    const across = short * 0.64;
    const pad = 0.15 * scale;

    if (def.zone === 'trunk') {
        const len = Math.min(0.18 * long, 2.4 * scale);
        if (horizontal) {
            return { x: ax + aw - len - pad, y: ay + (ah - across) / 2, width: len, height: across };
        }
        return { x: ax + (aw - across) / 2, y: ay + ah - len - pad, width: across, height: len };
    }
    // cabin
    const len = 0.35 * long;
    if (horizontal) {
        return { x: ax + 0.3 * aw, y: ay + (ah - across) / 2, width: len, height: across };
    }
    return { x: ax + (aw - across) / 2, y: ay + 0.3 * ah, width: across, height: len };
}

/**
 * Drop generic (non-hero) solid pieces, lowest priority first, until the
 * floor is fully connected again. Mutates nothing; returns the surviving list.
 */
function pruneDisconnected(floorGeom, pieces) {
    const blockersOf = (arr) => arr.filter((p) => p.solid).map(toBlockRect);
    const accessPointsOf = (arr) => arr
        .filter((p) => p.type === 'container' && p.access)
        .map((p) => ({ x: p.access.x, y: p.access.y, label: `access ${p.id}` }));
    const check = (arr) => checkFloorConnectivity(floorGeom, blockersOf(arr), accessPointsOf(arr));
    let active = pieces.slice();
    let result = check(active);
    if (result.ok) return { pieces: active, dropped: [] };

    const dropped = [];
    let guard = 0;
    while (!result.ok && guard++ < 80) {
        // candidates: generic solid pieces only, lowest priority first
        const candidates = active
            .filter((p) => !p.hero && p.solid)
            .sort((a, b) => b.priority - a.priority);
        if (!candidates.length) break;

        let chosen = null;
        let chosenResult = null;
        let bestFallback = null;

        for (const c of candidates) {
            const trial = active.filter((p) => p !== c);
            const r = check(trial);
            if (r.ok) {
                chosen = c;
                chosenResult = r;
                break;
            }
            if (!bestFallback || r.unreachable.length < bestFallback.count) {
                bestFallback = { c, r, count: r.unreachable.length };
            }
        }
        if (!chosen && bestFallback) {
            chosen = bestFallback.c;
            chosenResult = bestFallback.r;
        }
        if (!chosen) break;
        active = active.filter((p) => p !== chosen);
        dropped.push(chosen.id);
        result = chosenResult;
    }
    return { pieces: active, dropped };
}

/* ------------------------------------------------------------------------- *
 * Collider helpers for consumers (SuburbsScene / tests)
 * ------------------------------------------------------------------------- */

/** Flat movement + sight collider rects (px) for a population result. */
export function populationColliders(population) {
    if (!population || !population.colliders) return { movement: [], sight: [] };
    return population.colliders;
}

/**
 * Merge a population's solid furniture/container rects (and optionally
 * closed/locked doors) into a copy of the floor geometry's `wallRects` so the
 * standard `isFloorWalkable` / `moveOnFloor` and vision-ray code walk around
 * furniture and see closed doors.
 */
export function buildPopulationCollisionGeom(floorGeom, population, { includeDoors = true } = {}) {
    const extra = [];
    if (population) {
        for (const f of population.furnitureRects || []) {
            if (f.solid) extra.push({ x: f.x, y: f.y, width: f.width, height: f.height, id: f.id });
        }
        for (const c of population.containers || []) {
            if (c.solid) extra.push({ x: c.x, y: c.y, width: c.width, height: c.height, id: c.id });
        }
        if (includeDoors) {
            for (const d of population.doors || []) {
                if (d.blocking && d.collisionRect) {
                    extra.push({ ...d.collisionRect, id: d.id });
                }
            }
        }
    }
    return { ...floorGeom, wallRects: [...floorGeom.wallRects, ...extra] };
}

export default {
    populateHouseFloor,
    resolveHouseAccess,
    archetypeForRoom,
    checkFloorConnectivity,
    populationColliders,
    buildPopulationCollisionGeom,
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
    HERO_LAYOUTS,
    NOISE_RADIUS,
};
