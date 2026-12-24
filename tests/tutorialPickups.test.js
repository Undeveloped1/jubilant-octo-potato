import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    TUTORIAL_PICKUPS,
    DEFAULT_PICKUP_RADIUS,
    getPickupById,
    createPickupState,
    isPickupTaken,
    takePickup,
    hudLoadout,
    pickupsForContext,
    resolvePickupPosition,
    findNearbyPickup,
    pickupPromptTarget,
    pickupToCollectedLootEntry,
} from '../src/levels/tutorialPickups.js';
import {
    LOOT_ITEMS,
    populateHouseFloor,
    buildPopulationCollisionGeom,
} from '../src/levels/roomArchetypes.js';
import {
    ATLAS_FRAMES,
    PICKUP_SPRITES,
    getAtlasFrame,
    pickupFrameName,
} from '../src/levels/suburbsAtlas.js';
import { HOUSES, VEHICLES } from '../src/levels/suburbsCulDeSac.js';
import { getFloorPlan } from '../src/levels/floorPlans.js';
import {
    buildOverworldGeometry,
    buildFloorGeometry,
    isOverworldWalkable,
    isFloorWalkable,
    roomAtPixel,
    INTERIOR_SCALE,
    PLAYER_RADIUS,
} from '../src/levels/suburbsGeometry.js';
import { resolveInteractPrompt } from '../src/ui/interactPrompt.js';
import { createTouchControls } from '../src/ui/touchControls.js';

const root = resolve(__dirname, '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

function makeTouchDoc() {
    class FakeEl {
        constructor(tag) {
            this.tagName = String(tag).toUpperCase();
            this.children = [];
            this.parentNode = null;
            this.attributes = {};
            this._classes = new Set();
            this.hidden = false;
            this.listeners = {};
            this.style = {};
            this.classList = {
                add: (...cs) => cs.forEach((c) => this._classes.add(c)),
                remove: (...cs) => cs.forEach((c) => this._classes.delete(c)),
                contains: (c) => this._classes.has(c),
                toggle: (c, force) => {
                    if (force === undefined) {
                        if (this._classes.has(c)) this._classes.delete(c);
                        else this._classes.add(c);
                    } else if (force) this._classes.add(c);
                    else this._classes.delete(c);
                },
            };
        }
        set innerHTML(_v) {
            // Minimal fixture for the elements createTouchControls queries.
            const make = (cls, action) => {
                const el = new FakeEl('div');
                el.className = cls;
                if (action) el.attributes['data-action'] = action;
                return el;
            };
            const moveZone = make('tc-zone tc-zone-move');
            moveZone.appendChild(make('tc-stick tc-stick-move'));
            moveZone.appendChild(make('tc-stick-knob'));
            const aimZone = make('tc-zone tc-zone-aim');
            aimZone.appendChild(make('tc-stick tc-stick-aim'));
            aimZone.appendChild(make('tc-stick-knob'));
            this.packBtn = make('tc-pill tc-btn-inventory', 'toggleInventory');
            this.pauseBtn = make('tc-pill tc-btn-pause', 'pause');
            this.dodgeBtn = make('tc-btn tc-btn-dodge', 'dodge');
            this.reloadBtn = make('tc-btn tc-btn-reload', 'reload');
            this.children = [moveZone, aimZone, this.packBtn, this.pauseBtn, this.dodgeBtn, this.reloadBtn];
            for (const c of this.children) c.parentNode = this;
        }
        get className() { return [...this._classes].join(' '); }
        set className(v) {
            this._classes = new Set(String(v).split(/\s+/).filter(Boolean));
        }
        setAttribute(k, v) {
            this.attributes[k] = String(v);
            if (k === 'hidden') this.hidden = true;
        }
        removeAttribute(k) {
            delete this.attributes[k];
            if (k === 'hidden') this.hidden = false;
        }
        getAttribute(k) {
            return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
        }
        appendChild(c) {
            c.parentNode = this;
            this.children.push(c);
            return c;
        }
        addEventListener(type, fn) {
            (this.listeners[type] ||= []).push(fn);
        }
        removeEventListener(type, fn) {
            this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn);
        }
        querySelector(sel) {
            const cls = String(sel).replace(/^\./, '');
            const walk = (n) => {
                for (const c of n.children) {
                    if (c.classList.contains(cls)) return c;
                    const hit = walk(c);
                    if (hit) return hit;
                }
                return null;
            };
            return walk(this);
        }
        remove() {
            if (this.parentNode) {
                this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
                this.parentNode = null;
            }
        }
    }
    const body = new FakeEl('body');
    return {
        body,
        createElement: (t) => new FakeEl(t),
        getElementById: (id) => body.children.find((c) => c.id === id) || null,
    };
}

