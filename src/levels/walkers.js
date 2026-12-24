/**
 * src/levels/walkers.js
 *
 * Pure, deterministic walker definitions, behaviour state machine, noise→alert
 * intake, sight-cone gating, camera culling, and proximity sound-flag helpers
 * for Level 01 (Suburbs Cul-de-Sac).
 *
 * NO Phaser and NO DOM imports so everything is unit-testable in Node.
 * No combat, damage, health, or melee swings in this slice (S16).
 */

import {
    DUSK_VISION,
    isPointInVision,
    acousticProfile,
    acousticLabelFor,
} from '../vision.js';
import { noisePulseRadius } from './noisePulses.js';
import { isOverworldWalkable, moveOnOverworld } from './suburbsGeometry.js';
import { AMBIENT_SPAWNS } from './suburbsCulDeSac.js';

/* ------------------------------------------------------------------------- *
 * States, definitions & tuning
 * ------------------------------------------------------------------------- */

export const WALKER_STATES = Object.freeze({
    IDLE: 'IDLE',
    PATROL: 'PATROL',
    ALERT: 'ALERT',
    INVESTIGATE: 'INVESTIGATE',
    CHASE: 'CHASE',
    LOST: 'LOST',
});

export const WALKER_DEFS = Object.freeze({
    walker_a: Object.freeze({
        id: 'walker_a',
        label: 'Walker',
        stance: 'upright',
        radius: 12,
        patrolSpeed: 38,
        investigateSpeed: 68,
        chaseSpeed: 108,
        sightRange: 250,
        sightHalfAngle: DUSK_VISION.CONE_HALF_ANGLE,
        hearingMultiplier: 1.0,
        color: 0x7f8f7a,
        accentColor: 0x5c3b3a,
        acousticType: 'walker',
    }),
    walker_b: Object.freeze({
        id: 'walker_b',
        label: 'Walker',
        stance: 'upright',
        radius: 11,
        patrolSpeed: 42,
        investigateSpeed: 74,
        chaseSpeed: 114,
        sightRange: 260,
        sightHalfAngle: DUSK_VISION.CONE_HALF_ANGLE,
        hearingMultiplier: 1.05,
        color: 0x869082,
        accentColor: 0x344a4c,
        acousticType: 'walker',
    }),
    walker_crawler: Object.freeze({
        id: 'walker_crawler',
        label: 'Crawler',
        stance: 'onAllFours',
        radius: 10,
        patrolSpeed: 24,
        investigateSpeed: 44,
        chaseSpeed: 68,
        sightRange: 175,
        sightHalfAngle: 0.58,
        hearingMultiplier: 0.72,
        color: 0x7f8f7a,
        accentColor: 0x3e4a59,
        acousticType: 'walker',
    }),
});

export const WALKER_TUNING = Object.freeze({
    alertDurationSec: 0.55,
    investigateTimeoutSec: 6.0,
    investigateArriveDist: 18,
    chaseLoseSightSec: 2.2,
    lostDurationSec: 2.0,
    patrolPauseSec: 2.2,
    patrolTimeoutSec: 5.0,
    turnRateRadPerSec: 5.0,
    chaseStopDist: 26,
    cullMarginPx: 140,
    maxSoundFlags: 12,
});

const GOLDEN_ANGLE = 2.39996;
const STEER_OFFSETS = Object.freeze([
    Math.PI / 4,
    -Math.PI / 4,
    Math.PI / 2,
    -Math.PI / 2,
]);

/* ------------------------------------------------------------------------- *
 * Small angle & key helpers
 * ------------------------------------------------------------------------- */

function normalizeAngle(a) {
    let r = a;
    while (r > Math.PI) r -= Math.PI * 2;
    while (r < -Math.PI) r += Math.PI * 2;
    return r;
}

function rotateToward(current, target, maxStep) {
    const diff = normalizeAngle(target - current);
    if (Math.abs(diff) <= maxStep) return normalizeAngle(target);
    return normalizeAngle(current + Math.sign(diff) * maxStep);
}

