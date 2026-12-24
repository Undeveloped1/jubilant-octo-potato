/**
 * src/levels/combat.js
 *
 * Pure, deterministic melee combat, walker HP/stagger/death, and player
 * health/damage/i-frame helpers for Level 01 (Suburbs Cul-de-Sac).
 *
 * NO Phaser and NO DOM imports so everything is unit-testable in Node.
 */

import { WALKER_STATES, moveWalkerToward } from './walkers.js';

/* ------------------------------------------------------------------------- *
 * Tuning (single source of truth)
 * ------------------------------------------------------------------------- */

export const COMBAT_TUNING = Object.freeze({
    melee: Object.freeze({
        reachPx: 46,
        halfArcRad: 1.05,
        cooldownMs: 520,
        slashDurationMs: 180,
        damage: 1,
        knockbackPx: 28,
        staggerMs: 420,
        hitFlashMs: 180,
        multiHit: true,
        hitNoiseRadius: 210,
        hitNoiseLoud: true,
    }),
    walkerHp: Object.freeze({
        walker_a: 2,
        walker_b: 3,
        walker_crawler: 1,
    }),
    walkerAttack: Object.freeze({
        walker_a: Object.freeze({
            damage: 1,
            cooldownMs: 1150,
            reachPx: 34,
        }),
        walker_b: Object.freeze({
            damage: 2,
            cooldownMs: 950,
            reachPx: 34,
        }),
        walker_crawler: Object.freeze({
            damage: 1,
            cooldownMs: 1400,
            reachPx: 32,
        }),
    }),
    player: Object.freeze({
        maxHp: 5,
        invulnMs: 650,
        damageFlashMs: 260,
    }),
});

/* ------------------------------------------------------------------------- *
 * Small angle helpers
 * ------------------------------------------------------------------------- */

function normalizeAngle(a) {
    let r = a;
    while (r > Math.PI) r -= Math.PI * 2;
    while (r < -Math.PI) r += Math.PI * 2;
    return r;
}

/* ------------------------------------------------------------------------- *
 * Combat state & player HP predicates
 * ------------------------------------------------------------------------- */

export function createCombatState(opts = {}) {
    const maxHp = Number.isFinite(opts.maxHp) && opts.maxHp > 0
        ? Math.floor(opts.maxHp)
        : COMBAT_TUNING.player.maxHp;
    return {
        hp: maxHp,
        maxHp,
        hasTakenDamage: false,
        dead: false,
        invulnUntilMs: -Infinity,
        damageFlashUntilMs: -Infinity,
        lastSwingMs: -Infinity,
        activeSlash: null,
        walkerAttackCooldowns: Object.create(null),
        kills: 0,
    };
}

export function isDead(state) {
    return !!(state && (state.dead || state.hp <= 0));
}

export function shouldShowHealthHud(state) {
    return !!(state && (state.hasTakenDamage || state.hp < state.maxHp));
}

export function buildHealthHudModel(state) {
    const maxHp = state && Number.isFinite(state.maxHp) ? state.maxHp : COMBAT_TUNING.player.maxHp;
    const hp = state && Number.isFinite(state.hp) ? Math.max(0, state.hp) : maxHp;
    return {
        visible: shouldShowHealthHud(state),
        hp,
        maxHp,
    };
}

export function isDamageFlashActive(state, nowMs) {
    return !!(state && Number.isFinite(nowMs) && nowMs < state.damageFlashUntilMs);
}

/* ------------------------------------------------------------------------- *
 * Walker combat config & HP helpers
 * ------------------------------------------------------------------------- */

export function getWalkerMaxHp(type) {
    if (type && Object.prototype.hasOwnProperty.call(COMBAT_TUNING.walkerHp, type)) {
        return COMBAT_TUNING.walkerHp[type];
    }
    return COMBAT_TUNING.walkerHp.walker_a;
}

export function getWalkerAttackConfig(type) {
    if (type && Object.prototype.hasOwnProperty.call(COMBAT_TUNING.walkerAttack, type)) {
        return COMBAT_TUNING.walkerAttack[type];
    }
    return COMBAT_TUNING.walkerAttack.walker_a;
}

export function ensureWalkerHp(walker) {
    if (!walker) return 0;
    if (!Number.isFinite(walker.hp)) {
        walker.maxHp = getWalkerMaxHp(walker.type);
        walker.hp = walker.maxHp;
    }
    return walker.hp;
}

/* ------------------------------------------------------------------------- *
 * Melee arc geometry & swing gating
 * ------------------------------------------------------------------------- */

