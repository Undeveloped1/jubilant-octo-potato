/**
 * src/levels/firearm.js
 *
 * Pure, deterministic RE2 firearm breadcrumb helpers for Level 01 (Suburbs
 * Cul-de-Sac): dead officer body loot object at the east crash strip,
 * 3-round pistol state/tuning, hitscan raycast + LOS walker hits, timed
 * reload, dry-click gating, tracer progress, and ammo HUD model.
 *
 * NO Phaser and NO DOM imports so everything is unit-testable in Node.
 */

import { LOOT_ITEMS } from './roomArchetypes.js';
import { WALKER_STATES } from './walkers.js';
import { COMBAT_TUNING, ensureWalkerHp } from './combat.js';
import { castVisionRay } from '../vision.js';

/* ------------------------------------------------------------------------- *
 * Tuning (single source of truth)
 * ------------------------------------------------------------------------- */

export const FIREARM_TUNING = Object.freeze({
    pistol: Object.freeze({
        magSize: 3,
        startingLoaded: 3,
        deadCopSpareRounds: 3,
        damage: 3,
        cooldownMs: 360,
        reloadMs: 1350,
        dryClickCooldownMs: 350,
        rangePx: 380,
        hitRadiusPaddingPx: 4,
        shotNoiseRadius: 480,
        shotNoiseLoud: true,
        tracerDurationMs: 130,
    }),
    deadCop: Object.freeze({
        id: 'dead-cop-crash-east',
        key: 'dead_officer',
        label: 'Dead Officer',
        roomLabel: 'Crash Strip',
        verb: 'LOOT',
        x: 1620,
        y: 2210,
        reachPx: 58,
        facing: -2.4,
    }),
});

/* ------------------------------------------------------------------------- *
 * Small helpers
 * ------------------------------------------------------------------------- */

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
}

/* ------------------------------------------------------------------------- *
 * Dead cop body (loot-drawer-compatible overworld corpse)
 * ------------------------------------------------------------------------- */

export function createDeadCopBody(overrides = {}) {
    const cfg = FIREARM_TUNING.deadCop;
    const pistolMeta = LOOT_ITEMS.pistol;
    const ammoMeta = LOOT_ITEMS.ammo_9mm;
    const spareQty = FIREARM_TUNING.pistol.deadCopSpareRounds;

    const items = [
        {
            id: 'pistol',
            label: pistolMeta.label,
            size: pistolMeta.size.slice(0, 2),
            category: pistolMeta.category,
            value: pistolMeta.value,
            qty: 1,
        },
        {
            id: 'ammo_9mm',
            label: ammoMeta.label,
            size: ammoMeta.size.slice(0, 2),
            category: ammoMeta.category,
            value: ammoMeta.value,
            qty: spareQty,
        },
    ];
    const totalValue = items.reduce((s, it) => s + (it.value || 0) * (it.qty || 1), 0);

    return {
        id: cfg.id,
        key: cfg.key,
        label: cfg.label,
        roomLabel: cfg.roomLabel,
        verb: cfg.verb,
        kind: 'body',
        x: cfg.x,
        y: cfg.y,
        reachPx: cfg.reachPx,
        facing: cfg.facing,
        locked: false,
        state: 'unsearched',
        opened: false,
        solid: false,
        loot: {
            items,
            totalValue,
        },
        ...overrides,
    };
}

export function isDeadCopLooted(body) {
    return !!(
        !body
        || body.state === 'empty'
        || !body.loot
        || !Array.isArray(body.loot.items)
        || body.loot.items.length === 0
    );
}

export function findNearbyDeadCop(body, x, y, reach = body?.reachPx ?? FIREARM_TUNING.deadCop.reachPx) {
    if (!body || isDeadCopLooted(body)) return null;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const dist = Math.hypot(x - body.x, y - body.y);
    if (dist <= reach) return { body, dist };
    return null;
}

export function deadCopPromptTarget(body) {
    if (!body || isDeadCopLooted(body)) return null;
    return {
        kind: 'body',
        verb: 'LOOT',
        label: String(body.label || FIREARM_TUNING.deadCop.label).toUpperCase(),
        source: 'corpse',
        id: body.id,
    };
}