describe('tutorialPickups data validity & atlas coverage', () => {
    it('defines exactly the 7 L01 starter pickups with unique IDs and valid fields', () => {
        expect(TUTORIAL_PICKUPS).toHaveLength(7);
        const ids = TUTORIAL_PICKUPS.map((p) => p.id);
        expect(new Set(ids).size).toBe(7);
        expect(ids).toEqual(['daypack_small', 'flashlight', 'bat', 'headset', 'extinguisher', 'extinguisher_h3', 'extinguisher_h5']);

        for (const p of TUTORIAL_PICKUPS) {
            expect(p.label).toBeTruthy();
            expect(p.itemId).toBeTruthy();
            expect(p.category).toBeTruthy();
            expect(p.kind).toBe('pickup');
            expect(p.placement).toBeTruthy();
            expect(p.pickupRadius).toBeGreaterThan(0);
            expect(p.onPickup).toBeTruthy();
            expect(getAtlasFrame(p.atlasFrame), `atlas frame ${p.atlasFrame}`).toBeTruthy();
        }
    });

    it('reuses roomArchetypes LOOT_ITEMS ids where applicable', () => {
        expect(getPickupById('daypack_small').itemId).toBe('daypack_small');
        expect(LOOT_ITEMS.daypack_small).toBeTruthy();
        expect(getPickupById('flashlight').itemId).toBe('flashlight');
        expect(LOOT_ITEMS.flashlight).toBeTruthy();
        expect(getPickupById('bat').itemId).toBe('baseball_bat');
        expect(LOOT_ITEMS.baseball_bat).toBeTruthy();
        expect(getPickupById('extinguisher').itemId).toBe('fire_extinguisher');
        expect(LOOT_ITEMS.fire_extinguisher).toBeTruthy();
    });

    it('packs every pickup sprite into suburbs_atlas and resolves frame fallbacks', () => {
        expect(PICKUP_SPRITES).toHaveLength(5);
        for (const name of PICKUP_SPRITES) {
            const frame = getAtlasFrame(name);
            expect(frame).toBeTruthy();
            expect(frame.kind).toBe('pickup');
            expect(pickupFrameName(name)).toBe(name);
        }
        expect(pickupFrameName(getPickupById('bat'))).toBe('pickup_bat');
        expect(pickupFrameName('does_not_exist')).toBe('pickup_daypack');
        expect(ATLAS_FRAMES.filter((f) => f.kind === 'pickup')).toHaveLength(5);
    });
});

