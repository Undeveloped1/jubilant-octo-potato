import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    EXTINGUISHER_ITEM_ID,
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
    findNearbyFireStage,
    fireStagePromptTarget,
    findNearbyExitGate,
    exitGatePromptTarget,
    barrierRadiusForRemaining,
    applyFireBarrierToOverworld,
    createSmokePlume,
    stepSmokePlumes,
    smokePlumeProgress,
} from '../src/levels/fireBarrier.js';
import { CRASH_SITE, START_SPAWN } from '../src/levels/suburbsCulDeSac.js';
import {
    buildOverworldGeometry,
    isOverworldWalkable,
    PLAYER_RADIUS,
} from '../src/levels/suburbsGeometry.js';
import { resolveInteractPrompt } from '../src/ui/interactPrompt.js';

const root = resolve(__dirname, '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

describe('fireBarrier state transitions', () => {
    it('creates a fresh 3-stage state copy without mutating CRASH_SITE', () => {
        const s0 = createFireBarrierState();
        expect(s0.stages).toHaveLength(3);
        expect(remainingStages(s0)).toBe(3);
        expect(clearedStageCount(s0)).toBe(0);
        expect(isBarrierCleared(s0)).toBe(false);
        expect(getActiveFireStages(s0)).toHaveLength(3);
        expect(getClearedFireStages(s0)).toHaveLength(0);

        s0.stages[0].cleared = true;
        expect(CRASH_SITE.fireBarrier.stages[0].cleared).toBe(false);
    });

    it('extinguishes stages immutably by 0-based index or id and ignores invalid/repeat calls', () => {
        const s0 = createFireBarrierState();
        expect(extinguishStage(s0, -1)).toBe(s0);
        expect(extinguishStage(s0, 99)).toBe(s0);
        expect(extinguishStage(s0, 'missing-stage')).toBe(s0);

        const s1 = extinguishStage(s0, 0);
        expect(s1).not.toBe(s0);
        expect(remainingStages(s0)).toBe(3);
        expect(remainingStages(s1)).toBe(2);
        expect(clearedStageCount(s1)).toBe(1);
        expect(isBarrierCleared(s1)).toBe(false);
        expect(extinguishStage(s1, 0)).toBe(s1);
        expect(extinguishStage(s1, 'fire-stage-1')).toBe(s1);

        const s2 = extinguishStage(s1, 'fire-stage-2');
        expect(remainingStages(s2)).toBe(1);
        expect(clearedStageCount(s2)).toBe(2);
        expect(getActiveFireStages(s2).map((s) => s.id)).toEqual(['fire-stage-3']);
        expect(getClearedFireStages(s2).map((s) => s.id)).toEqual(['fire-stage-1', 'fire-stage-2']);

        const s3 = extinguishStage(s2, 2);
        expect(remainingStages(s3)).toBe(0);
        expect(clearedStageCount(s3)).toBe(3);
        expect(isBarrierCleared(s3)).toBe(true);
        expect(getActiveFireStages(s3)).toEqual([]);
        expect(getClearedFireStages(s3)).toHaveLength(3);
    });
});

describe('fireBarrier extinguisher inventory & consumption', () => {
    it('counts and consumes one fire_extinguisher per call without mutating input', () => {
        const loot = [
            { id: 'baseball_bat', label: 'Baseball Bat', category: 'weapon' },
            { id: EXTINGUISHER_ITEM_ID, label: 'Fire Extinguisher', category: 'gear', pickupId: 'extinguisher' },
            { id: 'canned_food', label: 'Canned Food', category: 'food' },
            { id: EXTINGUISHER_ITEM_ID, label: 'Fire Extinguisher', category: 'gear', pickupId: 'extinguisher_h3' },
        ];

        expect(hasExtinguisher([])).toBe(false);
        expect(countCarriedExtinguishers(loot)).toBe(2);
        expect(hasExtinguisher(loot)).toBe(true);

        const r1 = consumeExtinguisher(loot);
        expect(r1.consumed).toBe(true);
        expect(r1.item.pickupId).toBe('extinguisher');
        expect(loot).toHaveLength(4); // non-mutating
        expect(r1.nextLoot).toHaveLength(3);
        expect(r1.nextLoot.map((i) => i.id)).toEqual(['baseball_bat', 'canned_food', EXTINGUISHER_ITEM_ID]);

        const r2 = consumeExtinguisher(r1.nextLoot);
        expect(r2.consumed).toBe(true);
        expect(r2.item.pickupId).toBe('extinguisher_h3');
        expect(countCarriedExtinguishers(r2.nextLoot)).toBe(0);

        const r3 = consumeExtinguisher(r2.nextLoot);
        expect(r3.consumed).toBe(false);
        expect(r3.item).toBeNull();
        expect(r3.nextLoot).toBe(r2.nextLoot);
    });
});

describe('fireBarrier prompt gating', () => {
    const northStandPoints = [
        { x: 1040, y: 2190, expectedId: 'fire-stage-1', expectedIndex: 0 },
        { x: 1200, y: 2125, expectedId: 'fire-stage-2', expectedIndex: 1 },
        { x: 1360, y: 2190, expectedId: 'fire-stage-3', expectedIndex: 2 },
    ];

    it('shows EXTINGUISH · JET-FUEL FIRE when near an un-cleared stage WITH an extinguisher', () => {
        const state = createFireBarrierState();
        for (const pt of northStandPoints) {
            const hit = findNearbyFireStage(state, pt.x, pt.y);
            expect(hit, `stage hit at ${pt.x},${pt.y}`).toBeTruthy();
            expect(hit.stage.id).toBe(pt.expectedId);
            expect(hit.stageIndex).toBe(pt.expectedIndex);
            const target = fireStagePromptTarget(hit, 1);
            expect(resolveInteractPrompt(target).text).toBe('EXTINGUISH · JET-FUEL FIRE');
        }
    });

    it('returns null without an extinguisher, at Start X, or on an already-cleared stage', () => {
        let state = createFireBarrierState();
        const hit = findNearbyFireStage(state, 1200, 2125);
        expect(hit).toBeTruthy();
        expect(fireStagePromptTarget(hit, 0)).toBeNull();
        expect(fireStagePromptTarget(hit, -1)).toBeNull();
        expect(fireStagePromptTarget(null, 1)).toBeNull();

        // Start X must never fire the extinguish prompt even while carrying one.
        expect(findNearbyFireStage(state, START_SPAWN.x, START_SPAWN.y)).toBeNull();

        // Clearing stage 2 prevents it from matching again when standing at stage 2's north point.
        state = extinguishStage(state, 1);
        expect(findNearbyFireStage(state, 1200, 2125)).toBeNull();
    });
});

describe('fireBarrier overworld collision breach & exit gate', () => {
    it('shrinks barrier radius at 1/3 and 2/3 and opens the south exit only at 3/3', () => {
        const base = buildOverworldGeometry();
        let state = createFireBarrierState();

        expect(barrierRadiusForRemaining(3)).toBe(120);
        expect(barrierRadiusForRemaining(2)).toBe(96);
        expect(barrierRadiusForRemaining(1)).toBe(76);
        expect(barrierRadiusForRemaining(0)).toBe(0);

        const g0 = applyFireBarrierToOverworld(base, state);
        expect(isOverworldWalkable(g0, 1200, 2255, PLAYER_RADIUS)).toBe(false);
        expect(g0.circles.find((c) => c.id === 'exit-fire-barrier').r).toBe(120);
        expect(findNearbyExitGate(state, 1200, 2255)).toBeNull();

        state = extinguishStage(state, 0);
        const g1 = applyFireBarrierToOverworld(base, state);
        expect(g1.circles.find((c) => c.id === 'exit-fire-barrier').r).toBe(96);
        expect(g1.rects.some((r) => r.id === 'crash-fuselage')).toBe(true);
        expect(isOverworldWalkable(g1, 1200, 2255, PLAYER_RADIUS)).toBe(false);
        expect(findNearbyExitGate(state, 1200, 2255)).toBeNull();

        state = extinguishStage(state, 1);
        const g2 = applyFireBarrierToOverworld(base, state);
        expect(g2.circles.find((c) => c.id === 'exit-fire-barrier').r).toBe(76);
        expect(isOverworldWalkable(g2, 1200, 2255, PLAYER_RADIUS)).toBe(false);
        expect(findNearbyExitGate(state, 1200, 2255)).toBeNull();

        state = extinguishStage(state, 2);
        const g3 = applyFireBarrierToOverworld(base, state);
        // Base geometry was not mutated.
        expect(base.circles.some((c) => c.id === 'exit-fire-barrier')).toBe(true);
        expect(base.rects.some((r) => r.id === 'crash-fuselage')).toBe(true);

        // At 3/3, center exit circle is open while fuselage flanks remain solid.
        expect(g3.circles.some((c) => c.id === 'exit-fire-barrier')).toBe(false);
        expect(g3.sightRects.some((s) => s.id === 'exit-fire-barrier')).toBe(false);
        expect(g3.rects.some((r) => r.id === 'crash-fuselage-west')).toBe(true);
        expect(g3.rects.some((r) => r.id === 'crash-fuselage-east')).toBe(true);
        expect(isOverworldWalkable(g3, 1200, 2255, PLAYER_RADIUS)).toBe(true);
        expect(isOverworldWalkable(g3, 1040, 2255, PLAYER_RADIUS)).toBe(false);
        expect(isOverworldWalkable(g3, 1360, 2255, PLAYER_RADIUS)).toBe(false);

        const exitHit = findNearbyExitGate(state, 1200, 2255);
        expect(exitHit).toBeTruthy();
        expect(exitHit.gate.id).toBe('south-exit');
        expect(resolveInteractPrompt(exitGatePromptTarget(exitHit)).text).toBe('LEAVE · MAIN ROAD');
    });
});

describe('fireBarrier smoke plumes', () => {
    it('advances progress smoothly and prunes expired plumes', () => {
        const plumes = [createSmokePlume({ x: 1040, y: 2255, now: 1000, durationMs: 1500, maxRadius: 96 })];
        const mid = smokePlumeProgress(plumes[0], 1750);
        expect(mid.t).toBeCloseTo(0.5);
        expect(mid.r).toBeGreaterThan(18);
        expect(mid.r).toBeLessThan(96);
        expect(mid.alpha).toBeCloseTo(0.5);

        expect(stepSmokePlumes(plumes, 2000)).toHaveLength(1);
        expect(stepSmokePlumes(plumes, 2500)).toHaveLength(0);
    });
});

describe('S15 SuburbsScene & HUD wiring invariants', () => {
    it('wires fireBarrier state, silent Tab/I before daypack, 15 Hz smoke FX, and end-card', () => {
        const scene = read('src/levels/suburbsScene.js');
        const hud = read('src/ui/suburbsHud.js');
        const hudCss = read('src/ui/suburbsHud.css');

        expect(scene).toContain("from './fireBarrier.js'");
        expect(scene).toContain('this.fireBarrierState = createFireBarrierState(CRASH_SITE.fireBarrier.stages)');
        expect(scene).toContain('_interactFireStage');
        expect(scene).toContain('_interactZoneExit');
        expect(scene).toContain('FIRE STAGE ${cleared}/${total} EXTINGUISHED');
        expect(scene).toContain('FIRE BARRIER CLEARED — ROAD TO ZONE 2 OPEN');
        expect(scene).toContain('getActiveFireStages(this.fireBarrierState)');
        expect(scene).toContain('stepSmokePlumes(this.smokePlumes, nowMs)');
        expect(scene).toContain('if (frame.toggleInventory && this.hud && hudLoadout(this.pickupState).hasPack)');
        expect(scene).not.toContain('POCKETS ONLY');

        expect(hud).toContain('data-ref="complete"');
        expect(hud).toContain('ROAD TO ZONE 2 OPEN');
        expect(hud).toContain('setComplete');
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
