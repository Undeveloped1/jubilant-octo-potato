/**
 * src/levels/tutorialPickups.js
 *
 * Pure data + helpers for Level 01 (Suburbs Cul-de-Sac) starter breadcrumb
 * ground pickups. NO Phaser and NO DOM imports so everything is unit-testable.
 *
 * Player spawns with nothing (no backpack, no weapon). The neighborhood teaches
 * organically via physical ground items:
 *   - daypack_small & flashlight beside the H9 driveway minivan (1490, 2100)
 *   - bat inside H1 (great room)
 *   - headset inside H8 (great room)
 *   - extinguisher inside H1 kitchen, H3 garage, and H5 kitchen (the only 3
 *     obtainable fire extinguishers in L01, matching the 3-stage jet-fuel barrier)
 *
 * Run persistence rule (L01 §5): taken state lives on the scene run state and
 * survives overworld <-> interior transitions during the run.
 */

import { LOOT_ITEMS } from './roomArchetypes.js';

export const DEFAULT_PICKUP_RADIUS = 54;

export const TUTORIAL_PICKUPS = Object.freeze([
    Object.freeze({
        id: 'daypack_small',
        label: 'Daypack',
        itemId: 'daypack_small',
        category: LOOT_ITEMS.daypack_small.category,
        kind: 'pickup',
        placement: Object.freeze({
            scope: 'overworld',
            x: 1426,
            y: 2116,
            landmark: 'driveway-minivan-h9',
        }),
        pickupRadius: DEFAULT_PICKUP_RADIUS,
        atlasFrame: 'pickup_daypack',
        displaySize: 34,
        onPickup: 'equip_pack',
    }),
    Object.freeze({
        id: 'flashlight',
        label: 'Flashlight',
        itemId: 'flashlight',
        category: LOOT_ITEMS.flashlight.category,
        kind: 'pickup',
        placement: Object.freeze({
            scope: 'overworld',
            x: 1438,
            y: 2144,
            landmark: 'driveway-minivan-h9',
        }),
        pickupRadius: DEFAULT_PICKUP_RADIUS,
        atlasFrame: 'pickup_flashlight',
        displaySize: 28,
        onPickup: 'equip_flashlight',
        emitsLight: true,
    }),
    Object.freeze({
        id: 'bat',
        label: 'Baseball Bat',
        itemId: 'baseball_bat',
        category: LOOT_ITEMS.baseball_bat.category,
        kind: 'pickup',
        placement: Object.freeze({
            scope: 'interior',
            houseId: 'H1',
            floor: 1,
            roomId: 'great-room',
            anchor: Object.freeze({ rx: 0.55, ry: 0.72 }),
        }),
        pickupRadius: DEFAULT_PICKUP_RADIUS,
        atlasFrame: 'pickup_bat',
        displaySize: 36,
        onPickup: 'equip_melee',
    }),
    Object.freeze({
        id: 'headset',
        label: 'Tactical Headset',
        itemId: 'tactical_headset',
        category: 'electronics',
        kind: 'pickup',
        placement: Object.freeze({
            scope: 'interior',
            houseId: 'H8',
            floor: 1,
            roomId: 'great-room',
            anchor: Object.freeze({ rx: 0.32, ry: 0.50 }),
        }),
        pickupRadius: DEFAULT_PICKUP_RADIUS,
        atlasFrame: 'pickup_headset',
        displaySize: 30,
        onPickup: 'equip_headset',
    }),
    Object.freeze({
        id: 'extinguisher',
        label: 'Fire Extinguisher',
        itemId: 'fire_extinguisher',
        category: LOOT_ITEMS.fire_extinguisher.category,
        kind: 'pickup',
        placement: Object.freeze({
            scope: 'interior',
            houseId: 'H1',
            floor: 1,
            roomId: 'kitchen',
            anchor: Object.freeze({ rx: 0.48, ry: 0.80 }),
        }),
        pickupRadius: DEFAULT_PICKUP_RADIUS,
        atlasFrame: 'pickup_extinguisher',
        displaySize: 34,
        onPickup: 'collect_extinguisher',
    }),
    Object.freeze({
        id: 'extinguisher_h3',
        label: 'Fire Extinguisher',
        itemId: 'fire_extinguisher',
        category: LOOT_ITEMS.fire_extinguisher.category,
        kind: 'pickup',
        placement: Object.freeze({
            scope: 'interior',
            houseId: 'H3',
            floor: 1,
            roomId: 'garage',
            anchor: Object.freeze({ rx: 0.60, ry: 0.75 }),
        }),
        pickupRadius: DEFAULT_PICKUP_RADIUS,
        atlasFrame: 'pickup_extinguisher',
        displaySize: 34,
        onPickup: 'collect_extinguisher',
    }),
    Object.freeze({
        id: 'extinguisher_h5',
        label: 'Fire Extinguisher',
        itemId: 'fire_extinguisher',
        category: LOOT_ITEMS.fire_extinguisher.category,
        kind: 'pickup',
        placement: Object.freeze({
            scope: 'interior',
            houseId: 'H5',
            floor: 1,
            roomId: 'kitchen',
            anchor: Object.freeze({ rx: 0.25, ry: 0.75 }),
        }),
        pickupRadius: DEFAULT_PICKUP_RADIUS,
        atlasFrame: 'pickup_extinguisher',
        displaySize: 34,
        onPickup: 'collect_extinguisher',
    }),
]);