export function isPointInMeleeArc(
    px,
    py,
    aimAngle,
    tx,
    ty,
    reachPx = COMBAT_TUNING.melee.reachPx,
    halfArcRad = COMBAT_TUNING.melee.halfArcRad
) {
    const dx = tx - px;
    const dy = ty - py;
    const dist = Math.hypot(dx, dy);
    if (dist > reachPx) return false;
    if (dist < 1e-4) return true;
    const diff = normalizeAngle(Math.atan2(dy, dx) - aimAngle);
    return Math.abs(diff) <= halfArcRad;
}

export function canSwingMelee(state, loadout, nowMs = 0, opts = {}) {
    if (!state || isDead(state)) return false;
    if (!loadout || !loadout.hasMelee || (loadout.hasFirearm && !opts.allowWithFirearm)) return false;
    return (nowMs - state.lastSwingMs) >= COMBAT_TUNING.melee.cooldownMs;
}

export function activeSlashProgress(slash, nowMs) {
    if (!slash || !Number.isFinite(nowMs)) return null;
    if (nowMs < slash.startMs || nowMs >= slash.startMs + slash.durationMs) return null;
    const t = (nowMs - slash.startMs) / slash.durationMs;
    return { t, alpha: Math.max(0, 1 - t) };
}

/* ------------------------------------------------------------------------- *
 * Melee swing execution
 * ------------------------------------------------------------------------- */

export function performMeleeSwing(combatState, ctx = {}) {
    const empty = {
        swung: false,
        slash: null,
        hits: [],
        kills: [],
        noiseEmitted: false,
        noisePulseSpec: null,
    };

    const {
        playerPos = null,
        aimAngle = 0,
        loadout = null,
        walkerState = null,
        nowMs = 0,
        geom = null,
        bounds = null,
        emitNoise = null,
        multiHit = COMBAT_TUNING.melee.multiHit,
        allowWithFirearm = false,
    } = ctx;

    if (!playerPos || !canSwingMelee(combatState, loadout, nowMs, { allowWithFirearm })) return empty;

    const melee = COMBAT_TUNING.melee;
    combatState.lastSwingMs = nowMs;

    const slash = {
        x: playerPos.x,
        y: playerPos.y,
        angle: aimAngle,
        reachPx: melee.reachPx,
        halfArcRad: melee.halfArcRad,
        startMs: nowMs,
        durationMs: melee.slashDurationMs,
        hitCount: 0,
    };
    combatState.activeSlash = slash;

    const candidates = [];
    if (walkerState && Array.isArray(walkerState.walkers)) {
        for (const w of walkerState.walkers) {
            if (!w || w.active === false || w.dead) continue;
            if (isPointInMeleeArc(playerPos.x, playerPos.y, aimAngle, w.x, w.y, melee.reachPx, melee.halfArcRad)) {
                candidates.push({
                    walker: w,
                    dist: Math.hypot(w.x - playerPos.x, w.y - playerPos.y),
                });
            }
        }
        candidates.sort((a, b) => a.dist - b.dist);
    }

    const targets = multiHit ? candidates : candidates.slice(0, 1);
    const hits = [];
    const kills = [];

    for (const { walker: w } of targets) {
        ensureWalkerHp(w);
        w.hp = Math.max(0, w.hp - melee.damage);
        w.hitFlashUntilMs = nowMs + melee.hitFlashMs;

        if (w.hp <= 0) {
            w.dead = true;
            combatState.kills += 1;
            const record = {
                walkerId: w.id,
                walkerType: w.type,
                x: w.x,
                y: w.y,
                radius: w.radius,
                killed: true,
                hpRemaining: 0,
            };
            hits.push(record);
            kills.push(record);
        } else {
            const dx = w.x - playerPos.x;
            const dy = w.y - playerPos.y;
            const dist = Math.hypot(dx, dy);
            const ux = dist > 1e-4 ? dx / dist : Math.cos(aimAngle);
            const uy = dist > 1e-4 ? dy / dist : Math.sin(aimAngle);
            const facePlayer = Math.atan2(playerPos.y - w.y, playerPos.x - w.x);

            moveWalkerToward(
                w,
                w.x + ux * melee.knockbackPx,
                w.y + uy * melee.knockbackPx,
                melee.knockbackPx,
                1,
                geom,
                bounds
            );
            w.facing = facePlayer;
            w.moving = false;
            w.staggerTimer = melee.staggerMs / 1000;
            w.staggerUntilMs = nowMs + melee.staggerMs;
            w.state = WALKER_STATES.CHASE;
            w.targetX = playerPos.x;
            w.targetY = playerPos.y;
            w.loseSightTimer = 0;

            hits.push({
                walkerId: w.id,
                walkerType: w.type,
                x: w.x,
                y: w.y,
                radius: w.radius,
                killed: false,
                hpRemaining: w.hp,
            });
        }
    }

    if (walkerState && Array.isArray(walkerState.walkers) && kills.length > 0) {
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
    }

    slash.hitCount = hits.length;

    let noiseEmitted = false;
    let noisePulseSpec = null;
    if (hits.length > 0) {
        let sumX = 0;
        let sumY = 0;
        for (const h of hits) {
            sumX += h.x;
            sumY += h.y;
        }
        const noiseX = sumX / hits.length;
        const noiseY = sumY / hits.length;
        noisePulseSpec = {
            x: noiseX,
            y: noiseY,
            radius: melee.hitNoiseRadius,
            loud: melee.hitNoiseLoud,
        };
        if (typeof emitNoise === 'function') {
            emitNoise(noiseX, noiseY, melee.hitNoiseRadius, melee.hitNoiseLoud);
        }
        noiseEmitted = true;
    }

    return {
        swung: true,
        slash,
        hits,
        kills,
        noiseEmitted,
        noisePulseSpec,
    };
}

