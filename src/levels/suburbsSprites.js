/**
 * src/levels/suburbsSprites.js
 *
 * Pure, deterministic sprite manifest constants, display dimensions, body
 * placements, and state → frame mappers for L01 Suburban Dusk characters
 * and bodies (docs/ART_SUBURBAN_DUSK_CHARACTERS.md).
 *
 * NO Phaser and NO DOM imports so everything is unit-testable in Node.
 */

import { isPickupTaken } from './tutorialPickups.js';
import { isDamageFlashActive, activeSlashProgress } from './combat.js';
import { isDeadCopLooted } from './firearm.js';
import { WALKER_STATES } from './walkers.js';

/* ------------------------------------------------------------------------- *
 * Exact S13 manifest frame lists (42 character + 4 body = 46 frames)
 * ------------------------------------------------------------------------- */

export const PLAYER_UNARMED_FRAMES = Object.freeze([
    'player_unarmed_idle',
    'player_unarmed_walk_01',
    'player_unarmed_walk_02',
    'player_unarmed_walk_03',
    'player_unarmed_walk_04',
]);

export const PLAYER_BAT_FRAMES = Object.freeze([
    'player_bat_idle',
    'player_bat_walk_01',
    'player_bat_walk_02',
    'player_bat_walk_03',
    'player_bat_walk_04',
    'player_bat_swing_01',
    'player_bat_swing_02',
]);

export const PLAYER_PISTOL_FRAMES = Object.freeze([
    'player_pistol_idle',
    'player_pistol_walk_01',
    'player_pistol_walk_02',
    'player_pistol_walk_03',
    'player_pistol_walk_04',
    'player_pistol_aim',
    'player_pistol_fire',
]);

export const PLAYER_HIT_FRAMES = Object.freeze([
    'player_hit',
]);

export const WALKER_A_FRAMES = Object.freeze([
    'walker_a_idle',
    'walker_a_walk_01',
    'walker_a_walk_02',
    'walker_a_walk_03',
    'walker_a_walk_04',
    'walker_a_lunge',
    'walker_a_hit',
    'walker_a_down',
]);

export const WALKER_B_FRAMES = Object.freeze([
    'walker_b_idle',
    'walker_b_walk_01',
    'walker_b_walk_02',
    'walker_b_walk_03',
    'walker_b_walk_04',
    'walker_b_lunge',
    'walker_b_hit',
    'walker_b_down',
]);

export const CRAWLER_FRAMES = Object.freeze([
    'crawler_idle',
    'crawler_crawl_01',
    'crawler_crawl_02',
    'crawler_crawl_03',
    'crawler_bite',
    'crawler_down',
]);

export const BODY_NEIGHBOR_FRAMES = Object.freeze([
    'body_neighbor_unlooted',
    'body_neighbor_looted',
]);

export const BODY_COP_FRAMES = Object.freeze([
    'body_cop_unlooted',
    'body_cop_looted',
]);

export const CHARACTER_FRAMES = Object.freeze([
    ...PLAYER_UNARMED_FRAMES,
    ...PLAYER_BAT_FRAMES,
    ...PLAYER_PISTOL_FRAMES,
    ...PLAYER_HIT_FRAMES,
    ...WALKER_A_FRAMES,
    ...WALKER_B_FRAMES,
    ...CRAWLER_FRAMES,
]);

export const BODY_FRAMES = Object.freeze([
    ...BODY_NEIGHBOR_FRAMES,
    ...BODY_COP_FRAMES,
]);

export const S13_ALL_FRAMES = Object.freeze([
    ...CHARACTER_FRAMES,
    ...BODY_FRAMES,
]);

/* ------------------------------------------------------------------------- *
 * World display sizes & static body placement
 * ------------------------------------------------------------------------- */

