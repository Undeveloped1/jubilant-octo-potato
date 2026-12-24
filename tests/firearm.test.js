import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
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
} from '../src/levels/firearm.js';
import {
    COMBAT_TUNING,
    createCombatState,
    canSwingMelee,
    performMeleeSwing,
} from '../src/levels/combat.js';
import {
    createPickupState,
    takePickup,
    markFirearmEquipped,
    hudLoadout,
} from '../src/levels/tutorialPickups.js';
import {
    WALKER_STATES,
    createWalkerState,
    stepWalkers,
} from '../src/levels/walkers.js';
import { createNoisePulse } from '../src/levels/noisePulses.js';
import { AMBIENT_SPAWNS, CRASH_SITE } from '../src/levels/suburbsCulDeSac.js';
import { buildOverworldGeometry, isOverworldWalkable, PLAYER_RADIUS } from '../src/levels/suburbsGeometry.js';
import { resolveInteractPrompt } from '../src/ui/interactPrompt.js';
import {
    containerInteractVerb,
    buildLootViewModel,
    takeItemFromContainer,
    takeAllFromContainer,
} from '../src/ui/lootDrawer.js';
import { createSuburbsHud } from '../src/ui/suburbsHud.js';
import { createTouchControls } from '../src/ui/touchControls.js';