/* ------------------------------------------------------------------------- *
 * Firearm state, magazine & reserve math
 * ------------------------------------------------------------------------- */

export function createFirearmState(opts = {}) {
    const cfg = FIREARM_TUNING.pistol;
    const magSize = Number.isFinite(opts.magSize) && opts.magSize > 0
        ? Math.floor(opts.magSize)
        : cfg.magSize;
    const loaded = Number.isFinite(opts.loaded)
        ? clamp(Math.floor(opts.loaded), 0, magSize)
        : 0;
    const reserve = Number.isFinite(opts.reserve)
        ? Math.max(0, Math.floor(opts.reserve))
        : 0;
    const reloadDurationMs = Number.isFinite(opts.reloadDurationMs) && opts.reloadDurationMs > 0
        ? opts.reloadDurationMs
        : cfg.reloadMs;

    return {
        equipped: !!opts.equipped,
        magSize,
        loaded,
        reserve,
        reloading: false,
        reloadElapsedMs: 0,
        reloadDurationMs,
        lastShotMs: -Infinity,
        lastDryClickMs: -Infinity,
        activeTracer: null,
        shotsFired: 0,
    };
}

export function equipPistol(state, loaded = FIREARM_TUNING.pistol.startingLoaded) {
    if (!state) return { equippedNow: false, loadedAdded: 0, reserveAdded: 0 };
    const rounds = Math.max(0, Math.floor(Number(loaded) || 0));
    if (!state.equipped) {
        state.equipped = true;
        state.loaded = clamp(rounds, 0, state.magSize);
        return { equippedNow: true, loadedAdded: state.loaded, reserveAdded: 0 };
    }
    state.reserve += rounds;
    return { equippedNow: false, loadedAdded: 0, reserveAdded: rounds };
}

export function addReserveAmmo(state, count = 1) {
    if (!state) return 0;
    const n = Math.max(0, Math.floor(Number(count) || 0));
    state.reserve += n;
    return state.reserve;
}

/* ------------------------------------------------------------------------- *
 * Reload state machine
 * ------------------------------------------------------------------------- */

export function canReload(state) {
    return !!(
        state
        && state.equipped
        && !state.reloading
        && state.loaded < state.magSize
        && state.reserve > 0
    );
}

export function startReload(state) {
    if (!state || !state.equipped) {
        return { started: false, reason: 'unarmed', durationMs: 0 };
    }
    if (state.reloading) {
        return { started: false, reason: 'already_reloading', durationMs: state.reloadDurationMs };
    }
    if (state.loaded >= state.magSize) {
        return { started: false, reason: 'mag_full', durationMs: 0 };
    }
    if (state.reserve <= 0) {
        return { started: false, reason: 'no_reserve', durationMs: 0 };
    }
    state.reloading = true;
    state.reloadElapsedMs = 0;
    return { started: true, reason: 'reloading', durationMs: state.reloadDurationMs };
}

/**
 * Advance an active reload by `dt` seconds.
 */
export function stepReload(state, dt) {
    if (!state || !state.reloading) {
        return {
            reloading: false,
            completed: false,
            loadedAdded: 0,
            loaded: state ? state.loaded : 0,
            reserve: state ? state.reserve : 0,
            progress: 0,
        };
    }

    const dtMs = Math.max(0, Number(dt) || 0) * 1000;
    state.reloadElapsedMs += dtMs;

    if (state.reloadElapsedMs >= state.reloadDurationMs) {
        const needed = Math.max(0, state.magSize - state.loaded);
        const transfer = Math.min(needed, state.reserve);
        state.loaded += transfer;
        state.reserve -= transfer;
        state.reloading = false;
        state.reloadElapsedMs = 0;
        return {
            reloading: false,
            completed: true,
            loadedAdded: transfer,
            loaded: state.loaded,
            reserve: state.reserve,
            progress: 1,
        };
    }

    const progress = state.reloadDurationMs > 0
        ? clamp(state.reloadElapsedMs / state.reloadDurationMs, 0, 1)
        : 1;
    return {
        reloading: true,
        completed: false,
        loadedAdded: 0,
        loaded: state.loaded,
        reserve: state.reserve,
        progress,
    };
}

/* ------------------------------------------------------------------------- *
 * Ray-circle intersection & shot execution
 * ------------------------------------------------------------------------- */