function pulseKeyOf(pulse) {
    return `${pulse.start}:${pulse.x}:${pulse.y}:${pulse.radius}`;
}

/* ------------------------------------------------------------------------- *
 * Definitions & creation
 * ------------------------------------------------------------------------- */

export function getWalkerDef(type) {
    if (type && Object.prototype.hasOwnProperty.call(WALKER_DEFS, type)) {
        return WALKER_DEFS[type];
    }
    return WALKER_DEFS.walker_a;
}

export function createWalker(spawn = {}, index = 0) {
    const def = getWalkerDef(spawn.type);
    const x = Number.isFinite(spawn.x) ? spawn.x : 0;
    const y = Number.isFinite(spawn.y) ? spawn.y : 0;
    return {
        id: spawn.id || `walker-${index}`,
        type: def.id,
        x,
        y,
        homeX: x,
        homeY: y,
        facing: Number.isFinite(spawn.facing) ? spawn.facing : 0,
        radius: Number.isFinite(spawn.radius) ? spawn.radius : def.radius,
        patrolRadius: Number.isFinite(spawn.patrolRadius) ? spawn.patrolRadius : 0,
        state: WALKER_STATES.IDLE,
        stateTimer: 0,
        targetX: null,
        targetY: null,
        patrolTarget: null,
        patrolStepIndex: index,
        lastHeardPulseKey: null,
        loseSightTimer: 0,
        staggerTimer: 0,
        moving: false,
        active: true,
        zone: spawn.zone || null,
    };
}

export function createWalkerState(spawns = AMBIENT_SPAWNS) {
    const list = Array.isArray(spawns) ? spawns : [];
    const walkers = list.map((s, idx) => createWalker(s, idx));
    return {
        walkers,
        stats: {
            total: walkers.length,
            active: walkers.length,
            culled: 0,
        },
    };
}

/* ------------------------------------------------------------------------- *
 * Camera culling
 * ------------------------------------------------------------------------- */

/**
 * True when a walker sits inside `viewBounds` expanded by `margin` pixels.
 * When `viewBounds` is omitted/null, returns true (all walkers active).
 */
export function isWalkerInCameraBounds(walker, viewBounds, margin = WALKER_TUNING.cullMarginPx) {
    if (!viewBounds) return true;
    if (!walker) return false;
    const minX = viewBounds.x - margin;
    const minY = viewBounds.y - margin;
    const maxX = viewBounds.x + viewBounds.width + margin;
    const maxY = viewBounds.y + viewBounds.height + margin;
    return walker.x >= minX && walker.x <= maxX && walker.y >= minY && walker.y <= maxY;
}

export function filterActiveWalkers(walkers, viewBounds, margin = WALKER_TUNING.cullMarginPx) {
    const active = [];
    const culled = [];
    if (!Array.isArray(walkers)) return { active, culled };
    for (const w of walkers) {
        if (isWalkerInCameraBounds(w, viewBounds, margin)) active.push(w);
        else culled.push(w);
    }
    return { active, culled };
}

/* ------------------------------------------------------------------------- *
 * Vision & noise intake
 * ------------------------------------------------------------------------- */

/** True when `walker` sees `(px, py)` inside its cone, range, and LOS. */
export function canWalkerSeePoint(walker, px, py, sightRects = []) {
    if (!walker) return false;
    const def = getWalkerDef(walker.type);
    return isPointInVision(
        px,
        py,
        walker.x,
        walker.y,
        walker.facing,
        def.sightHalfAngle,
        def.sightRange,
        sightRects
    );
}

/**
 * Check if any active noise pulse reaches `walker`'s hearing radius.
 * Returns the closest unheard `{ pulse, key, dist }` or null.
 */