/** Look up a pickup definition by id. */
export function getPickupById(id, pickups = TUTORIAL_PICKUPS) {
    if (!id || !Array.isArray(pickups)) return null;
    return pickups.find((p) => p && p.id === id) || null;
}

/** Create a run-persistent serializable pickup state object. */
export function createPickupState(initialTakenIds = []) {
    const taken = {};
    if (initialTakenIds && typeof initialTakenIds[Symbol.iterator] === 'function') {
        for (const id of initialTakenIds) {
            if (typeof id === 'string' && id) taken[id] = true;
        }
    }
    return { taken };
}

/** Check whether a pickup has been taken in `state` (supports `{ taken }` or `Set`). */
export function isPickupTaken(state, id) {
    if (!state || !id) return false;
    if (state instanceof Set) return state.has(id);
    if (state.taken instanceof Set) return state.taken.has(id);
    return !!(state.taken && state.taken[id]);
}

/**
 * Pure immutable state update: mark a known pickup `id` as taken.
 * Returns the previous state object if `id` is unknown or already taken.
 */
export function takePickup(state, id, pickups = TUTORIAL_PICKUPS) {
    const base = state || createPickupState();
    if (!getPickupById(id, pickups)) return base;
    if (isPickupTaken(base, id)) return base;
    const prevTaken = base instanceof Set
        ? Object.fromEntries([...base].map((k) => [k, true]))
        : (base.taken && typeof base.taken === 'object' ? base.taken : {});
    const next = { taken: { ...prevTaken, [id]: true } };
    if (base.hasFirearm) next.hasFirearm = true;
    return next;
}

/**
 * Pure immutable state update: mark a firearm as equipped (from a looted body
 * or container such as a bedroom safe) without altering taken pickup IDs.
 */
export function markFirearmEquipped(state) {
    const base = state || createPickupState();
    if (base && base.hasFirearm) return base;
    const prevTaken = base instanceof Set
        ? Object.fromEntries([...base].map((k) => [k, true]))
        : (base.taken && typeof base.taken === 'object' ? base.taken : {});
    return { ...base, taken: { ...prevTaken }, hasFirearm: true };
}

/** Derive progressive-HUD loadout flags from taken pickups. */
export function hudLoadout(state, pickups = TUTORIAL_PICKUPS) {
    let hasPack = false;
    let hasMelee = false;
    let hasFirearm = false;
    let hasHeadset = false;
    for (const p of pickups) {
        if (!p || !isPickupTaken(state, p.id)) continue;
        if (p.onPickup === 'equip_pack') hasPack = true;
        else if (p.onPickup === 'equip_melee') hasMelee = true;
        else if (p.onPickup === 'equip_firearm') hasFirearm = true;
        else if (p.onPickup === 'equip_headset') hasHeadset = true;
    }
    if (state && (state.hasFirearm || isPickupTaken(state, 'pistol'))) hasFirearm = true;
    return { hasPack, hasMelee, hasFirearm, hasHeadset };
}