describe('tutorialPickups placement & walkability', () => {
    it('places daypack_small and flashlight walkable beside the H9 driveway minivan', () => {
        const owGeom = buildOverworldGeometry();
        const minivan = VEHICLES.find((v) => v.id === 'driveway-minivan-h9');
        expect(minivan).toBeTruthy();

        const pack = getPickupById('daypack_small');
        const light = getPickupById('flashlight');
        for (const p of [pack, light]) {
            expect(p.placement.scope).toBe('overworld');
            const pos = resolvePickupPosition(p);
            const dist = Math.hypot(pos.x - minivan.x, pos.y - minivan.y);
            expect(dist).toBeGreaterThanOrEqual(50);
            expect(dist).toBeLessThanOrEqual(120);
            expect(isOverworldWalkable(owGeom, pos.x, pos.y, PLAYER_RADIUS), `${p.id} walkable`).toBe(true);
        }
        const separation = Math.hypot(
            pack.placement.x - light.placement.x,
            pack.placement.y - light.placement.y
        );
        expect(separation).toBeGreaterThanOrEqual(20);
    });

    it('places bat (H1), extinguishers (H1 kitchen, H3 garage, H5 kitchen), and headset (H8) on walkable populated floor space', () => {
        const checks = [
            { id: 'bat', houseId: 'H1', floor: 1, roomId: 'great-room' },
            { id: 'extinguisher', houseId: 'H1', floor: 1, roomId: 'kitchen' },
            { id: 'extinguisher_h3', houseId: 'H3', floor: 1, roomId: 'garage' },
            { id: 'extinguisher_h5', houseId: 'H5', floor: 1, roomId: 'kitchen' },
            { id: 'headset', houseId: 'H8', floor: 1, roomId: 'great-room' },
        ];
        for (const chk of checks) {
            const p = getPickupById(chk.id);
            expect(p.placement.scope).toBe('interior');
            expect(p.placement.houseId).toBe(chk.houseId);
            expect(p.placement.floor).toBe(chk.floor);
            expect(p.placement.roomId).toBe(chk.roomId);

            const house = HOUSES.find((h) => h.id === chk.houseId);
            const plan = getFloorPlan(house.template, house.mirrored);
            const baseGeom = buildFloorGeometry(plan, chk.floor, INTERIOR_SCALE);
            const pop = populateHouseFloor(house, baseGeom, chk.floor);
            const collision = buildPopulationCollisionGeom(baseGeom, pop);

            const pos = resolvePickupPosition(p, collision);
            expect(pos, `${chk.id} pos`).toBeTruthy();
            const room = roomAtPixel(baseGeom, pos.x, pos.y);
            expect(room && room.id, `${chk.id} room`).toBe(chk.roomId);
            expect(isFloorWalkable(collision, pos.x, pos.y, PLAYER_RADIUS), `${chk.id} walkable`).toBe(true);
        }
    });
});

describe('tutorialPickups state transitions, persistence & hudLoadout', () => {
    it('tracks taken state immutably, idempotently, and ignores unknown IDs', () => {
        const s0 = createPickupState();
        expect(isPickupTaken(s0, 'daypack_small')).toBe(false);
        expect(isPickupTaken(null, 'daypack_small')).toBe(false);

        const sUnknown = takePickup(s0, 'no_such_pickup');
        expect(sUnknown).toBe(s0);

        const s1 = takePickup(s0, 'daypack_small');
        expect(s1).not.toBe(s0);
        expect(isPickupTaken(s0, 'daypack_small')).toBe(false);
        expect(isPickupTaken(s1, 'daypack_small')).toBe(true);

        const s1Again = takePickup(s1, 'daypack_small');
        expect(s1Again).toBe(s1);

        // Set compatibility
        expect(isPickupTaken(new Set(['flashlight']), 'flashlight')).toBe(true);
    });

    it('filters pickups by active context and preserves taken state across house transitions', () => {
        let state = createPickupState();
        expect(pickupsForContext({ mode: 'overworld' }, state).map((p) => p.id)).toEqual(['daypack_small', 'flashlight']);
        expect(pickupsForContext({ mode: 'interior', houseId: 'H1', floorNumber: 1 }, state).map((p) => p.id)).toEqual(['bat', 'extinguisher']);
        expect(pickupsForContext({ mode: 'interior', houseId: 'H3', floorNumber: 1 }, state).map((p) => p.id)).toEqual(['extinguisher_h3']);
        expect(pickupsForContext({ mode: 'interior', houseId: 'H5', floorNumber: 1 }, state).map((p) => p.id)).toEqual(['extinguisher_h5']);
        expect(pickupsForContext({ mode: 'interior', houseId: 'H8', floorNumber: 1 }, state).map((p) => p.id)).toEqual(['headset']);
        expect(pickupsForContext({ mode: 'interior', houseId: 'H8', floorNumber: 2 }, state)).toEqual([]);

        state = takePickup(state, 'daypack_small');
        state = takePickup(state, 'bat');
        // Switching contexts keeps taken state intact.
        expect(pickupsForContext({ mode: 'interior', houseId: 'H1', floorNumber: 1 }, state).map((p) => p.id)).toEqual(['extinguisher']);
        expect(pickupsForContext({ mode: 'overworld' }, state).map((p) => p.id)).toEqual(['flashlight']);
    });

    it('gates progressive HUD loadout cleanly (no pack at spawn, no firearm in L01)', () => {
        let state = createPickupState();
        expect(hudLoadout(state)).toEqual({
            hasPack: false,
            hasMelee: false,
            hasFirearm: false,
            hasHeadset: false,
        });

        state = takePickup(state, 'flashlight');
        expect(hudLoadout(state).hasPack).toBe(false);

        state = takePickup(state, 'daypack_small');
        expect(hudLoadout(state)).toEqual({
            hasPack: true,
            hasMelee: false,
            hasFirearm: false,
            hasHeadset: false,
        });

        state = takePickup(state, 'bat');
        expect(hudLoadout(state).hasMelee).toBe(true);

        state = takePickup(state, 'headset');
        expect(hudLoadout(state).hasHeadset).toBe(true);

        state = takePickup(state, 'extinguisher');
        expect(hudLoadout(state)).toEqual({
            hasPack: true,
            hasMelee: true,
            hasFirearm: false,
            hasHeadset: true,
        });
    });
});