/**
 * Distance along unit ray `(ox, oy) + t*(dx, dy)` to circle `(cx, cy, r)`
 * within `[0, maxDist]`, or `Infinity`.
 */
export function rayCircleDistance(ox, oy, dx, dy, cx, cy, r, maxDist = Infinity) {
    if (!Number.isFinite(r) || r <= 0) return Infinity;
    const fx = ox - cx;
    const fy = oy - cy;
    const a = dx * dx + dy * dy;
    if (a < 1e-12) return Infinity;
    const b = 2 * (fx * dx + fy * dy);
    const c = fx * fx + fy * fy - r * r;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return Infinity;
    const sqrtD = Math.sqrt(disc);
    const t1 = (-b - sqrtD) / (2 * a);
    const t2 = (-b + sqrtD) / (2 * a);
    if (t1 >= 0 && t1 <= maxDist) return t1;
    if (t2 >= 0 && t2 <= maxDist && c <= 0) return 0;
    return Infinity;
}

export function canFireShot(state, loadout, nowMs = 0) {
    if (!state || !state.equipped) return false;
    if (loadout && !loadout.hasFirearm) return false;
    if (state.reloading) return false;
    if (state.loaded <= 0) return false;
    return (nowMs - state.lastShotMs) >= FIREARM_TUNING.pistol.cooldownMs;
}

export function fireShot(state, ctx = {}) {
    const {
        playerPos = null,
        aimAngle = 0,
        loadout = null,
        walkerState = null,
        combatState = null,
        sightRects = [],
        nowMs = 0,
        emitNoise = null,
        isPlayerDead = false,
    } = ctx;

    const noShot = (reason, extra = {}) => ({
        fired: false,
        dryClick: false,
        reason,
        loaded: state ? state.loaded : 0,
        reserve: state ? state.reserve : 0,
        hit: null,
        killed: false,
        tracer: null,
        noiseEmitted: false,
        noisePulseSpec: null,
        ...extra,
    });

    if (!state || !playerPos) return noShot('invalid');
    if (isPlayerDead || (combatState && (combatState.dead || combatState.hp <= 0))) return noShot('dead');
    if (!state.equipped || (loadout && !loadout.hasFirearm)) return noShot('unarmed');
    if (state.reloading) return noShot('reloading');

    const cfg = FIREARM_TUNING.pistol;

    if (state.loaded <= 0) {
        if ((nowMs - state.lastDryClickMs) < cfg.dryClickCooldownMs) {
            return noShot('dry_cooldown');
        }
        state.lastDryClickMs = nowMs;
        return noShot('empty', {
            dryClick: true,
            needsReload: state.reserve > 0,
        });
    }

    if ((nowMs - state.lastShotMs) < cfg.cooldownMs) {
        return noShot('cooldown');
    }

    state.loaded -= 1;
    state.lastShotMs = nowMs;
    state.shotsFired += 1;

    const dx = Math.cos(aimAngle);
    const dy = Math.sin(aimAngle);
    const wallHit = castVisionRay(playerPos.x, playerPos.y, aimAngle, cfg.rangePx, sightRects || []);
    const maxDist = wallHit.dist;

    let bestWalker = null;
    let bestDist = maxDist;
    if (walkerState && Array.isArray(walkerState.walkers)) {
        for (const w of walkerState.walkers) {
            if (!w || w.active === false || w.dead) continue;
            const hitR = (Number.isFinite(w.radius) ? w.radius : 11) + cfg.hitRadiusPaddingPx;
            const d = rayCircleDistance(playerPos.x, playerPos.y, dx, dy, w.x, w.y, hitR, bestDist);
            if (d < bestDist) {
                bestDist = d;
                bestWalker = w;
            }
        }
    }

    let hitRecord = null;
    let endX = wallHit.x;
    let endY = wallHit.y;

    if (bestWalker) {
        endX = playerPos.x + dx * bestDist;
        endY = playerPos.y + dy * bestDist;
        ensureWalkerHp(bestWalker);
        bestWalker.hp = Math.max(0, bestWalker.hp - cfg.damage);
        bestWalker.hitFlashUntilMs = nowMs + COMBAT_TUNING.melee.hitFlashMs;

        if (bestWalker.hp <= 0) {
            bestWalker.dead = true;
            if (combatState) combatState.kills += 1;
            hitRecord = {
                walkerId: bestWalker.id,
                walkerType: bestWalker.type,
                x: bestWalker.x,
                y: bestWalker.y,
                radius: bestWalker.radius,
                killed: true,
                hpRemaining: 0,
                dist: bestDist,
            };

            const survivors = walkerState.walkers.filter((w) => w && !w.dead);
            walkerState.walkers.length = 0;
            let activeCount = 0;
            let culledCount = 0;
            for (const s of survivors) {
                walkerState.walkers.push(s);
                if (s.active === false) culledCount += 1;
                else activeCount += 1;
            }
            walkerState.stats = {
                total: walkerState.walkers.length,
                active: activeCount,
                culled: culledCount,
            };
        } else {
            bestWalker.staggerTimer = COMBAT_TUNING.melee.staggerMs / 1000;
            bestWalker.staggerUntilMs = nowMs + COMBAT_TUNING.melee.staggerMs;
            bestWalker.state = WALKER_STATES.CHASE;
            bestWalker.targetX = playerPos.x;
            bestWalker.targetY = playerPos.y;
            bestWalker.loseSightTimer = 0;
            bestWalker.moving = false;
            hitRecord = {
                walkerId: bestWalker.id,
                walkerType: bestWalker.type,
                x: bestWalker.x,
                y: bestWalker.y,
                radius: bestWalker.radius,
                killed: false,
                hpRemaining: bestWalker.hp,
                dist: bestDist,
            };
        }
    }

    const tracer = {
        x1: playerPos.x,
        y1: playerPos.y,
        x2: endX,
        y2: endY,
        startMs: nowMs,
        durationMs: cfg.tracerDurationMs,
        hit: !!hitRecord,
    };
    state.activeTracer = tracer;

    const noisePulseSpec = {
        x: playerPos.x,
        y: playerPos.y,
        radius: cfg.shotNoiseRadius,
        loud: cfg.shotNoiseLoud,
    };
    if (typeof emitNoise === 'function') {
        emitNoise(noisePulseSpec.x, noisePulseSpec.y, noisePulseSpec.radius, noisePulseSpec.loud);
    }

    return {
        fired: true,
        dryClick: false,
        reason: 'fired',
        loaded: state.loaded,
        reserve: state.reserve,
        hit: hitRecord,
        killed: !!(hitRecord && hitRecord.killed),
        tracer,
        noiseEmitted: true,
        noisePulseSpec,
    };
}