export const SPRITE_DISPLAY_SIZE = Object.freeze({
    player: Object.freeze({ w: 48, h: 48 }),
    walker_a: Object.freeze({ w: 48, h: 48 }),
    walker_b: Object.freeze({ w: 46, h: 46 }),
    walker_crawler: Object.freeze({ w: 52, h: 52 }),
    body_neighbor: Object.freeze({ w: 64, h: 48 }),
    body_cop: Object.freeze({ w: 64, h: 48 }),
});

/**
 * Fallen Neighbor placement in the H9 driveway beside minivan (1490, 2100)
 * and the existing daypack_small (1426, 2116) / flashlight (1438, 2144) pickups.
 */
export const NEIGHBOR_BODY_PLACEMENT = Object.freeze({
    id: 'fallen-neighbor-h9',
    x: 1392,
    y: 2132,
    facing: 0.18,
});

export const SPRITE_ANIM_TUNING = Object.freeze({
    playerWalkFps: 7.5,
    playerHitMs: 140,
    pistolFireMs: 110,
    walkerWalkFps: 5.5,
    crawlerFps: 4.5,
    walkerLungeDistPx: 56,
    crawlerBiteDistPx: 48,
    maxDownSprites: 16,
});

/* ------------------------------------------------------------------------- *
 * Small deterministic helpers
 * ------------------------------------------------------------------------- */

function hashPhase(id) {
    const s = String(id || '');
    let h = 0;
    for (let i = 0; i < s.length; i++) {
        h = (h * 31 + s.charCodeAt(i)) >>> 0;
    }
    return (h % 100) / 100;
}

export function walkerDisplaySize(walkerType) {
    if (walkerType === 'walker_b') return SPRITE_DISPLAY_SIZE.walker_b;
    if (walkerType === 'walker_crawler') return SPRITE_DISPLAY_SIZE.walker_crawler;
    return SPRITE_DISPLAY_SIZE.walker_a;
}

export function walkerFramePrefix(walkerType) {
    if (walkerType === 'walker_b') return 'walker_b';
    if (walkerType === 'walker_crawler') return 'crawler';
    return 'walker_a';
}

/* ------------------------------------------------------------------------- *
 * Player sprite state → frame mapping
 * ------------------------------------------------------------------------- */

export function playerWeaponKey(loadout) {
    if (loadout && loadout.hasFirearm) return 'pistol';
    if (loadout && loadout.hasMelee) return 'bat';
    return 'unarmed';
}

export function resolvePlayerFrame(opts = {}) {
    const {
        loadout = null,
        moving = false,
        walkPhaseSec = 0,
        isAiming = false,
        nowMs = 0,
        combatState = null,
        firearmState = null,
    } = opts;

    // 1. Shared recoil flinch on recent damage (first 140ms of damage flash)
    if (combatState && isDamageFlashActive(combatState, nowMs)) {
        const flashEnd = combatState.damageFlashUntilMs;
        if (Number.isFinite(flashEnd)) {
            const flashStart = flashEnd - 260;
            if ((nowMs - flashStart) <= SPRITE_ANIM_TUNING.playerHitMs) {
                return 'player_hit';
            }
        } else {
            return 'player_hit';
        }
    }

    // 2. Active melee bat swing arc
    if (combatState && combatState.activeSlash) {
        const prog = activeSlashProgress(combatState.activeSlash, nowMs);
        if (prog) {
            return prog.t < 0.5 ? 'player_bat_swing_01' : 'player_bat_swing_02';
        }
    }

    const weapon = playerWeaponKey(loadout);

    // 3. Pistol muzzle wedge on shot
    if (
        weapon === 'pistol'
        && firearmState
        && Number.isFinite(firearmState.lastShotMs)
        && nowMs >= firearmState.lastShotMs
        && (nowMs - firearmState.lastShotMs) < SPRITE_ANIM_TUNING.pistolFireMs
    ) {
        return 'player_pistol_fire';
    }

    // 4. Pistol stationary aim stance
    if (weapon === 'pistol' && isAiming && !moving) {
        return 'player_pistol_aim';
    }

    // 5. 4-frame walk cycle
    if (moving) {
        const sec = Math.max(0, Number(walkPhaseSec) || 0);
        const step = (Math.floor(sec * SPRITE_ANIM_TUNING.playerWalkFps) % 4) + 1;
        return `player_${weapon}_walk_0${step}`;
    }

    // 6. Idle stance
    return `player_${weapon}_idle`;
}