describe('tutorialPickups proximity, prompts & collectedLoot conversion', () => {
    it('finds the closest untaken pickup within reach and ignores taken/far ones', () => {
        const pack = getPickupById('daypack_small');
        const light = getPickupById('flashlight');
        let state = createPickupState();

        const nearPack = findNearbyPickup({ mode: 'overworld' }, pack.placement.x + 4, pack.placement.y, state);
        expect(nearPack && nearPack.pickup.id).toBe('daypack_small');

        const nearLight = findNearbyPickup({ mode: 'overworld' }, light.placement.x, light.placement.y + 4, state);
        expect(nearLight && nearLight.pickup.id).toBe('flashlight');

        // Taking daypack lets flashlight resolve when standing at the old daypack spot.
        state = takePickup(state, 'daypack_small');
        const fallback = findNearbyPickup({ mode: 'overworld' }, pack.placement.x, pack.placement.y, state);
        expect(fallback && fallback.pickup.id).toBe('flashlight');

        // Far away returns null.
        expect(findNearbyPickup({ mode: 'overworld' }, 0, 0, state)).toBeNull();
        expect(DEFAULT_PICKUP_RADIUS).toBe(54);
    });

    it('formats Contextual Interact Popup labels as PICK UP · <LABEL>', () => {
        expect(resolveInteractPrompt(pickupPromptTarget(getPickupById('daypack_small'))).text)
            .toBe('PICK UP · DAYPACK');
        expect(resolveInteractPrompt(pickupPromptTarget(getPickupById('flashlight'))).text)
            .toBe('PICK UP · FLASHLIGHT');
        expect(resolveInteractPrompt(pickupPromptTarget(getPickupById('bat'))).text)
            .toBe('PICK UP · BASEBALL BAT');
        expect(resolveInteractPrompt(pickupPromptTarget(getPickupById('headset'))).text)
            .toBe('PICK UP · TACTICAL HEADSET');
        expect(resolveInteractPrompt(pickupPromptTarget(getPickupById('extinguisher'))).text)
            .toBe('PICK UP · FIRE EXTINGUISHER');
        expect(resolveInteractPrompt(pickupPromptTarget(getPickupById('extinguisher_h3'))).text)
            .toBe('PICK UP · FIRE EXTINGUISHER');
        expect(resolveInteractPrompt(pickupPromptTarget(getPickupById('extinguisher_h5'))).text)
            .toBe('PICK UP · FIRE EXTINGUISHER');
        expect(pickupPromptTarget(null)).toBeNull();
    });

    it('keeps exactly 3 fire_extinguisher ground pickups and 0 container extinguishers across all 9 houses', () => {
        const groundExts = TUTORIAL_PICKUPS.filter((p) => p.itemId === 'fire_extinguisher');
        expect(groundExts).toHaveLength(3);
        expect(groundExts.map((p) => `${p.placement.houseId}:${p.placement.roomId}`)).toEqual([
            'H1:kitchen',
            'H3:garage',
            'H5:kitchen',
        ]);

        const containerExts = [];
        for (const house of HOUSES) {
            const plan = getFloorPlan(house.template, house.mirrored);
            for (let f = 1; f <= plan.floorCount; f++) {
                const baseGeom = buildFloorGeometry(plan, f, INTERIOR_SCALE);
                const pop = populateHouseFloor(house, baseGeom, f);
                for (const c of pop.containers) {
                    if (c.loot && Array.isArray(c.loot.items) && c.loot.items.some((it) => it.id === 'fire_extinguisher')) {
                        containerExts.push(`${house.id}:F${f}:${c.id}`);
                    }
                }
            }
        }
        expect(containerExts).toEqual([]);
    });

    it('converts a pickup into the collectedLoot entry shape', () => {
        expect(pickupToCollectedLootEntry(getPickupById('bat'))).toEqual({
            id: 'baseball_bat',
            label: 'Baseball Bat',
            category: 'weapon',
            pickupId: 'bat',
        });
        expect(pickupToCollectedLootEntry(null)).toBeNull();
    });
});