export function findHeardNoisePulse(walker, noisePulses, nowMs) {
    if (!walker || !Array.isArray(noisePulses) || noisePulses.length === 0) return null;
    const def = getWalkerDef(walker.type);
    let best = null;
    let bestDist = Infinity;

    for (const pulse of noisePulses) {
        if (!pulse) continue;
        const key = pulseKeyOf(pulse);
        if (key === walker.lastHeardPulseKey) continue;

        let t;
        let r;
        if (Number.isFinite(nowMs)) {
            const sample = noisePulseRadius(pulse, nowMs);
            t = sample.t;
            r = sample.r;
        } else {
            t = 0.5;
            r = Number(pulse.radius) || 0;
        }
        if (t >= 1 || r <= 0) continue;

        const dist = Math.hypot(pulse.x - walker.x, pulse.y - walker.y);
        if (dist <= r * def.hearingMultiplier && dist < bestDist) {
            bestDist = dist;
            best = { pulse, key, dist };
        }
    }

    return best;
}

/* ------------------------------------------------------------------------- *
 * Steering & patrol helpers
 * ------------------------------------------------------------------------- */

function clampBounds(x, y, radius, bounds) {
    if (!bounds) return { x, y };
    const r = radius || 0;
    return {
        x: Math.max(r, Math.min(bounds.width - r, x)),
        y: Math.max(r, Math.min(bounds.height - r, y)),
    };
}

/**
 * Move `walker` toward `(tx, ty)` respecting overworld colliders with simple
 * angular steering when blocked straight ahead.
 */
export function moveWalkerToward(walker, tx, ty, speed, dt, geom = null, bounds = null) {
    const dxTo = tx - walker.x;
    const dyTo = ty - walker.y;
    const dist = Math.hypot(dxTo, dyTo);
    if (dist < 1e-4 || speed <= 0 || dt <= 0) {
        walker.moving = false;
        return 0;
    }

    const stepDist = Math.min(dist, speed * dt);
    const baseAngle = Math.atan2(dyTo, dxTo);
    const dx = Math.cos(baseAngle) * stepDist;
    const dy = Math.sin(baseAngle) * stepDist;

    let nx = walker.x + dx;
    let ny = walker.y + dy;
    let moveAngle = baseAngle;

    if (geom) {
        const direct = moveOnOverworld(geom, walker.x, walker.y, dx, dy, walker.radius);
        let moved = Math.hypot(direct.x - walker.x, direct.y - walker.y);
        nx = direct.x;
        ny = direct.y;

        if (moved < stepDist * 0.25) {
            for (const offset of STEER_OFFSETS) {
                const ang = baseAngle + offset;
                const cand = moveOnOverworld(
                    geom,
                    walker.x,
                    walker.y,
                    Math.cos(ang) * stepDist,
                    Math.sin(ang) * stepDist,
                    walker.radius
                );
                const candMoved = Math.hypot(cand.x - walker.x, cand.y - walker.y);
                if (candMoved >= stepDist * 0.25 && candMoved > moved) {
                    nx = cand.x;
                    ny = cand.y;
                    moved = candMoved;
                    moveAngle = ang;
                    break;
                }
            }
        } else {
            moveAngle = Math.atan2(ny - walker.y, nx - walker.x);
        }
    } else if (bounds) {
        const clamped = clampBounds(nx, ny, walker.radius, bounds);
        nx = clamped.x;
        ny = clamped.y;
    }

    const actualMoved = Math.hypot(nx - walker.x, ny - walker.y);
    walker.x = nx;
    walker.y = ny;
    walker.moving = actualMoved > 1e-3;
    if (walker.moving) {
        walker.facing = rotateToward(walker.facing, moveAngle, WALKER_TUNING.turnRateRadPerSec * dt);
    }
    return actualMoved;
}

function pickPatrolTarget(walker, geom) {
    if (!(walker.patrolRadius > 0)) return null;
    for (let attempt = 0; attempt < 6; attempt++) {
        const stepIdx = walker.patrolStepIndex + attempt;
        const angle = stepIdx * GOLDEN_ANGLE;
        const rad = walker.patrolRadius * (0.55 + 0.45 * ((stepIdx % 3) / 2));
        const tx = walker.homeX + Math.cos(angle) * rad;
        const ty = walker.homeY + Math.sin(angle) * rad;
        if (!geom || isOverworldWalkable(geom, tx, ty, walker.radius)) {
            walker.patrolStepIndex = stepIdx + 1;
            return { x: tx, y: ty };
        }
    }
    walker.patrolStepIndex += 1;
    return null;
}

