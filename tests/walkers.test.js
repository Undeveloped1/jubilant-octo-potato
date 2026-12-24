import { describe, it, expect } from 'vitest';
import {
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
} from '../src/levels/walkers.js';
import { createNoisePulse } from '../src/levels/noisePulses.js';
import { buildOverworldGeometry, isOverworldWalkable } from '../src/levels/suburbsGeometry.js';
import {
    AMBIENT_SPAWNS,
    CENTER_ISLAND,
    START_SPAWN,
    SUBURBS_CUL_DE_SAC,
    ROADS,
} from '../src/levels/suburbsCulDeSac.js';
import { DUSK_VISION } from '../src/vision.js';

function runSteps(state, steps, dt, ctxOrFn) {
    const allEvents = [];
    for (let i = 0; i < steps; i++) {
        const ctx = typeof ctxOrFn === 'function' ? ctxOrFn(i) : ctxOrFn;
        allEvents.push(...stepWalkers(state, dt, ctx));
    }
    return allEvents;
}

describe('Walker definitions', () => {
    it('defines walker_a, walker_b, and walker_crawler with distinct tuning', () => {
        expect(Object.keys(WALKER_DEFS).sort()).toEqual(['walker_a', 'walker_b', 'walker_crawler']);
        expect(WALKER_DEFS.walker_a.stance).toBe('upright');
        expect(WALKER_DEFS.walker_b.stance).toBe('upright');
        expect(WALKER_DEFS.walker_crawler.stance).toBe('onAllFours');

        // All chase speeds remain slower than player overworld speed (210 px/s)
        for (const def of Object.values(WALKER_DEFS)) {
            expect(def.chaseSpeed).toBeGreaterThan(def.investigateSpeed);
            expect(def.investigateSpeed).toBeGreaterThan(def.patrolSpeed);
            expect(def.chaseSpeed).toBeLessThan(210);
            expect(def.radius).toBeGreaterThan(0);
            expect(def.sightRange).toBeGreaterThan(0);
        }

        // Crawler is slower, shorter-sighted, and quieter-hearing than walker_a
        expect(WALKER_DEFS.walker_crawler.chaseSpeed).toBeLessThan(WALKER_DEFS.walker_a.chaseSpeed);
        expect(WALKER_DEFS.walker_crawler.sightRange).toBeLessThan(WALKER_DEFS.walker_a.sightRange);
        expect(WALKER_DEFS.walker_crawler.hearingMultiplier).toBeLessThan(WALKER_DEFS.walker_a.hearingMultiplier);
    });

    it('falls back to walker_a for unknown types', () => {
        expect(getWalkerDef('unknown_type')).toBe(WALKER_DEFS.walker_a);
        expect(getWalkerDef(null)).toBe(WALKER_DEFS.walker_a);
    });
});

describe('L01 AMBIENT_SPAWNS invariants', () => {
    const geom = buildOverworldGeometry();
    const stem = ROADS.find((r) => r.id === 'entrance-stem').rect;

    it('exposes 8 ambient spawns on SUBURBS_CUL_DE_SAC.overworld.ambientSpawns', () => {
        expect(SUBURBS_CUL_DE_SAC.overworld.ambientSpawns).toBe(AMBIENT_SPAWNS);
        expect(AMBIENT_SPAWNS.length).toBe(8);
        const upright = AMBIENT_SPAWNS.filter((s) => s.type === 'walker_a' || s.type === 'walker_b');
        const crawlers = AMBIENT_SPAWNS.filter((s) => s.type === 'walker_crawler');
        expect(upright.length).toBe(7);
        expect(crawlers.length).toBe(1);
    });

    it('keeps every spawn walkable against overworld colliders', () => {
        const ids = new Set();
        for (const sp of AMBIENT_SPAWNS) {
            expect(ids.has(sp.id), `duplicate spawn id ${sp.id}`).toBe(false);
            ids.add(sp.id);
            const def = getWalkerDef(sp.type);
            expect(
                isOverworldWalkable(geom, sp.x, sp.y, def.radius),
                `${sp.id} (${sp.x}, ${sp.y}) is not walkable`
            ).toBe(true);
        }
    });

    it('keeps zero spawns in the entrance stem and all >= 550px from Start X', () => {
        for (const sp of AMBIENT_SPAWNS) {
            const inStem =
                sp.x >= stem.x &&
                sp.x <= stem.x + stem.w &&
                sp.y >= stem.y &&
                sp.y <= stem.y + stem.h;
            expect(inStem, `${sp.id} should not spawn in entrance stem`).toBe(false);
            const distFromStart = Math.hypot(sp.x - START_SPAWN.x, sp.y - START_SPAWN.y);
            expect(distFromStart, `${sp.id} too close to Start X (${distFromStart.toFixed(1)}px)`).toBeGreaterThanOrEqual(550);
        }
    });

    it('spreads upright walkers around both sides and far side of the center island', () => {
        const cx = CENTER_ISLAND.x;
        const cy = CENTER_ISLAND.y;
        expect(AMBIENT_SPAWNS.some((s) => s.y < cy - 250)).toBe(true); // north / far side
        expect(AMBIENT_SPAWNS.some((s) => s.x < cx - 300)).toBe(true); // west side
        expect(AMBIENT_SPAWNS.some((s) => s.x > cx + 300)).toBe(true); // east side
    });
});

