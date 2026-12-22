import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';
import {
    createLootDrawer,
    buildLootViewModel,
    categoryColor,
    itemSizeLabel,
    containerInteractVerb,
    markContainerOpened,
    takeItemFromContainer,
    takeAllFromContainer,
    LOOT_CATEGORY_COLORS,
} from '../src/ui/lootDrawer.js';
import {
    ATLAS_KEY,
    ATLAS_FRAMES,
    ATLAS_LAYOUT,
    CONTAINER_SPRITES,
    getAtlasFrame,
    containerFrameName,
    containerTint,
    doorFrameName,
    buildAtlasCanvas,
    registerSuburbsAtlas,
} from '../src/levels/suburbsAtlas.js';
import {
    createNoisePulse,
    stepNoisePulses,
    noisePulseRadius,
    NOISE_PULSE_DURATION_MS,
} from '../src/levels/noisePulses.js';
import {
    CONTAINER_DEFS,
    populateHouseFloor,
    buildPopulationCollisionGeom,
    openDoor,
} from '../src/levels/roomArchetypes.js';
import { HOUSES } from '../src/levels/suburbsCulDeSac.js';
import { getFloorPlan } from '../src/levels/floorPlans.js';
import {
    buildFloorGeometry,
    INTERIOR_SCALE,
    PLAYER_RADIUS,
    INTERIOR_DOOR_REACH,
    INTERIOR_CONTAINER_REACH,
    findNearbyInteriorDoor,
    findNearbyContainer,
    isFloorWalkable,
} from '../src/levels/suburbsGeometry.js';