const root = resolve(__dirname, '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

function makeHudDoc() {
    class FakeEl {
        constructor(tag) {
            this.tagName = String(tag).toUpperCase();
            this.children = [];
            this.parentNode = null;
            this.attributes = {};
            this._classes = new Set();
            this.hidden = false;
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
        set innerHTML(_v) {
            const make = (ref, cls) => {
                const el = new FakeEl('div');
                el.className = cls || '';
                if (ref) el.attributes['data-ref'] = ref;
                return el;
            };
            this.byRef = {
                kicker: make('kicker'),
                title: make('title'),
                sub: make('sub'),
                hp: make('hp'),
                hpPips: make('hpPips'),
                hpVal: make('hpVal'),
                ammo: make('ammo'),
                ammoVal: make('ammoVal'),
                dmg: make('dmg'),
                prompt: make('prompt'),
                perf: make('perf'),
                toast: make('toast'),
                pause: make('pause'),
                complete: make('complete'),
                dead: make('dead'),
            };
            this.byRef.ammo.setAttribute('hidden', '');
            this.byRef.hp.setAttribute('hidden', '');
            this.children = Object.values(this.byRef);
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
            const m = String(sel).match(/\[data-ref="([^"]+)"\]/);
            if (m && this.byRef) return this.byRef[m[1]] || null;
            return null;
        }
        querySelectorAll() { return []; }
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

const ARMED_LOADOUT = Object.freeze({ hasPack: false, hasMelee: false, hasFirearm: true, hasHeadset: false });
const ARMED_WITH_BAT = Object.freeze({ hasPack: false, hasMelee: true, hasFirearm: true, hasHeadset: false });
const UNARMED_LOADOUT = Object.freeze({ hasPack: false, hasMelee: false, hasFirearm: false, hasHeadset: false });

describe('FIREARM_TUNING & createFirearmState defaults', () => {
    it('exports frozen pistol & deadCop tuning with 3-round RE2 breadcrumb mag', () => {
        expect(Object.isFrozen(FIREARM_TUNING)).toBe(true);
        expect(Object.isFrozen(FIREARM_TUNING.pistol)).toBe(true);
        expect(Object.isFrozen(FIREARM_TUNING.deadCop)).toBe(true);
        expect(FIREARM_TUNING.pistol.magSize).toBe(3);
        expect(FIREARM_TUNING.pistol.startingLoaded).toBe(3);
        expect(FIREARM_TUNING.pistol.deadCopSpareRounds).toBe(3);
        expect(FIREARM_TUNING.pistol.damage).toBe(3);
        expect(FIREARM_TUNING.pistol.shotNoiseRadius).toBeGreaterThan(COMBAT_TUNING.melee.hitNoiseRadius);

        const fs = createFirearmState();
        expect(fs).toMatchObject({
            equipped: false,
            magSize: 3,
            loaded: 0,
            reserve: 0,
            reloading: false,
            reloadElapsedMs: 0,
            shotsFired: 0,
        });
    });
});

describe('Dead cop body placement, prompt & loot drawer persistence', () => {
    it('places the dead officer walkable on the east crash strip, clear of exit circle and crawler spawn', () => {
        const geom = buildOverworldGeometry();
        const body = createDeadCopBody();
        expect(isOverworldWalkable(geom, body.x, body.y, PLAYER_RADIUS)).toBe(true);

        const distFromExit = Math.hypot(body.x - CRASH_SITE.exitCircle.x, body.y - CRASH_SITE.exitCircle.y);
        expect(distFromExit).toBeGreaterThan(CRASH_SITE.exitCircle.radius + 100);

        const crawler = AMBIENT_SPAWNS.find((s) => s.id === 'ambient-crash-east');
        expect(crawler).toBeTruthy();
        const distFromCrawler = Math.hypot(body.x - crawler.x, body.y - crawler.y);
        expect(distFromCrawler).toBeGreaterThan(150);
    });

    it('exposes LOOT · DEAD OFFICER prompt and LOOT · CRASH STRIP drawer view model', () => {
        const body = createDeadCopBody();
        expect(isDeadCopLooted(body)).toBe(false);
        expect(containerInteractVerb(body)).toBe('LOOT');

        const hit = findNearbyDeadCop(body, body.x + 20, body.y - 10);
        expect(hit).toBeTruthy();
        expect(hit.body).toBe(body);
        expect(findNearbyDeadCop(body, body.x + 200, body.y)).toBeNull();

        const target = deadCopPromptTarget(body);
        expect(resolveInteractPrompt(target).text).toBe('LOOT · DEAD OFFICER');

        const vm = buildLootViewModel(body);
        expect(vm.kicker).toBe('LOOT · CRASH STRIP');
        expect(vm.title).toBe('DEAD OFFICER');
        expect(vm.items.map((i) => [i.id, i.qty])).toEqual([
            ['pistol', 1],
            ['ammo_9mm', 3],
        ]);
    });

    it('stays looted and hides prompt once emptied via TAKE or TAKE ALL', () => {
        const b1 = createDeadCopBody();
        takeItemFromContainer(b1, 'pistol');
        expect(isDeadCopLooted(b1)).toBe(false);
        expect(deadCopPromptTarget(b1)).toBeTruthy();

        takeItemFromContainer(b1, 'ammo_9mm');
        takeItemFromContainer(b1, 'ammo_9mm');
        takeItemFromContainer(b1, 'ammo_9mm');
        expect(isDeadCopLooted(b1)).toBe(true);
        expect(b1.state).toBe('empty');
        expect(findNearbyDeadCop(b1, b1.x, b1.y)).toBeNull();
        expect(deadCopPromptTarget(b1)).toBeNull();

        const b2 = createDeadCopBody();
        const taken = takeAllFromContainer(b2);
        expect(taken).toHaveLength(2);
        expect(isDeadCopLooted(b2)).toBe(true);
        expect(findNearbyDeadCop(b2, b2.x, b2.y)).toBeNull();
    });
});

describe('Magazine, reserve ammo math & reload timing', () => {
    it('equips pistol loaded with 3 rounds and routes duplicate pistol rounds to reserve', () => {
        const fs = createFirearmState();
        const first = equipPistol(fs);
        expect(first).toEqual({ equippedNow: true, loadedAdded: 3, reserveAdded: 0 });
        expect(fs.equipped).toBe(true);
        expect(fs.loaded).toBe(3);
        expect(fs.reserve).toBe(0);

        addReserveAmmo(fs, 3);
        expect(fs.reserve).toBe(3);

        const dup = equipPistol(fs);
        expect(dup).toEqual({ equippedNow: false, loadedAdded: 0, reserveAdded: 3 });
        expect(fs.loaded).toBe(3);
        expect(fs.reserve).toBe(6);
    });

    it('handles startReload guards, incremental stepReload, partial reload, and short reserve', () => {
        const fs = createFirearmState();
        expect(canReload(fs)).toBe(false);
        expect(startReload(fs)).toMatchObject({ started: false, reason: 'unarmed' });

        equipPistol(fs);
        expect(startReload(fs)).toMatchObject({ started: false, reason: 'mag_full' });

        fs.loaded = 1;
        expect(startReload(fs)).toMatchObject({ started: false, reason: 'no_reserve' });

        addReserveAmmo(fs, 4);
        expect(canReload(fs)).toBe(true);
        expect(startReload(fs)).toMatchObject({ started: true, reason: 'reloading', durationMs: FIREARM_TUNING.pistol.reloadMs });
        expect(startReload(fs)).toMatchObject({ started: false, reason: 'already_reloading' });

        // Mid-reload blocks firing
        const blocked = fireShot(fs, { playerPos: { x: 100, y: 100 }, aimAngle: 0, loadout: ARMED_LOADOUT, nowMs: 1000 });
        expect(blocked.fired).toBe(false);
        expect(blocked.reason).toBe('reloading');

        const mid = stepReload(fs, 0.5);
        expect(mid.reloading).toBe(true);
        expect(mid.completed).toBe(false);
        expect(mid.progress).toBeGreaterThan(0.3);
        expect(mid.progress).toBeLessThan(0.5);
        expect(fs.loaded).toBe(1);

        // Completing reload transfers only the 2 needed rounds (1 + 2 = 3, reserve 4 - 2 = 2)
        const done = stepReload(fs, 0.9);
        expect(done).toMatchObject({ reloading: false, completed: true, loadedAdded: 2, loaded: 3, reserve: 2, progress: 1 });

        // Short reserve: loaded 0, reserve 1 -> reloads to 1 / 0
        fs.loaded = 0;
        fs.reserve = 1;
        expect(startReload(fs).started).toBe(true);
        const shortDone = stepReload(fs, FIREARM_TUNING.pistol.reloadMs / 1000);
        expect(shortDone).toMatchObject({ completed: true, loadedAdded: 1, loaded: 1, reserve: 0 });
    });
});

describe('Cooldown gating, hitscan, LOS, walker kills, dry-fire & noise', () => {
    it('enforces shot cooldown and dry-click cooldown without emitting noise on dry-fire', () => {
        const fs = createFirearmState({ equipped: true, loaded: 1, reserve: 2 });
        const emitNoise = vi.fn();
        const cd = FIREARM_TUNING.pistol.cooldownMs;

        expect(canFireShot(fs, ARMED_LOADOUT, 1000)).toBe(true);
        const shot1 = fireShot(fs, { playerPos: { x: 100, y: 100 }, aimAngle: 0, loadout: ARMED_LOADOUT, nowMs: 1000, emitNoise });
        expect(shot1.fired).toBe(true);
        expect(shot1.loaded).toBe(0);
        expect(shot1.noiseEmitted).toBe(true);
        expect(emitNoise).toHaveBeenCalledTimes(1);

        // Empty mag right away -> dryClick (since dryClick is separate cooldown)
        const dry1 = fireShot(fs, { playerPos: { x: 100, y: 100 }, aimAngle: 0, loadout: ARMED_LOADOUT, nowMs: 1050, emitNoise });
        expect(dry1.fired).toBe(false);
        expect(dry1.dryClick).toBe(true);
        expect(dry1.needsReload).toBe(true);
        expect(dry1.noiseEmitted).toBe(false);
        expect(emitNoise).toHaveBeenCalledTimes(1);

        // Dry-click spam suppressed inside dryClickCooldownMs
        const drySpam = fireShot(fs, { playerPos: { x: 100, y: 100 }, aimAngle: 0, loadout: ARMED_LOADOUT, nowMs: 1100, emitNoise });
        expect(drySpam.dryClick).toBe(false);
        expect(drySpam.reason).toBe('dry_cooldown');

        // Live fire cooldown check
        fs.loaded = 2;
        expect(canFireShot(fs, ARMED_LOADOUT, 1000 + cd - 10)).toBe(false);
        expect(canFireShot(fs, ARMED_LOADOUT, 1000 + cd)).toBe(true);
        const shot2 = fireShot(fs, { playerPos: { x: 100, y: 100 }, aimAngle: 0, loadout: ARMED_LOADOUT, nowMs: 1000 + cd, emitNoise });
        expect(shot2.fired).toBe(true);
        expect(emitNoise).toHaveBeenCalledTimes(2);
    });

    it('ray-circle intersection matches straight hits, grazing edge, behind, and out-of-range', () => {
        expect(rayCircleDistance(0, 0, 1, 0, 100, 0, 10, 200)).toBeCloseTo(90);
        expect(rayCircleDistance(0, 0, 1, 0, 100, 10, 10, 200)).toBeCloseTo(100);
        expect(rayCircleDistance(0, 0, 1, 0, 100, 12, 10, 200)).toBe(Infinity);
        expect(rayCircleDistance(0, 0, 1, 0, -50, 0, 10, 200)).toBe(Infinity);
        expect(rayCircleDistance(0, 0, 1, 0, 250, 0, 10, 200)).toBe(Infinity);
    });

    it('one-shots crawler, walker_a, and walker_b, respects LOS walls, skips culled, and hits closest', () => {
        const fs = createFirearmState({ equipped: true, loaded: 3, reserve: 0 });
        const cs = createCombatState();
        const ws = createWalkerState([
            { id: 'c1', type: 'walker_crawler', x: 560, y: 500 },
            { id: 'a1', type: 'walker_a', x: 640, y: 500 },
            { id: 'b1', type: 'walker_b', x: 700, y: 500 },
            { id: 'culled', type: 'walker_a', x: 540, y: 500 },
            { id: 'off', type: 'walker_a', x: 560, y: 590 },
        ]);
        ws.walkers[3].active = false;
        const cd = FIREARM_TUNING.pistol.cooldownMs;

        // Shot 1 hits closest active walker (c1) and ignores culled one in front
        const r1 = fireShot(fs, {
            playerPos: { x: 500, y: 500 },
            aimAngle: 0,
            loadout: ARMED_LOADOUT,
            walkerState: ws,
            combatState: cs,
            nowMs: 1000,
        });
        expect(r1.killed).toBe(true);
        expect(r1.hit.walkerId).toBe('c1');
        expect(cs.kills).toBe(1);
        expect(ws.walkers.some((w) => w.id === 'culled')).toBe(true);

        // Wall blocks shot toward a1
        const wall = { x: 580, y: 450, width: 20, height: 100 };
        const blocked = fireShot(fs, {
            playerPos: { x: 500, y: 500 },
            aimAngle: 0,
            loadout: ARMED_LOADOUT,
            walkerState: ws,
            combatState: cs,
            sightRects: [wall],
            nowMs: 1000 + cd,
        });
        expect(blocked.fired).toBe(true);
        expect(blocked.hit).toBeNull();
        expect(blocked.tracer.x2).toBeCloseTo(580, 0);

        // Clear shot kills walker_a, next kills walker_b
        const r2 = fireShot(fs, {
            playerPos: { x: 500, y: 500 },
            aimAngle: 0,
            loadout: ARMED_LOADOUT,
            walkerState: ws,
            combatState: cs,
            nowMs: 1000 + cd * 2,
        });
        expect(r2.hit.walkerId).toBe('a1');
        expect(r2.killed).toBe(true);

        fs.loaded = 1;
        const r3 = fireShot(fs, {
            playerPos: { x: 500, y: 500 },
            aimAngle: 0,
            loadout: ARMED_LOADOUT,
            walkerState: ws,
            combatState: cs,
            nowMs: 1000 + cd * 3,
        });
        expect(r3.hit.walkerId).toBe('b1');
        expect(r3.killed).toBe(true);
        expect(cs.kills).toBe(3);
        expect(ws.stats.total).toBe(2); // culled + off remain

        // Tracer progress helper
        expect(activeTracerProgress(r3.tracer, r3.tracer.startMs)).toEqual({ t: 0, alpha: 1 });
        expect(activeTracerProgress(r3.tracer, r3.tracer.startMs + r3.tracer.durationMs)).toBeNull();
    });

    it('staggers and alerts surviving high-HP targets', () => {
        const fs = createFirearmState({ equipped: true, loaded: 1, reserve: 0 });
        const ws = createWalkerState([{ id: 'tough', type: 'walker_b', x: 580, y: 500 }]);
        ws.walkers[0].hp = 10;
        const res = fireShot(fs, {
            playerPos: { x: 500, y: 500 },
            aimAngle: 0,
            loadout: ARMED_LOADOUT,
            walkerState: ws,
            nowMs: 1000,
        });
        expect(res.fired).toBe(true);
        expect(res.killed).toBe(false);
        expect(ws.walkers[0].hp).toBe(7);
        expect(ws.walkers[0].state).toBe(WALKER_STATES.CHASE);
        expect(ws.walkers[0].staggerTimer).toBeGreaterThan(0);
    });

    it('emits a loud gunshot noise pulse that alerts distant walkers', () => {
        const fs = createFirearmState({ equipped: true, loaded: 1, reserve: 0 });
        const ws = createWalkerState([{ id: 'distant', type: 'walker_a', x: 860, y: 500, facing: 0 }]);
        const pulses = [];
        const emitNoise = (x, y, radius, loud) => {
            pulses.push(createNoisePulse({ x, y, radius, loud, now: 1000 }));
        };

        const res = fireShot(fs, {
            playerPos: { x: 500, y: 500 },
            aimAngle: Math.PI, // shot west, walker is east looking away
            loadout: ARMED_LOADOUT,
            walkerState: ws,
            nowMs: 1000,
            emitNoise,
        });
        expect(res.noiseEmitted).toBe(true);
        expect(pulses[0].radius).toBe(FIREARM_TUNING.pistol.shotNoiseRadius);
        expect(pulses[0].loud).toBe(true);

        const evs = stepWalkers(ws, 0.1, { playerPos: null, noisePulses: pulses, nowMs: 1600 });
        expect(ws.walkers[0].state).toBe(WALKER_STATES.ALERT);
        expect(evs.some((e) => e.kind === 'alert' && e.walkerId === 'distant')).toBe(true);
    });

    it('allows melee swing while armed only when allowWithFirearm is explicitly true', () => {
        const cs = createCombatState();
        expect(canSwingMelee(cs, ARMED_WITH_BAT, 1000)).toBe(false);
        expect(canSwingMelee(cs, ARMED_WITH_BAT, 1000, { allowWithFirearm: true })).toBe(true);
        const swing = performMeleeSwing(cs, {
            playerPos: { x: 500, y: 500 },
            aimAngle: 0,
            loadout: ARMED_WITH_BAT,
            nowMs: 1000,
            allowWithFirearm: true,
        });
        expect(swing.swung).toBe(true);
    });
});

describe('Progressive HUD gating (hasFirearm, ammo readout & RELOAD pill)', () => {
    it('gates hudLoadout.hasFirearm, persists across takePickup, and drives buildAmmoHudModel', () => {
        let ps = createPickupState();
        const fs = createFirearmState();
        expect(hudLoadout(ps).hasFirearm).toBe(false);
        expect(buildAmmoHudModel(fs, hudLoadout(ps)).visible).toBe(false);

        equipPistol(fs);
        addReserveAmmo(fs, 3);
        ps = markFirearmEquipped(ps);
        expect(hudLoadout(ps).hasFirearm).toBe(true);

        ps = takePickup(ps, 'flashlight');
        expect(hudLoadout(ps).hasFirearm).toBe(true);
        expect(buildAmmoHudModel(fs, hudLoadout(ps))).toEqual({
            visible: true,
            loaded: 3,
            magSize: 3,
            reserve: 3,
            reloading: false,
            empty: false,
            text: '3 / 3',
        });

        fs.reloading = true;
        expect(buildAmmoHudModel(fs, hudLoadout(ps)).text).toBe('RELOADING…');
        expect(buildAmmoHudModel(fs, UNARMED_LOADOUT).visible).toBe(false);
    });

    it('suburbsHud.setAmmo caches DOM writes and toggles hidden/tone', () => {
        const doc = makeHudDoc();
        const prevDoc = globalThis.document;
        globalThis.document = doc;
        let hud;
        try {
            hud = createSuburbsHud({ mountEl: doc.uiRoot });
            const ammoEl = hud.root.querySelector('[data-ref="ammo"]');
            const ammoValEl = hud.root.querySelector('[data-ref="ammoVal"]');
            const setSpy = vi.spyOn(ammoEl, 'setAttribute');
            const remSpy = vi.spyOn(ammoEl, 'removeAttribute');

            hud.setAmmo({ visible: false, loaded: 0, reserve: 0 });
            expect(ammoEl.hidden).toBe(true);
            expect(setSpy).toHaveBeenCalledTimes(1);
            hud.setAmmo({ visible: false, loaded: 0, reserve: 0 });
            expect(setSpy).toHaveBeenCalledTimes(1);

            hud.setAmmo({ visible: true, loaded: 3, reserve: 3, text: '3 / 3' });
            expect(ammoEl.hidden).toBe(false);
            expect(ammoEl.dataset.tone).toBe('ok');
            expect(ammoValEl.textContent).toBe('3 / 3');
            expect(remSpy).toHaveBeenCalledTimes(1);

            // Redundant write skipped
            hud.setAmmo({ visible: true, loaded: 3, reserve: 3, text: '3 / 3' });
            expect(remSpy).toHaveBeenCalledTimes(1);

            hud.setAmmo({ visible: true, loaded: 0, reserve: 3, text: '0 / 3' });
            expect(ammoEl.dataset.tone).toBe('empty');
            expect(ammoValEl.textContent).toBe('0 / 3');

            hud.setAmmo({ visible: true, loaded: 0, reserve: 3, reloading: true, text: 'RELOADING…' });
            expect(ammoEl.dataset.tone).toBe('reload');
            expect(ammoValEl.textContent).toBe('RELOADING…');

            hud.destroy();
        } finally {
            globalThis.document = prevDoc;
        }
    });

    it('touchControls.setReloadVisible hides/shows RELOAD pill and caches DOM writes', () => {
        const doc = makeTouchDoc();
        const tc = createTouchControls({ document: doc });
        const reloadEl = tc.root.reloadBtn;
        const setSpy = vi.spyOn(reloadEl, 'setAttribute');
        const remSpy = vi.spyOn(reloadEl, 'removeAttribute');

        tc.setReloadVisible(false);
        expect(reloadEl.hidden).toBe(true);
        expect(setSpy).toHaveBeenCalledTimes(1);
        tc.setReloadVisible(false);
        expect(setSpy).toHaveBeenCalledTimes(1);

        tc.setReloadVisible(true);
        expect(reloadEl.hidden).toBe(false);
        expect(remSpy).toHaveBeenCalledTimes(1);
        tc.setReloadVisible(true);
        expect(remSpy).toHaveBeenCalledTimes(1);

        tc.destroy();
    });
});

describe('S18 SuburbsScene, HUD & legacy flag invariants', () => {
    it('wires dead cop body, pistol fire/reload, ammo HUD, and keeps zero blur CSS', () => {
        const scene = read('src/levels/suburbsScene.js');
        const hud = read('src/ui/suburbsHud.js');
        const hudCss = read('src/ui/suburbsHud.css');

        expect(scene).toContain("from './firearm.js'");
        expect(scene).toContain('this.deadCopBody = createDeadCopBody()');
        expect(scene).toContain('this.firearmState = createFirearmState()');
        expect(scene).toContain('_interactBody(');
        expect(scene).toContain('_drawDeadCopBody(');
        expect(scene).toContain('_drawFirearmTracer(');
        expect(scene).toContain('_handleFirearmShot(');
        expect(scene).toContain('_handleFirearmReload(');
        expect(scene).toContain('markFirearmEquipped(');
        expect(scene).toContain('buildAmmoHudModel(');
        expect(scene).toContain('frame.melee || frame.firePressed');
        expect(scene).toContain('allowWithFirearm: true');

        expect(hud).toContain('data-ref="ammo"');
        expect(hud).toContain('setAmmo');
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