describe('Behaviour state machine transitions', () => {
    it('transitions IDLE -> PATROL -> IDLE deterministically', () => {
        const state = createWalkerState([
            { id: 'w1', type: 'walker_a', x: 1000, y: 800, facing: 0, patrolRadius: 60 },
        ]);
        const w = state.walkers[0];
        expect(w.state).toBe(WALKER_STATES.IDLE);

        // Advance just past patrol pause (2.2s) to catch PATROL in flight
        runSteps(state, 24, 0.1, { playerPos: null });
        expect(w.state).toBe(WALKER_STATES.PATROL);
        expect(w.patrolTarget).toBeTruthy();

        // Advance step-by-step until it completes that patrol leg and returns to IDLE
        let returnedIdle = false;
        for (let i = 0; i < 60; i++) {
            stepWalkers(state, 0.1, { playerPos: null });
            if (w.state === WALKER_STATES.IDLE) {
                returnedIdle = true;
                break;
            }
        }
        expect(returnedIdle).toBe(true);
        expect(Math.hypot(w.x - w.homeX, w.y - w.homeY)).toBeLessThanOrEqual(70);
    });

    it('transitions IDLE -> ALERT -> INVESTIGATE -> LOST -> IDLE on noise pulse', () => {
        const state = createWalkerState([
            { id: 'w1', type: 'walker_a', x: 1000, y: 800, facing: Math.PI, patrolRadius: 0 },
        ]);
        const w = state.walkers[0];
        const pulse = createNoisePulse({ x: 1120, y: 800, radius: 220, loud: true, now: 0 });

        // First step at 500ms: pulse has expanded past 120px distance -> ALERT
        const evAlert = stepWalkers(state, 0.1, {
            playerPos: null,
            noisePulses: [pulse],
            nowMs: 500,
        });
        expect(w.state).toBe(WALKER_STATES.ALERT);
        expect(w.moving).toBe(false);
        expect(evAlert.some((e) => e.kind === 'alert')).toBe(true);

        // Same pulse must NOT re-trigger alert during subsequent steps
        const evInvestigate = runSteps(state, 6, 0.1, {
            playerPos: null,
            noisePulses: [pulse],
            nowMs: 600,
        });
        expect(w.state).toBe(WALKER_STATES.INVESTIGATE);
        expect(evInvestigate.some((e) => e.kind === 'investigate')).toBe(true);
        expect(evInvestigate.some((e) => e.kind === 'alert')).toBe(false);

        // Walker walks east to the noise origin and transitions to LOST
        const evLost = runSteps(state, 30, 0.1, {
            playerPos: null,
            noisePulses: [pulse],
            nowMs: 800,
        });
        expect(w.state).toBe(WALKER_STATES.LOST);
        expect(evLost.some((e) => e.kind === 'lost')).toBe(true);
        expect(Math.hypot(w.x - 1120, w.y - 800)).toBeLessThanOrEqual(WALKER_TUNING.investigateArriveDist + 2);

        // After lostDurationSec, returns to IDLE
        runSteps(state, 25, 0.1, { playerPos: null, noisePulses: [], nowMs: 2000 });
        expect(w.state).toBe(WALKER_STATES.IDLE);
        expect(w.targetX).toBeNull();
    });

    it('transitions IDLE -> CHASE -> LOST -> IDLE on sight and sight loss', () => {
        const state = createWalkerState([
            { id: 'w1', type: 'walker_a', x: 500, y: 500, facing: 0, patrolRadius: 0 },
        ]);
        const w = state.walkers[0];
        const player = { x: 640, y: 500 };

        const evChase = stepWalkers(state, 0.1, { playerPos: player, sightRects: [] });
        expect(w.state).toBe(WALKER_STATES.CHASE);
        expect(evChase.some((e) => e.kind === 'chase')).toBe(true);

        const startX = w.x;
        runSteps(state, 5, 0.1, { playerPos: player, sightRects: [] });
        expect(w.x).toBeGreaterThan(startX);

        // Player breaks LOS behind a solid sight-and-collision wall
        const wall = { x: w.x + 20, y: 400, width: 30, height: 200 };
        const wallGeom = { width: 2400, height: 2400, rects: [wall], circles: [] };
        const evLost = runSteps(state, 30, 0.1, { playerPos: player, sightRects: [wall], geom: wallGeom });
        expect(w.state).toBe(WALKER_STATES.LOST);
        expect(evLost.some((e) => e.kind === 'lost')).toBe(true);

        // Returns to IDLE after lostDurationSec
        runSteps(state, 25, 0.1, { playerPos: player, sightRects: [wall], geom: wallGeom });
        expect(w.state).toBe(WALKER_STATES.IDLE);
    });

    it('stops cleanly at chaseStopDist without overlapping player (no combat)', () => {
        const state = createWalkerState([
            { id: 'w1', type: 'walker_a', x: 500, y: 500, facing: 0, patrolRadius: 0 },
        ]);
        const w = state.walkers[0];
        const player = { x: 540, y: 500 };

        runSteps(state, 30, 0.1, { playerPos: player, sightRects: [] });
        const dist = Math.hypot(player.x - w.x, player.y - w.y);
        expect(dist).toBeGreaterThanOrEqual(WALKER_TUNING.chaseStopDist - 1);
        expect(w.moving).toBe(false);
    });
});