const root = resolve(__dirname, '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

const sceneSrc = read('src/levels/suburbsScene.js');
const hudSrc = read('src/ui/suburbsHud.js');
const touchSrc = read('src/ui/touchControls.js');
const drawerCss = read('src/ui/lootDrawer.css');

/* ------------------------------------------------------------------------- *
 * Minimal DOM stub (same style as tests/interactPrompt.test.js)
 * ------------------------------------------------------------------------- */
function makeFakeDoc() {
    class FakeEl {
        constructor(tag) {
            this.tagName = String(tag).toUpperCase();
            this.children = [];
            this.parentNode = null;
            this.attributes = {};
            this._classes = new Set();
            this.hidden = false;
            this.disabled = false;
            this.textContent = '';
            this.dataset = {};
            this.style = {};
            this.listeners = {};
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
        removeChild(c) {
            const i = this.children.indexOf(c);
            if (i >= 0) {
                this.children.splice(i, 1);
                c.parentNode = null;
            }
            return c;
        }
        addEventListener(type, fn) {
            (this.listeners[type] ||= []).push(fn);
        }
        removeEventListener(type, fn) {
            this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn);
        }
        dispatch(type, event = {}) {
            (this.listeners[type] || []).forEach((fn) => fn(event));
        }
        querySelectorAll(sel) {
            const cls = String(sel).replace(/^\./, '');
            const out = [];
            const walk = (n) => {
                for (const c of n.children) {
                    if (c.classList.contains(cls)) out.push(c);
                    walk(c);
                }
            };
            walk(this);
            return out;
        }
        querySelector(sel) {
            return this.querySelectorAll(sel)[0] || null;
        }
        remove() {
            if (this.parentNode) {
                this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
                this.parentNode = null;
            }
        }
    }
    const body = new FakeEl('body');
    const uiRoot = new FakeEl('div');
    body.appendChild(uiRoot);
    return {
        body,
        uiRoot,
        createElement: (t) => new FakeEl(t),
        getElementById: (id) => (id === 'ui-root' ? uiRoot : null),
    };
}

function makeContainer(overrides = {}) {
    return {
        id: 'h1-c1',
        key: 'storage_totes',
        label: 'Storage Totes',
        roomLabel: 'Garage',
        verb: 'SEARCH',
        locked: false,
        state: 'unsearched',
        opened: false,
        solid: true,
        loot: {
            items: [
                { id: 'duct_tape', label: 'Duct Tape', size: [1, 1], category: 'gear', value: 2, qty: 2 },
                { id: 'crowbar', label: 'Crowbar', size: [1, 3], category: 'tool', value: 5, qty: 1 },
            ],
            totalValue: 9,
        },
        ...overrides,
    };
}

/* ========================================================================= *
 * 1. Loot state model (pure helpers)
 * ========================================================================= */

describe('Loot drawer pure helpers', () => {
    it('labels inventory cell sizes and category colors', () => {
        expect(itemSizeLabel({ size: [1, 2] })).toBe('1×2');
        expect(itemSizeLabel({ size: [3, 4] })).toBe('3×4');
        expect(itemSizeLabel({})).toBe('1×1');
        expect(categoryColor('medical')).toBe('#d97a8a');
        expect(categoryColor('weapon')).toBe(LOOT_CATEGORY_COLORS.weapon);
        expect(categoryColor('not-a-category')).toBe('#8b929a');
        expect(Object.keys(LOOT_CATEGORY_COLORS).length).toBeGreaterThanOrEqual(10);
    });

    it('resolves the contextual container verb (SEARCH / BREAK IN / UNLOCK)', () => {
        expect(containerInteractVerb({ verb: 'SEARCH', locked: false })).toBe('SEARCH');
        expect(containerInteractVerb({ verb: 'UNLOCK', locked: true })).toBe('UNLOCK');
        expect(containerInteractVerb({ verb: 'UNLOCK', locked: false })).toBe('SEARCH');
        expect(containerInteractVerb({ verb: 'BREAK IN', locked: false })).toBe('BREAK IN');
        expect(containerInteractVerb({ verb: 'BREAK IN', locked: false, brokenIn: true })).toBe('SEARCH');
    });

    it('transitions container state unsearched → searched → empty', () => {
        const c = makeContainer();
        markContainerOpened(c);
        expect(c.state).toBe('searched');
        expect(c.opened).toBe(true);

        // Take 1 of 2 duct tape: stack remains, totalValue drops by 2.
        const one = takeItemFromContainer(c, 'duct_tape');
        expect(one).toMatchObject({ id: 'duct_tape', qty: 1 });
        expect(c.loot.items.find((i) => i.id === 'duct_tape').qty).toBe(1);
        expect(c.loot.totalValue).toBe(7);
        expect(c.state).toBe('searched');

        // Take the rest: only crowbar remains, then emptying sets state = empty.
        takeItemFromContainer(c, 'duct_tape');
        expect(c.loot.items.length).toBe(1);
        takeItemFromContainer(c, 'crowbar');
        expect(c.loot.items.length).toBe(0);
        expect(c.loot.totalValue).toBe(0);
        expect(c.state).toBe('empty');
    });

    it('marks a container with no loot as empty on open', () => {
        const empty = makeContainer();
        empty.loot.items = [];
        markContainerOpened(empty);
        expect(empty.state).toBe('empty');
    });

    it('takeAllFromContainer returns snapshots and empties the container', () => {
        const c = makeContainer();
        markContainerOpened(c);
        const taken = takeAllFromContainer(c);
        expect(taken.length).toBe(2);
        expect(taken[0]).toMatchObject({ id: 'duct_tape', qty: 2 });
        expect(c.loot.items.length).toBe(0);
        expect(c.loot.totalValue).toBe(0);
        expect(c.state).toBe('empty');
        expect(takeAllFromContainer(c)).toEqual([]);
    });

    it('builds the drawer view-model with size badge, category color and title', () => {
        const c = makeContainer();
        const vm = buildLootViewModel(c);
        expect(vm.title).toBe('STORAGE TOTES');
        expect(vm.kicker).toBe('SEARCH · GARAGE');
        expect(vm.metaLabel).toBe('2 ITEMS');
        expect(vm.items[0]).toMatchObject({
            id: 'duct_tape',
            label: 'Duct Tape',
            sizeLabel: '1×1',
            qtyLabel: '×2',
            color: LOOT_CATEGORY_COLORS.gear,
        });
        expect(vm.items[1]).toMatchObject({ sizeLabel: '1×3', qtyLabel: '', color: LOOT_CATEGORY_COLORS.tool });
        expect(vm.totalValue).toBe(9);
        expect(vm.empty).toBe(false);
    });
});

/* ========================================================================= *
 * 2. Bottom-sheet drawer DOM behaviour
 * ========================================================================= */

describe('Loot drawer DOM behaviour', () => {
    it('mounts hidden inside #ui-root and opens with title, items, size badges & buttons', () => {
        const doc = makeFakeDoc();
        const onOpen = vi.fn();
        const drawer = createLootDrawer({ document: doc, onOpen });
        expect(doc.uiRoot.querySelectorAll('.ld-root').length).toBe(1);
        expect(drawer.root.hidden).toBe(true);
        expect(drawer.isOpen()).toBe(false);

        const c = makeContainer();
        expect(drawer.open(c)).toBe(true);
        expect(drawer.isOpen()).toBe(true);
        expect(drawer.root.hidden).toBe(false);
        expect(drawer.root.classList.contains('is-on')).toBe(true);
        expect(onOpen).toHaveBeenCalledWith(c);
        expect(c.state).toBe('searched');

        expect(drawer.titleEl.textContent).toBe('STORAGE TOTES');
        expect(drawer.kickerEl.textContent).toBe('SEARCH · GARAGE');
        expect(drawer.metaEl.textContent).toBe('2 ITEMS');

        const rows = drawer.root.querySelectorAll('.ld-item');
        expect(rows.length).toBe(2);
        expect(rows[0].dataset.itemId).toBe('duct_tape');
        const sizes = rows.map((r) => r.querySelector('.ld-size').textContent);
        expect(sizes).toEqual(['1×1', '1×3']);
        const cats = rows.map((r) => r.querySelector('.ld-cat').style.backgroundColor);
        expect(cats).toEqual([LOOT_CATEGORY_COLORS.gear, LOOT_CATEGORY_COLORS.tool]);

        expect(drawer.root.querySelectorAll('.ld-take').length).toBe(2);
        expect(drawer.takeAllBtn.textContent).toBe('TAKE ALL');
        expect(drawer.closeBtn.textContent).toBe('CLOSE');
        drawer.destroy();
        expect(doc.uiRoot.querySelectorAll('.ld-root').length).toBe(0);
    });

    it('TAKE takes one unit, calls onTake, and removes the row when the stack empties', () => {
        const doc = makeFakeDoc();
        const onTake = vi.fn();
        const drawer = createLootDrawer({ document: doc, onTake });
        const c = makeContainer();
        drawer.open(c);

        // Crowbar row (second row) has qty 1 → row disappears.
        const takeButtons = drawer.root.querySelectorAll('.ld-take');
        takeButtons[1].dispatch('click', { preventDefault() {}, stopPropagation() {} });
        expect(onTake).toHaveBeenCalledTimes(1);
        expect(onTake.mock.calls[0][0]).toBe(c);
        expect(onTake.mock.calls[0][1].item).toMatchObject({ id: 'crowbar', qty: 1 });
        expect(drawer.root.querySelectorAll('.ld-item').length).toBe(1);
        expect(c.loot.items.map((i) => i.id)).toEqual(['duct_tape']);

        // Duct tape qty 2 → TAKE once keeps row with ×1 updated.
        const tapeBtn = drawer.root.querySelectorAll('.ld-take')[0];
        tapeBtn.dispatch('click', { preventDefault() {}, stopPropagation() {} });
        expect(drawer.root.querySelectorAll('.ld-item').length).toBe(1);
        const qty = drawer.root.querySelector('.ld-qty');
        expect(qty.hidden).toBe(true); // now qty 1 → qty badge hidden
        drawer.destroy();
    });

    it('TAKE ALL empties the container, shows EMPTY state, and disables TAKE ALL', () => {
        const doc = makeFakeDoc();
        const onTakeAll = vi.fn();
        const drawer = createLootDrawer({ document: doc, onTakeAll });
        const c = makeContainer();
        drawer.open(c);
        drawer.takeAllBtn.dispatch('click', { preventDefault() {}, stopPropagation() {} });

        expect(onTakeAll).toHaveBeenCalledTimes(1);
        expect(onTakeAll.mock.calls[0][0]).toBe(c);
        expect(onTakeAll.mock.calls[0][1].items.length).toBe(2);
        expect(onTakeAll.mock.calls[0][1].state).toBe('empty');
        expect(c.state).toBe('empty');
        expect(c.loot.items.length).toBe(0);
        expect(drawer.root.querySelectorAll('.ld-item').length).toBe(0);
        expect(drawer.root.querySelectorAll('.ld-empty').length).toBe(1);
        expect(drawer.metaEl.textContent).toBe('EMPTY');
        expect(drawer.takeAllBtn.disabled).toBe(true);
        drawer.destroy();
    });

    it('CLOSE button and scrim both dismiss the sheet and fire onClose', () => {
        const doc = makeFakeDoc();
        const onClose = vi.fn();
        const drawer = createLootDrawer({ document: doc, onClose });
        const c = makeContainer();
        drawer.open(c);
        drawer.closeBtn.dispatch('click', { preventDefault() {}, stopPropagation() {} });
        expect(drawer.isOpen()).toBe(false);
        expect(drawer.root.hidden).toBe(true);
        expect(onClose).toHaveBeenCalledWith(c);

        // Reopen and dismiss via backdrop tap.
        drawer.open(c);
        expect(drawer.isOpen()).toBe(true);
        drawer.root.querySelector('.ld-scrim').dispatch('click', { preventDefault() {} });
        expect(drawer.isOpen()).toBe(false);
        expect(onClose).toHaveBeenCalledTimes(2);
        drawer.destroy();
    });

    it('sizes the bottom sheet with zero blur and 44px+ touch targets', () => {
        expect(drawerCss).not.toMatch(/backdrop-filter\s*:\s*blur/i);
        expect(drawerCss).not.toMatch(/-webkit-backdrop-filter\s*:\s*blur/i);
        expect(drawerCss).toMatch(/\.ld-sheet\s*{[^}]*bottom:/);
        expect(drawerCss).toMatch(/\.ld-btn\s*{[^}]*min-height:\s*44px/);
        expect(drawerCss).toMatch(/\.ld-take\s*{[^}]*min-height:\s*44px/);
        expect(drawerCss).toMatch(/@media\s*\(pointer:\s*coarse\)/);
        expect(drawerCss).toMatch(/@media\s*\(max-height:\s*520px\)/);
    });
});

/* ========================================================================= *
 * 3. Runtime Sprite Atlas (suburbs_atlas)
 * ========================================================================= */

function makeFakeCanvasDoc() {
    const ops = [];
    const ctx = {
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        globalAlpha: 1,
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
    const doc = { createElement: (tag) => (tag === 'canvas' ? canvas : null) };
    return { doc, canvas, ops };
}

describe('suburbsAtlas runtime atlas', () => {
    it('packs a frame for every container sprite (base + opened) and door panel', () => {
        expect(ATLAS_KEY).toBe('suburbs_atlas');
        for (const sprite of CONTAINER_SPRITES) {
            expect(getAtlasFrame(sprite), `base frame ${sprite}`).toBeTruthy();
            expect(getAtlasFrame(`${sprite}_open`), `open frame ${sprite}`).toBeTruthy();
        }
        // Every CONTAINER_DEFS sprite must be covered.
        for (const def of Object.values(CONTAINER_DEFS)) {
            expect(getAtlasFrame(def.sprite), `def sprite ${def.sprite}`).toBeTruthy();
        }
        // Required landmark frames named by the S12 brief.
        for (const name of ['totes', 'boxes', 'trunk', 'carcabin', 'bookshelf', 'medcabinet', 'toychest', 'safe', 'door_closed', 'door_locked', 'door_open']) {
            expect(getAtlasFrame(name), `required frame ${name}`).toBeTruthy();
        }
    });

    it('lays frames inside atlas bounds with no overlaps', () => {
        expect(ATLAS_LAYOUT.width).toBeGreaterThan(100);
        expect(ATLAS_LAYOUT.height).toBeGreaterThan(100);
        for (const f of ATLAS_FRAMES) {
            expect(f.x).toBeGreaterThanOrEqual(0);
            expect(f.y).toBeGreaterThanOrEqual(0);
            expect(f.x + f.w).toBeLessThanOrEqual(ATLAS_LAYOUT.width);
            expect(f.y + f.h).toBeLessThanOrEqual(ATLAS_LAYOUT.height);
        }
        for (let i = 0; i < ATLAS_FRAMES.length; i++) {
            const a = ATLAS_FRAMES[i];
            for (let j = i + 1; j < ATLAS_FRAMES.length; j++) {
                const b = ATLAS_FRAMES[j];
                const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
                expect(overlap, `${a.name} overlaps ${b.name}`).toBe(false);
            }
        }
        // null safety for unknown names
        expect(getAtlasFrame('nope')).toBeNull();
    });

    it('maps container state to sprite frame + tint without redraws', () => {
        const c = makeContainer({ sprite: 'totes', state: 'unsearched' });
        expect(containerFrameName(c)).toBe('totes');
        expect(containerTint(c)).toBe(0xffffff);

        c.state = 'searched';
        c.opened = true;
        expect(containerFrameName(c)).toBe('totes_open');
        expect(containerTint(c)).toBe(0xc9c2b2);

        c.state = 'empty';
        expect(containerFrameName(c)).toBe('totes_open');
        expect(containerTint(c)).toBe(0x6f7682);

        // Unknown sprite falls back to a valid frame.
        expect(containerFrameName({ sprite: 'mystery', state: 'unsearched' })).toBe('boxes');

        expect(doorFrameName({ state: 'closed' })).toBe('door_closed');
        expect(doorFrameName({ state: 'locked' })).toBe('door_locked');
        expect(doorFrameName({ state: 'open' })).toBe('door_open');
        expect(doorFrameName('locked')).toBe('door_locked');
    });

    it('generates the atlas with Canvas2D draws for every frame', () => {
        const { doc, canvas, ops } = makeFakeCanvasDoc();
        const out = buildAtlasCanvas(doc);
        expect(out).toBe(canvas);
        expect(canvas.width).toBe(ATLAS_LAYOUT.width);
        expect(canvas.height).toBe(ATLAS_LAYOUT.height);
        // Each frame issues several draws (fill + stroke + glyph details).
        expect(ops.length).toBeGreaterThan(ATLAS_FRAMES.length * 6);
    });

    it('registers one Phaser canvas texture with every named frame (idempotent)', () => {
        const { doc } = makeFakeCanvasDoc();
        const added = [];
        const tex = { add: vi.fn((name, src, x, y, w, h) => added.push({ name, src, x, y, w, h })) };
        const textures = {
            exists: vi.fn(() => false),
            addCanvas: vi.fn(() => tex),
            get: vi.fn(() => tex),
        };
        const scene = { textures, sys: { game: { canvas: { ownerDocument: doc } } } };
        const res = registerSuburbsAtlas(scene);
        expect(res).toBe(tex);
        expect(textures.addCanvas).toHaveBeenCalledTimes(1);
        expect(textures.addCanvas.mock.calls[0][0]).toBe(ATLAS_KEY);
        expect(added.length).toBe(ATLAS_FRAMES.length);
        expect(added.map((a) => a.name)).toContain('door_locked');

        // Second call reuses the existing texture (no re-bake).
        textures.exists.mockReturnValue(true);
        registerSuburbsAtlas(scene);
        expect(textures.addCanvas).toHaveBeenCalledTimes(1);
    });
});

/* ========================================================================= *
 * 4. Noise pulses (future enemy alert rings)
 * ========================================================================= */

describe('Noise pulse rings', () => {
    it('creates crimson loud pulses and amber soft pulses', () => {
        const loud = createNoisePulse({ x: 10, y: 20, radius: 420, loud: true, now: 100 });
        expect(loud).toMatchObject({ x: 10, y: 20, radius: 420, loud: true, color: 0xd94b4b, start: 100 });
        const soft = createNoisePulse({ x: 0, y: 0, radius: 300, loud: false, now: 0 });
        expect(soft).toMatchObject({ loud: false, color: 0xe8a245 });
        expect(loud.duration).toBe(NOISE_PULSE_DURATION_MS);
    });

    it('expands from 0 to the alert radius and fades out', () => {
        const p = createNoisePulse({ x: 0, y: 0, radius: 500, loud: true, now: 1000 });
        expect(noisePulseRadius(p, 1000).r).toBe(0);
        const mid = noisePulseRadius(p, 1000 + NOISE_PULSE_DURATION_MS * 0.5);
        expect(mid.t).toBeCloseTo(0.5);
        expect(mid.r).toBeGreaterThan(0);
        expect(mid.r).toBeLessThan(500);
        const end = noisePulseRadius(p, 1000 + NOISE_PULSE_DURATION_MS);
        expect(end.t).toBe(1);
        expect(end.r).toBe(500);
    });

    it('stepNoisePulses drops expired pulses and keeps active ones', () => {
        const pulses = [
            createNoisePulse({ x: 0, y: 0, radius: 100, now: 0 }),
            createNoisePulse({ x: 5, y: 5, radius: 200, now: 800 }),
        ];
        const at1200 = stepNoisePulses(pulses, 1200);
        expect(at1200.length).toBe(1);
        expect(at1200[0].radius).toBe(200);
        expect(pulses.length).toBe(1);
        expect(stepNoisePulses(pulses, 5000).length).toBe(0);
        expect(pulses.length).toBe(0);
    });
});

/* ========================================================================= *
 * 5. H1 vertical slice integration: solid furniture + one-way doors
 * ========================================================================= */

describe('H1 population → collision + proximity integration', () => {
    const H1 = HOUSES.find((h) => h.id === 'H1');
    const plan = getFloorPlan(H1.template, H1.mirrored);
    const baseGeom = buildFloorGeometry(plan, 1, INTERIOR_SCALE);
    const makePop = () => populateHouseFloor(H1, baseGeom, 1);

    it('merges solid furniture, containers and closed/locked door rects into wallRects', () => {
        const pop = makePop();
        const collision = buildPopulationCollisionGeom(baseGeom, pop);
        expect(collision.wallRects.length).toBeGreaterThan(baseGeom.wallRects.length);

        const blockingDoors = pop.doors.filter((d) => d.blocking);
        expect(blockingDoors.length).toBeGreaterThan(0);
        for (const d of blockingDoors) {
            expect(collision.wallRects.some((r) => r.id === d.id), `door rect ${d.id}`).toBe(true);
        }

        // Solid furniture blocks movement (e.g. the garage car).
        const car = pop.furnitureRects.find((f) => f.silhouette === 'car');
        expect(car).toBeTruthy();
        const carCenter = { x: car.x + car.width / 2, y: car.y + car.height / 2 };
        expect(isFloorWalkable(collision, carCenter.x, carCenter.y, PLAYER_RADIUS)).toBe(false);
        expect(isFloorWalkable(baseGeom, carCenter.x, carCenter.y, PLAYER_RADIUS)).toBe(true);
    });

    it('opens a one-way door permanently: removes its movement + sight rect', () => {
        const pop = makePop();
        const before = buildPopulationCollisionGeom(baseGeom, pop);
        const closedIdx = pop.doors.findIndex((d) => d.state === 'closed');
        expect(closedIdx).toBeGreaterThanOrEqual(0);
        const door = pop.doors[closedIdx];
        expect(before.wallRects.some((r) => r.id === door.id)).toBe(true);

        const opened = openDoor(door, { forced: false });
        pop.doors[closedIdx] = opened;
        expect(opened.state).toBe('open');
        expect(opened.oneWay).toBe(true);
        expect(opened.reClosable).toBe(false);
        const after = buildPopulationCollisionGeom(baseGeom, pop);
        expect(after.wallRects.some((r) => r.id === door.id)).toBe(false);
        // One fewer collider than before (the door rect is gone).
        expect(after.wallRects.length).toBe(before.wallRects.length - 1);
    });

    it('forces a locked door permanently with noise radius', () => {
        const pop = makePop();
        const locked = pop.doors.find((d) => d.state === 'locked');
        expect(locked).toBeTruthy();
        expect(locked.noiseRadius).toBeGreaterThan(0);
        const opened = openDoor(locked, { forced: true });
        expect(opened.state).toBe('open');
        expect(opened.forced).toBe(true);
    });

    it('finds nearby one-way doors and searchable containers from walkable points', () => {
        const pop = makePop();
        const door = pop.doors.find((d) => d.operable && d.state !== 'open');
        expect(door).toBeTruthy();
        const nearDoor = findNearbyInteriorDoor(pop, door.sides[0].x, door.sides[0].y, INTERIOR_DOOR_REACH);
        expect(nearDoor && nearDoor.door.id).toBe(door.id);
        expect(findNearbyInteriorDoor(pop, -5000, -5000, INTERIOR_DOOR_REACH)).toBeNull();

        const container = pop.containers.find((c) => c.access && c.state !== 'empty');
        expect(container).toBeTruthy();
        const nearC = findNearbyContainer(pop, container.access.x, container.access.y, INTERIOR_CONTAINER_REACH);
        expect(nearC && nearC.container.id).toBe(container.id);
        expect(findNearbyContainer(pop, -5000, -5000, INTERIOR_CONTAINER_REACH)).toBeNull();
    });
});

/* ========================================================================= *
 * 6. Scene + HUD wiring contracts
 * ========================================================================= */

describe('SuburbsScene S12 wiring', () => {
    it('imports and uses the single runtime atlas for containers + doors', () => {
        expect(sceneSrc).toContain("from './suburbsAtlas.js'");
        expect(sceneSrc).toContain('registerSuburbsAtlas(this)');
        expect(sceneSrc).toContain("this.add.image(d.cx, d.cy, ATLAS_KEY, doorFrameName(d))");
        expect(sceneSrc).toContain("this.add.image(c.x + 1, c.y + 1, ATLAS_KEY, containerFrameName(c))");
        expect(sceneSrc).toContain('img.setFrame(containerFrameName(container))');
        expect(sceneSrc).toContain('spr.setFrame(doorFrameName(');
        expect(sceneSrc).toContain('img.setTint(containerTint(');
    });

    it('bakes room decor + static furniture into the cached floor RenderTexture', () => {
        expect(sceneSrc).toContain("from './roomArchetypes.js'");
        expect(sceneSrc).toContain('populateHouseFloor(house, base, floorNumber)');
        expect(sceneSrc).toContain('buildPopulationCollisionGeom(base, pop)');
        expect(sceneSrc).toContain('_drawFloorPattern(');
        expect(sceneSrc).toContain('_drawRug(g, d)');
        expect(sceneSrc).toContain('_drawPoster(g, d)');
        expect(sceneSrc).toContain('_drawStain(g, d)');
        expect(sceneSrc).toContain('_drawFurnitureSilhouette(g, f)');
        expect(sceneSrc).toMatch(/for \(const f of \(pop && pop\.furnitureRects\) \|\| \[\]\)/);
        // Contained inside the cached RenderTexture bake (rt.draw(g, pad, pad)).
        const rtIdx = sceneSrc.indexOf('rt.draw(g, pad, pad)');
        const furnitureIdx = sceneSrc.indexOf('_drawFurnitureSilhouette(g, f)');
        expect(furnitureIdx).toBeGreaterThan(0);
        expect(furnitureIdx).toBeLessThan(rtIdx);
    });

    it('feeds solid furniture + blocking doors into vision cone wallRects and movement', () => {
        expect(sceneSrc).toContain('this.geom.wallRects');
        expect(sceneSrc).toContain('moveOnFloor(this.geom');
        expect(sceneSrc).toContain('_getFloorCollisionGeom(house, 1)');
        expect(sceneSrc).toContain('this._refreshCollisionGeom()');
        expect(sceneSrc).toMatch(/_refreshCollisionGeom\(\) \{[\s\S]{0,600}this\._visionCache\.mode = null/);
    });

    it('wires the Contextual Interact Popup for doors and containers', () => {
        expect(sceneSrc).toContain('findNearbyInteriorDoor');
        expect(sceneSrc).toContain('findNearbyContainer');
        expect(sceneSrc).toContain("verb: 'FORCE OPEN'");
        expect(sceneSrc).toContain('LOCKED ${d.label.toUpperCase()}');
        expect(sceneSrc).toContain('containerInteractVerb(c)');
        expect(sceneSrc).toContain('_interactDoor(hit.item)');
        expect(sceneSrc).toContain('_interactContainer(hit.item)');
        expect(sceneSrc).toContain("from '../ui/lootDrawer.js'");
        expect(sceneSrc).toContain('createLootDrawer({');
        expect(sceneSrc).toContain('this.lootDrawer.open(container)');
    });

    it('emits noise pulse rings for break-in / forced doors and draws them dynamically', () => {
        expect(sceneSrc).toContain("from './noisePulses.js'");
        expect(sceneSrc).toContain('_emitNoisePulse(');
        expect(sceneSrc).toContain('NOISE_RADIUS.forceLockedDoor');
        expect(sceneSrc).toContain('NOISE_RADIUS.carCabinBreakIn');
        expect(sceneSrc).toContain('stepNoisePulses(this.noisePulses, nowMs)');
        expect(sceneSrc).toContain('noisePulseRadius(pulse, nowMs)');
        expect(sceneSrc).toContain('ng.strokeCircle(pulse.x, pulse.y, r)');
        expect(sceneSrc).toContain('this.noisePulses.push(pulse)');
    });

    it('never renders containers/doors with live Phaser.Graphics', () => {
        const start = sceneSrc.indexOf('_buildInteriorProps(pop) {');
        const end = sceneSrc.indexOf('_drawFloorPattern(', start);
        expect(start).toBeGreaterThan(0);
        expect(end).toBeGreaterThan(start);
        const body = sceneSrc.slice(start, end);
        expect(body).not.toContain('worldGfx');
        expect(body).not.toContain('add.graphics');
        expect(body).not.toContain('fillRect');
    });

    it('persists container/door population across house + overworld transitions', () => {
        expect(sceneSrc).toContain('this._populationCache = new Map()');
        expect(sceneSrc).toContain('this._collisionGeomCache = new Map()');
        expect(sceneSrc).toMatch(/_getFloorPopulation\(house, floorNumber\)[\s\S]{0,300}this\._populationCache\.set/);
        // Overworld exit keeps the cache (does not clear _populationCache).
        expect(sceneSrc).not.toContain('_populationCache.clear()');
        expect(sceneSrc).not.toContain('_collisionGeomCache.clear()');
    });

    it('has zero backdrop-filter: blur() across every CSS file', () => {
        const uiDir = resolve(root, 'src/ui');
        const files = readdirSync(uiDir).filter((f) => f.endsWith('.css'));
        for (const f of files) {
            const css = readFileSync(join(uiDir, f), 'utf8');
            expect(css, `${f} must not use backdrop-filter blur`).not.toMatch(/backdrop-filter\s*:\s*blur/i);
            expect(css, `${f} must not use -webkit-backdrop-filter blur`).not.toMatch(/-webkit-backdrop-filter\s*:\s*blur/i);
        }
        const dirs = [join(root, 'src')];
        while (dirs.length) {
            const dir = dirs.pop();
            for (const name of readdirSync(dir)) {
                const full = join(dir, name);
                const st = statSync(full);
                if (st.isDirectory()) dirs.push(full);
                else if (name.endsWith('.css')) {
                    const css = readFileSync(full, 'utf8');
                    expect(css, `${full} must not use backdrop-filter blur`).not.toMatch(/backdrop-filter\s*:\s*blur/i);
                }
            }
        }
    });
});

describe('SuburbsHud duplicate MENU cleanup', () => {
    it('removes the duplicate MENU button from the HUD strip', () => {
        expect(hudSrc).not.toMatch(/>\s*MENU\s*</);
        expect(hudSrc).not.toContain('data-ref="menu"');
        expect(hudSrc).toContain('sh-strip');
        // PACK + PAUSE stay in the touch top-right cluster.
        expect(touchSrc).toContain('data-action="toggleInventory">PACK</button>');
        expect(touchSrc).toContain('data-action="pause">PAUSE</button>');
        // Pause still reachable on desktop via Esc and via pause card.
        expect(hudSrc).toContain('data-ref="resume"');
        expect(hudSrc).toContain('data-ref="pauseMenu"');
        expect(sceneSrc).toMatch(/onMenu: \(\) => this\._setPaused\(true\)/);
    });
});