/* ------------------------------------------------------------------------- *
 * Acoustic labels & proximity sound flags (reusing src/vision.js)
 * ------------------------------------------------------------------------- */

export function walkerAcousticLabel(walker) {
    if (!walker) return null;
    const def = getWalkerDef(walker.type);
    const visionState = (walker.state === WALKER_STATES.CHASE || walker.state === WALKER_STATES.ALERT)
        ? 'HUNT'
        : 'PATROL';
    return acousticLabelFor({
        type: def.acousticType,
        state: visionState,
        moving: !!walker.moving,
    });
}

/**
 * Collect proximity sound-flag descriptors for active walkers inside hearing
 * radius that are NOT currently inside the player's vision cone.
 */
export function collectSoundFlags(walkers, opts = {}) {
    if (!Array.isArray(walkers) || !opts.playerPos) return [];
    const {
        playerPos,
        aimAngle = 0,
        coneHalfAngle = DUSK_VISION.CONE_HALF_ANGLE,
        coneRange = DUSK_VISION.CONE_RANGE,
        sightRects = [],
        hasHeadset = false,
        maxFlags = WALKER_TUNING.maxSoundFlags,
    } = opts;

    const hearingRadius = hasHeadset
        ? DUSK_VISION.HEADSET_HEARING_RADIUS
        : DUSK_VISION.HEARING_RADIUS;

    const flags = [];
    for (const w of walkers) {
        if (!w || w.active === false) continue;
        const dist = Math.hypot(w.x - playerPos.x, w.y - playerPos.y);
        if (dist > hearingRadius || dist <= DUSK_VISION.CLOSE_VISIBLE_RADIUS) continue;

        const visible = isPointInVision(
            w.x,
            w.y,
            playerPos.x,
            playerPos.y,
            aimAngle,
            coneHalfAngle,
            coneRange,
            sightRects
        );
        if (visible) continue;

        const profile = acousticProfile(dist, hearingRadius);
        const label = hasHeadset ? walkerAcousticLabel(w) : null;
        flags.push({
            walkerId: w.id,
            walkerType: w.type,
            x: w.x,
            y: w.y,
            dist,
            intensity: profile.intensity,
            periodMs: profile.periodMs,
            color: profile.color,
            state: w.state,
            label,
        });
    }

    flags.sort((a, b) => a.dist - b.dist);
    return flags.slice(0, Math.max(0, maxFlags));
}

/* ------------------------------------------------------------------------- *
 * Behaviour state machine step
 * ------------------------------------------------------------------------- */

/**
 * Advance all in-camera walkers by `dt` seconds.
 *
 * Pure-ish: mutates `state.walkers` & `state.stats` deterministically (no
 * Math.random), and returns transition events for optional HUD/headset hooks.
 */
