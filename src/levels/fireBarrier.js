/**
 * src/levels/fireBarrier.js
 *
 * Pure state, prompt-gating, collision-breach, and smoke-plume helpers for
 * Level 01's 3-stage jet-fuel fire barrier at the south plane crash strip.
 *
 * NO Phaser and NO DOM imports so everything is unit-testable in Node.
 *
 * Flow:
 *   - 3 physical Fire Extinguishers live in L01 (H1 kitchen, H3 garage, H5 kitchen).
 *   - Standing near an un-cleared fire stage WHILE carrying an extinguisher
 *     exposes the contextual `EXTINGUISH · JET-FUEL FIRE` prompt.
 *   - Each use consumes 1 extinguisher and clears 1 stage (visible change +
 *     shrinking barrier collider + smoke plume hiss beat).
 *   - At 3/3 cleared, `exit-fire-barrier` is removed and `crash-fuselage` splits
 *     into flanking wreck pieces around `CRASH_SITE.exitCircle` so the road to
 *     Zone 2 opens and `LEAVE · MAIN ROAD` becomes available.
 */

import { CRASH_SITE, EXIT_GATES } from './suburbsCulDeSac.js';

export const EXTINGUISHER_ITEM_ID = 'fire_extinguisher';
export const FIRE_STAGE_REACH_PADDING = 78;
export const EXIT_GATE_REACH = CRASH_SITE.exitCircle.radius;

/**
 * Create a fresh, mutable-free run state copy of the 3-stage fire barrier.
 * Never mutates the frozen `CRASH_SITE` canon data.
 */
export function createFireBarrierState(stages = CRASH_SITE.fireBarrier.stages) {
    const src = Array.isArray(stages) ? stages : [];
    return {
        stages: src.map((s) => ({
            id: s.id,
            index: s.index,
            x: s.x,
            y: s.y,
            radius: s.radius,
            cleared: false,
        })),
    };
}

function resolveStageIndex(state, stageIndexOrId) {
    if (!state || !Array.isArray(state.stages)) return -1;
    if (typeof stageIndexOrId === 'number' && Number.isInteger(stageIndexOrId)) {
        if (stageIndexOrId < 0 || stageIndexOrId >= state.stages.length) return -1;
        return stageIndexOrId;
    }
    if (typeof stageIndexOrId === 'string' && stageIndexOrId) {
        return state.stages.findIndex((s) => s && s.id === stageIndexOrId);
    }
    return -1;
}

/**
 * Pure immutable update: mark one fire stage cleared by 0-based index or id.
 * Returns the exact same `state` reference when invalid or already cleared.
 */
export function extinguishStage(state, stageIndexOrId) {
    const targetIdx = resolveStageIndex(state, stageIndexOrId);
    if (targetIdx < 0) return state;
    if (state.stages[targetIdx].cleared) return state;
    return {
        stages: state.stages.map((s, idx) => (idx === targetIdx ? { ...s, cleared: true } : s)),
    };
}

/** Count un-cleared fire stages. */
export function remainingStages(state) {
    if (!state || !Array.isArray(state.stages)) return 0;
    let n = 0;
    for (const s of state.stages) {
        if (s && !s.cleared) n++;
    }
    return n;
}

/** Count cleared fire stages. */
export function clearedStageCount(state) {
    if (!state || !Array.isArray(state.stages)) return 0;
    let n = 0;
    for (const s of state.stages) {
        if (s && s.cleared) n++;
    }
    return n;
}

/** Un-cleared fire stage descriptors. */
export function getActiveFireStages(state) {
    if (!state || !Array.isArray(state.stages)) return [];
    return state.stages.filter((s) => s && !s.cleared);
}

/** Cleared fire stage descriptors. */
export function getClearedFireStages(state) {
    if (!state || !Array.isArray(state.stages)) return [];
    return state.stages.filter((s) => s && s.cleared);
}

/** True only when all barrier stages (at least 1) have been cleared. */
export function isBarrierCleared(state) {
    return Boolean(
        state
        && Array.isArray(state.stages)
        && state.stages.length > 0
        && state.stages.every((s) => !!(s && s.cleared))
    );
}

/** Count carried fire extinguishers inside `collectedLoot`. */
export function countCarriedExtinguishers(collectedLoot) {
    if (!Array.isArray(collectedLoot)) return 0;
    let n = 0;
    for (const item of collectedLoot) {
        if (item && item.id === EXTINGUISHER_ITEM_ID) n++;
    }
    return n;
}