/** Untaken pickups belonging to the active overworld or house floor context. */
export function pickupsForContext(context, state, pickups = TUTORIAL_PICKUPS) {
    if (!context || !Array.isArray(pickups)) return [];
    const mode = context.mode;
    return pickups.filter((p) => {
        if (!p || !p.placement || isPickupTaken(state, p.id)) return false;
        if (mode === 'overworld') return p.placement.scope === 'overworld';
        if (mode === 'interior') {
            return p.placement.scope === 'interior'
                && p.placement.houseId === context.houseId
                && p.placement.floor === context.floorNumber;
        }
        return false;
    });
}

function round2(v) {
    return Math.round(v * 100) / 100;
}

/**
 * Resolve a pickup's pixel position on the active overworld or interior floor.
 * Interior positions derive from the largest `partsPx` rect of `roomId`.
 */
export function resolvePickupPosition(pickup, floorGeom = null) {
    if (!pickup || !pickup.placement) return null;
    const pl = pickup.placement;
    if (pl.scope === 'overworld') {
        if (!Number.isFinite(pl.x) || !Number.isFinite(pl.y)) return null;
        return { x: pl.x, y: pl.y };
    }
    if (pl.scope === 'interior') {
        if (!floorGeom || !Array.isArray(floorGeom.rooms)) return null;
        const room = floorGeom.rooms.find((r) => r.id === pl.roomId);
        if (!room || !Array.isArray(room.partsPx) || !room.partsPx.length) return null;
        const bestPart = room.partsPx.reduce(
            (best, part) => (part[2] * part[3] > best[2] * best[3] ? part : best),
            room.partsPx[0]
        );
        const rx = pl.anchor && Number.isFinite(pl.anchor.rx) ? pl.anchor.rx : 0.5;
        const ry = pl.anchor && Number.isFinite(pl.anchor.ry) ? pl.anchor.ry : 0.5;
        return {
            x: round2(bestPart[0] + bestPart[2] * rx),
            y: round2(bestPart[1] + bestPart[3] * ry),
        };
    }
    return null;
}

/**
 * Nearest untaken pickup on the active overworld/floor within its pickupRadius.
 * Returns `{ pickup, x, y, dist }` or `null`.
 */
export function findNearbyPickup(context, x, y, state, floorGeom = null, pickups = TUTORIAL_PICKUPS) {
    const candidates = pickupsForContext(context, state, pickups);
    let best = null;
    let bestD = Infinity;
    for (const pickup of candidates) {
        const pos = resolvePickupPosition(pickup, floorGeom);
        if (!pos) continue;
        const reach = Number.isFinite(pickup.pickupRadius) ? pickup.pickupRadius : DEFAULT_PICKUP_RADIUS;
        const dist = Math.hypot(x - pos.x, y - pos.y);
        if (dist <= reach && dist < bestD) {
            bestD = dist;
            best = { pickup, x: pos.x, y: pos.y, dist };
        }
    }
    return best;
}

/** Build the Contextual Interact Popup descriptor for a ground pickup. */
export function pickupPromptTarget(pickup) {
    if (!pickup) return null;
    return {
        kind: 'pickup',
        label: String(pickup.label || pickup.id).toUpperCase(),
        source: 'tutorial-pickup',
        id: pickup.id,
    };
}

/** Build the `collectedLoot` entry pushed when a pickup is consumed. */
export function pickupToCollectedLootEntry(pickup) {
    if (!pickup) return null;
    return {
        id: pickup.itemId,
        label: pickup.label,
        category: pickup.category,
        pickupId: pickup.id,
    };
}

export default {
    DEFAULT_PICKUP_RADIUS,
    TUTORIAL_PICKUPS,
    getPickupById,
    createPickupState,
    isPickupTaken,
    takePickup,
    markFirearmEquipped,
    hudLoadout,
    pickupsForContext,
    resolvePickupPosition,
    findNearbyPickup,
    pickupPromptTarget,
    pickupToCollectedLootEntry,
};
