import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CONFIG } from '../src/config.js';
import { DEFAULT_STATS, DEFAULT_PERSISTENT } from '../src/persistence.js';
import {
    RADIO_TABS,
    SECTOR_LEVELS,
    RADIO_CONTACTS,
    mapLegacyTab,
    buildRadioModel,
    buildGearModel,
    buildPackModel,
    buildStashModel,
    buildTraderModel,
    buildSectorMapModel,
    buildSafehouseModel,
    buildQuests,
    medBayState,
    buyItem,
    sellItemByKey,
    acceptQuest,
    turnInQuest,
    medTreat,
    gunBenchCraft,
    gunBenchUpgrade,
    tinkerCraft,
    fitMod,
    removeMod,
    upgradeRestArea,
    buildGenerator,
    buildWorkbench,
    buildRepairStation,
    repairArmor,
    transferItem,
    prepareDeploy,
    fmtCountdown,
} from '../src/ui/hideoutRadio.js';

const root = resolve(__dirname, '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

function freshState(overrides = {}) {
    const stats = JSON.parse(JSON.stringify(DEFAULT_STATS));
    const persistent = JSON.parse(JSON.stringify(DEFAULT_PERSISTENT));
    stats.hideout.workbenchLvl = 0;
    stats.hideout.repairStationLvl = 0;
    Object.assign(stats, overrides.stats || {});
    Object.assign(persistent, overrides.persistent || {});
    return { stats, persistent };
}

// ---------------------------------------------------------------------------
// Static shape
// ---------------------------------------------------------------------------
describe('Radio Desk tab + contact definitions', () => {
    it('exposes the five required tabs in order', () => {
        expect(RADIO_TABS.map((t) => t.id)).toEqual(['radio', 'gear', 'pack', 'stash', 'map']);
        expect(RADIO_TABS.map((t) => t.label)).toEqual(['RADIO', 'GEAR', 'PACK', 'STASH', 'MAP']);
    });

    it('defines seven neighbourhood sectors and three diegetic contacts', () => {
        expect(SECTOR_LEVELS).toHaveLength(7);
        expect(SECTOR_LEVELS.map((s) => s.name)).toEqual([
            'Street', 'Apartment', 'Rooftop', 'Sewers', 'Hospital', 'Mall', 'Cemetery',
        ]);
        const ids = RADIO_CONTACTS.map((c) => c.id);
        expect(ids).toEqual(['trader', 'doc', 'tinker']);
        expect(RADIO_CONTACTS.map((c) => c.channel)).toEqual(['CH 03', 'CH 07', 'CH 11']);
        // Every contact must be gated by discovery progress, never a timer.
        RADIO_CONTACTS.forEach((c) => {
            expect(typeof c.unlockAt).toBe('number');
            expect(c.readyAt).toBeUndefined();
            expect(c.resetTime).toBeUndefined();
        });
    });

    it('maps legacy Phaser tab ids onto the new desk tabs', () => {
        expect(mapLegacyTab('facilities')).toBe('radio');
        expect(mapLegacyTab('shop')).toBe('radio');
        expect(mapLegacyTab('character')).toBe('gear');
        expect(mapLegacyTab('stash')).toBe('stash');
        expect(mapLegacyTab('extras')).toBe('radio');
        expect(mapLegacyTab(undefined)).toBe('radio');
    });

    it('formats crafting countdowns', () => {
        expect(fmtCountdown(90000)).toBe('1:30');
        expect(fmtCountdown(5000)).toBe('0:05');
        expect(fmtCountdown(-10)).toBe('0:00');
    });
});

// ---------------------------------------------------------------------------
// Contacts tied to world discovery
// ---------------------------------------------------------------------------
describe('radio contacts follow world discovery (not timers)', () => {
    it('opens Trader and Doc from the start, and Tinker only after clearing Sector 01', () => {
        const fresh = freshState();
        const model = buildRadioModel(fresh, 'trader');
        const byId = Object.fromEntries(model.contacts.map((c) => [c.id, c]));
        expect(byId.trader.unlocked).toBe(true);
        expect(byId.doc.unlocked).toBe(true);
        expect(byId.tinker.unlocked).toBe(false);
        expect(byId.tinker.unlockText).toMatch(/Clear Sector 01 Street/);

        const progressed = freshState({ stats: { highestLevelUnlocked: 2 } });
        const m2 = buildRadioModel(progressed, 'tinker');
        expect(m2.contact.unlocked).toBe(true);
        expect(m2.contact.unlockText).toBe('');
    });

    it('signal strength grows with sector progress, not time', () => {
        const low = buildRadioModel(freshState({ stats: { highestLevelUnlocked: 1 } }), 'trader');
        const high = buildRadioModel(freshState({ stats: { highestLevelUnlocked: 7 } }), 'trader');
        const sig = (m, id) => m.contacts.find((c) => c.id === id).signal;
        expect(sig(high, 'trader')).toBeGreaterThan(sig(low, 'trader'));
        expect(sig(high, 'tinker')).toBeGreaterThan(0);
        expect(sig(low, 'tinker')).toBe(0);
        // No timer fields exist anywhere on the contact model
        low.contacts.forEach((c) => {
            expect(c.readyAt).toBeUndefined();
            expect(c.stamina).toBeUndefined();
            expect(c.expiresAt).toBeUndefined();
        });
    });

    it('surfaces Doc status from vitals and Tinker status from bench state', () => {
        const sick = freshState({ stats: { infection: 40, blood: 30, maxBlood: 100 } });
        const docStatus = buildRadioModel(sick, 'doc').contacts.find((c) => c.id === 'doc').status;
        expect(docStatus).toMatch(/Infection 40%/);

        const healthy = freshState();
        expect(buildRadioModel(healthy, 'doc').contacts.find((c) => c.id === 'doc').status).toBe('Vitals stable');

        const tinker = freshState({
            stats: { highestLevelUnlocked: 3, hideout: { ...JSON.parse(JSON.stringify(DEFAULT_STATS.hideout)), gunBench: { level: 2, crafting: null }, tinkerBench: { crafting: null } } },
            persistent: { modInventory: ['suppressor'] },
        });
        expect(buildRadioModel(tinker, 'tinker').contacts.find((c) => c.id === 'tinker').status).toBe('Bench LVL 2 · 1 loose mods');
    });

    it('keeps legacy timer-era save fields untouched by the desk', () => {
        const legacy = freshState({
            persistent: {
                insuranceActive: true,
                insuranceReturns: [{ itemId: 'vest', count: 1, readyAt: Date.now() + 60000 }],
                activeDailies: [{ id: 'd1', progress: 2 }],
                dailyResetTime: 123456,
                activeWeeklies: [{ id: 'w1', progress: 1 }],
                weeklyResetTime: 654321,
            },
        });
        const before = JSON.stringify(legacy.persistent);
        buildRadioModel(legacy, 'trader');
        buildSectorMapModel(legacy, 1);
        buildSafehouseModel(legacy);
        expect(JSON.stringify(legacy.persistent)).toBe(before);
        // And the save still contains those legacy keys for old versions
        expect(legacy.persistent.insuranceReturns).toHaveLength(1);
        expect(legacy.persistent.dailyResetTime).toBe(123456);
    });
});

// ---------------------------------------------------------------------------
// Safe house board
// ---------------------------------------------------------------------------
describe('safe house facilities', () => {
    it('lists the four buildable stations with affordable/disabled buttons', () => {
        const poor = buildSafehouseModel(freshState({ persistent: { scrap: 0 } }));
        expect(poor.map((c) => c.id)).toEqual(['rest', 'generator', 'workbench', 'repair']);
        expect(poor.every((c) => c.button.disabled)).toBe(true);

        const rich = buildSafehouseModel(freshState({ persistent: { scrap: 100 } }));
        expect(rich.find((c) => c.id === 'rest').button.disabled).toBe(false);
        expect(rich.find((c) => c.id === 'workbench').button.disabled).toBe(false);
        expect(rich.find((c) => c.id === 'repair').button.disabled).toBe(false);
        // Generator still needs a Spark Plug
        expect(rich.find((c) => c.id === 'generator').button.disabled).toBe(true);
    });

    it('upgrades the rest area (heal + max hp bump) and takes scrap', () => {
        const s = freshState({ persistent: { scrap: 20 } });
        s.stats.hp = 50;
        const r1 = upgradeRestArea(s);
        expect(r1.ok).toBe(true);
        expect(s.stats.hideout.restAreaLvl).toBe(1);
        expect(s.persistent.scrap).toBe(15);
        expect(s.stats.hp).toBe(s.stats.maxHp);
        const r2 = upgradeRestArea(s);
        expect(r2.ok).toBe(true);
        expect(s.stats.hideout.restAreaLvl).toBe(2);
        expect(s.stats.maxHp).toBe(DEFAULT_STATS.maxHp + 2);
        expect(s.persistent.scrap).toBe(5);
        expect(upgradeRestArea(s).ok).toBe(false);
    });

    it('builds the generator only with scrap + spark plug, consuming the plug', () => {
        const s = freshState({ persistent: { scrap: 15 } });
        expect(buildGenerator(s).ok).toBe(false); // no plug
        s.persistent.stash.items.push({ placementId: 1, itemId: 'plug', count: 1, row: 0, col: 0, sizeW: 1, sizeH: 1 });
        const res = buildGenerator(s);
        expect(res.ok).toBe(true);
        expect(s.stats.hideout.generatorLvl).toBe(1);
        expect(s.persistent.scrap).toBe(5);
        expect(s.persistent.stash.items.some((p) => p.itemId === 'plug')).toBe(false);
        expect(buildGenerator(s).ok).toBe(false);
    });

    it('builds workbench and repair station, then repairs damaged armor', () => {
        const s = freshState({ persistent: { scrap: 100 } });
        s.stats.armor.body = { name: 'VEST', durability: 20, maxDurability: 50 };
        expect(repairArmor(s).ok).toBe(false); // station not built
        expect(buildWorkbench(s).ok).toBe(true);
        expect(s.persistent.scrap).toBe(85);
        expect(buildRepairStation(s).ok).toBe(true);
        expect(s.persistent.scrap).toBe(65);
        expect(repairArmor(s).ok).toBe(true);
        expect(s.stats.armor.body.durability).toBe(50);
        expect(s.persistent.scrap).toBe(65 - 30 * CONFIG.HIDEOUT.REPAIR_COST_PER_POINT);
        expect(repairArmor(s).ok).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// Med Bay (Doc)
// ---------------------------------------------------------------------------
describe('Med Bay cure/heal', () => {
    it('detects what needs treatment', () => {
        const s = freshState({ stats: { infection: 25, blood: 20, maxBlood: 100, hp: 150 } });
        const doc = medBayState(s);
        expect(doc.needs).toBe(true);
        expect(doc.needsCure).toBe(true);
        expect(doc.needsBlood).toBe(true);
        expect(doc.needsHp).toBe(true);
    });

    it('cures infection, refills blood, restores every limb and hp for scrap', () => {
        const s = freshState({ stats: { infection: 60, blood: 10, maxBlood: 100 }, persistent: { scrap: 20 } });
        s.stats.limbHp.leftArm = { hp: 2, maxHp: 15, status: 'fractured', effects: ['break'] };
        s.stats.hp = 150;
        const res = medTreat(s);
        expect(res.ok).toBe(true);
        expect(s.stats.infection).toBe(0);
        expect(s.stats.blood).toBe(100);
        expect(s.stats.limbHp.leftArm).toMatchObject({ hp: 15, maxHp: 15, effects: [] });
        expect(s.stats.hp).toBe(s.stats.maxHp);
        expect(s.persistent.scrap).toBe(20 - CONFIG.HIDEOUT.MED_BAY_COST);
        expect(medTreat(s).ok).toBe(false); // already patched up
    });

    it('refuses when scrap is short', () => {
        const s = freshState({ stats: { infection: 30 }, persistent: { scrap: 2 } });
        const res = medTreat(s);
        expect(res.ok).toBe(false);
        expect(s.stats.infection).toBe(30);
        expect(s.persistent.scrap).toBe(2);
    });
});

// ---------------------------------------------------------------------------
// Trader Buy / Sell / Quests
// ---------------------------------------------------------------------------
describe('Caravan Trader', () => {
    it('sells stock to the stash and debits the right currency', () => {
        const s = freshState({ persistent: { credits: 100 } });
        const res = buyItem(s, 'ammo_bundle');
        expect(res.ok).toBe(true);
        expect(s.persistent.credits).toBe(85);
        expect(s.persistent.itemsBought).toBe(1);
        const ammo = s.persistent.stash.items.find((p) => p.itemId === 'ammo');
        expect(ammo.count).toBe(50);
    });

    it('applies the Haggler discount and refuses when broke', () => {
        const s = freshState({ persistent: { credits: 15, unlockedSkills: ['haggler'] } });
        const model = buildTraderModel(s, 'buy');
        const bundle = model.buy.find((b) => b.id === 'ammo_bundle');
        expect(bundle.cost).toBe(Math.floor(15 * 0.85));
        expect(bundle.discounted).toBe(true);
        expect(buyItem(s, 'ammo_bundle').ok).toBe(true);
        expect(s.persistent.credits).toBe(15 - Math.floor(15 * 0.85));

        const broke = freshState({ persistent: { credits: 0 } });
        expect(buyItem(broke, 'ammo_bundle').ok).toBe(false);
        expect(broke.persistent.credits).toBe(0);
    });

    it('med kit heals hp, refuses when consumable slots are full, and mods land in modInventory', () => {
        const s = freshState({ persistent: { credits: 200, materials: 100 } });
        s.stats.hp = 100;
        expect(buyItem(s, 'med_kit').ok).toBe(true);
        expect(s.stats.hp).toBe(105);
        expect(s.persistent.totalHPHealed).toBe(5);

        expect(buyItem(s, 'adrenaline').ok).toBe(true);
        expect(s.stats.consumables[0]).toBe('adrenaline');
        expect(buyItem(s, 'armor_patch').ok).toBe(true);
        expect(buyItem(s, 'antidote').ok).toBe(true);
        const before = s.persistent.credits;
        const full = buyItem(s, 'adrenaline');
        expect(full.ok).toBe(false);
        expect(s.persistent.credits).toBe(before);

        expect(buyItem(s, 'suppressor').ok).toBe(true);
        expect(s.persistent.modInventory).toContain('suppressor');
    });

    it('sells grid items, armor, consumables and loose mods through a stable key', () => {
        const s = freshState({ persistent: { credits: 0, materials: 0, modInventory: ['suppressor'], stash: { gridW: 12, gridH: 16, items: [], _nextId: 1 } } });
        s.persistent.stash.items.push({ placementId: 7, itemId: 'vest', count: 1, row: 0, col: 0, sizeW: 1, sizeH: 1 });
        s.stats.armor.head = { name: 'HELMET', durability: 30, maxDurability: 30 };
        s.stats.consumables[0] = 'adrenaline';

        const model = buildTraderModel(s, 'sell');
        const keys = model.sell.map((x) => x.key);
        expect(keys).toContain('grid:stash:7');
        expect(keys).toContain('armor:head');
        expect(keys).toContain('consumable:0');
        expect(keys).toContain('mod:suppressor');

        expect(sellItemByKey(s, 'grid:stash:7').ok).toBe(true);
        expect(s.persistent.credits).toBe(12);
        expect(s.persistent.stash.items).toHaveLength(0);

        expect(sellItemByKey(s, 'armor:head').ok).toBe(true);
        expect(s.stats.armor.head).toBeNull();
        expect(s.persistent.credits).toBe(22);

        expect(sellItemByKey(s, 'consumable:0').ok).toBe(true);
        expect(s.stats.consumables[0]).toBeNull();
        expect(s.persistent.credits).toBe(34);

        expect(sellItemByKey(s, 'mod:suppressor').ok).toBe(true);
        expect(s.persistent.modInventory).toHaveLength(0);
        expect(s.persistent.materials).toBe(10);
        expect(s.persistent.itemsSold).toBe(4);

        expect(sellItemByKey(s, 'grid:stash:7').ok).toBe(false);
    });

    it('accepts and completes a quest from stash items', () => {
        const s = freshState({ persistent: { stash: { gridW: 12, gridH: 16, items: [], _nextId: 1 } } });
        s.persistent.stash.items.push({ placementId: 3, itemId: 'cigarettes', count: 10, row: 0, col: 0, sizeW: 1, sizeH: 1 });
        expect(turnInQuest(s, 'cigarettes_10').ok).toBe(false); // not accepted yet
        expect(acceptQuest(s, 'cigarettes_10').ok).toBe(true);
        let q = buildQuests(s)[0];
        expect(q.state).toBe('active');
        expect(q.have).toBe(10);
        expect(q.canTurnIn).toBe(true);

        const res = turnInQuest(s, 'cigarettes_10', 10);
        expect(res.ok).toBe(true);
        expect(s.persistent.completedQuests).toContain('cigarettes_10');
        expect(s.persistent.activeQuests).not.toContain('cigarettes_10');
        expect(s.persistent.scrap).toBe(100);
        expect(s.persistent.stash.items.some((p) => p.itemId === 'cigarettes')).toBe(false);
        q = buildQuests(s)[0];
        expect(q.state).toBe('done');
    });
});

// ---------------------------------------------------------------------------
// Gun Bench / Tinker bench / Mods
// ---------------------------------------------------------------------------
describe('Gun Bench + Tinker bench', () => {
    it('crafts ammo on a press job, blocks double-start, then claims into the stash', () => {
        const s = freshState({ persistent: { scrap: 5, stash: { gridW: 12, gridH: 16, items: [], _nextId: 1 } } });
        const start = gunBenchCraft(s, '9mm', 1000);
        expect(start.ok).toBe(true);
        expect(s.persistent.scrap).toBe(4);
        expect(s.stats.hideout.gunBench.crafting).toMatchObject({ itemId: 'ammo_9mm', count: 4, finishTime: 1000 + CONFIG.HIDEOUT.GUN_BENCH_CRAFT_9MM.timeMs });

        expect(gunBenchCraft(s, '9mm', 2000).ok).toBe(false); // still running
        const claim = gunBenchCraft(s, 'claim', 1000 + CONFIG.HIDEOUT.GUN_BENCH_CRAFT_9MM.timeMs);
        expect(claim.ok).toBe(true);
        expect(s.stats.hideout.gunBench.crafting).toBeNull();
        const ammo = s.persistent.stash.items.find((p) => p.itemId === 'ammo_9mm');
        expect(ammo.count).toBe(4);
        s.persistent.scrap = 0;
        expect(gunBenchCraft(s, '9mm', 999999).ok).toBe(false); // out of scrap
    });

    it('gates shells behind the LVL 2 upgrade', () => {
        const s = freshState({ persistent: { scrap: 25, stash: { gridW: 12, gridH: 16, items: [], _nextId: 1 } } });
        expect(gunBenchCraft(s, 'shells', 0).ok).toBe(false);
        expect(gunBenchUpgrade(s).ok).toBe(true);
        expect(s.stats.hideout.gunBench.level).toBe(2);
        expect(s.persistent.scrap).toBe(5);
        expect(gunBenchCraft(s, 'shells', 0).ok).toBe(true);
        expect(s.stats.hideout.gunBench.crafting.itemId).toBe('ammo_shells');
        expect(gunBenchUpgrade(s).ok).toBe(false);
    });

    it('fabricates and claims Night Vision via the Tinker bench', () => {
        const s = freshState({ persistent: { scrap: 4, stash: { gridW: 12, gridH: 16, items: [], _nextId: 1 } } });
        expect(tinkerCraft(s, 1000).ok).toBe(true);
        expect(s.persistent.scrap).toBe(1);
        expect(tinkerCraft(s, 2000).ok).toBe(false);
        const claim = tinkerCraft(s, 1000 + CONFIG.TIMINGS.NVG_CRAFT);
        expect(claim.ok).toBe(true);
        expect(s.stats.hideout.tinkerBench.crafting).toBeNull();
        expect(s.persistent.stash.items.some((p) => p.itemId === 'nvg')).toBe(true);
        expect(tinkerCraft(s, 999999).ok).toBe(false); // only 1 scrap left
    });
});

describe('Gun Bench weapon mods', () => {
    it('fits a loose mod onto a compatible weapon slot, swaps the old one back, and removes it', () => {
        const s = freshState({
            stats: { weaponSlots: { primary: 'rifle', secondary: 'smg', sidearm: 'pistol', melee: null } },
            persistent: { modInventory: ['suppressor', 'laser_sight', 'rapid_fire'] },
        });
        // rifle muzzle accepts suppressor
        const fit = fitMod(s, 'suppressor', 'primary', 'muzzle');
        expect(fit.ok).toBe(true);
        expect(s.stats.weaponSlotMods.primary.muzzle).toBe('suppressor');
        expect(s.persistent.modInventory).toEqual(['laser_sight', 'rapid_fire']);

        // rapid_fire is pistol/smg only — must not fit on the rifle
        expect(fitMod(s, 'rapid_fire', 'primary', 'extra_modifier').ok).toBe(false);
        expect(s.persistent.modInventory).toContain('rapid_fire');

        // laser_sight fits the sidearm's light mount
        expect(fitMod(s, 'laser_sight', 'sidearm', 'flashlight_laser').ok).toBe(true);
        expect(s.stats.weaponSlotMods.sidearm.flashlight_laser).toBe('laser_sight');

        // removing returns it to the loose mod inventory
        expect(removeMod(s, 'primary', 'muzzle').ok).toBe(true);
        expect(s.stats.weaponSlotMods.primary.muzzle).toBeNull();
        expect(s.persistent.modInventory).toContain('suppressor');
        expect(removeMod(s, 'primary', 'muzzle').ok).toBe(false);
    });

    it('reports owned mods with fit targets in the model', () => {
        const s = freshState({
            stats: { weaponSlots: { primary: 'rifle', secondary: 'smg', sidearm: 'pistol', melee: null } },
            persistent: { modInventory: ['suppressor'] },
        });
        const model = buildRadioModel(s, 'tinker');
        const mod = model.mods.owned.find((m) => m.modId === 'suppressor');
        expect(mod.fits.map((f) => f.slotId)).toEqual(expect.arrayContaining(['primary', 'secondary', 'sidearm']));
        expect(model.mods.slots.find((sl) => sl.slotId === 'primary').weaponLabel).toBe('ASSAULT RIFLE');
    });
});

// ---------------------------------------------------------------------------
// Gear / Pack / Stash views + transfer
// ---------------------------------------------------------------------------
describe('Gear / Pack / Stash models', () => {
    it('builds gear rows from the default loadout', () => {
        const g = buildGearModel(freshState());
        const bySlot = Object.fromEntries(g.weapons.map((w) => [w.slotId, w]));
        expect(bySlot.primary.label).toBe('ASSAULT RIFLE');
        expect(bySlot.secondary.label).toBe('SMG');
        expect(bySlot.sidearm.label).toBe('9MM PISTOL');
        expect(bySlot.melee.empty).toBe(true);
        expect(g.armor).toHaveLength(7);
        expect(g.armor.every((a) => a.empty)).toBe(true);
        expect(g.limbs).toHaveLength(8);
        expect(g.bonuses.length).toBeGreaterThan(0);
    });

    it('lists backpack items with cell usage and transfers them to the stash', () => {
        const s = freshState();
        s.stats.backpack.items.push({ placementId: 1, itemId: 'grenade', count: 1, row: 0, col: 0, sizeW: 1, sizeH: 1 });
        s.stats.backpack.items.push({ placementId: 2, itemId: 'medkit', count: 1, row: 1, col: 0, sizeW: 1, sizeH: 2, durability: 4, maxDurability: 4 });
        const pack = buildPackModel(s);
        expect(pack.backpack.items).toHaveLength(2);
        expect(pack.backpack.used).toBe(3);

        const res = transferItem(s, 'pack-to-stash', 2);
        expect(res.ok).toBe(true);
        expect(s.stats.backpack.items).toHaveLength(1);
        const moved = s.persistent.stash.items.find((p) => p.itemId === 'medkit');
        expect(moved).toMatchObject({ durability: 4, maxDurability: 4 });

        // stash → pack brings it back and keeps durability
        const back = transferItem(s, 'stash-to-pack', moved.placementId);
        expect(back.ok).toBe(true);
        expect(s.stats.backpack.items.some((p) => p.itemId === 'medkit' && p.durability === 4)).toBe(true);
    });

    it('rolls back a transfer when the destination is full', () => {
        const s = freshState();
        s.stats.backpack.items.push({ placementId: 1, itemId: 'vest', count: 1, row: 0, col: 0, sizeW: 1, sizeH: 1 });
        // Tiny stash that cannot fit the vest
        s.persistent.stash = { gridW: 1, gridH: 1, items: [], _nextId: 1 };
        s.persistent.stash.items.push({ placementId: 9, itemId: 'meds', count: 1, row: 0, col: 0, sizeW: 1, sizeH: 1 });
        const res = transferItem(s, 'pack-to-stash', 1);
        expect(res.ok).toBe(false);
        expect(s.stats.backpack.items.some((p) => p.placementId === 1)).toBe(true);
    });

    it('stash model carries sell values from CONFIG.TRADER.SELL_GRID and loose mods', () => {
        const s = freshState({ persistent: { modInventory: ['suppressor', 'suppressor'] } });
        s.persistent.stash.items.push({ placementId: 4, itemId: 'vest', count: 1, row: 0, col: 0, sizeW: 1, sizeH: 1 });
        s.persistent.stash.items.push({ placementId: 5, itemId: 'cigarettes', count: 3, row: 0, col: 1, sizeW: 1, sizeH: 1 });
        s.persistent.stash.items.push({ placementId: 6, itemId: 'nvg', count: 1, row: 0, col: 2, sizeW: 1, sizeH: 1 });
        const model = buildStashModel(s);
        const byId = Object.fromEntries(model.items.map((x) => [x.itemId, x]));
        expect(byId.vest.sell).toMatchObject({ value: 12, currency: 'credits' });
        expect(byId.cigarettes.sell).toMatchObject({ value: 6, currency: 'credits' });
        expect(byId.nvg.sell).toBeNull();
        const sup = model.looseMods.find((m) => m.modId === 'suppressor');
        expect(sup.count).toBe(2);
        expect(sup.value).toBe(Math.floor(CONFIG.MODS.SUPPRESSOR.cost.amount * 0.5));
    });
});

// ---------------------------------------------------------------------------
// Sector map + Deploy
// ---------------------------------------------------------------------------
describe('Neighbourhood sector map + Deploy', () => {
    it('marks cleared, target and locked sectors from save progress', () => {
        const s = freshState({ stats: { highestLevelUnlocked: 3, nextLevel: 3 } });
        const m = buildSectorMapModel(s, 3);
        const byId = Object.fromEntries(m.sectors.map((x) => [x.id, x]));
        expect(byId[1]).toMatchObject({ stateId: 'cleared', unlocked: true, cleared: true });
        expect(byId[2]).toMatchObject({ stateId: 'cleared', unlocked: true });
        expect(byId[3]).toMatchObject({ stateId: 'target', selected: true, unlocked: true });
        expect(byId[4]).toMatchObject({ stateId: 'locked', unlocked: false });
        expect(byId[7]).toMatchObject({ stateId: 'locked' });
        expect(m.detail).toMatchObject({ id: 3, canDeploy: true });
        expect(m.roads.some((r) => r.open)).toBe(true);
        expect(m.roads.find((r) => r.b === 7).open).toBe(false);
    });

    it('never leaves the selection on a locked sector', () => {
        const s = freshState({ stats: { highestLevelUnlocked: 1, nextLevel: 1 } });
        expect(buildSectorMapModel(s, 6).selected).toBe(1);
        expect(buildSectorMapModel(s, null).selected).toBe(1);
    });

    it('honours persistent.level7Completed for the final sector', () => {
        const s = freshState({ stats: { highestLevelUnlocked: 7, nextLevel: 7 }, persistent: { level7Completed: true } });
        const m = buildSectorMapModel(s, 7);
        expect(m.sectors.find((x) => x.id === 7).stateId).toBe('cleared');
    });

    it('prepareDeploy refuses dark sectors, applies rest/generator bonuses, refills mags and sets nextLevel', () => {
        const s = freshState({ stats: { highestLevelUnlocked: 2, nextLevel: 1, hp: 100, maxHp: 190 }, persistent: { scrap: 0 } });
        s.stats.magazines.rifle = 0;
        expect(prepareDeploy(s, 5).ok).toBe(false);
        expect(s.stats.nextLevel).toBe(1);

        s.stats.hideout.restAreaLvl = 2;
        s.stats.hideout.generatorLvl = 1;
        const res = prepareDeploy(s, 2);
        expect(res.ok).toBe(true);
        expect(s.stats.hp).toBe(190); // 100 + full heal capped at max
        expect(s.stats.magazines.rifle).toBe(CONFIG.WEAPONS.RIFLE.MAG_SIZE);
        expect(s.stats.nextLevel).toBe(2);
        expect(s.stats.backpack.items.some((p) => p.itemId === 'flashlight')).toBe(true);
    });

    it('generates a deploy button with a 44px+ touch target in the CSS', () => {
        const css = read('src/ui/hideoutRadio.css');
        expect(css).toMatch(/\.hr-deploy\s*{[^}]*min-height:\s*52px/);
        expect(css).toMatch(/\.hr-sector\s*{[^}]*min-width:\s*44px/);
        expect(css).toMatch(/\.hr-sector\s*{[^}]*min-height:\s*44px/);
        expect(css).toMatch(/@media \(pointer: coarse\)[\s\S]*?\.hr-sector\s*{[^}]*min-width:\s*48px/);
    });
});

// ---------------------------------------------------------------------------
// DOM + CSS contract (source-level, matching the S3 overlay test style)
// ---------------------------------------------------------------------------
describe('Radio Desk DOM + CSS contract', () => {
    const js = read('src/ui/hideoutRadio.js');
    const css = read('src/ui/hideoutRadio.css');

    it('mounts inside #ui-root and builds the required regions', () => {
        expect(js).toContain("document.getElementById('ui-root')");
        expect(js).toContain("dataset.ui = 'hideout-radio'");
        const regions = ['hr-top', 'hr-tabs', 'hr-body', 'hr-radio', 'hr-contacts', 'hr-station', 'hr-safehouse', 'hr-map-layout', 'hr-deploy', 'hr-sheet'];
        for (const cls of regions) expect(js).toContain(cls);
        for (const cls of ['hr-top', 'hr-tabs', 'hr-body', 'hr-radio', 'hr-contact', 'hr-station', 'hr-safehouse', 'hr-map', 'hr-sector', 'hr-deploy', 'hr-sheet']) {
            expect(css).toContain(`.${cls}`);
        }
    });

    it('provides all five tabs and their data hooks', () => {
        for (const tab of ['radio', 'gear', 'pack', 'stash', 'map']) {
            expect(js).toContain(`id: '${tab}'`);
            expect(js).toMatch(new RegExp(`case '${tab}'`));
        }
        expect(js).toContain('data-action="tab"');
        expect(js).toContain('data-action="deploy"');
        expect(js).toContain('data-action="trader-buy"');
        expect(js).toContain('data-action="trader-sell"');
        expect(js).toContain('data-action="med-treat"');
        expect(js).toContain('data-action="gun-craft"');
        expect(js).toContain('data-action="mod-fit"');
    });

    it('keeps 44px+ touch targets for tabs, sectors and buttons on phone landscape', () => {
        expect(css).toMatch(/\.hr-tab\s*{[^}]*min-height:\s*44px/);
        expect(css).toMatch(/@media \(max-height: 520px\)/);
        const mobile = css.slice(css.indexOf('@media (max-height: 520px)'));
        expect(mobile).toMatch(/\.hr-tab\s*{[^}]*min-height:\s*44px/);
        expect(mobile).toMatch(/\.hr-contact-list\s*{[^}]*grid-template-columns:\s*repeat\(3/);
        // compact map keeps a two-column board (map + sticky deploy)
        expect(mobile).toMatch(/\.hr-map-layout\s*{[^}]*display:\s*grid[^}]*grid-template-columns:\s*minmax\(0,\s*1\.3fr\)\s+minmax\(240px,\s*0\.85fr\)/);
        expect(mobile).toMatch(/\.hr-sector-detail\s+\.hr-deploy\s*{[^}]*position:\s*sticky/);
    });

    it('lays the desk out in multiple columns on desktop', () => {
        expect(css).toMatch(/\.hr-radio\s*{[^}]*grid-template-columns:\s*minmax\(260px,\s*300px\)\s+minmax\(0,\s*1fr\)\s+minmax\(250px,\s*300px\)/);
        expect(css).toMatch(/\.hr-gear\s*{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
        expect(css).toMatch(/\.hr-map-layout\s*{[^}]*grid-template-columns:\s*minmax\(0,\s*1\.5fr\)\s+minmax\(290px,\s*0\.9fr\)/);
    });

    it('uses the shared design tokens rather than stray hex colors for panels', () => {
        expect(css).toContain('var(--panel)');
        expect(css).toContain('var(--amber)');
        expect(css).toContain('var(--olive)');
        expect(css).toContain('var(--danger)');
        expect(css).toContain('var(--font-mono)');
    });

    it('does not reference timer-driven grind systems from the contacts panel', () => {
        // Contacts + safehouse model code should not read daily/weekly reset or insurance waits.
        expect(js).not.toMatch(/activeDailies|activeWeeklies|dailyResetTime|weeklyResetTime/);
        expect(js).not.toMatch(/insuranceReturns|insuranceActive|INSURANCE_RETURN/);
    });
});