export function activeTracerProgress(tracer, nowMs) {
    if (!tracer || !Number.isFinite(nowMs)) return null;
    if (nowMs < tracer.startMs || nowMs >= tracer.startMs + tracer.durationMs) return null;
    const t = (nowMs - tracer.startMs) / tracer.durationMs;
    return { t, alpha: Math.max(0, 1 - t) };
}

/* ------------------------------------------------------------------------- *
 * Progressive Ammo HUD model
 * ------------------------------------------------------------------------- */

export function buildAmmoHudModel(state, loadout = null) {
    const visible = !!(loadout ? loadout.hasFirearm : (state && state.equipped));
    const magSize = state && Number.isFinite(state.magSize) ? state.magSize : FIREARM_TUNING.pistol.magSize;
    const loaded = state && Number.isFinite(state.loaded) ? Math.max(0, state.loaded) : 0;
    const reserve = state && Number.isFinite(state.reserve) ? Math.max(0, state.reserve) : 0;
    const reloading = !!(state && state.reloading);
    const empty = loaded === 0;
    return {
        visible,
        loaded,
        magSize,
        reserve,
        reloading,
        empty,
        text: reloading ? 'RELOADING…' : `${loaded} / ${reserve}`,
    };
}

export default {
    FIREARM_TUNING,
    createDeadCopBody,
    isDeadCopLooted,
    findNearbyDeadCop,
    deadCopPromptTarget,
    createFirearmState,
    equipPistol,
    addReserveAmmo,
    canReload,
    startReload,
    stepReload,
    rayCircleDistance,
    canFireShot,
    fireShot,
    activeTracerProgress,
    buildAmmoHudModel,
};