/** True if the player carries at least one fire extinguisher. */
export function hasExtinguisher(collectedLoot) {
    return countCarriedExtinguishers(collectedLoot) > 0;
}

/**
 * Pure non-mutating removal of the first carried `fire_extinguisher`.
 */
export function consumeExtinguisher(collectedLoot) {
    if (!Array.isArray(collectedLoot)) {
        return { consumed: false, item: null, nextLoot: [] };
    }
    const idx = collectedLoot.findIndex((it) => it && it.id === EXTINGUISHER_ITEM_ID);
    if (idx < 0) {
        return { consumed: false, item: null, nextLoot: collectedLoot };
    }
    const item = collectedLoot[idx];
    const nextLoot = [
        ...collectedLoot.slice(0, idx),
        ...collectedLoot.slice(idx + 1),
    ];
    return { consumed: true, item, nextLoot };
}

/** Interaction reach around a fire stage center (px). */
export function stageInteractReach(stage) {
    const base = stage && Number.isFinite(stage.radius) ? stage.radius : 74;
    return base + FIRE_STAGE_REACH_PADDING;
}

/**
 * Nearest un-cleared fire stage within interaction reach of `(x, y)`.
 * Returns `{ stage, stageIndex, x, y, dist }` or `null`.
 */
export function findNearbyFireStage(state, x, y) {
    if (!state || !Array.isArray(state.stages)) return null;
    let best = null;
    let bestD = Infinity;
    for (let i = 0; i < state.stages.length; i++) {
        const stage = state.stages[i];
        if (!stage || stage.cleared) continue;
        const reach = stageInteractReach(stage);
        const dist = Math.hypot(x - stage.x, y - stage.y);
        if (dist <= reach && dist < bestD) {
            bestD = dist;
            best = { stage, stageIndex: i, x: stage.x, y: stage.y, dist };
        }
    }
    return best;
}

/**
 * Build the Contextual Interact Popup target for an un-cleared fire stage.
 * Returns `null` when the player is NOT carrying an extinguisher.
 */
export function fireStagePromptTarget(stageHit, carriedExtinguisherCount) {
    if (!stageHit || !stageHit.stage) return null;
    if (!Number.isFinite(carriedExtinguisherCount) || carriedExtinguisherCount <= 0) return null;
    return {
        kind: 'extinguish',
        label: 'JET-FUEL FIRE',
        source: 'fire-barrier',
        stageIndex: stageHit.stageIndex,
        stageId: stageHit.stage.id,
    };
}

/**
 * Detect the south exit gate ONLY once all 3 fire stages are cleared.
 */
export function findNearbyExitGate(state, x, y, reach = EXIT_GATE_REACH) {
    if (!isBarrierCleared(state)) return null;
    const cx = CRASH_SITE.exitCircle.x;
    const cy = CRASH_SITE.exitCircle.y;
    const dist = Math.hypot(x - cx, y - cy);
    if (dist <= reach) {
        return {
            gate: EXIT_GATES[0],
            x: cx,
            y: cy,
            dist,
        };
    }
    return null;
}

/**
 * Build the Contextual Interact Popup target for the open south exit gate.
 */
export function exitGatePromptTarget(exitHit) {
    if (!exitHit) return null;
    return {
        kind: 'exit',
        verb: 'LEAVE',
        label: 'MAIN ROAD',
        source: 'zone-exit',
        id: (exitHit.gate && exitHit.gate.id) || 'south-exit',
    };
}

/** Dynamic collision radius for `exit-fire-barrier` based on remaining stages. */
export function barrierRadiusForRemaining(remaining) {
    if (remaining >= 3) return 120;
    if (remaining === 2) return 96;
    if (remaining === 1) return 76;
    return 0;
}

const FUSELAGE_WEST_FLANK = Object.freeze({
    x: 990, y: 2200, width: 100, height: 112, w: 100, h: 112, id: 'crash-fuselage-west',
});
const FUSELAGE_EAST_FLANK = Object.freeze({
    x: 1310, y: 2200, width: 100, height: 112, w: 100, h: 112, id: 'crash-fuselage-east',
});

