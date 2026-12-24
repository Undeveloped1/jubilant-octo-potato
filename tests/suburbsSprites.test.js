import { describe, it, expect, vi } from 'vitest';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import {
    ATLAS_KEY,
    CHARACTER_SHEET_KEY,
    CHARACTER_SHEET_PATH,
    ATLAS_LAYOUT,
    ATLAS_FRAMES,
    getAtlasFrame,
    buildAtlasCanvas,
    registerSuburbsAtlas,
} from '../src/levels/suburbsAtlas.js';
import {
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
    playerWeaponKey,
    resolvePlayerFrame,
    resolveWalkerDownFrame,
    resolveWalkerFrame,
    isNeighborBodyLooted,
    resolveNeighborBodyFrame,
    resolveDeadCopFrame,
} from '../src/levels/suburbsSprites.js';
import { createPickupState, takePickup } from '../src/levels/tutorialPickups.js';
import { createDeadCopBody } from '../src/levels/firearm.js';
import { createCombatState } from '../src/levels/combat.js';
import { createFirearmState } from '../src/levels/firearm.js';
import { WALKER_STATES, createWalker } from '../src/levels/walkers.js';

const root = process.cwd();
const read = (p) => readFileSync(resolve(root, p), 'utf8');

describe('S13b art artifacts & manifest packing', () => {
    it('writes non-empty PNG sheet, JSON manifest, and contact sheet on disk', () => {
        const sheetPng = resolve(root, 'public/assets/sprites/suburbs_characters.png');
        const sheetJson = resolve(root, 'public/assets/sprites/suburbs_characters.json');
        const contactPng = resolve(root, 'docs/art/S13B_CONTACT_SHEET.png');

        for (const p of [sheetPng, sheetJson, contactPng]) {
            expect(existsSync(p), `missing ${p}`).toBe(true);
            expect(statSync(p).size, `empty ${p}`).toBeGreaterThan(1000);
        }

        // PNG magic bytes
        const pngHeader = readFileSync(sheetPng).subarray(0, 8);
        expect([...pngHeader]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
        const contactHeader = readFileSync(contactPng).subarray(0, 8);
        expect([...contactHeader]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    });

    it('contains all 46 exact S13 manifest frames inside suburbs_atlas matching JSON rects 1:1', () => {
        expect(PLAYER_UNARMED_FRAMES).toHaveLength(5);
        expect(PLAYER_BAT_FRAMES).toHaveLength(7);
        expect(PLAYER_PISTOL_FRAMES).toHaveLength(7);
        expect(PLAYER_HIT_FRAMES).toHaveLength(1);
        expect(WALKER_A_FRAMES).toHaveLength(8);
        expect(WALKER_B_FRAMES).toHaveLength(8);
        expect(CRAWLER_FRAMES).toHaveLength(6);
        expect(BODY_NEIGHBOR_FRAMES).toHaveLength(2);
        expect(BODY_COP_FRAMES).toHaveLength(2);
        expect(CHARACTER_FRAMES).toHaveLength(42);
        expect(BODY_FRAMES).toHaveLength(4);
        expect(S13_ALL_FRAMES).toHaveLength(46);

        // Must use crawler_* frame names, not walker_crawler_*
        for (const name of CRAWLER_FRAMES) {
            expect(name.startsWith('crawler_')).toBe(true);
            expect(name.startsWith('walker_crawler_')).toBe(false);
        }

        // Fits cleanly within 1024x1024 single atlas budget
        expect(ATLAS_LAYOUT.width).toBe(1024);
        expect(ATLAS_LAYOUT.height).toBeLessThanOrEqual(1024);

        const manifest = JSON.parse(read('public/assets/sprites/suburbs_characters.json'));
        expect(Object.keys(manifest.frames)).toHaveLength(46);

        for (const name of S13_ALL_FRAMES) {
            const atlasFrame = getAtlasFrame(name);
            expect(atlasFrame, `atlas frame ${name}`).toBeTruthy();
            const jsonEntry = manifest.frames[name];
            expect(jsonEntry, `json frame ${name}`).toBeTruthy();
            expect(atlasFrame.x).toBe(jsonEntry.frame.x);
            expect(atlasFrame.y).toBe(jsonEntry.frame.y);
            expect(atlasFrame.w).toBe(jsonEntry.frame.w);
            expect(atlasFrame.h).toBe(jsonEntry.frame.h);

            if (BODY_FRAMES.includes(name)) {
                expect(atlasFrame.w).toBe(128);
                expect(atlasFrame.h).toBe(96);
            } else {
                expect(atlasFrame.w).toBe(96);
                expect(atlasFrame.h).toBe(96);
            }
        }
    });

    it('composites the preloaded character sheet image into the single suburbs_atlas texture', () => {
        const fakeSheetImg = { tag: 'sheet-img' };
        const drawImage = vi.fn();
        const ops = [];
        const ctx = {
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            globalAlpha: 1,
            drawImage,
            save: () => ops.push('save'),
            restore: () => ops.push('restore'),
            translate: () => ops.push('translate'),
            beginPath: () => ops.push('beginPath'),
            closePath: () => ops.push('closePath'),
            moveTo: () => ops.push('moveTo'),
            lineTo: () => ops.push('lineTo'),
            quadraticCurveTo: () => ops.push('quadraticCurveTo'),
            arc: () => ops.push('arc'),
            fill: () => ops.push('fill'),
            stroke: () => ops.push('stroke'),
            fillRect: () => ops.push('fillRect'),
            strokeRect: () => ops.push('strokeRect'),
        };
        const canvas = { width: 0, height: 0, getContext: () => ctx };
        const doc = { createElement: () => canvas };

        buildAtlasCanvas(doc, fakeSheetImg);
        expect(drawImage).toHaveBeenCalledTimes(1);
        expect(drawImage).toHaveBeenCalledWith(fakeSheetImg, 0, 0);

        const tex = { add: vi.fn() };
        const sheetTex = { getSourceImage: vi.fn(() => fakeSheetImg) };
        const textures = {
            exists: vi.fn((k) => k === CHARACTER_SHEET_KEY),
            get: vi.fn((k) => (k === CHARACTER_SHEET_KEY ? sheetTex : tex)),
            addCanvas: vi.fn(() => tex),
            remove: vi.fn(),
        };
        const scene = { textures, sys: { game: { canvas: { ownerDocument: doc } } } };
        registerSuburbsAtlas(scene);
        expect(textures.addCanvas).toHaveBeenCalledTimes(1);
        expect(textures.addCanvas.mock.calls[0][0]).toBe(ATLAS_KEY);
        expect(tex.add).toHaveBeenCalledTimes(ATLAS_FRAMES.length);
        expect(textures.remove).toHaveBeenCalledWith(CHARACTER_SHEET_KEY);
    });
});

describe('Player sprite state → frame mapping', () => {
    it('selects weapon state keys from hudLoadout', () => {
        expect(playerWeaponKey({ hasMelee: false, hasFirearm: false })).toBe('unarmed');
        expect(playerWeaponKey({ hasMelee: true, hasFirearm: false })).toBe('bat');
        expect(playerWeaponKey({ hasMelee: true, hasFirearm: true })).toBe('pistol');
        expect(playerWeaponKey({ hasMelee: false, hasFirearm: true })).toBe('pistol');
    });

    it('maps idle, walk cycle, swing, aim, fire, and hit frames deterministically', () => {
        const unarmed = { hasMelee: false, hasFirearm: false };
        const bat = { hasMelee: true, hasFirearm: false };
        const pistol = { hasMelee: true, hasFirearm: true };

        expect(resolvePlayerFrame({ loadout: unarmed, moving: false })).toBe('player_unarmed_idle');
        expect(resolvePlayerFrame({ loadout: unarmed, moving: true, walkPhaseSec: 0.01 })).toBe('player_unarmed_walk_01');
        expect(resolvePlayerFrame({ loadout: unarmed, moving: true, walkPhaseSec: 0.2 })).toBe('player_unarmed_walk_02');
        expect(resolvePlayerFrame({ loadout: unarmed, moving: true, walkPhaseSec: 0.35 })).toBe('player_unarmed_walk_03');
        expect(resolvePlayerFrame({ loadout: unarmed, moving: true, walkPhaseSec: 0.45 })).toBe('player_unarmed_walk_04');

        expect(resolvePlayerFrame({ loadout: bat, moving: false })).toBe('player_bat_idle');
        expect(resolvePlayerFrame({ loadout: bat, moving: true, walkPhaseSec: 0.01 })).toBe('player_bat_walk_01');

        const cs = createCombatState();
        cs.activeSlash = { startMs: 1000, durationMs: 200 };
        expect(resolvePlayerFrame({ loadout: bat, combatState: cs, nowMs: 1040 })).toBe('player_bat_swing_01');
        expect(resolvePlayerFrame({ loadout: bat, combatState: cs, nowMs: 1140 })).toBe('player_bat_swing_02');

        cs.activeSlash = null;
        expect(resolvePlayerFrame({ loadout: pistol, moving: false, isAiming: false })).toBe('player_pistol_idle');
        expect(resolvePlayerFrame({ loadout: pistol, moving: false, isAiming: true })).toBe('player_pistol_aim');
        expect(resolvePlayerFrame({ loadout: pistol, moving: true, isAiming: true, walkPhaseSec: 0.01 })).toBe('player_pistol_walk_01');

        const fs = createFirearmState({ equipped: true, loaded: 2 });
        fs.lastShotMs = 2000;
        expect(resolvePlayerFrame({ loadout: pistol, firearmState: fs, nowMs: 2050 })).toBe('player_pistol_fire');
        expect(resolvePlayerFrame({ loadout: pistol, firearmState: fs, nowMs: 2200 })).toBe('player_pistol_idle');

        // player_hit overrides weapon / swing / fire during initial recoil window
        cs.damageFlashUntilMs = 2260;
        expect(resolvePlayerFrame({ loadout: pistol, firearmState: fs, combatState: cs, nowMs: 2050 })).toBe('player_hit');
        // After 140ms recoil window expires, returns to weapon frame
        expect(resolvePlayerFrame({ loadout: pistol, firearmState: fs, combatState: cs, nowMs: 2180 })).toBe('player_pistol_idle');
    });
});

describe('Walker sprite state → frame mapping', () => {
    it('maps walker_a, walker_b, and walker_crawler across idle/walk/lunge/bite/hit/down', () => {
        const wa = createWalker({ id: 'wa', type: 'walker_a', x: 100, y: 100 }, 0);
        const wb = createWalker({ id: 'wb', type: 'walker_b', x: 100, y: 100 }, 1);
        const cr = createWalker({ id: 'cr', type: 'walker_crawler', x: 100, y: 100 }, 2);

        expect(resolveWalkerFrame(wa)).toBe('walker_a_idle');
        expect(resolveWalkerFrame(wb)).toBe('walker_b_idle');
        expect(resolveWalkerFrame(cr)).toBe('crawler_idle');

        wa.moving = true;
        wb.moving = true;
        cr.moving = true;
        expect(WALKER_A_FRAMES).toContain(resolveWalkerFrame(wa, { animTimeSec: 0.3 }));
        expect(resolveWalkerFrame(wa, { animTimeSec: 0.3 })).toMatch(/^walker_a_walk_0[1-4]$/);
        expect(resolveWalkerFrame(wb, { animTimeSec: 0.3 })).toMatch(/^walker_b_walk_0[1-4]$/);
        expect(resolveWalkerFrame(cr, { animTimeSec: 0.3 })).toMatch(/^crawler_crawl_0[1-3]$/);

        // Close chase triggers lunge / bite
        wa.state = WALKER_STATES.CHASE;
        wb.state = WALKER_STATES.CHASE;
        cr.state = WALKER_STATES.CHASE;
        const nearPlayer = { x: 130, y: 100 };
        expect(resolveWalkerFrame(wa, { playerPos: nearPlayer })).toBe('walker_a_lunge');
        expect(resolveWalkerFrame(wb, { playerPos: nearPlayer })).toBe('walker_b_lunge');
        expect(resolveWalkerFrame(cr, { playerPos: nearPlayer })).toBe('crawler_bite');

        // Hit / stagger overrides lunge (crawler holds idle since manifest has no crawler_hit)
        wa.hitFlashUntilMs = 500;
        wb.staggerTimer = 0.2;
        cr.hitFlashUntilMs = 500;
        expect(resolveWalkerFrame(wa, { nowMs: 400, playerPos: nearPlayer })).toBe('walker_a_hit');
        expect(resolveWalkerFrame(wb, { nowMs: 400, playerPos: nearPlayer })).toBe('walker_b_hit');
        expect(resolveWalkerFrame(cr, { nowMs: 400, playerPos: nearPlayer })).toBe('crawler_idle');

        // Dead overrides everything
        wa.dead = true;
        wb.dead = true;
        cr.dead = true;
        expect(resolveWalkerFrame(wa, { nowMs: 400 })).toBe('walker_a_down');
        expect(resolveWalkerFrame(wb, { nowMs: 400 })).toBe('walker_b_down');
        expect(resolveWalkerFrame(cr, { nowMs: 400 })).toBe('crawler_down');
        expect(resolveWalkerDownFrame('walker_a')).toBe('walker_a_down');
        expect(resolveWalkerDownFrame('walker_b')).toBe('walker_b_down');
        expect(resolveWalkerDownFrame('walker_crawler')).toBe('crawler_down');
    });
});

describe('Body frame swap gating', () => {
    it('swaps body_neighbor only after BOTH daypack_small and flashlight are taken', () => {
        let ps = createPickupState();
        expect(isNeighborBodyLooted(ps)).toBe(false);
        expect(resolveNeighborBodyFrame(ps)).toBe('body_neighbor_unlooted');

        ps = takePickup(ps, 'daypack_small');
        expect(isNeighborBodyLooted(ps)).toBe(false);
        expect(resolveNeighborBodyFrame(ps)).toBe('body_neighbor_unlooted');

        ps = takePickup(ps, 'flashlight');
        expect(isNeighborBodyLooted(ps)).toBe(true);
        expect(resolveNeighborBodyFrame(ps)).toBe('body_neighbor_looted');

        // Neighbor body sits in the H9 driveway beside the minivan (1490, 2100)
        expect(NEIGHBOR_BODY_PLACEMENT.x).toBeGreaterThan(1350);
        expect(NEIGHBOR_BODY_PLACEMENT.x).toBeLessThan(1500);
        expect(NEIGHBOR_BODY_PLACEMENT.y).toBeGreaterThan(2080);
        expect(NEIGHBOR_BODY_PLACEMENT.y).toBeLessThan(2180);
    });

    it('swaps body_cop_unlooted → body_cop_looted when corpse loot is emptied', () => {
        const cop = createDeadCopBody();
        expect(resolveDeadCopFrame(cop)).toBe('body_cop_unlooted');

        cop.loot.items = [cop.loot.items[0]];
        expect(resolveDeadCopFrame(cop)).toBe('body_cop_unlooted');

        cop.loot.items = [];
        cop.state = 'empty';
        expect(resolveDeadCopFrame(cop)).toBe('body_cop_looted');
    });
});

describe('S13b SuburbsScene wiring invariants', () => {
    it('preloads character sheet, wires player/walker/body atlas sprites, and removes placeholders', () => {
        const scene = read('src/levels/suburbsScene.js');

        expect(scene).toContain('CHARACTER_SHEET_KEY');
        expect(scene).toContain('CHARACTER_SHEET_PATH');
        expect(scene).toContain('preload()');
        expect(scene).toContain('this.load.image(CHARACTER_SHEET_KEY, CHARACTER_SHEET_PATH)');

        // Player sprite replaces 20px circle + 18px aim line
        expect(scene).toContain('this._playerSprite = this.add.image(');
        expect(scene).toContain('this._playerSprite.setRotation(this.aimAngle)');
        expect(scene).toContain('resolvePlayerFrame(');
        expect(scene).not.toContain('pg.fillCircle(x, y, PLAYER_RADIUS)');
        expect(scene).not.toContain('pg.lineBetween(x, y, x + Math.cos(this.aimAngle) * 18');

        // Pooled walker sprites with cone alpha + _down corpses at depth 1
        expect(scene).toContain('this._walkerLayer = this.add.container(0, 0).setDepth(6)');
        expect(scene).toContain('this._downWalkerLayer = this.add.container(0, 0).setDepth(1)');
        expect(scene).toContain('_syncWalkerSprites(');
        expect(scene).toContain('resolveWalkerFrame(');
        expect(scene).toContain('resolveWalkerDownFrame(');
        expect(scene).toContain('const alpha = inCone ? 1.0 : 0.55;');

        // Layer 2 bodies replace placeholder body circles & pulsing glow rings
        expect(scene).toContain('this._deadCopSprite = this.add.image(');
        expect(scene).toContain('this._neighborBodySprite = this.add.image(');
        expect(scene).toContain('resolveDeadCopFrame(');
        expect(scene).toContain('resolveNeighborBodyFrame(');
        expect(scene).toContain('SPRITE_DISPLAY_SIZE.body_cop');
        expect(scene).toContain('SPRITE_DISPLAY_SIZE.body_neighbor');
        expect(CHARACTER_SHEET_PATH).toBe('assets/sprites/suburbs_characters.png');
    });
});