describe('Progressive HUD DOM gate & SuburbsScene wiring', () => {
    it('touchControls caches setPackVisible DOM writes and hides/shows PACK pill', () => {
        const doc = makeTouchDoc();
        const tc = createTouchControls({ document: doc });
        const packEl = tc.root.packBtn;
        const setSpy = vi.spyOn(packEl, 'setAttribute');
        const remSpy = vi.spyOn(packEl, 'removeAttribute');

        tc.setPackVisible(false);
        expect(packEl.hidden).toBe(true);
        expect(setSpy).toHaveBeenCalledTimes(1);

        // Redundant call does zero DOM writes.
        tc.setPackVisible(false);
        expect(setSpy).toHaveBeenCalledTimes(1);

        tc.setPackVisible(true);
        expect(packEl.hidden).toBe(false);
        expect(remSpy).toHaveBeenCalledTimes(1);

        tc.setPackVisible(true);
        expect(remSpy).toHaveBeenCalledTimes(1);

        tc.destroy();
    });

    it('touchControls.css hides .tc-pill[hidden] with zero backdrop-filter blur', () => {
        const css = read('src/ui/touchControls.css');
        expect(css).toMatch(/\.tc-pill\[hidden\]\s*{\s*display:\s*none;/);
        expect(css).not.toMatch(/backdrop-filter\s*:\s*blur/i);
    });

    it('inputController exposes setPackVisible forwarding to touchControls', () => {
        const ic = read('src/inputController.js');
        expect(ic).toContain('setPackVisible(visible)');
        expect(ic).toContain('this.touchControls.setPackVisible(!!visible)');
    });

    it('SuburbsScene wires pooled atlas pickups, PICKED UP toast, and cached loadout gate', () => {
        const scene = read('src/levels/suburbsScene.js');
        expect(scene).toContain("from './tutorialPickups.js'");
        expect(scene).toContain('this.pickupState = createPickupState()');
        expect(scene).toContain('this._pickupPool = []');
        expect(scene).toContain('this._pickupLayer');
        expect(scene).toContain('this._syncHudLoadout()');
        expect(scene).toContain('this._lastLoadoutKey');
        expect(scene).toContain('PICKED UP ·');
        expect(scene).toContain('this.collectedLoot.push(entry)');
        expect(scene).toContain('this.inputController.setPackVisible(loadout.hasPack)');
        expect(scene).toContain('this.inputController.setReloadVisible(loadout.hasFirearm)');

        // _syncPickupSprites uses pooled atlas images, never Phaser.Graphics.
        const start = scene.indexOf('_syncPickupSprites() {');
        const end = scene.indexOf('_currentInteractTarget() {', start);
        expect(start).toBeGreaterThan(0);
        expect(end).toBeGreaterThan(start);
        const body = scene.slice(start, end);
        expect(body).toContain('ATLAS_KEY');
        expect(body).not.toContain('add.graphics');
        expect(body).not.toContain('worldGfx');
    });

    it('keeps legacy test flags false', () => {
        const game = read('src/game.js');
        const config = read('src/config.js');
        expect(game).not.toMatch(/SUSPEND_ENEMY_GRAPHICS\s*=\s*true/);
        expect(game).toMatch(/APPLY_TEST_LIMB_STATUSES\s*=\s*false/);
        expect(config).toMatch(/WALKER_AI_TEST_MODE:\s*false/);
    });
});