/**
 * Pure transform over `buildOverworldGeometry()` reflecting current fire
 * barrier progress without mutating `baseGeom`.
 *
 * - Before 3/3: keeps `crash-fuselage` intact and shrinks `exit-fire-barrier`
 *   radius (120 -> 96 -> 76) as stages are extinguished.
 * - At 3/3: removes `exit-fire-barrier` and splits `crash-fuselage` into two
 *   flanking wreck pieces outside `CRASH_SITE.exitCircle` (`x: 1090..1310` open).
 */
export function applyFireBarrierToOverworld(baseGeom, state) {
    const cleared = isBarrierCleared(state);
    const cx = CRASH_SITE.exitCircle.x;
    const cy = CRASH_SITE.exitCircle.y;

    if (cleared) {
        const rects = [];
        for (const r of baseGeom.rects || []) {
            if (r && r.id === 'crash-fuselage') {
                rects.push({ ...FUSELAGE_WEST_FLANK }, { ...FUSELAGE_EAST_FLANK });
            } else {
                rects.push(r);
            }
        }
        const circles = (baseGeom.circles || []).filter((c) => !c || c.id !== 'exit-fire-barrier');
        const sightRects = [];
        for (const s of baseGeom.sightRects || []) {
            if (!s) continue;
            if (s.id === 'exit-fire-barrier') continue;
            if (s.id === 'crash-fuselage') {
                sightRects.push({ ...FUSELAGE_WEST_FLANK }, { ...FUSELAGE_EAST_FLANK });
            } else {
                sightRects.push(s);
            }
        }
        return { width: baseGeom.width, height: baseGeom.height, rects, circles, sightRects };
    }

    const r = barrierRadiusForRemaining(remainingStages(state));
    const half = r * 0.85;
    const rects = Array.isArray(baseGeom.rects) ? [...baseGeom.rects] : [];
    const circles = (baseGeom.circles || []).map((c) => (
        c && c.id === 'exit-fire-barrier' ? { ...c, r } : c
    ));
    const sightRects = (baseGeom.sightRects || []).map((s) => (
        s && s.id === 'exit-fire-barrier'
            ? { ...s, x: cx - half, y: cy - half, width: half * 2, height: half * 2, w: half * 2, h: half * 2 }
            : s
    ));
    return { width: baseGeom.width, height: baseGeom.height, rects, circles, sightRects };
}

/** Create an expanding CO2 hiss / smoke plume descriptor. */
export function createSmokePlume({ x, y, now = 0, durationMs = 1500, maxRadius = 96 } = {}) {
    return {
        x,
        y,
        createdAt: now,
        durationMs,
        maxRadius,
    };
}

/** Prune expired smoke plumes in place and return the active array. */
export function stepSmokePlumes(plumes, now) {
    if (!Array.isArray(plumes)) return [];
    let write = 0;
    for (let i = 0; i < plumes.length; i++) {
        const p = plumes[i];
        if (p && now - p.createdAt < p.durationMs) {
            plumes[write++] = p;
        }
    }
    plumes.length = write;
    return plumes;
}

/** Compute eased progress `{ t, r, alpha }` for a smoke plume at `now`. */
export function smokePlumeProgress(plume, now) {
    const dur = plume && plume.durationMs > 0 ? plume.durationMs : 1500;
    const rawT = plume ? (now - plume.createdAt) / dur : 1;
    const t = Math.max(0, Math.min(1, rawT));
    const maxR = plume && Number.isFinite(plume.maxRadius) ? plume.maxRadius : 96;
    const eased = 1 - (1 - t) * (1 - t);
    return {
        t,
        r: 18 + (maxR - 18) * eased,
        alpha: Math.max(0, 1 - t),
    };
}

export default {
    EXTINGUISHER_ITEM_ID,
    FIRE_STAGE_REACH_PADDING,
    EXIT_GATE_REACH,
    createFireBarrierState,
    extinguishStage,
    remainingStages,
    clearedStageCount,
    getActiveFireStages,
    getClearedFireStages,
    isBarrierCleared,
    countCarriedExtinguishers,
    hasExtinguisher,
    consumeExtinguisher,
    stageInteractReach,
    findNearbyFireStage,
    fireStagePromptTarget,
    findNearbyExitGate,
    exitGatePromptTarget,
    barrierRadiusForRemaining,
    applyFireBarrierToOverworld,
    createSmokePlume,
    stepSmokePlumes,
    smokePlumeProgress,
};