export function stepWalkers(state, dt, ctx = {}) {
    const events = [];
    if (!state || !Array.isArray(state.walkers)) return events;

    const stepDt = Math.max(0, Number(dt) || 0);
    const {
        playerPos = null,
        noisePulses = [],
        nowMs,
        geom = null,
        sightRects = [],
        bounds = null,
        viewBounds = null,
        cullMargin = WALKER_TUNING.cullMarginPx,
    } = ctx;

    let activeCount = 0;
    let culledCount = 0;

    for (let idx = 0; idx < state.walkers.length; idx++) {
        const w = state.walkers[idx];
        if (!w) continue;

        if (!isWalkerInCameraBounds(w, viewBounds, cullMargin)) {
            w.active = false;
            w.moving = false;
            culledCount++;
            continue;
        }
        w.active = true;
        activeCount++;

        if (w.staggerTimer > 0) {
            w.staggerTimer = Math.max(0, w.staggerTimer - stepDt);
            w.moving = false;
            continue;
        }

        const def = getWalkerDef(w.type);
        const seesPlayer = !!(playerPos && canWalkerSeePoint(w, playerPos.x, playerPos.y, sightRects));

        if (seesPlayer) {
            const prevState = w.state;
            w.targetX = playerPos.x;
            w.targetY = playerPos.y;
            w.loseSightTimer = 0;
            w.facing = rotateToward(
                w.facing,
                Math.atan2(playerPos.y - w.y, playerPos.x - w.x),
                WALKER_TUNING.turnRateRadPerSec * stepDt
            );
            if (w.state !== WALKER_STATES.CHASE) {
                w.state = WALKER_STATES.CHASE;
                w.stateTimer = 0;
                events.push({
                    kind: 'chase',
                    walkerId: w.id,
                    walkerType: w.type,
                    x: w.x,
                    y: w.y,
                    prevState,
                    state: w.state,
                    label: walkerAcousticLabel(w),
                });
            }
        } else if (w.state !== WALKER_STATES.CHASE) {
            const heard = findHeardNoisePulse(w, noisePulses, nowMs);
            if (heard) {
                const prevState = w.state;
                w.lastHeardPulseKey = heard.key;
                w.targetX = heard.pulse.x;
                w.targetY = heard.pulse.y;
                w.patrolTarget = null;
                w.state = WALKER_STATES.ALERT;
                w.stateTimer = 0;
                w.moving = false;
                events.push({
                    kind: 'alert',
                    walkerId: w.id,
                    walkerType: w.type,
                    x: w.x,
                    y: w.y,
                    prevState,
                    state: w.state,
                    label: walkerAcousticLabel(w),
                });
            }
        }

        w.stateTimer += stepDt;

        switch (w.state) {
            case WALKER_STATES.IDLE: {
                w.moving = false;
                const pauseSec = WALKER_TUNING.patrolPauseSec + (idx % 3) * 0.5;
                if (w.patrolRadius > 0 && w.stateTimer >= pauseSec) {
                    const target = pickPatrolTarget(w, geom);
                    w.stateTimer = 0;
                    if (target) {
                        w.patrolTarget = target;
                        w.state = WALKER_STATES.PATROL;
                    }
                }
                break;
            }
            case WALKER_STATES.PATROL: {
                if (!w.patrolTarget) {
                    w.moving = false;
                    w.state = WALKER_STATES.IDLE;
                    w.stateTimer = 0;
                    break;
                }
                const dist = Math.hypot(w.patrolTarget.x - w.x, w.patrolTarget.y - w.y);
                if (dist <= 10 || w.stateTimer >= WALKER_TUNING.patrolTimeoutSec) {
                    w.patrolTarget = null;
                    w.moving = false;
                    w.state = WALKER_STATES.IDLE;
                    w.stateTimer = 0;
                } else {
                    moveWalkerToward(w, w.patrolTarget.x, w.patrolTarget.y, def.patrolSpeed, stepDt, geom, bounds);
                }
                break;
            }
            case WALKER_STATES.ALERT: {
                w.moving = false;
                if (Number.isFinite(w.targetX) && Number.isFinite(w.targetY)) {
                    w.facing = rotateToward(
                        w.facing,
                        Math.atan2(w.targetY - w.y, w.targetX - w.x),
                        WALKER_TUNING.turnRateRadPerSec * stepDt
                    );
                }
                if (w.stateTimer >= WALKER_TUNING.alertDurationSec) {
                    const prevState = w.state;
                    w.state = WALKER_STATES.INVESTIGATE;
                    w.stateTimer = 0;
                    events.push({
                        kind: 'investigate',
                        walkerId: w.id,
                        walkerType: w.type,
                        x: w.x,
                        y: w.y,
                        prevState,
                        state: w.state,
                        label: walkerAcousticLabel(w),
                    });
                }
                break;
            }
            case WALKER_STATES.INVESTIGATE: {
                if (!Number.isFinite(w.targetX) || !Number.isFinite(w.targetY)) {
                    const prevState = w.state;
                    w.moving = false;
                    w.state = WALKER_STATES.LOST;
                    w.stateTimer = 0;
                    events.push({
                        kind: 'lost',
                        walkerId: w.id,
                        walkerType: w.type,
                        x: w.x,
                        y: w.y,
                        prevState,
                        state: w.state,
                        label: walkerAcousticLabel(w),
                    });
                    break;
                }
                const dist = Math.hypot(w.targetX - w.x, w.targetY - w.y);
                if (dist <= WALKER_TUNING.investigateArriveDist || w.stateTimer >= WALKER_TUNING.investigateTimeoutSec) {
                    const prevState = w.state;
                    w.moving = false;
                    w.state = WALKER_STATES.LOST;
                    w.stateTimer = 0;
                    events.push({
                        kind: 'lost',
                        walkerId: w.id,
                        walkerType: w.type,
                        x: w.x,
                        y: w.y,
                        prevState,
                        state: w.state,
                        label: walkerAcousticLabel(w),
                    });
                } else {
                    moveWalkerToward(w, w.targetX, w.targetY, def.investigateSpeed, stepDt, geom, bounds);
                }
                break;
            }
            case WALKER_STATES.CHASE: {
                if (seesPlayer && playerPos) {
                    const dist = Math.hypot(playerPos.x - w.x, playerPos.y - w.y);
                    if (dist > WALKER_TUNING.chaseStopDist) {
                        const stopDist = Math.max(0, dist - WALKER_TUNING.chaseStopDist);
                        const ratio = stopDist / dist;
                        const tx = w.x + (playerPos.x - w.x) * ratio;
                        const ty = w.y + (playerPos.y - w.y) * ratio;
                        moveWalkerToward(w, tx, ty, def.chaseSpeed, stepDt, geom, bounds);
                    } else {
                        w.moving = false;
                    }
                } else {
                    w.loseSightTimer += stepDt;
                    const hasTarget = Number.isFinite(w.targetX) && Number.isFinite(w.targetY);
                    const dist = hasTarget ? Math.hypot(w.targetX - w.x, w.targetY - w.y) : 0;
                    if (!hasTarget || dist <= WALKER_TUNING.investigateArriveDist || w.loseSightTimer >= WALKER_TUNING.chaseLoseSightSec) {
                        const prevState = w.state;
                        w.moving = false;
                        w.loseSightTimer = 0;
                        w.state = WALKER_STATES.LOST;
                        w.stateTimer = 0;
                        events.push({
                            kind: 'lost',
                            walkerId: w.id,
                            walkerType: w.type,
                            x: w.x,
                            y: w.y,
                            prevState,
                            state: w.state,
                            label: walkerAcousticLabel(w),
                        });
                    } else {
                        moveWalkerToward(w, w.targetX, w.targetY, def.chaseSpeed, stepDt, geom, bounds);
                    }
                }
                break;
            }
            case WALKER_STATES.LOST: {
                w.moving = false;
                w.facing = normalizeAngle(w.facing + Math.sin(w.stateTimer * 2.6) * 0.8 * stepDt);
                if (w.stateTimer >= WALKER_TUNING.lostDurationSec) {
                    w.targetX = null;
                    w.targetY = null;
                    w.state = WALKER_STATES.IDLE;
                    w.stateTimer = 0;
                }
                break;
            }
            default: {
                w.moving = false;
                w.state = WALKER_STATES.IDLE;
                w.stateTimer = 0;
                break;
            }
        }
    }

    state.stats = {
        total: state.walkers.length,
        active: activeCount,
        culled: culledCount,
    };

    return events;
}

export default {
    WALKER_STATES,
    WALKER_DEFS,
    WALKER_TUNING,
    getWalkerDef,
    createWalker,
    createWalkerState,
    isWalkerInCameraBounds,
    filterActiveWalkers,
    canWalkerSeePoint,
    findHeardNoisePulse,
    moveWalkerToward,
    walkerAcousticLabel,
    collectSoundFlags,
    stepWalkers,
};