describe('Noise radius -> hearing gate', () => {
    it('ignores pulses whose current radius has not reached the walker yet', () => {
        const w = createWalker({ id: 'w1', type: 'walker_a', x: 180, y: 0 }, 0);
        const pulse = createNoisePulse({ x: 0, y: 0, radius: 220, loud: true, now: 0, duration: 1000 });

        // At t=0.05s, ease-out radius is ~31px (< 180px)
        expect(findHeardNoisePulse(w, [pulse], 50)).toBeNull();
        // At t=0.6s, ease-out radius is ~206px (>= 180px)
        expect(findHeardNoisePulse(w, [pulse], 600)).toBeTruthy();
        // At t=1.1s, pulse is expired
        expect(findHeardNoisePulse(w, [pulse], 1100)).toBeNull();
    });

    it('scales hearing distance by walker type (crawler quieter than walker_a)', () => {
        const walkerA = createWalker({ id: 'wa', type: 'walker_a', x: 180, y: 0 }, 0);
        const crawler = createWalker({ id: 'wc', type: 'walker_crawler', x: 180, y: 0 }, 1);
        const pulse = createNoisePulse({ x: 0, y: 0, radius: 200, loud: true, now: 0, duration: 1000 });

        // At t=0.9s, r ≈ 199.8px: walker_a (1.0x) hears it, crawler (0.72x ≈ 144px) does not
        expect(findHeardNoisePulse(walkerA, [pulse], 900)).toBeTruthy();
        expect(findHeardNoisePulse(crawler, [pulse], 900)).toBeNull();
    });
});

describe('Sight cone & LOS gating', () => {
    const w = createWalker({ id: 'w1', type: 'walker_a', x: 100, y: 100, facing: 0 }, 0);

    it('respects cone angle, range, and wall occlusion', () => {
        expect(canWalkerSeePoint(w, 220, 100, [])).toBe(true);   // straight ahead in range
        expect(canWalkerSeePoint(w, 220, 140, [])).toBe(true);   // inside ~71deg cone
        expect(canWalkerSeePoint(w, 100, 220, [])).toBe(false);  // 90deg off axis
        expect(canWalkerSeePoint(w, 20, 100, [])).toBe(false);   // behind walker
        expect(canWalkerSeePoint(w, 500, 100, [])).toBe(false);  // beyond sightRange

        const wall = { x: 150, y: 50, width: 20, height: 100 };
        expect(canWalkerSeePoint(w, 220, 100, [wall])).toBe(false); // occluded by wall
    });
});

describe('Collider-respecting movement', () => {
    const geom = buildOverworldGeometry();

    it('blocks and steers around the center island / houses without penetrating', () => {
        // Place walker just west of the center island oak/hedges, walking straight east
        const w = createWalker({ id: 'w1', type: 'walker_a', x: 1050, y: 1120, facing: 0 }, 0);
        for (let i = 0; i < 40; i++) {
            moveWalkerToward(w, 1400, 1120, WALKER_DEFS.walker_a.investigateSpeed, 0.1, geom);
            expect(isOverworldWalkable(geom, w.x, w.y, w.radius)).toBe(true);
        }
        // Made progress around/along obstacle instead of entering it
        expect(w.x).toBeGreaterThan(1060);
    });
});