/* ------------------------------------------------------------------------- *
 * Walker contact damage to player
 * ------------------------------------------------------------------------- */

export function stepPlayerDamage(state, ctx = {}) {
    if (!state || isDead(state)) {
        return {
            damaged: false,
            damage: 0,
            hp: state ? Math.max(0, state.hp) : 0,
            maxHp: state ? state.maxHp : 0,
            died: isDead(state),
            attacker: null,
            invulnerable: false,
        };
    }

    const {
        playerPos = null,
        walkers = null,
        walkerState = null,
        nowMs = 0,
    } = ctx;

    if (nowMs < state.invulnUntilMs) {
        return {
            damaged: false,
            damage: 0,
            hp: state.hp,
            maxHp: state.maxHp,
            died: false,
            attacker: null,
            invulnerable: true,
        };
    }

    const list = Array.isArray(walkers)
        ? walkers
        : (walkerState && Array.isArray(walkerState.walkers) ? walkerState.walkers : null);

    if (!playerPos || !list || list.length === 0) {
        return {
            damaged: false,
            damage: 0,
            hp: state.hp,
            maxHp: state.maxHp,
            died: false,
            attacker: null,
            invulnerable: false,
        };
    }

    let attacker = null;
    let bestDist = Infinity;
    for (const w of list) {
        if (!w || w.active === false || w.dead) continue;
        if (w.state !== WALKER_STATES.CHASE) continue;
        if (w.staggerTimer > 0) continue;
        const readyAt = state.walkerAttackCooldowns[w.id] ?? -Infinity;
        if (readyAt > nowMs) continue;
        const cfg = getWalkerAttackConfig(w.type);
        const dist = Math.hypot(playerPos.x - w.x, playerPos.y - w.y);
        if (dist <= cfg.reachPx && dist < bestDist) {
            bestDist = dist;
            attacker = w;
        }
    }

    if (!attacker) {
        return {
            damaged: false,
            damage: 0,
            hp: state.hp,
            maxHp: state.maxHp,
            died: false,
            attacker: null,
            invulnerable: false,
        };
    }

    const cfg = getWalkerAttackConfig(attacker.type);
    state.hp = Math.max(0, state.hp - cfg.damage);
    state.hasTakenDamage = true;
    state.invulnUntilMs = nowMs + COMBAT_TUNING.player.invulnMs;
    state.damageFlashUntilMs = nowMs + COMBAT_TUNING.player.damageFlashMs;
    state.walkerAttackCooldowns[attacker.id] = nowMs + cfg.cooldownMs;
    if (state.hp <= 0) state.dead = true;

    return {
        damaged: true,
        damage: cfg.damage,
        hp: state.hp,
        maxHp: state.maxHp,
        died: state.dead,
        attacker: {
            id: attacker.id,
            type: attacker.type,
            x: attacker.x,
            y: attacker.y,
        },
        invulnerable: false,
    };
}

export default {
    COMBAT_TUNING,
    createCombatState,
    isDead,
    shouldShowHealthHud,
    buildHealthHudModel,
    isDamageFlashActive,
    getWalkerMaxHp,
    getWalkerAttackConfig,
    ensureWalkerHp,
    isPointInMeleeArc,
    canSwingMelee,
    activeSlashProgress,
    performMeleeSwing,
    stepPlayerDamage,
};
