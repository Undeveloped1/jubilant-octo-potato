import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getDefaultLimbHp } from '../src/config.js';
import {
    itemCategory,
    itemTileModel,
    buildGearModel,
    buildLimbModels,
    applicableLimbIds,
    buildActions,
    prepareContext,
    encodeRef,
    decodeRef,
    resolveRef,
    fillMag,
    unloadMag,
    loadMagIntoWeapon,
    applyMedToLimb,
    equipItem,
    unequipSlot,
    transferItemTo,
    moveItemToCell,
    moveItemToPocket,
    dropItem,
    runInventoryAction,
    listContainerSpecs,
    createInventoryOverlay,
} from '../src/ui/inventoryOverlay.js';

const root = resolve(__dirname, '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

function freshStats(overrides = {}) {
    const limbHp = getDefaultLimbHp();
    return {
        hp: 190, maxHp: 190, blood: 100, maxBlood: 100, infection: 0,
        armor: { head: null, body: null, ears: null, arms: null, feet: null, rig: null, nvg: null },
        rigGrid: null,
        weaponSlots: { primary: 'rifle', secondary: null, sidearm: 'pistol', melee: null },
        weaponSlotMods: { primary: null, secondary: null, sidearm: null, melee: null },
        equippedMagazines: { pistol: null, smg: null, rifle: null },
        equippedBackpack: { itemId: 'backpack_default', placementId: 'equipped' },
        backpackInventories: {},
        backpack: { gridW: 6, gridH: 9, items: [], _nextId: 1 },
        secureContainerGrid: { gridW: 2, gridH: 3, items: [], _nextId: 1 },
        medBagGrid: { gridW: 2, gridH: 2, items: [], _nextId: 1 },
        pockets: [[null, null], [null, null], [null], [null]],
        limbHp,
        ...overrides,
    };
}

function freshPersistent(overrides = {}) {
    return {
        stash: { gridW: 14, gridH: 54, items: [], _nextId: 1 },
        backpackInventories: {},
        rigInventories: {},
        ammoBoxInventories: {},
        secureContainerInventories: {},
        medBagInventories: {},
        ...overrides,
    };
}

function addToBackpack(stats, p) {
    stats.backpack.items.push({ placementId: stats.backpack._nextId++, sizeW: 1, sizeH: 1, row: 0, col: 0, count: 1, ...p });
    stats.backpack._nextId = stats.backpack._nextId;
    return stats.backpack.items[stats.backpack.items.length - 1];
}

describe('inventory overlay helpers', () => {
    it('colour-codes items into med / key / ammo / gear', () => {
        expect(itemCategory('medkit')).toBe('med');
        expect(itemCategory('bandage')).toBe('med');
        expect(itemCategory('key')).toBe('key');
        expect(itemCategory('plug')).toBe('key');
        expect(itemCategory('suppressor')).toBe('key');
        expect(itemCategory('mag_pistol')).toBe('ammo');
        expect(itemCategory('ammo_9mm')).toBe('ammo');
        expect(itemCategory('grenade')).toBe('ammo');
        expect(itemCategory('vest')).toBe('gear');
        expect(itemCategory('rifle')).toBe('gear');
        expect(itemCategory('rig')).toBe('gear');
    });

    it('builds crisp tile models with mag badges, counts and durability bars', () => {
        const mag = itemTileModel({ itemId: 'mag_pistol', count: 1, rounds: 12, maxRounds: 17 });
        expect(mag.magBadge).toBe('12/17');
        expect(mag.category).toBe('ammo');
        expect(mag.aria).toContain('12/17 rounds');

        const medkit = itemTileModel({ itemId: 'medkit', count: 1, durability: 90, maxDurability: 120 });
        expect(medkit.durability).toEqual({ current: 90, max: 120, pct: 75 });
        expect(medkit.category).toBe('med');

        const ammo = itemTileModel({ itemId: 'ammo_9mm', count: 30 });
        expect(ammo.countLabel).toBe('x30');
        expect(ammo.magBadge).toBe('');
    });

    it('round-trips refs and resolves equipped slots', () => {
        const refs = [
            { container: 'backpack', placementId: 3 },
            { container: 'stash', placementId: 'inv_9_1' },
            { container: 'pocket', pocketIndex: 1, slotIndex: 0 },
            { container: 'armor', slotId: 'rig' },
            { container: 'weaponSlot', slotId: 'primary' },
            { container: 'weaponMag', slotId: 'pistol' },
        ];
        for (const r of refs) expect(decodeRef(encodeRef(r))).toEqual(r);

        const stats = freshStats({
            equippedMagazines: { pistol: { itemId: 'mag_pistol', rounds: 9, maxRounds: 17 }, smg: null, rifle: null },
        });
        const pctx = prepareContext({ stats, persistent: freshPersistent(), mode: 'raid' });
        const res = resolveRef(pctx, { container: 'weaponMag', slotId: 'pistol' });
        expect(res.itemId).toBe('mag_pistol');
        expect(res.placement.rounds).toBe(9);
    });

    it('forces the stash grid to 14x54 in hideout mode', () => {
        const persistent = freshPersistent({ stash: { gridW: 4, gridH: 4, items: [] } });
        const pctx = prepareContext({ stats: freshStats(), persistent, mode: 'hideout' });
        expect(pctx.persistent.stash.gridW).toBe(14);
        expect(pctx.persistent.stash.gridH).toBe(54);
        const specs = listContainerSpecs(pctx);
        const stash = specs.find((s) => s.container === 'stash');
        expect(stash).toMatchObject({ cols: 14, rows: 54 });
    });

    it('builds gear + limb models', () => {
        const stats = freshStats();
        stats.limbHp.chest.hp = 25;
        stats.limbHp.leftArm.effects = ['break'];
        const gear = buildGearModel(stats);
        expect(gear.weapons.map((w) => w.slotId)).toEqual(['primary', 'secondary', 'sidearm', 'melee']);
        expect(gear.weapons[0].weaponId).toBe('rifle');
        expect(gear.armor.map((a) => a.slotId)).toEqual(['head', 'body', 'ears', 'rig', 'nvg', 'backpack']);
        const chest = gear.limbs.find((l) => l.id === 'chest');
        expect(chest.hp).toBe(25);
        expect(chest.injured).toBe(true);
        expect(chest.state).toBe('hurt');
        expect(gear.limbs.find((l) => l.id === 'leftArm').effects).toEqual(['break']);
        expect(buildLimbModels(stats)).toHaveLength(8);
    });
});

describe('magazine + ammo flows', () => {
    it('LOAD MAG fits a magazine into the matching equipped weapon', () => {
        const stats = freshStats();
        addToBackpack(stats, { itemId: 'mag_pistol', count: 1, rounds: 12, maxRounds: 17 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        const res = loadMagIntoWeapon(ctx, { container: 'backpack', placementId: 1 });
        expect(res.ok).toBe(true);
        expect(stats.equippedMagazines.pistol).toEqual({ itemId: 'mag_pistol', rounds: 12, maxRounds: 17 });
        expect(stats.backpack.items).toHaveLength(0);
    });

    it('LOAD MAG fails when no matching weapon is equipped', () => {
        const stats = freshStats({ weaponSlots: { primary: null, secondary: null, sidearm: null, melee: null } });
        addToBackpack(stats, { itemId: 'mag_pistol', count: 1, rounds: 8, maxRounds: 17 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        const res = loadMagIntoWeapon(ctx, { container: 'backpack', placementId: 1 });
        expect(res.ok).toBe(false);
        expect(stats.backpack.items).toHaveLength(1);
    });

    it('LOAD MAG swaps the current magazine back into the backpack', () => {
        const stats = freshStats({
            equippedMagazines: { pistol: { itemId: 'mag_pistol', rounds: 3, maxRounds: 17 }, smg: null, rifle: null },
        });
        addToBackpack(stats, { itemId: 'mag_pistol', count: 1, rounds: 15, maxRounds: 17 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        const res = loadMagIntoWeapon(ctx, { container: 'backpack', placementId: 1 });
        expect(res.ok).toBe(true);
        expect(stats.equippedMagazines.pistol.rounds).toBe(15);
        const old = stats.backpack.items.find((p) => p.itemId === 'mag_pistol');
        expect(old.rounds).toBe(3);
    });

    it('UNLOAD strips rounds into ammo stacks in the same container', () => {
        const stats = freshStats();
        addToBackpack(stats, { itemId: 'mag_pistol', count: 1, rounds: 12, maxRounds: 17, row: 0, col: 0 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        const res = unloadMag(ctx, { container: 'backpack', placementId: 1 });
        expect(res.ok).toBe(true);
        const ammo = stats.backpack.items.find((p) => p.itemId === 'ammo_9mm');
        expect(ammo.count).toBe(12);
        const mag = stats.backpack.items.find((p) => p.itemId === 'mag_pistol');
        expect(mag.rounds).toBe(0);
    });

    it('UNLOAD works from the equipped weapon magazine', () => {
        const stats = freshStats({
            equippedMagazines: { pistol: { itemId: 'mag_pistol', rounds: 7, maxRounds: 17 }, smg: null, rifle: null },
        });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        const res = unloadMag(ctx, { container: 'weaponMag', slotId: 'pistol' });
        expect(res.ok).toBe(true);
        expect(stats.equippedMagazines.pistol.rounds).toBe(0);
        expect(stats.backpack.items.find((p) => p.itemId === 'ammo_9mm').count).toBe(7);
    });

    it('UNLOAD in the stash strips rounds into the stash', () => {
        const stats = freshStats();
        const persistent = freshPersistent();
        persistent.stash.items.push({ placementId: 1, itemId: 'mag_rifle', count: 1, row: 0, col: 0, sizeW: 1, sizeH: 2, rounds: 20, maxRounds: 30 });
        const ctx = { stats, persistent, mode: 'hideout' };
        const res = unloadMag(ctx, { container: 'stash', placementId: 1 });
        expect(res.ok).toBe(true);
        expect(persistent.stash.items.find((p) => p.itemId === 'ammo_556').count).toBe(20);
        expect(persistent.stash.items.find((p) => p.itemId === 'mag_rifle').rounds).toBe(0);
    });

    it('ammo onto mag fills to capacity without overfilling', () => {
        const stats = freshStats();
        addToBackpack(stats, { itemId: 'mag_pistol', count: 1, rounds: 12, maxRounds: 17, row: 0, col: 0 });
        addToBackpack(stats, { itemId: 'ammo_9mm', count: 10, row: 1, col: 0 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        const res = fillMag(ctx, { container: 'backpack', placementId: 2 }, { container: 'backpack', placementId: 1 });
        expect(res.ok).toBe(true);
        expect(res.message).toContain('LOADED 5');
        expect(res.message).toContain('17/17');
        const mag = stats.backpack.items.find((p) => p.itemId === 'mag_pistol');
        const ammo = stats.backpack.items.find((p) => p.itemId === 'ammo_9mm');
        expect(mag.rounds).toBe(17);
        expect(ammo.count).toBe(5);
    });

    it('ammo onto mag can auto-target a matching magazine on another container', () => {
        const stats = freshStats();
        addToBackpack(stats, { itemId: 'ammo_9mm', count: 4, row: 0, col: 0 });
        const persistent = freshPersistent();
        persistent.stash.items.push({ placementId: 1, itemId: 'mag_pistol', count: 1, row: 0, col: 0, sizeW: 1, sizeH: 1, rounds: 15, maxRounds: 17 });
        const ctx = { stats, persistent, mode: 'hideout' };
        const res = fillMag(ctx, { container: 'backpack', placementId: 1 });
        expect(res.ok).toBe(true);
        expect(persistent.stash.items.find((p) => p.itemId === 'mag_pistol').rounds).toBe(17);
        expect(stats.backpack.items.find((p) => p.itemId === 'ammo_9mm').count).toBe(2);
    });

    it('rejects wrong ammo type and full magazines', () => {
        const stats = freshStats();
        addToBackpack(stats, { itemId: 'mag_pistol', count: 1, rounds: 17, maxRounds: 17, row: 0, col: 0 });
        addToBackpack(stats, { itemId: 'ammo_556', count: 10, row: 1, col: 0 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        expect(fillMag(ctx, { container: 'backpack', placementId: 2 }).ok).toBe(false);
        addToBackpack(stats, { itemId: 'ammo_9mm', count: 10, row: 2, col: 0 });
        expect(fillMag(ctx, { container: 'backpack', placementId: 3 }, { container: 'backpack', placementId: 1 }).ok).toBe(false);
    });
});

describe('limb healing', () => {
    it('quick-heals the worst matching limb and keeps leftover medkit durability', () => {
        const stats = freshStats();
        stats.limbHp.chest.hp = 20;
        stats.limbHp.chest.maxHp = 50;
        stats.limbHp.leftLeg.hp = 5;
        stats.limbHp.leftLeg.maxHp = 20;
        addToBackpack(stats, { itemId: 'medkit', count: 1, sizeW: 1, sizeH: 2, durability: 120, maxDurability: 120, row: 0, col: 0 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        const res = applyMedToLimb(ctx, { container: 'backpack', placementId: 1 });
        expect(res.ok).toBe(true);
        expect(stats.limbHp.leftLeg.hp).toBe(20);
        expect(stats.limbHp.chest.hp).toBe(20);
        const kit = stats.backpack.items.find((p) => p.itemId === 'medkit');
        expect(kit.durability).toBe(105);
        expect(kit.maxDurability).toBe(120);
    });

    it('treats a specific tapped limb and removes matching effects', () => {
        const stats = freshStats();
        stats.limbHp.leftArm.effects = ['minor_bleed'];
        stats.limbHp.leftArm.hp = 10;
        addToBackpack(stats, { itemId: 'bandage', count: 1, durability: 2, maxDurability: 2, row: 0, col: 0 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        expect(applicableLimbIds(stats, 'bandage')).toEqual(['leftArm']);
        const res = applyMedToLimb(ctx, { container: 'backpack', placementId: 1 }, 'leftArm');
        expect(res.ok).toBe(true);
        expect(stats.limbHp.leftArm.effects).toEqual([]);
        expect(stats.limbHp.leftArm.hp).toBe(10);
        const band = stats.backpack.items.find((p) => p.itemId === 'bandage');
        expect(band.durability).toBe(1);
    });

    it('consumes a single-use bandage (durability 1) and splints a break', () => {
        const stats = freshStats();
        stats.limbHp.rightLeg.effects = ['break'];
        addToBackpack(stats, { itemId: 'splint', count: 1, durability: 1, maxDurability: 2, row: 0, col: 0 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        const res = applyMedToLimb(ctx, { container: 'backpack', placementId: 1 }, 'rightLeg');
        expect(res.ok).toBe(true);
        expect(stats.limbHp.rightLeg.effects).toEqual([]);
        expect(stats.backpack.items.some((p) => p.itemId === 'splint')).toBe(false);
    });

    it('antidote clears infection, and fails when there is none', () => {
        const stats = freshStats({ infection: 40 });
        addToBackpack(stats, { itemId: 'antidote', count: 1, row: 0, col: 0 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        const res = applyMedToLimb(ctx, { container: 'backpack', placementId: 1 });
        expect(res.ok).toBe(true);
        expect(stats.infection).toBe(0);
        expect(stats.backpack.items).toHaveLength(0);
        addToBackpack(stats, { itemId: 'antidote', count: 1, row: 1, col: 0 });
        const res2 = applyMedToLimb(ctx, { container: 'backpack', placementId: 2 });
        expect(res2.ok).toBe(false);
        expect(stats.backpack.items).toHaveLength(1);
    });

    it('medkit refuses a traumatized limb when it is the only injured one', () => {
        const stats = freshStats();
        stats.limbHp.chest.hp = 0;
        stats.limbHp.chest.effects = ['trauma'];
        addToBackpack(stats, { itemId: 'medkit', count: 1, durability: 120, maxDurability: 120, sizeW: 1, sizeH: 2, row: 0, col: 0 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        const res = applyMedToLimb(ctx, { container: 'backpack', placementId: 1 }, 'chest');
        expect(res.ok).toBe(false);
        expect(stats.backpack.items.some((p) => p.itemId === 'medkit')).toBe(true);
    });
});

describe('equipping armor, weapons, rigs and backpacks', () => {
    it('equips a vest and moves the old armor back into the source', () => {
        const stats = freshStats();
        stats.armor.body = { name: 'VEST', durability: 20, maxDurability: 50 };
        addToBackpack(stats, { itemId: 'vest', count: 1, durability: 42, maxDurability: 50, row: 0, col: 0 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        const res = equipItem(ctx, { container: 'backpack', placementId: 1 });
        expect(res.ok).toBe(true);
        expect(stats.armor.body).toMatchObject({ itemId: 'vest', durability: 42, maxDurability: 50 });
        const old = stats.backpack.items.find((p) => p.itemId === 'vest');
        expect(old.durability).toBe(20);
    });

    it('equips a helmet to head and a headset to ears when head is taken', () => {
        const stats = freshStats();
        addToBackpack(stats, { itemId: 'helmet', count: 1, row: 0, col: 0 });
        addToBackpack(stats, { itemId: 'headset', count: 1, sizeW: 2, sizeH: 1, row: 1, col: 0 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        expect(equipItem(ctx, { container: 'backpack', placementId: 1 }).ok).toBe(true);
        expect(stats.armor.head.itemId).toBe('helmet');
        expect(equipItem(ctx, { container: 'backpack', placementId: 2 }).ok).toBe(true);
        expect(stats.armor.ears.itemId).toBe('headset');
    });

    it('equips a weapon into the first free long-gun slot, then swaps into an occupied one', () => {
        const stats = freshStats();
        addToBackpack(stats, { itemId: 'shotgun', count: 1, sizeW: 2, sizeH: 1, row: 0, col: 0 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        const res = equipItem(ctx, { container: 'backpack', placementId: 1 });
        expect(res.ok).toBe(true);
        // Primary holds the rifle, secondary is empty -> shotgun fills secondary.
        expect(stats.weaponSlots.secondary).toBe('shotgun');
        expect(stats.weaponSlots.primary).toBe('rifle');

        // Explicit primary swap displaces the rifle back into the backpack.
        addToBackpack(stats, { itemId: 'smg', count: 1, sizeW: 2, sizeH: 1, row: 2, col: 0 });
        const smgId = stats.backpack.items.find((p) => p.itemId === 'smg').placementId;
        const swap = equipItem(ctx, { container: 'backpack', placementId: smgId }, { slotId: 'primary' });
        expect(swap.ok).toBe(true);
        expect(stats.weaponSlots.primary).toBe('smg');
        expect(stats.backpack.items.some((p) => p.itemId === 'rifle')).toBe(true);
        expect(stats.weaponSlotMods.primary).toBeTruthy();
    });

    it('equips a rig and pulls its stash inner grid into rigGrid', () => {
        const stats = freshStats();
        const persistent = freshPersistent();
        persistent.stash.items.push({ placementId: 7, itemId: 'rig', count: 1, row: 0, col: 0, sizeW: 3, sizeH: 2 });
        persistent.rigInventories['stash_7'] = {
            gridW: 4, gridH: 2, _nextId: 2,
            items: [{ placementId: 1, itemId: 'ammo_9mm', count: 30, row: 0, col: 0, sizeW: 1, sizeH: 1 }],
        };
        const ctx = { stats, persistent, mode: 'hideout' };
        const res = equipItem(ctx, { container: 'stash', placementId: 7 });
        expect(res.ok).toBe(true);
        expect(stats.armor.rig).toMatchObject({ itemId: 'rig' });
        expect(stats.rigGrid.items[0]).toMatchObject({ itemId: 'ammo_9mm', count: 30 });
        expect(persistent.stash.items).toHaveLength(0);
    });

    it('swapping a rig settles the old rig (with its grid) back into the stash', () => {
        const stats = freshStats({
            armor: { head: null, body: null, ears: null, arms: null, feet: null, rig: { name: 'Rig', itemId: 'rig' }, nvg: null },
            rigGrid: { gridW: 4, gridH: 2, _nextId: 2, items: [{ placementId: 1, itemId: 'bandage', count: 1, row: 0, col: 0, sizeW: 1, sizeH: 1 }] },
        });
        const persistent = freshPersistent();
        persistent.stash.items.push({ placementId: 9, itemId: 'rig', count: 1, row: 0, col: 0, sizeW: 3, sizeH: 2 });
        const ctx = { stats, persistent, mode: 'hideout' };
        const res = equipItem(ctx, { container: 'stash', placementId: 9 });
        expect(res.ok).toBe(true);
        const oldRig = persistent.stash.items.find((p) => p.itemId === 'rig');
        expect(oldRig).toBeTruthy();
        const key = `stash_${oldRig.placementId}`;
        expect(persistent.rigInventories[key].items[0].itemId).toBe('bandage');
        expect(stats.rigGrid.items).toHaveLength(0);
    });

    it('equips a stash backpack and moves the old backpack grid to the stash', () => {
        const stats = freshStats();
        stats.backpack.items.push({ placementId: 1, itemId: 'grenade', count: 1, row: 0, col: 0, sizeW: 1, sizeH: 1 });
        stats.backpackInventories['equipped'] = stats.backpack;
        const persistent = freshPersistent();
        persistent.stash.items.push({ placementId: 5, itemId: 'backpack_default', count: 1, row: 0, col: 0, sizeW: 5, sizeH: 8 });
        persistent.backpackInventories['stash_5'] = {
            gridW: 6, gridH: 9, _nextId: 2,
            items: [{ placementId: 1, itemId: 'medkit', count: 1, row: 0, col: 0, sizeW: 1, sizeH: 2 }],
        };
        const ctx = { stats, persistent, mode: 'hideout' };
        const res = equipItem(ctx, { container: 'stash', placementId: 5 });
        expect(res.ok).toBe(true);
        expect(stats.backpack.items[0].itemId).toBe('medkit');
        const displaced = persistent.stash.items.find((p) => p.itemId === 'backpack_default');
        expect(displaced).toBeTruthy();
        expect(persistent.backpackInventories[`stash_${displaced.placementId}`].items[0].itemId).toBe('grenade');
    });

    it('unequips a weapon back into carried gear', () => {
        const stats = freshStats();
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        const res = unequipSlot(ctx, { container: 'weaponSlot', slotId: 'sidearm' });
        expect(res.ok).toBe(true);
        expect(stats.weaponSlots.sidearm).toBeNull();
        expect(stats.backpack.items.some((p) => p.itemId === 'pistol')).toBe(true);
    });
});

describe('stash / pack transfers and drag-drop helpers', () => {
    it('moves items stash -> pack -> stash and rolls back when full', () => {
        const stats = freshStats();
        const persistent = freshPersistent();
        persistent.stash.items.push({ placementId: 3, itemId: 'vest', count: 1, row: 0, col: 0, sizeW: 1, sizeH: 1, durability: 33, maxDurability: 50 });
        const ctx = { stats, persistent, mode: 'hideout' };
        const toPack = transferItemTo(ctx, { container: 'stash', placementId: 3 }, 'pack');
        expect(toPack.ok).toBe(true);
        expect(stats.backpack.items).toHaveLength(1);
        expect(stats.backpack.items[0].durability).toBe(33);
        expect(persistent.stash.items).toHaveLength(0);

        // Fill every stash cell so the vest cannot return.
        const blockers = [];
        for (let r = 0; r < 54; r++) {
            for (let c = 0; c < 14; c++) {
                blockers.push({ placementId: 1000 + r * 14 + c, itemId: 'meds', count: 1, row: r, col: c, sizeW: 1, sizeH: 1 });
            }
        }
        persistent.stash.items = blockers;
        const back = transferItemTo(ctx, { container: 'backpack', placementId: stats.backpack.items[0].placementId }, 'stash');
        expect(back.ok).toBe(false);
        expect(stats.backpack.items).toHaveLength(1);
    });

    it('moves an item to a specific grid cell and across containers', () => {
        const stats = freshStats();
        stats.backpack.items.push({ placementId: 1, itemId: 'bandage', count: 1, row: 0, col: 0, sizeW: 1, sizeH: 1 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        expect(moveItemToCell(ctx, { container: 'backpack', placementId: 1 }, 'backpack', 4, 2).ok).toBe(true);
        expect(stats.backpack.items[0]).toMatchObject({ row: 4, col: 2 });

        const persistent = freshPersistent();
        const hctx = { stats, persistent, mode: 'hideout' };
        expect(moveItemToCell(hctx, { container: 'backpack', placementId: 1 }, 'stash', 0, 0).ok).toBe(true);
        expect(persistent.stash.items[0]).toMatchObject({ row: 0, col: 0, itemId: 'bandage' });
        expect(stats.backpack.items).toHaveLength(0);
    });

    it('moves items into pocket slots', () => {
        const stats = freshStats();
        stats.backpack.items.push({ placementId: 1, itemId: 'grenade', count: 1, row: 0, col: 0, sizeW: 1, sizeH: 1 });
        stats.backpack.items.push({ placementId: 2, itemId: 'medkit', count: 1, row: 0, col: 1, sizeW: 1, sizeH: 2 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        expect(moveItemToPocket(ctx, { container: 'backpack', placementId: 1 }, 2, 0).ok).toBe(true);
        expect(stats.pockets[2][0].itemId).toBe('grenade');
        expect(moveItemToPocket(ctx, { container: 'backpack', placementId: 2 }, 0, 0).ok).toBe(true);
        expect(stats.pockets[0][0]).toMatchObject({ itemId: 'medkit', sizeW: 2, sizeH: 1 });
        expect(stats.pockets[0][1]).toEqual({ _spansFrom: 0 });
        expect(stats.backpack.items).toHaveLength(0);
    });

    it('drops an item in raid through the onDrop callback', () => {
        const stats = freshStats();
        stats.backpack.items.push({ placementId: 1, itemId: 'vest', count: 1, row: 0, col: 0, sizeW: 1, sizeH: 1, durability: 12, maxDurability: 50 });
        const dropped = [];
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid', onDrop: (p) => dropped.push(p) };
        const res = dropItem(ctx, { container: 'backpack', placementId: 1 });
        expect(res.ok).toBe(true);
        expect(stats.backpack.items).toHaveLength(0);
        expect(dropped[0]).toMatchObject({ itemId: 'vest', durability: 12, maxDurability: 50 });
    });
});

describe('context action bar model', () => {
    it('offers HEAL LIMB for medical items, LOAD MAG + UNLOAD for magazines', () => {
        const stats = freshStats();
        stats.limbHp.chest.hp = 10;
        addToBackpack(stats, { itemId: 'medkit', count: 1, sizeW: 1, sizeH: 2, durability: 60, maxDurability: 120, row: 0, col: 0 });
        addToBackpack(stats, { itemId: 'mag_pistol', count: 1, rounds: 12, maxRounds: 17, row: 0, col: 2 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        const medActions = buildActions(ctx, { container: 'backpack', placementId: 1 });
        expect(medActions.map((a) => a.label)).toEqual(expect.arrayContaining(['HEAL LIMB', 'DROP']));
        const magActions = buildActions(ctx, { container: 'backpack', placementId: 2 });
        expect(magActions.map((a) => a.label)).toEqual(expect.arrayContaining(['LOAD MAG', 'UNLOAD']));
    });

    it('hideout stash items offer TO PACK; pack items offer TO STASH; raid items offer DROP', () => {
        const stats = freshStats();
        const persistent = freshPersistent();
        persistent.stash.items.push({ placementId: 1, itemId: 'vest', count: 1, row: 0, col: 0, sizeW: 1, sizeH: 1 });
        const hctx = { stats, persistent, mode: 'hideout' };
        const stashActions = buildActions(hctx, { container: 'stash', placementId: 1 });
        expect(stashActions.map((a) => a.label)).toEqual(expect.arrayContaining(['EQUIP', 'TO PACK']));
        expect(stashActions.some((a) => a.id === 'drop')).toBe(false);

        addToBackpack(stats, { itemId: 'grenade', count: 1, row: 0, col: 0 });
        const packActions = buildActions(hctx, { container: 'backpack', placementId: 1 });
        expect(packActions.map((a) => a.label)).toEqual(expect.arrayContaining(['TO STASH']));
        expect(packActions.some((a) => a.id === 'to-stash')).toBe(true);
        const rctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        expect(buildActions(rctx, { container: 'backpack', placementId: 1 }).some((a) => a.id === 'drop')).toBe(true);
    });

    it('runInventoryAction dispatches through the same handlers', () => {
        const stats = freshStats();
        stats.limbHp.chest.hp = 10;
        addToBackpack(stats, { itemId: 'medkit', count: 1, sizeW: 1, sizeH: 2, durability: 60, maxDurability: 120, row: 0, col: 0 });
        const ctx = { stats, persistent: freshPersistent(), mode: 'raid' };
        const res = runInventoryAction(ctx, 'heal', { container: 'backpack', placementId: 1 });
        expect(res.ok).toBe(true);
        expect(stats.limbHp.chest.hp).toBe(50);
    });
});

describe('inventory overlay DOM + CSS contract', () => {
    const js = read('src/ui/inventoryOverlay.js');
    const css = read('src/ui/inventoryOverlay.css');

    it('defines 44px grid cells and the four category colour classes', () => {
        expect(css).toMatch(/--io-cell:\s*44px/);
        for (const cls of ['.cat-med', '.cat-key', '.cat-ammo', '.cat-gear']) {
            expect(css).toContain(cls);
        }
        expect(css).toContain('.io-mag');
        expect(css).toContain('.io-dura');
    });

    it('supports mobile slide-over tabs and desktop side-by-side panels with native stash scroll', () => {
        expect(css).toMatch(/@media \(max-width: 899px\), \(max-height: 520px\)/);
        expect(css).toMatch(/\.io-panel\.is-active\s*{[^}]*display:\s*flex/);
        expect(css).toMatch(/@media \(min-width: 900px\) and \(min-height: 521px\)/);
        expect(css).toMatch(/\.io-panel\s*{[^}]*overflow-y:\s*auto/);
        expect(css).toMatch(/\.io-action\s*{[^}]*min-height:\s*44px/);
    });

    it('renders the action bar, tooltip, drag ghost and limb targets', () => {
        expect(js).toContain('io-actionbar');
        expect(js).toContain('io-tooltip');
        expect(js).toContain('io-drag-ghost');
        expect(js).toContain('HEAL LIMB');
        expect(js).toContain('LOAD MAG');
        expect(js).toContain('TO STASH');
        expect(js).toContain('TO PACK');
        expect(js).toContain('TO RIG');
        expect(js).toContain('DROP');
        expect(js).toContain('applyMedicalItemToLimb');
        expect(js).toContain('unloadMagazineToStack');
        expect(js).not.toMatch(/from '\.\.\/invUi\.js'/);
        expect(js).not.toContain('scene.add.');
    });

    it('returns null without a DOM and exposes the expected API', () => {
        expect(createInventoryOverlay({})).toBe(null);
    });
});