describe('Camera culling', () => {
    it('filters active vs culled walkers using viewBounds + margin', () => {
        const walkers = [
            createWalker({ id: 'in', x: 500, y: 500 }),
            createWalker({ id: 'margin', x: 980, y: 500 }), // 80px outside right edge (within 140px margin)
            createWalker({ id: 'out', x: 1200, y: 500 }),   // 300px outside right edge
        ];
        const view = { x: 100, y: 200, width: 800, height: 600 };

        expect(isWalkerInCameraBounds(walkers[0], view, 140)).toBe(true);
        expect(isWalkerInCameraBounds(walkers[1], view, 140)).toBe(true);
        expect(isWalkerInCameraBounds(walkers[2], view, 140)).toBe(false);

        const { active, culled } = filterActiveWalkers(walkers, view, 140);
        expect(active.map((w) => w.id)).toEqual(['in', 'margin']);
        expect(culled.map((w) => w.id)).toEqual(['out']);
    });

    it('freezes off-screen walkers during stepWalkers while stepping on-screen ones', () => {
        const state = createWalkerState([
            { id: 'near', type: 'walker_a', x: 500, y: 500, facing: 0, patrolRadius: 0 },
            { id: 'far', type: 'walker_a', x: 1800, y: 1800, facing: 0, patrolRadius: 0 },
        ]);
        const pulseFar = createNoisePulse({ x: 1860, y: 1800, radius: 220, loud: true, now: 0 });
        const view = { x: 200, y: 200, width: 600, height: 400 };

        stepWalkers(state, 0.1, {
            playerPos: { x: 600, y: 500 },
            noisePulses: [pulseFar],
            nowMs: 500,
            viewBounds: view,
            cullMargin: 100,
        });

        expect(state.stats).toEqual({ total: 2, active: 1, culled: 1 });
        expect(state.walkers[0].active).toBe(true);
        expect(state.walkers[0].state).toBe(WALKER_STATES.CHASE);
        expect(state.walkers[1].active).toBe(false);
        expect(state.walkers[1].state).toBe(WALKER_STATES.IDLE);
        expect(state.walkers[1].stateTimer).toBe(0);
    });
});

describe('Proximity sound flags & acousticLabelFor hook', () => {
    it('returns unlabeled ripples for bare ears and wider labeled pings for headset', () => {
        const near = createWalker({ id: 'near', type: 'walker_a', x: 200, y: 0 }, 0);
        near.moving = true;
        near.state = WALKER_STATES.PATROL;

        const mid = createWalker({ id: 'mid', type: 'walker_b', x: 350, y: 0 }, 1);
        mid.moving = true;
        mid.state = WALKER_STATES.CHASE;

        const bareFlags = collectSoundFlags([near, mid], {
            playerPos: { x: 0, y: 0 },
            aimAngle: Math.PI, // facing away so walkers are behind player
            coneRange: 360,
            hasHeadset: false,
        });
        expect(bareFlags.length).toBe(1);
        expect(bareFlags[0].walkerId).toBe('near');
        expect(bareFlags[0].label).toBeNull();

        const headsetFlags = collectSoundFlags([near, mid], {
            playerPos: { x: 0, y: 0 },
            aimAngle: Math.PI,
            coneRange: 360,
            hasHeadset: true,
        });
        expect(headsetFlags.length).toBe(2);
        expect(headsetFlags[0].label).toBe('SHAMBLE');
        expect(headsetFlags[1].label).toBe('GROAN');
        expect(DUSK_VISION.HEADSET_HEARING_RADIUS).toBeGreaterThan(350);
    });

    it('hides sound flags for walkers inside the player vision cone and caps total at 12', () => {
        const inCone = createWalker({ id: 'seen', type: 'walker_a', x: 180, y: 0 }, 0);
        inCone.moving = true;
        expect(collectSoundFlags([inCone], {
            playerPos: { x: 0, y: 0 },
            aimAngle: 0,
            coneRange: 360,
            hasHeadset: true,
        })).toEqual([]);

        const crowd = Array.from({ length: 16 }, (_, i) => {
            const w = createWalker({ id: `w${i}`, type: 'walker_a', x: -120 - i * 5, y: 0 }, i);
            w.moving = true;
            return w;
        });
        const flags = collectSoundFlags(crowd, {
            playerPos: { x: 0, y: 0 },
            aimAngle: 0,
            coneRange: 360,
            hasHeadset: true,
        });
        expect(flags.length).toBe(12);
        expect(walkerAcousticLabel(crowd[0])).toBe('SHAMBLE');
    });
});
