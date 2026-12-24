import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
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
} from '../src/levels/combat.js';
import {
    WALKER_STATES,
    createWalkerState,
    stepWalkers,
} from '../src/levels/walkers.js';
import { createNoisePulse } from '../src/levels/noisePulses.js';
import { buildOverworldGeometry, isOverworldWalkable } from '../src/levels/suburbsGeometry.js';

const root = resolve(__dirname, '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

const BAT_LOADOUT = Object.freeze({ hasPack: false, hasMelee: true, hasFirearm: false, hasHeadset: false });
const BARE_LOADOUT = Object.freeze({ hasPack: false, hasMelee: false, hasFirearm: false, hasHeadset: false });
const GUN_LOADOUT = Object.freeze({ hasPack: false, hasMelee: true, hasFirearm: true, hasHeadset: false });

describe('COMBAT_TUNING & walker thresholds', () => {
    it('exports a single frozen tuning object with expected walker HP thresholds', () => {
        expect(Object.isFrozen(COMBAT_TUNING)).toBe(true);
        expect(Object.isFrozen(COMBAT_TUNING.melee)).toBe(true);
        expect(Object.isFrozen(COMBAT_TUNING.walkerHp)).toBe(true);
        expect(Object.isFrozen(COMBAT_TUNING.walkerAttack)).toBe(true);
        expect(Object.isFrozen(COMBAT_TUNING.player)).toBe(true);

        expect(COMBAT_TUNING.melee.reachPx).toBeGreaterThanOrEqual(40);
        expect(COMBAT_TUNING.melee.multiHit).toBe(true);
        expect(getWalkerMaxHp('walker_crawler')).toBe(1);
        expect(getWalkerMaxHp('walker_a')).toBe(2);
        expect(getWalkerMaxHp('walker_b')).toBe(3);
        expect(getWalkerMaxHp('unknown')).toBe(COMBAT_TUNING.walkerHp.walker_a);
    });

    it('scales fast walker_b to hit harder and faster than walker_a and crawler', () => {
        const wa = getWalkerAttackConfig('walker_a');
        const wb = getWalkerAttackConfig('walker_b');
        const wc = getWalkerAttackConfig('walker_crawler');
        expect(wb.damage).toBeGreaterThan(wa.damage);
        expect(wb.cooldownMs).toBeLessThan(wa.cooldownMs);
        expect(wc.cooldownMs).toBeGreaterThan(wa.cooldownMs);
        expect(COMBAT_TUNING.player.maxHp).toBe(5);
    });

    it('initializes walker hp lazily without clobbering existing hp', () => {
        const w = { id: 'w1', type: 'walker_b' };
        expect(ensureWalkerHp(w)).toBe(3);
        expect(w.maxHp).toBe(3);
        w.hp = 1;
        expect(ensureWalkerHp(w)).toBe(1);
    });
});

describe('Melee arc & reach geometry', () => {
    it('checks distance, half-arc edges, behind, zero-distance, and ±PI wraparound', () => {
        const reach = COMBAT_TUNING.melee.reachPx;
        const half = COMBAT_TUNING.melee.halfArcRad;

        expect(isPointInMeleeArc(100, 100, 0, 130, 100, reach, half)).toBe(true);
        expect(isPointInMeleeArc(100, 100, 0, 100 + reach, 100, reach, half)).toBe(true);
        expect(isPointInMeleeArc(100, 100, 0, 100 + reach + 0.5, 100, reach, half)).toBe(false);
        expect(isPointInMeleeArc(100, 100, 0, 80, 100, reach, half)).toBe(false);
        expect(isPointInMeleeArc(100, 100, 0, 100, 100, reach, half)).toBe(true);

        // Just inside / outside half-arc edge
        const inAng = half - 0.05;
        const outAng = half + 0.05;
        expect(isPointInMeleeArc(0, 0, 0, Math.cos(inAng) * 30, Math.sin(inAng) * 30, reach, half)).toBe(true);
        expect(isPointInMeleeArc(0, 0, 0, Math.cos(outAng) * 30, Math.sin(outAng) * 30, reach, half)).toBe(false);

        // ±PI wraparound around facing west
        expect(isPointInMeleeArc(0, 0, Math.PI, -30, 4, reach, half)).toBe(true);
        expect(isPointInMeleeArc(0, 0, Math.PI, -30, -4, reach, half)).toBe(true);
        expect(isPointInMeleeArc(0, 0, -Math.PI, -30, 4, reach, half)).toBe(true);
        expect(isPointInMeleeArc(0, 0, Math.PI, 30, 0, reach, half)).toBe(false);
    });
});

describe('Swing gating, cooldown & slash progress', () => {
    it('blocks swing without bat, with firearm, while dead, or on cooldown', () => {
        const cs = createCombatState();
        const playerPos = { x: 500, y: 500 };

        expect(canSwingMelee(cs, BARE_LOADOUT, 1000)).toBe(false);
        expect(canSwingMelee(cs, GUN_LOADOUT, 1000)).toBe(false);
        expect(canSwingMelee(cs, BAT_LOADOUT, 1000)).toBe(true);

        const noBat = performMeleeSwing(cs, { playerPos, aimAngle: 0, loadout: BARE_LOADOUT, nowMs: 1000 });
        expect(noBat.swung).toBe(false);
        expect(cs.activeSlash).toBeNull();

        const first = performMeleeSwing(cs, { playerPos, aimAngle: 0, loadout: BAT_LOADOUT, nowMs: 1000 });
        expect(first.swung).toBe(true);
        expect(first.noiseEmitted).toBe(false);

        const tooSoon = performMeleeSwing(cs, {
            playerPos,
            aimAngle: 0,
            loadout: BAT_LOADOUT,
            nowMs: 1000 + COMBAT_TUNING.melee.cooldownMs - 10,
        });
        expect(tooSoon.swung).toBe(false);

        const ready = performMeleeSwing(cs, {
            playerPos,
            aimAngle: 0,
            loadout: BAT_LOADOUT,
            nowMs: 1000 + COMBAT_TUNING.melee.cooldownMs,
        });
        expect(ready.swung).toBe(true);

        cs.dead = true;
        expect(canSwingMelee(cs, BAT_LOADOUT, 5000)).toBe(false);
    });

    it('reports slash progress inside duration and null outside', () => {
        const slash = { startMs: 1000, durationMs: 180 };
        expect(activeSlashProgress(slash, 999)).toBeNull();
        expect(activeSlashProgress(slash, 1000)).toEqual({ t: 0, alpha: 1 });
        const mid = activeSlashProgress(slash, 1090);
        expect(mid.t).toBeCloseTo(0.5);
        expect(mid.alpha).toBeCloseTo(0.5);
        expect(activeSlashProgress(slash, 1180)).toBeNull();
    });
});

describe('Walker hit, stagger, knockback, multi-hit & death', () => {
    it('kills crawler in 1 hit, walker_a in 2 hits, and walker_b in 3 hits', () => {
        const cs = createCombatState();
        const ws = createWalkerState([
            { id: 'c1', type: 'walker_crawler', x: 530, y: 500, facing: Math.PI },
            { id: 'a1', type: 'walker_a', x: 630, y: 500, facing: Math.PI },
            { id: 'b1', type: 'walker_b', x: 730, y: 500, facing: Math.PI },
        ]);
        const cd = COMBAT_TUNING.melee.cooldownMs;

        // 1-hit kill crawler
        const r1 = performMeleeSwing(cs, {
            playerPos: { x: 500, y: 500 },
            aimAngle: 0,
            loadout: BAT_LOADOUT,
            walkerState: ws,
            nowMs: 1000,
        });
        expect(r1.hits).toHaveLength(1);
        expect(r1.kills.map((k) => k.walkerId)).toEqual(['c1']);
        expect(ws.walkers.map((w) => w.id)).toEqual(['a1', 'b1']);
        expect(ws.stats.total).toBe(2);
        expect(cs.kills).toBe(1);

        // 2-hit kill walker_a (knockback shifts it away, so move player with it)
        const a1 = ws.walkers.find((w) => w.id === 'a1');
        const ra1 = performMeleeSwing(cs, {
            playerPos: { x: a1.x - 30, y: a1.y },
            aimAngle: 0,
            loadout: BAT_LOADOUT,
            walkerState: ws,
            nowMs: 1000 + cd,
        });
        expect(ra1.hits[0].killed).toBe(false);
        expect(a1.hp).toBe(1);
        expect(a1.staggerTimer).toBeCloseTo(COMBAT_TUNING.melee.staggerMs / 1000);
        expect(a1.state).toBe(WALKER_STATES.CHASE);

        const ra2 = performMeleeSwing(cs, {
            playerPos: { x: a1.x - 30, y: a1.y },
            aimAngle: 0,
            loadout: BAT_LOADOUT,
            walkerState: ws,
            nowMs: 1000 + cd * 2,
        });
        expect(ra2.kills.map((k) => k.walkerId)).toEqual(['a1']);
        expect(ws.walkers.map((w) => w.id)).toEqual(['b1']);

        // 3-hit kill walker_b
        const b1 = ws.walkers.find((w) => w.id === 'b1');
        performMeleeSwing(cs, { playerPos: { x: b1.x - 30, y: b1.y }, aimAngle: 0, loadout: BAT_LOADOUT, walkerState: ws, nowMs: 1000 + cd * 3 });
        expect(b1.hp).toBe(2);
        performMeleeSwing(cs, { playerPos: { x: b1.x - 30, y: b1.y }, aimAngle: 0, loadout: BAT_LOADOUT, walkerState: ws, nowMs: 1000 + cd * 4 });
        expect(b1.hp).toBe(1);
        const rb3 = performMeleeSwing(cs, { playerPos: { x: b1.x - 30, y: b1.y }, aimAngle: 0, loadout: BAT_LOADOUT, walkerState: ws, nowMs: 1000 + cd * 5 });
        expect(rb3.kills.map((k) => k.walkerId)).toEqual(['b1']);
        expect(ws.walkers).toHaveLength(0);
        expect(ws.stats).toEqual({ total: 0, active: 0, culled: 0 });
        expect(cs.kills).toBe(3);
    });

    it('cleaves multiple active walkers in one swing and skips culled/inactive walkers', () => {
        const cs = createCombatState();
        const ws = createWalkerState([
            { id: 'w1', type: 'walker_a', x: 528, y: 492, facing: Math.PI },
            { id: 'w2', type: 'walker_a', x: 530, y: 508, facing: Math.PI },
            { id: 'culled', type: 'walker_crawler', x: 525, y: 500, facing: Math.PI },
        ]);
        ws.walkers[2].active = false;

        const res = performMeleeSwing(cs, {
            playerPos: { x: 500, y: 500 },
            aimAngle: 0,
            loadout: BAT_LOADOUT,
            walkerState: ws,
            nowMs: 1000,
        });
        expect(res.hits.map((h) => h.walkerId).sort()).toEqual(['w1', 'w2']);
        expect(res.kills).toHaveLength(0);
        expect(ws.walkers[2].dead).toBeFalsy();
    });

    it('knockback respects overworld colliders and stagger pauses stepWalkers movement', () => {
        const geom = buildOverworldGeometry();
        const cs = createCombatState();
        // Near east side of H1 / obstacle edge — ensure knockback stays walkable
        const ws = createWalkerState([
            { id: 'w1', type: 'walker_a', x: 1050, y: 1120, facing: 0 },
        ]);
        expect(isOverworldWalkable(geom, ws.walkers[0].x, ws.walkers[0].y, ws.walkers[0].radius)).toBe(true);

        performMeleeSwing(cs, {
            playerPos: { x: 1024, y: 1120 },
            aimAngle: 0,
            loadout: BAT_LOADOUT,
            walkerState: ws,
            nowMs: 1000,
            geom,
        });
        const w = ws.walkers[0];
        expect(isOverworldWalkable(geom, w.x, w.y, w.radius)).toBe(true);
        expect(w.staggerTimer).toBeGreaterThan(0);

        const staggeredX = w.x;
        const staggeredY = w.y;
        stepWalkers(ws, 0.2, { playerPos: { x: 1024, y: 1120 }, geom, sightRects: [] });
        expect(w.x).toBe(staggeredX);
        expect(w.y).toBe(staggeredY);
        expect(w.moving).toBe(false);
        expect(w.staggerTimer).toBeGreaterThan(0);

        // Once stagger expires, walker resumes chasing
        stepWalkers(ws, 0.3, { playerPos: { x: 960, y: 1120 }, geom, sightRects: [] });
        stepWalkers(ws, 0.2, { playerPos: { x: 960, y: 1120 }, geom, sightRects: [] });
        expect(w.staggerTimer).toBe(0);
    });
});

describe('Noise emission on hit', () => {
    it('emits a loud pulse on hit that alerts a nearby walker, and stays silent on whiff', () => {
        const cs = createCombatState();
        const ws = createWalkerState([
            { id: 'target', type: 'walker_crawler', x: 528, y: 500, facing: Math.PI },
            { id: 'bystander', type: 'walker_a', x: 670, y: 500, facing: 0 }, // looking away
        ]);

        const pulses = [];
        const emitNoise = vi.fn((x, y, radius, loud) => {
            pulses.push(createNoisePulse({ x, y, radius, loud, now: 1000 }));
        });

        // Whiff facing south
        const whiff = performMeleeSwing(cs, {
            playerPos: { x: 500, y: 500 },
            aimAngle: Math.PI / 2,
            loadout: BAT_LOADOUT,
            walkerState: ws,
            nowMs: 400,
            emitNoise,
        });
        expect(whiff.swung).toBe(true);
        expect(whiff.noiseEmitted).toBe(false);
        expect(emitNoise).not.toHaveBeenCalled();

        // Hit facing east
        const hit = performMeleeSwing(cs, {
            playerPos: { x: 500, y: 500 },
            aimAngle: 0,
            loadout: BAT_LOADOUT,
            walkerState: ws,
            nowMs: 1000,
            emitNoise,
        });
        expect(hit.noiseEmitted).toBe(true);
        expect(emitNoise).toHaveBeenCalledTimes(1);
        expect(pulses).toHaveLength(1);
        expect(pulses[0].radius).toBe(COMBAT_TUNING.melee.hitNoiseRadius);
        expect(pulses[0].loud).toBe(true);

        // Bystander hears the hit pulse once it expands past ~142px
        const evs = stepWalkers(ws, 0.1, {
            playerPos: null,
            noisePulses: pulses,
            nowMs: 1500,
        });
        const bystander = ws.walkers.find((w) => w.id === 'bystander');
        expect(bystander.state).toBe(WALKER_STATES.ALERT);
        expect(evs.some((e) => e.kind === 'alert' && e.walkerId === 'bystander')).toBe(true);
    });
});

describe('Player damage, i-frames, attack cooldowns, HUD gate & death', () => {
    it('damages only from un-staggered CHASE walkers inside contact reach', () => {
        const cs = createCombatState();
        const ws = createWalkerState([
            { id: 'idle', type: 'walker_a', x: 510, y: 500 },
            { id: 'far', type: 'walker_a', x: 560, y: 500 },
            { id: 'staggered', type: 'walker_a', x: 510, y: 500 },
        ]);
        ws.walkers[1].state = WALKER_STATES.CHASE;
        ws.walkers[2].state = WALKER_STATES.CHASE;
        ws.walkers[2].staggerTimer = 0.3;

        const r0 = stepPlayerDamage(cs, { playerPos: { x: 500, y: 500 }, walkerState: ws, nowMs: 1000 });
        expect(r0.damaged).toBe(false);
        expect(shouldShowHealthHud(cs)).toBe(false);
        expect(buildHealthHudModel(cs)).toEqual({ visible: false, hp: 5, maxHp: 5 });

        // First real hit reveals progressive HP HUD and enables flash + i-frames
        ws.walkers[2].staggerTimer = 0;
        const r1 = stepPlayerDamage(cs, { playerPos: { x: 500, y: 500 }, walkerState: ws, nowMs: 1100 });
        expect(r1.damaged).toBe(true);
        expect(r1.damage).toBe(1);
        expect(r1.hp).toBe(4);
        expect(r1.died).toBe(false);
        expect(shouldShowHealthHud(cs)).toBe(true);
        expect(buildHealthHudModel(cs)).toEqual({ visible: true, hp: 4, maxHp: 5 });
        expect(isDamageFlashActive(cs, 1200)).toBe(true);
        expect(isDamageFlashActive(cs, 1100 + COMBAT_TUNING.player.damageFlashMs + 1)).toBe(false);
    });

    it('enforces i-frames across multiple attackers and per-walker attack cooldowns', () => {
        const cs = createCombatState();
        const ws = createWalkerState([
            { id: 'a1', type: 'walker_a', x: 520, y: 500 },
            { id: 'b1', type: 'walker_b', x: 524, y: 500 },
        ]);
        ws.walkers[0].state = WALKER_STATES.CHASE;
        ws.walkers[1].state = WALKER_STATES.CHASE;

        // a1 hits at t=1000 (1 dmg)
        const r1 = stepPlayerDamage(cs, { playerPos: { x: 500, y: 500 }, walkerState: ws, nowMs: 1000 });
        expect(r1.attacker.id).toBe('a1');
        expect(cs.hp).toBe(4);

        // b1 is blocked by i-frames at t=1200
        const rBlocked = stepPlayerDamage(cs, { playerPos: { x: 500, y: 500 }, walkerState: ws, nowMs: 1200 });
        expect(rBlocked.damaged).toBe(false);
        expect(rBlocked.invulnerable).toBe(true);
        expect(cs.hp).toBe(4);

        // After i-frames expire (1650ms), b1 lands a 2-dmg hit while a1 is still on cooldown (ready at 2150ms)
        const r2 = stepPlayerDamage(cs, { playerPos: { x: 500, y: 500 }, walkerState: ws, nowMs: 1700 });
        expect(r2.damaged).toBe(true);
        expect(r2.attacker.id).toBe('b1');
        expect(r2.damage).toBe(2);
        expect(cs.hp).toBe(2);

        // At t=2400 both i-frames (2350ms) and a1 cooldown (2150ms) are up; a1 hits -> hp 1
        const r3 = stepPlayerDamage(cs, { playerPos: { x: 500, y: 500 }, walkerState: ws, nowMs: 2400 });
        expect(r3.attacker.id).toBe('a1');
        expect(cs.hp).toBe(1);

        // At t=3100 b1 (cooldown 1700+950=2650ms) delivers lethal hit -> clamped 0 & dead
        const rDeath = stepPlayerDamage(cs, { playerPos: { x: 500, y: 500 }, walkerState: ws, nowMs: 3100 });
        expect(rDeath.damaged).toBe(true);
        expect(rDeath.hp).toBe(0);
        expect(rDeath.died).toBe(true);
        expect(isDead(cs)).toBe(true);
        expect(shouldShowHealthHud(cs)).toBe(true);

        // Further hits while dead are ignored
        const rAfter = stepPlayerDamage(cs, { playerPos: { x: 500, y: 500 }, walkerState: ws, nowMs: 9000 });
        expect(rAfter.damaged).toBe(false);
        expect(rAfter.died).toBe(true);
    });
});

describe('S17 SuburbsScene & HUD wiring invariants', () => {
    it('wires combat state, melee swing, player damage, progressive HP HUD, and YOU DIED Retry', () => {
        const scene = read('src/levels/suburbsScene.js');
        const hud = read('src/ui/suburbsHud.js');
        const hudCss = read('src/ui/suburbsHud.css');

        expect(scene).toContain("from './combat.js'");
        expect(scene).toContain('this.combatState = createCombatState()');
        expect(scene).toContain('frame.melee || frame.firePressed');
        expect(scene).toContain('performMeleeSwing(');
        expect(scene).toContain('stepPlayerDamage(');
        expect(scene).toContain('_drawMeleeSlash(');
        expect(scene).toContain('this.scene.restart()');
        expect(scene).toContain('onRetry: () => this._restartRun()');

        expect(hud).toContain('data-ref="hp"');
        expect(hud).toContain('data-ref="dead"');
        expect(hud).toContain('YOU DIED');
        expect(hud).toContain('RETRY');
        expect(hud).toContain('setHealth');
        expect(hud).toContain('setDamageFlash');
        expect(hud).toContain('setDead');
        expect(hudCss).not.toMatch(/backdrop-filter\s*:\s*blur/i);
    });

    it('keeps legacy test flags false', () => {
        const game = read('src/game.js');
        const config = read('src/config.js');
        expect(game).not.toMatch(/SUSPEND_ENEMY_GRAPHICS\s*=\s*true/);
        expect(game).toMatch(/APPLY_TEST_LIMB_STATUSES\s*=\s*false/);
        expect(config).toMatch(/WALKER_AI_TEST_MODE:\s*false/);
    });
});