/* ------------------------------------------------------------------------- *
 * Walker sprite state → frame mapping
 * ------------------------------------------------------------------------- */

export function resolveWalkerDownFrame(walkerType) {
    return `${walkerFramePrefix(walkerType)}_down`;
}

export function resolveWalkerFrame(walker, opts = {}) {
    if (!walker) return 'walker_a_idle';
    const {
        nowMs = 0,
        playerPos = null,
        animTimeSec = 0,
    } = opts;

    const isCrawler = walker.type === 'walker_crawler';
    const prefix = walkerFramePrefix(walker.type);

    if (walker.dead) {
        return `${prefix}_down`;
    }

    const hitFlashing = Number.isFinite(walker.hitFlashUntilMs) && walker.hitFlashUntilMs > nowMs;
    const staggered = Number(walker.staggerTimer) > 0;
    if (hitFlashing || staggered) {
        // Crawler manifest has no _hit frame — hold idle with runtime hit tint
        return isCrawler ? 'crawler_idle' : `${prefix}_hit`;
    }

    if (walker.state === WALKER_STATES.CHASE && playerPos) {
        const dist = Math.hypot(playerPos.x - walker.x, playerPos.y - walker.y);
        const lungeDist = isCrawler
            ? SPRITE_ANIM_TUNING.crawlerBiteDistPx
            : SPRITE_ANIM_TUNING.walkerLungeDistPx;
        if (dist <= lungeDist) {
            return isCrawler ? 'crawler_bite' : `${prefix}_lunge`;
        }
    }

    if (walker.moving) {
        const phase = hashPhase(walker.id);
        const t = Math.max(0, Number(animTimeSec) || 0);
        if (isCrawler) {
            const idx = (Math.floor((t * SPRITE_ANIM_TUNING.crawlerFps) + phase * 3) % 3) + 1;
            return `crawler_crawl_0${idx}`;
        }
        const idx = (Math.floor((t * SPRITE_ANIM_TUNING.walkerWalkFps) + phase * 4) % 4) + 1;
        return `${prefix}_walk_0${idx}`;
    }

    return `${prefix}_idle`;
}

/* ------------------------------------------------------------------------- *
 * Body loot-state → frame mapping
 * ------------------------------------------------------------------------- */

export function isNeighborBodyLooted(pickupState) {
    return isPickupTaken(pickupState, 'daypack_small') && isPickupTaken(pickupState, 'flashlight');
}

export function resolveNeighborBodyFrame(pickupState) {
    return isNeighborBodyLooted(pickupState) ? 'body_neighbor_looted' : 'body_neighbor_unlooted';
}

export function resolveDeadCopFrame(deadCopBody) {
    return isDeadCopLooted(deadCopBody) ? 'body_cop_looted' : 'body_cop_unlooted';
}

export default {
    PLAYER_UNARMED_FRAMES,
    PLAYER_BAT_FRAMES,
    PLAYER_PISTOL_FRAMES,
    PLAYER_HIT_FRAMES,
    WALKER_A_FRAMES,
    WALKER_B_FRAMES,
    CRAWLER_FRAMES,
    BODY_NEIGHBOR_FRAMES,
    BODY_COP_FRAMES,
    CHARACTER_FRAMES,
    BODY_FRAMES,
    S13_ALL_FRAMES,
    SPRITE_DISPLAY_SIZE,
    NEIGHBOR_BODY_PLACEMENT,
    SPRITE_ANIM_TUNING,
    walkerDisplaySize,
    walkerFramePrefix,
    playerWeaponKey,
    resolvePlayerFrame,
    resolveWalkerDownFrame,
    resolveWalkerFrame,
    isNeighborBodyLooted,
    resolveNeighborBodyFrame,
    resolveDeadCopFrame,
};
