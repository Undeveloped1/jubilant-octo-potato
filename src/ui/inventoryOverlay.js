/**
 * Suburban Dusk — Touch-first HTML/CSS Inventory & Stash overlay.
 *
 * One DOM overlay serves both the in-raid inventory (GameScene) and the Hideout
 * (mounted inside the Radio Desk's GEAR | PACK | STASH tabs). All game rules
 * come from src/inventory.js and src/medical.js — this module only owns
 * presentation, selection, drag/drop and the bottom Context Action Bar.
 *
 * Interaction model:
 *   - Tap a tile -> selects it and fills the bottom Context Action Bar.
 *   - Tap a medical tile -> injured limbs highlight; tap a limb to treat it,
 *     or press HEAL LIMB in the action bar for a quick-heal of the worst limb.
 *   - Tap an ammo stack -> tap a magazine tile (or LOAD MAG) to top it up.
 *   - Tap a magazine -> LOAD MAG fits it into the matching equipped weapon;
 *     UNLOAD strips rounds back into ammo stacks.
 *   - Pointer drag-and-drop and desktop right-click/hover tooltips call the
 *     exact same action handlers.
 *   - Desktop shows GEAR / PACK / STASH side-by-side; mobile landscape uses
 *     slide-over tabs with one panel at a time.
 */

import './inventoryOverlay.css';
import { CONFIG, LIMB_DISPLAY_NAMES, getDefaultLimbHp } from '../config.js';
import {
    isModItem,
    isMagazineItem,
    getMagazineWeapon,
    getMagazineCapacity,
    getMagazineAmmoId,
    isAmmoItemId,
    unloadMagazineToStack,
    getEquippedMag,
    setEquippedMag,
    findFirstEmptySlotForMag,
    getInventoryItemConfig,
    isMedicalItem,
    getDefaultDurability,
    canPlace,
    findSpace,
    placeItem,
    removeItem,
    moveItemInGrid,
    tryAddItem,
    ensureGridItems,
    ensurePockets,
    ensureRigStats,
    ensureSecureContainerStats,
    ensureMedBagStats,
    ensureBackpackStats,
    getDefaultBackpack,
    createDefaultEquippedModsForWeapon,
    getModsForWeaponItem,
    extraFromPlacement,
    POCKET_LAYOUT,
    isPocketSlotEmpty,
} from '../inventory.js';
import {
    applyMedicalItemToLimb,
    limbEffectsToStatusString,
    ensureLimbVisStats,
} from '../medical.js';

/* ==========================================================================
   Constants & small helpers
   ========================================================================== */

export const INV_TABS = [
    { id: 'gear', label: 'GEAR' },
    { id: 'pack', label: 'PACK' },
    { id: 'stash', label: 'STASH' },
];

export const CATEGORY_LABELS = {
    med: 'MEDICAL',
    key: 'KEYS / TOOLS',
    ammo: 'AMMO / MAGS',
    gear: 'GEAR',
};

export const LIMB_ORDER = ['head', 'chest', 'abdomen', 'crotch', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];
const BREAKABLE_LIMBS = ['leftArm', 'rightArm', 'leftLeg', 'rightLeg'];
const WEAPON_SLOT_ORDER = ['primary', 'secondary', 'sidearm', 'melee'];
const ARMOR_SLOT_ORDER = ['head', 'body', 'ears', 'rig', 'nvg', 'backpack'];
const LONG_GUNS = ['shotgun', 'smg', 'crossbow', 'rifle'];
const ARMOR_SLOT_LABELS = {
    head: 'HEAD', body: 'VEST', ears: 'EARS', rig: 'RIG', nvg: 'NVG', backpack: 'BACKPACK',
};
const ARMOR_SLOT_ITEM = { head: 'helmet', body: 'vest', ears: 'headset', rig: 'rig', nvg: 'nvg', backpack: 'backpack_default' };
const CONTAINER_INV_FIELD = {
    backpack_default: 'backpackInventories',
    rig: 'rigInventories',
    ammo_box: 'ammoBoxInventories',
    secure_container_default: 'secureContainerInventories',
    med_bag_default: 'medBagInventories',
};

function escapeHtml(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function cfgOf(itemId) {
    return getInventoryItemConfig(itemId);
}

function labelOf(itemId) {
    const cfg = cfgOf(itemId);
    return (cfg && cfg.label) || String(itemId || '?');
}

function sizeOf(itemId) {
    const cfg = cfgOf(itemId);
    return { w: (cfg && cfg.sizeW) || 1, h: (cfg && cfg.sizeH) || 1 };
}

/* ==========================================================================
   Presentation models
   ========================================================================== */

/** Color-coded category: meds, keys/tools, ammo/mags, gear. */
export function itemCategory(itemId) {
    const cfg = cfgOf(itemId);
    if (cfg && cfg.category === 'medical') return 'med';
    if (isMagazineItem(itemId) || isAmmoItemId(itemId)) return 'ammo';
    if (itemId === 'ammo_box' || itemId === 'grenade' || itemId === 'molotov') return 'ammo';
    if ((CONFIG.WEAPON_SLOTS && CONFIG.WEAPON_SLOTS[itemId]) || (cfg && ['armor', 'container', 'weapon'].includes(cfg.category))) return 'gear';
    if (itemId === 'rig' || itemId === 'backpack_default' || itemId === 'secure_container_default' || itemId === 'med_bag_default') return 'gear';
    return 'key';
}

/** Pure view model for one item placement (grid, pocket, stash or container). */
export function itemTileModel(p) {
    const itemId = p && p.itemId;
    const cfg = cfgOf(itemId);
    const label = labelOf(itemId);
    const icon = (cfg && cfg.icon) || String(label).slice(0, 2).toUpperCase();
    const category = itemCategory(itemId);
    const count = p && p.count != null ? p.count : 1;
    let magBadge = '';
    if (isMagazineItem(itemId) || (p && p.rounds != null && p.maxRounds != null)) {
        const max = p.maxRounds != null ? p.maxRounds : getMagazineCapacity(itemId);
        magBadge = `${p.rounds ?? 0}/${max}`;
    }
    let durability = null;
    if (p && p.maxDurability != null && p.maxDurability > 0) {
        const cur = p.durability != null ? p.durability : p.maxDurability;
        durability = { current: cur, max: p.maxDurability, pct: Math.max(0, Math.min(100, Math.round((cur / p.maxDurability) * 100))) };
    } else if (p && p.durability != null) {
        const def = getDefaultDurability(itemId);
        const max = (def && def.maxDurability) || Math.max(p.durability, 1);
        durability = { current: p.durability, max, pct: Math.max(0, Math.min(100, Math.round((p.durability / max) * 100))) };
    }
    const parts = [category.toUpperCase(), label];
    if (count > 1) parts.push(`x${count}`);
    if (magBadge) parts.push(`${magBadge} rounds`);
    if (durability) parts.push(`${durability.current}/${durability.max} durability`);
    return {
        itemId,
        label,
        icon,
        category,
        count,
        countLabel: count > 1 ? `x${count}` : '',
        magBadge,
        durability,
        shortName: label,
        aria: parts.join(' '),
    };
}

/** Limb row models for the GEAR panel. */
export function buildLimbModels(stats) {
    const pctx = ensureLimbHp(stats);
    return LIMB_ORDER.map((limbId) => {
        const limb = pctx.limbHp[limbId] || { hp: 0, maxHp: 1, effects: [] };
        const maxHp = limb.maxHp || 1;
        const hp = Math.max(0, Math.min(limb.hp || 0, maxHp));
        const effects = Array.isArray(limb.effects) ? limb.effects : [];
        const pct = Math.round((hp / maxHp) * 100);
        return {
            id: limbId,
            label: (LIMB_DISPLAY_NAMES[limbId] || limbId).toUpperCase(),
            hp,
            maxHp,
            pct,
            effects,
            status: limbEffectsToStatusString(effects) || limb.status || '',
            state: pct <= 0 ? 'dead' : pct < 35 ? 'crit' : pct < 65 ? 'hurt' : 'ok',
            injured: pct < 100 || effects.length > 0,
        };
    });
}

function ensureLimbHp(stats) {
    if (!stats) return { limbHp: {} };
    if (!stats.limbHp) stats.limbHp = getDefaultLimbHp();
    ensureLimbVisStats(stats);
    return stats;
}

function weaponAmmoLine(stats, weaponId) {
    if (!weaponId) return 'EMPTY';
    const magCap = CONFIG.MAGAZINES && CONFIG.MAGAZINES[`mag_${weaponId}`];
    if (magCap || weaponId === 'pistol' || weaponId === 'smg' || weaponId === 'rifle') {
        const mag = getEquippedMag(stats, weaponId);
        if (!mag) return 'NO MAG';
        return `${mag.rounds ?? 0}/${mag.maxRounds ?? getMagazineCapacity(mag.itemId)}`;
    }
    const size = (CONFIG.WEAPONS && CONFIG.WEAPONS[String(weaponId).toUpperCase()] && CONFIG.WEAPONS[String(weaponId).toUpperCase()].MAG_SIZE) || 0;
    const loaded = (stats.magazines && stats.magazines[weaponId]) || 0;
    return `${loaded}/${size}`;
}

/** Pure model for the GEAR panel (weapons, armor, limbs, vitals). */
export function buildGearModel(stats) {
    const pctx = ensureLimbHp(stats);
    const weaponSlots = pctx.weaponSlots || {};
    const weapons = WEAPON_SLOT_ORDER.map((slotId) => {
        const weaponId = weaponSlots[slotId] || null;
        const label = slotId.toUpperCase();
        if (!weaponId) {
            return { slotId, label, weaponId: null, weaponLabel: 'EMPTY', ammo: '—', empty: true, ref: { container: 'weaponSlot', slotId } };
        }
        const mag = (weaponId === 'pistol' || weaponId === 'smg' || weaponId === 'rifle') ? getEquippedMag(pctx, weaponId) : null;
        return {
            slotId,
            label,
            weaponId,
            weaponLabel: labelOf(weaponId).toUpperCase(),
            ammo: weaponAmmoLine(pctx, weaponId),
            mag,
            empty: false,
            active: pctx.currentWeapon === weaponId,
            ref: { container: 'weaponSlot', slotId },
        };
    });
    const armorSlots = pctx.armor || {};
    const armor = ARMOR_SLOT_ORDER.map((slotId) => {
        const base = { slotId, label: ARMOR_SLOT_LABELS[slotId], slotKey: slotId };
        if (slotId === 'backpack') {
            const eq = pctx.equippedBackpack;
            const grid = pctx.backpack;
            const used = countUsedCells(grid);
            return {
                ...base,
                ref: { container: 'armor', slotId },
                itemId: eq && eq.itemId ? eq.itemId : null,
                name: (eq && eq.itemId) ? labelOf(eq.itemId).toUpperCase() : 'NO BACKPACK',
                detail: `${used}/${grid.gridW * grid.gridH} CELLS`,
                durability: null,
                empty: !eq,
            };
        }
        const a = armorSlots[slotId];
        if (!a) return { ...base, ref: { container: 'armor', slotId }, itemId: null, name: '—', detail: 'EMPTY', durability: null, empty: true };
        const itemId = armorItemId(slotId, a);
        const name = String(a.name || labelOf(itemId)).toUpperCase();
        let durability = null;
        if (a.maxDurability != null && a.maxDurability > 0) {
            const cur = a.durability != null ? a.durability : a.maxDurability;
            durability = { current: cur, max: a.maxDurability, pct: Math.max(0, Math.min(100, Math.round((cur / a.maxDurability) * 100))) };
        }
        return {
            ...base, ref: { container: 'armor', slotId }, itemId,
            name,
            detail: durability ? `${durability.current}/${durability.max}` : 'EQUIPPED',
            durability,
            empty: false,
        };
    });
    return {
        vitals: {
            hp: Math.round(pctx.hp || 0),
            maxHp: Math.round(pctx.maxHp || 0),
            blood: Math.round(pctx.blood || 0),
            maxBlood: Math.round(pctx.maxBlood || 100),
            infection: Math.round(pctx.infection || 0),
        },
        weapons,
        armor,
        limbs: buildLimbModels(pctx),
    };
}

function countUsedCells(grid) {
    if (!grid || !Array.isArray(grid.items)) return 0;
    return grid.items.reduce((n, p) => n + ((p.sizeW || 1) * (p.sizeH || 1)), 0);
}

function armorItemId(slotId, armor) {
    if (!armor) return null;
    if (armor.itemId) return armor.itemId;
    if (slotId === 'head') return armor.name === 'HEADSET' ? 'headset' : 'helmet';
    if (slotId === 'ears') return 'headset';
    return ARMOR_SLOT_ITEM[slotId] || null;
}

/* ==========================================================================
   Context normalization + containers / refs
   ========================================================================== */

export function prepareContext(ctx = {}) {
    const stats = ctx.stats || (ctx.stats = {});
    const persistent = ctx.persistent || (ctx.persistent = {});
    const mode = ctx.mode === 'hideout' ? 'hideout' : 'raid';
    if (!stats.armor || typeof stats.armor !== 'object') stats.armor = {};
    for (const k of ['head', 'body', 'ears', 'arms', 'feet', 'rig', 'nvg']) {
        if (stats.armor[k] === undefined) stats.armor[k] = null;
    }
    if (!stats.weaponSlots) stats.weaponSlots = { primary: null, secondary: null, sidearm: null, melee: null };
    if (!stats.weaponSlotMods) stats.weaponSlotMods = { primary: null, secondary: null, sidearm: null, melee: null };
    if (!stats.equippedMagazines) stats.equippedMagazines = { pistol: null, smg: null, rifle: null };
    if (!stats.backpack) stats.backpack = getDefaultBackpack();
    ensurePockets(stats);
    ensureBackpackStats(stats);
    ensureGridItems(stats.backpack);
    stats.backpack.gridW = stats.backpack.gridW || 6;
    stats.backpack.gridH = stats.backpack.gridH || 9;
    ensureSecureContainerStats(stats);
    ensureMedBagStats(stats);
    ensureRigStats(stats);
    if (stats.armor.rig) {
        if (!stats.rigGrid) stats.rigGrid = { gridW: 4, gridH: 2, items: [], _nextId: 1 };
        ensureGridItems(stats.rigGrid);
        stats.rigGrid.gridW = 4;
        stats.rigGrid.gridH = 2;
    }
    if (!stats.limbHp) stats.limbHp = getDefaultLimbHp();
    ensureLimbVisStats(stats);
    if (mode === 'hideout') {
        if (!persistent.stash) persistent.stash = { gridW: 14, gridH: 54, items: [], _nextId: 1 };
        persistent.stash.gridW = 14;
        persistent.stash.gridH = 54;
        ensureGridItems(persistent.stash);
    }
    return { ...ctx, stats, persistent, mode };
}

export function gridFor(ctx, container) {
    const stats = ctx.stats;
    if (container === 'backpack') return stats.backpack || null;
    if (container === 'rig') return stats.rigGrid || null;
    if (container === 'secureContainer') return stats.secureContainerGrid || null;
    if (container === 'medBag') return stats.medBagGrid || null;
    if (container === 'stash') return ctx.mode === 'hideout' && ctx.persistent ? ctx.persistent.stash || null : null;
    return null;
}

export function listContainerSpecs(ctx) {
    const pctx = prepareContext(ctx);
    const out = [];
    if (pctx.stats.armor.rig && pctx.stats.rigGrid) {
        out.push({ container: 'rig', label: 'RIG', grid: pctx.stats.rigGrid, cols: 4, rows: 2, group: 'pack' });
    }
    out.push({ container: 'backpack', label: 'BACKPACK', grid: pctx.stats.backpack, cols: 6, rows: 9, group: 'pack' });
    if (pctx.stats.medBagGrid) out.push({ container: 'medBag', label: 'MED BAG', grid: pctx.stats.medBagGrid, cols: 2, rows: 2, group: 'pack' });
    if (pctx.stats.secureContainerGrid) out.push({ container: 'secureContainer', label: 'SECURE CASE', grid: pctx.stats.secureContainerGrid, cols: 2, rows: 3, group: 'pack' });
    if (pctx.mode === 'hideout' && pctx.persistent.stash) {
        out.push({ container: 'stash', label: 'STASH', grid: pctx.persistent.stash, cols: 14, rows: 54, group: 'stash' });
    }
    return out;
}

function sameId(a, b) {
    return a === b || String(a) === String(b);
}

function parseId(raw) {
    return /^\d+$/.test(String(raw)) ? Number(raw) : raw;
}

export function encodeRef(ref) {
    if (!ref) return '';
    if (ref.container === 'pocket') return `pocket~${ref.pocketIndex}~${ref.slotIndex}`;
    if (ref.container === 'armor' || ref.container === 'weaponSlot' || ref.container === 'weaponMag') {
        return `${ref.container}~${ref.slotId}`;
    }
    return `${ref.container}~${ref.placementId}`;
}

export function decodeRef(str) {
    if (!str) return null;
    const parts = String(str).split('~');
    const container = parts[0];
    if (container === 'pocket') return { container, pocketIndex: Number(parts[1]), slotIndex: Number(parts[2]) };
    if (container === 'armor' || container === 'weaponSlot' || container === 'weaponMag') {
        return { container, slotId: parts[1] };
    }
    return { container, placementId: parseId(parts[1]) };
}

function sameRef(a, b) {
    return !!a && !!b && encodeRef(a) === encodeRef(b);
}

function makeRef(res) {
    if (!res) return null;
    if (res.kind === 'grid') return { container: res.container, placementId: res.ref.placementId };
    return { ...res.ref };
}

/** Resolve a ref into { kind, container, ref, itemId, placement, grid }. */
export function resolveRef(ctx, ref) {
    if (!ref || !ref.container) return null;
    const pctx = prepareContext(ctx);
    const stats = pctx.stats;
    if (ref.container === 'pocket') {
        ensurePockets(stats);
        const pi = Number(ref.pocketIndex);
        const si = Number(ref.slotIndex);
        const row = stats.pockets[pi] || [];
        const p = row[si];
        if (!p || p._spansFrom !== undefined || !p.itemId) return null;
        return {
            kind: 'pocket', container: 'pocket',
            ref: { container: 'pocket', pocketIndex: pi, slotIndex: si },
            itemId: p.itemId, placement: p, grid: null,
        };
    }
    if (ref.container === 'weaponSlot') {
        const weaponId = stats.weaponSlots[ref.slotId];
        if (!weaponId) return null;
        const mods = stats.weaponSlotMods ? stats.weaponSlotMods[ref.slotId] : null;
        return {
            kind: 'weaponSlot', container: 'weaponSlot', slotId: ref.slotId,
            ref: { container: 'weaponSlot', slotId: ref.slotId },
            itemId: weaponId,
            placement: { itemId: weaponId, count: 1, mods: mods && typeof mods === 'object' ? mods : undefined },
            grid: null,
        };
    }
    if (ref.container === 'weaponMag') {
        const weaponId = ref.slotId;
        const mag = getEquippedMag(stats, weaponId);
        if (!mag) return null;
        return {
            kind: 'weaponMag', container: 'weaponMag', slotId: weaponId,
            ref: { container: 'weaponMag', slotId: weaponId },
            itemId: mag.itemId,
            placement: { itemId: mag.itemId, count: 1, rounds: mag.rounds, maxRounds: mag.maxRounds ?? getMagazineCapacity(mag.itemId) },
            grid: null,
        };
    }
    if (ref.container === 'armor') {
        const slotId = ref.slotId;
        if (slotId === 'backpack') {
            const eq = stats.equippedBackpack;
            if (!eq || !eq.itemId) return null;
            return {
                kind: 'armor', container: 'armor', slotId,
                ref: { container: 'armor', slotId },
                itemId: eq.itemId, placement: { itemId: eq.itemId, count: 1 }, grid: null,
            };
        }
        const a = stats.armor[slotId];
        if (!a) return null;
        const itemId = armorItemId(slotId, a);
        return {
            kind: 'armor', container: 'armor', slotId,
            ref: { container: 'armor', slotId },
            itemId,
            placement: {
                itemId, count: 1,
                durability: a.durability, maxDurability: a.maxDurability,
            },
            grid: null,
        };
    }
    const grid = gridFor(pctx, ref.container);
    if (!grid || !Array.isArray(grid.items)) return null;
    const p = grid.items.find((x) => sameId(x.placementId, ref.placementId));
    if (!p) return null;
    return {
        kind: 'grid', container: ref.container,
        ref: { container: ref.container, placementId: p.placementId },
        itemId: p.itemId, placement: p, grid,
    };
}

export function resolveAny(ctx, ref) {
    return resolveRef(ctx, ref);
}

function itemExtra(item) {
    const o = {};
    if (item.durability != null || item.maxDurability != null) {
        o.durability = item.durability;
        o.maxDurability = item.maxDurability;
    }
    if (item.mods && typeof item.mods === 'object') o.mods = item.mods;
    if (item.rounds != null || item.maxRounds != null) {
        o.rounds = item.rounds ?? 0;
        o.maxRounds = item.maxRounds;
    }
    return Object.keys(o).length ? o : undefined;
}

function placementToItem(p) {
    if (!p) return null;
    const item = { itemId: p.itemId, count: p.count || 1 };
    const extra = extraFromPlacement(p);
    if (extra) Object.assign(item, extra);
    if (p.rounds != null || p.maxRounds != null) {
        item.rounds = p.rounds ?? 0;
        item.maxRounds = p.maxRounds ?? getMagazineCapacity(p.itemId);
    }
    return item;
}

function addToGrid(grid, item) {
    if (!grid || !item) return null;
    ensureGridItems(grid);
    const before = new Set((grid.items || []).map((p) => String(p.placementId)));
    const ok = tryAddItem(grid, item.itemId, item.count || 1, itemExtra(item));
    if (!ok) return null;
    const added = (grid.items || []).find((p) => !before.has(String(p.placementId)) && p.itemId === item.itemId);
    return { ok: true, placementId: added ? added.placementId : null };
}

function pocketSlotData(item, twoWide) {
    const data = { itemId: item.itemId, count: item.count || 1 };
    if (item.durability != null) data.durability = item.durability;
    if (item.maxDurability != null) data.maxDurability = item.maxDurability;
    if (item.mods && typeof item.mods === 'object') data.mods = item.mods;
    if (item.rounds != null || item.maxRounds != null) {
        data.rounds = item.rounds ?? 0;
        data.maxRounds = item.maxRounds ?? getMagazineCapacity(item.itemId);
    }
    if (twoWide) { data.sizeW = 2; data.sizeH = 1; }
    return data;
}

function addToPocket(ctx, item, target) {
    const stats = ctx.stats;
    ensurePockets(stats);
    const pockets = stats.pockets;
    const { w, h } = sizeOf(item.itemId);
    const twoWide = (w === 2 && h === 1) || (w === 1 && h === 2);
    if (twoWide) {
        if (target) {
            const pi = target.pocketIndex;
            const layout = POCKET_LAYOUT[pi];
            if (!layout || layout.w < 2 || target.slotIndex !== 0) return null;
            if (!isPocketSlotEmpty(pockets, pi, 0) || !isPocketSlotEmpty(pockets, pi, 1)) return null;
            pockets[pi][0] = pocketSlotData(item, true);
            pockets[pi][1] = { _spansFrom: 0 };
            return { ok: true, container: 'pocket', pocketIndex: pi, slotIndex: 0 };
        }
        for (let pi = 0; pi <= 1; pi++) {
            if (isPocketSlotEmpty(pockets, pi, 0) && isPocketSlotEmpty(pockets, pi, 1)) {
                pockets[pi][0] = pocketSlotData(item, true);
                pockets[pi][1] = { _spansFrom: 0 };
                return { ok: true, container: 'pocket', pocketIndex: pi, slotIndex: 0 };
            }
        }
        return null;
    }
    if (w !== 1 || h !== 1) return null;
    if (target) {
        const pi = target.pocketIndex;
        const si = target.slotIndex;
        if (!POCKET_LAYOUT[pi] || si >= POCKET_LAYOUT[pi].w) return null;
        if (!isPocketSlotEmpty(pockets, pi, si)) return null;
        pockets[pi][si] = pocketSlotData(item, false);
        return { ok: true, container: 'pocket', pocketIndex: pi, slotIndex: si };
    }
    for (let pi = 0; pi < pockets.length; pi++) {
        for (let si = 0; si < (pockets[pi] || []).length; si++) {
            if (isPocketSlotEmpty(pockets, pi, si)) {
                pockets[pi][si] = pocketSlotData(item, false);
                return { ok: true, container: 'pocket', pocketIndex: pi, slotIndex: si };
            }
        }
    }
    return null;
}

function addToCarried(ctx, item) {
    const stats = ctx.stats;
    let r = addToGrid(stats.backpack, item);
    if (r) return { ok: true, container: 'backpack', placementId: r.placementId };
    if (stats.armor.rig && stats.rigGrid) {
        r = addToGrid(stats.rigGrid, item);
        if (r) return { ok: true, container: 'rig', placementId: r.placementId };
    }
    const p = addToPocket(ctx, item);
    if (p) return p;
    if (stats.secureContainerGrid) {
        r = addToGrid(stats.secureContainerGrid, item);
        if (r) return { ok: true, container: 'secureContainer', placementId: r.placementId };
    }
    if (item.itemId && cfgOf(item.itemId) && cfgOf(item.itemId).category === 'medical' && stats.medBagGrid) {
        r = addToGrid(stats.medBagGrid, item);
        if (r) return { ok: true, container: 'medBag', placementId: r.placementId };
    }
    return null;
}

/* ---------- nested container inventories (backpack inside stash, rig, etc.) ---------- */

function hostForSide(ctx, container) {
    return container === 'stash' ? ctx.persistent : ctx.stats;
}

function innerKeysFor(container, placementId) {
    const id = String(placementId);
    if (container === 'stash') return [`stash_${id}`];
    if (container === 'backpack') return [`backpack_${id}`];
    return [`${container}_${id}`, `backpack_${id}`];
}

function takeInnerGrid(ctx, container, placementId, itemId) {
    const field = CONTAINER_INV_FIELD[itemId];
    if (!field) return null;
    const host = hostForSide(ctx, container);
    if (!host[field]) return null;
    for (const key of innerKeysFor(container, placementId)) {
        if (host[field][key]) {
            const grid = host[field][key];
            delete host[field][key];
            return grid;
        }
    }
    return null;
}

function storeInnerGrid(ctx, container, placementId, itemId, grid) {
    const field = CONTAINER_INV_FIELD[itemId];
    if (!field || placementId == null) return;
    const host = hostForSide(ctx, container);
    if (!host[field]) host[field] = {};
    const key = innerKeysFor(container, placementId)[0];
    host[field][key] = grid;
}

function migrateInnerGrid(ctx, itemId, srcContainer, srcPid, dstContainer, dstPid) {
    if (!CONTAINER_INV_FIELD[itemId] || dstPid == null) return;
    const grid = takeInnerGrid(ctx, srcContainer, srcPid, itemId);
    if (grid) storeInnerGrid(ctx, dstContainer, dstPid, itemId, grid);
}

function createInnerGridFor(itemId) {
    const cfg = cfgOf(itemId);
    const w = (cfg && cfg.innerGridW) || (itemId === 'rig' ? 4 : 6);
    const h = (cfg && cfg.innerGridH) || (itemId === 'rig' ? 2 : 9);
    if (itemId === 'rig') return { gridW: 4, gridH: 2, items: [], _nextId: 1 };
    if (itemId === 'backpack_default') return getDefaultBackpack();
    if (itemId === 'secure_container_default') return { gridW: 2, gridH: 3, items: [], _nextId: 1 };
    if (itemId === 'med_bag_default') return { gridW: 2, gridH: 2, items: [], _nextId: 1 };
    if (itemId === 'ammo_box') return { gridW: (CONFIG.LOOT && CONFIG.LOOT.AMMO_BOX_INNER && CONFIG.LOOT.AMMO_BOX_INNER.gridW) || 6, gridH: (CONFIG.LOOT && CONFIG.LOOT.AMMO_BOX_INNER && CONFIG.LOOT.AMMO_BOX_INNER.gridH) || 6, items: [], _nextId: 1 };
    return { gridW: w, gridH: h, items: [], _nextId: 1 };
}

/* ---------- remove / restore ---------- */

function removeResolved(ctx, res) {
    const stats = ctx.stats;
    if (!res) return null;
    if (res.kind === 'grid') {
        const removed = removeItem(res.grid, res.ref.placementId);
        return removed ? placementToItem(removed) : null;
    }
    if (res.kind === 'pocket') {
        ensurePockets(stats);
        const { pocketIndex: pi, slotIndex: si } = res.ref;
        const row = stats.pockets[pi];
        if (!row) return null;
        const slot = row[si];
        if (!slot || slot._spansFrom !== undefined || !slot.itemId) return null;
        row[si] = null;
        if (slot.sizeW === 2 && slot.sizeH === 1 && row[si + 1] && row[si + 1]._spansFrom === si) row[si + 1] = null;
        return placementToItem(slot);
    }
    if (res.kind === 'weaponSlot') {
        const weaponId = stats.weaponSlots[res.slotId];
        if (!weaponId) return null;
        const mods = stats.weaponSlotMods ? stats.weaponSlotMods[res.slotId] : null;
        stats.weaponSlots[res.slotId] = null;
        if (stats.weaponSlotMods) stats.weaponSlotMods[res.slotId] = null;
        return { itemId: weaponId, count: 1, mods: mods && typeof mods === 'object' ? JSON.parse(JSON.stringify(mods)) : undefined };
    }
    if (res.kind === 'armor') {
        const slotId = res.slotId;
        if (slotId === 'backpack') {
            const oldGrid = stats.backpackInventories && stats.backpackInventories['equipped']
                ? stats.backpackInventories['equipped'] : stats.backpack;
            stats.equippedBackpack = null;
            return { itemId: 'backpack_default', count: 1, _innerGrid: oldGrid };
        }
        const a = stats.armor[slotId];
        if (!a) return null;
        const itemId = armorItemId(slotId, a);
        stats.armor[slotId] = null;
        if (slotId === 'rig') {
            const grid = stats.rigGrid || createInnerGridFor('rig');
            stats.rigGrid = null;
            return { itemId: 'rig', count: 1, _innerGrid: grid };
        }
        return {
            itemId, count: 1,
            durability: a.durability, maxDurability: a.maxDurability,
        };
    }
    if (res.kind === 'weaponMag') {
        const mag = getEquippedMag(stats, res.slotId);
        if (!mag) return null;
        setEquippedMag(stats, res.slotId, null);
        return { itemId: mag.itemId, count: 1, rounds: mag.rounds ?? 0, maxRounds: mag.maxRounds ?? getMagazineCapacity(mag.itemId) };
    }
    return null;
}

function restoreToSource(ctx, res, item) {
    if (!res || !item) return { ok: false };
    if (res.kind === 'grid') {
        const r = addToGrid(res.grid, item);
        if (r) return { ok: true, container: res.container, placementId: r.placementId };
    } else if (res.kind === 'pocket') {
        const p = addToPocket(ctx, item, { pocketIndex: res.ref.pocketIndex, slotIndex: res.ref.slotIndex });
        if (p) return p;
    }
    const carried = addToCarried(ctx, item);
    return carried || { ok: false };
}

/* ==========================================================================
   Item action helpers (pure rules on ctx)
   ========================================================================== */

const OK = (message, kind = 'ok', extra = {}) => ({ ok: true, message, kind, ...extra });
const FAIL = (message, kind = 'error') => ({ ok: false, message, kind });

function ensureEquippedMods(stats) {
    if (!stats.weaponSlotMods) stats.weaponSlotMods = { primary: null, secondary: null, sidearm: null, melee: null };
}

/** Find which equipped weapon slot a magazine item belongs in. */
export function findWeaponSlotForMag(stats, magItemId) {
    const weaponId = getMagazineWeapon(magItemId);
    if (!weaponId || !stats || !stats.weaponSlots) return null;
    for (const slotId of ['sidearm', 'primary', 'secondary', 'melee']) {
        if (stats.weaponSlots[slotId] === weaponId) return slotId;
    }
    return null;
}

function candidateMags(ctx, ammoId) {
    const pctx = prepareContext(ctx);
    const stats = pctx.stats;
    const out = [];
    const consider = (placement, ref) => {
        if (!placement || !isMagazineItem(placement.itemId)) return;
        if (getMagazineAmmoId(placement.itemId) !== ammoId) return;
        const max = placement.maxRounds != null ? placement.maxRounds : getMagazineCapacity(placement.itemId);
        const rounds = placement.rounds ?? 0;
        if (rounds >= max) return;
        out.push({ ref, placement, rounds, max, kind: 'placement' });
    };
    const gridOrder = ['backpack', 'rig', 'stash', 'medBag', 'secureContainer'];
    for (const container of gridOrder) {
        if (container === 'stash' && pctx.mode !== 'hideout') continue;
        const grid = gridFor(pctx, container);
        if (!grid || !Array.isArray(grid.items)) continue;
        for (const p of grid.items) consider(p, { container, placementId: p.placementId });
    }
    ensurePockets(stats);
    for (let pi = 0; pi < stats.pockets.length; pi++) {
        const row = stats.pockets[pi] || [];
        for (let si = 0; si < row.length; si++) {
            const slot = row[si];
            if (!slot || slot._spansFrom !== undefined) continue;
            consider(slot, { container: 'pocket', pocketIndex: pi, slotIndex: si });
        }
    }
    for (const weaponId of ['pistol', 'smg', 'rifle']) {
        const mag = getEquippedMag(stats, weaponId);
        if (!mag || getMagazineAmmoId(mag.itemId) !== ammoId) continue;
        const max = mag.maxRounds ?? getMagazineCapacity(mag.itemId);
        const rounds = mag.rounds ?? 0;
        if (rounds >= max) continue;
        out.push({
            ref: { container: 'weaponMag', slotId: weaponId },
            placement: { itemId: mag.itemId, rounds, maxRounds: max },
            rounds, max, kind: 'weaponMag', weaponId,
        });
    }
    return out;
}

function findFillTarget(ctx, ammoRes) {
    const ammoId = ammoRes.itemId;
    const cands = candidateMags(ctx, ammoId);
    if (!cands.length) return null;
    // Prefer a magazine in the same container as the ammo stack.
    const same = cands.find((c) => c.ref.container === ammoRes.container && c.ref.placementId === ammoRes.ref.placementId);
    return same || cands[0];
}

/** Fill a matching magazine from an ammo stack. */
export function fillMag(ctx, ammoRef, magRef) {
    const pctx = prepareContext(ctx);
    const ammoRes = resolveRef(pctx, ammoRef);
    if (!ammoRes || !resolveRef(pctx, ammoRef)) return FAIL('No ammo selected');
    if (!isAmmoItemId(ammoRes.itemId) || isMagazineItem(ammoRes.itemId)) return FAIL('That is not loose ammo');
    let target = null;
    let targetRes = null;
    if (magRef) {
        targetRes = resolveRef(pctx, magRef);
        if (!targetRes || !isMagazineItem(targetRes.itemId)) return FAIL('That is not a magazine');
        if (getMagazineAmmoId(targetRes.itemId) !== ammoRes.itemId) return FAIL('Wrong ammo type for that magazine');
        const placement = targetRes.placement;
        const max = placement.maxRounds != null ? placement.maxRounds : getMagazineCapacity(targetRes.itemId);
        const rounds = placement.rounds ?? 0;
        if (rounds >= max) return FAIL('Magazine is full');
        target = { ref: makeRef(targetRes), placement: targetRes.placement, rounds, max, kind: targetRes.kind === 'weaponMag' ? 'weaponMag' : 'placement' };
    } else {
        target = findFillTarget(pctx, ammoRes);
        if (!target) return FAIL('No matching magazine with room');
        targetRes = resolveRef(pctx, target.ref);
    }
    const ammoCount = ammoRes.placement.count || 1;
    const take = Math.min(target.max - target.rounds, ammoCount);
    if (take <= 0) return FAIL('Magazine is full');
    // Consume ammo first (resolve mutation is on the live placement object).
    const liveAmmo = resolveRef(pctx, ammoRef);
    if (!liveAmmo) return FAIL('Ammo moved');
    if ((liveAmmo.placement.count || 1) - take <= 0) {
        removeResolved(pctx, liveAmmo);
    } else {
        liveAmmo.placement.count = (liveAmmo.placement.count || 1) - take;
    }
    const newRounds = target.rounds + take;
    if (target.kind === 'weaponMag') {
        const weaponId = target.ref.slotId;
        setEquippedMag(pctx.stats, weaponId, { itemId: targetRes.itemId, rounds: newRounds, maxRounds: target.max });
    } else if (targetRes.kind === 'weaponMag') {
        setEquippedMag(pctx.stats, targetRes.slotId, { itemId: targetRes.itemId, rounds: newRounds, maxRounds: target.max });
    } else {
        targetRes.placement.rounds = newRounds;
    }
    return OK(`LOADED ${take} · ${newRounds}/${target.max}`, 'ok', { rounds: newRounds });
}

/** Fit a magazine item into the matching equipped weapon. */
export function loadMagIntoWeapon(ctx, ref) {
    const pctx = prepareContext(ctx);
    const res = resolveRef(pctx, ref);
    if (!res || res.kind !== 'grid' && res.kind !== 'pocket') return FAIL('No magazine selected');
    const itemId = res.itemId;
    if (!isMagazineItem(itemId)) return FAIL('That is not a magazine');
    const slot = findWeaponSlotForMag(pctx.stats, itemId);
    if (!slot) {
        const weapon = getMagazineWeapon(itemId);
        return FAIL(`No ${labelOf(weapon).toUpperCase()} equipped`);
    }
    const weaponId = getMagazineWeapon(itemId);
    const current = getEquippedMag(pctx.stats, weaponId);
    const item = removeResolved(pctx, res);
    if (!item) return FAIL('Magazine could not be removed');
    if (current) {
        const stowed = stowMagState(pctx, res, current);
        if (!stowed) {
            restoreToSource(pctx, res, item);
            return FAIL('No room for the current magazine');
        }
    }
    const max = item.maxRounds != null ? item.maxRounds : getMagazineCapacity(itemId);
    setEquippedMag(pctx.stats, weaponId, { itemId, rounds: item.rounds ?? 0, maxRounds: max });
    return OK(`LOADED ${labelOf(itemId).toUpperCase()} · ${item.rounds ?? 0}/${max}`, 'ok');
}

function stowMagState(ctx, sourceRes, magState) {
    const magItem = { itemId: magState.itemId, count: 1, rounds: magState.rounds ?? 0, maxRounds: magState.maxRounds ?? getMagazineCapacity(magState.itemId) };
    if (sourceRes && (sourceRes.kind === 'grid' || sourceRes.kind === 'pocket')) {
        const r = restoreToSource(ctx, sourceRes, magItem);
        if (r && r.ok) return true;
    }
    const { w, h } = sizeOf(magState.itemId);
    const dest = findFirstEmptySlotForMag(ctx.stats, w, h);
    if (!dest) return false;
    const placeW = dest.rotated ? h : w;
    const placeH = dest.rotated ? w : h;
    const extra = { rounds: magItem.rounds, maxRounds: magItem.maxRounds };
    if (dest.container === 'rig' && ctx.stats.rigGrid) {
        return placeItem(ctx.stats.rigGrid, magState.itemId, 1, dest.row, dest.col, extra, { sizeW: placeW, sizeH: placeH }) != null;
    }
    if (dest.container === 'backpack' && ctx.stats.backpack) {
        return placeItem(ctx.stats.backpack, magState.itemId, 1, dest.row, dest.col, extra, { sizeW: placeW, sizeH: placeH }) != null;
    }
    if (dest.container === 'pocket') {
        ensurePockets(ctx.stats);
        if (placeW === 1 && placeH === 1 && isPocketSlotEmpty(ctx.stats.pockets, dest.pocketIndex, dest.slotIndex)) {
            ctx.stats.pockets[dest.pocketIndex][dest.slotIndex] = { itemId: magState.itemId, count: 1, rounds: strayRounds(magItem), maxRounds: magItem.maxRounds };
            return true;
        }
        if (placeW === 2 && placeH === 1 && dest.slotIndex === 0 && isPocketSlotEmpty(ctx.stats.pockets, dest.pocketIndex, 0) && isPocketSlotEmpty(ctx.stats.pockets, dest.pocketIndex, 1)) {
            ctx.stats.pockets[dest.pocketIndex][0] = { itemId: magState.itemId, count: 1, rounds: strayRounds(magItem), maxRounds: magItem.maxRounds, sizeW: 2, sizeH: 1 };
            ctx.stats.pockets[dest.pocketIndex][1] = { _spansFrom: 0 };
            return true;
        }
    }
    return false;
}

function strayRounds(magItem) {
    return magItem.rounds ?? 0;
}

/** Unload a magazine's rounds into matching ammo stacks. */
export function unloadMag(ctx, ref) {
    const pctx = prepareContext(ctx);
    const res = resolveRef(pctx, ref);
    if (!res || !isMagazineItem(res.itemId)) return FAIL('No magazine selected');
    const rounds = res.placement.rounds ?? 0;
    if (rounds <= 0) return FAIL('Magazine is empty');
    const stats = pctx.stats;
    if (res.kind === 'weaponMag') {
        const ok = unloadMagazineToStack(stats, pctx.persistent, { fromAttachmentBox: true, weaponId: res.slotId, itemId: res.itemId }, false);
        return ok ? OK('MAGAZINE UNLOADED', 'ok') : FAIL('No room for the rounds');
    }
    if (res.kind === 'grid') {
        const c = res.container;
        if (c === 'backpack') {
            const ok = unloadMagazineToStack(stats, pctx.persistent, { container: 'backpack', placementId: res.ref.placementId, itemId: res.itemId }, false);
            return ok ? OK('MAGAZINE UNLOADED', 'ok') : FAIL('No room for the rounds');
        }
        if (c === 'rig') {
            const ok = unloadMagazineToStack(stats, pctx.persistent, { fromRig: true, placementId: res.ref.placementId, itemId: res.itemId }, false);
            return ok ? OK('MAGAZINE UNLOADED', 'ok') : FAIL('No room for the rounds');
        }
        if (c === 'stash' && pctx.mode === 'hideout') {
            const ok = unloadMagazineToStack(stats, pctx.persistent, { fromStash: true, placementId: res.ref.placementId, itemId: res.itemId }, true);
            return ok ? OK('MAGAZINE UNLOADED', 'ok') : FAIL('No room in the stash for the rounds');
        }
        // secure / medBag: strip into the same grid manually
        const ammoId = getMagazineAmmoId(res.itemId);
        if (!ammoId) return FAIL('No ammo type for that magazine');
        const ok = tryAddItem(res.grid, ammoId, rounds);
        if (!ok) return FAIL('No room for the rounds');
        res.placement.rounds = 0;
        return OK('MAGAZINE UNLOADED', 'ok');
    }
    if (res.kind === 'pocket') {
        const ok = unloadMagazineToStack(stats, pctx.persistent, {
            fromPocket: true, pocketIndex: res.ref.pocketIndex, slotIndex: res.ref.slotIndex,
            itemId: res.itemId,
        }, false);
        return ok ? OK('MAGAZINE UNLOADED', 'ok') : FAIL('No room for the rounds');
    }
    return FAIL('Cannot unload that magazine');
}

/* ---------- limb healing ---------- */

/** Limb ids that the given medical item can act on right now. */
export function applicableLimbIds(stats, itemId) {
    if (!stats || !stats.limbHp) return [];
    const limbs = stats.limbHp;
    const ids = LIMB_ORDER.filter((id) => !!limbs[id]);
    const hasEffect = (limb, fx) => Array.isArray(limb.effects) && limb.effects.includes(fx);
    if (itemId === 'medkit') {
        return ids.filter((id) => {
            const l = limbs[id];
            const max = l.maxHp || 1;
            return (l.hp || 0) < max && !hasEffect(l, 'trauma');
        });
    }
    if (itemId === 'bandage') return ids.filter((id) => hasEffect(limbs[id], 'minor_bleed'));
    if (itemId === 'hemostat') return ids.filter((id) => hasEffect(limbs[id], 'major_bleed'));
    if (itemId === 'splint') return ids.filter((id) => hasEffect(limbs[id], 'break'));
    if (itemId === 'trauma_kit') return ids.filter((id) => hasEffect(limbs[id], 'trauma'));
    if (itemId === 'antidote') return (stats.infection || 0) > 0 ? [ids[0]] : [];
    if (itemId === 'limb_breaker') return ids.filter((id) => BREAKABLE_LIMBS.includes(id) && !hasEffect(limbs[id], 'break'));
    if (itemId === 'trauma_inflict') return ids.filter((id) => !hasEffect(limbs[id], 'trauma'));
    return [];
}

function bestLimbFor(stats, itemId) {
    const cands = applicableLimbIds(stats, itemId);
    if (!cands.length) return null;
    const weight = { major_bleed: 4, break: 3, trauma: 3, minor_bleed: 2 };
    const score = (id) => {
        const l = stats.limbHp[id];
        const pct = (l.hp || 0) / (l.maxHp || 1);
        let s = (1 - pct) * 10;
        (l.effects || []).forEach((e) => { s += weight[e] || 1; });
        return s;
    };
    return cands.slice().sort((a, b) => score(b) - score(a))[0];
}

/** Apply a medical item to a limb (explicit limbId or quick-heal best match). */
export function applyMedToLimb(ctx, ref, limbId = null) {
    const pctx = prepareContext(ctx);
    const res = resolveRef(pctx, ref);
    if (!res) return FAIL('No medical item selected');
    const itemId = res.itemId;
    if (!isMedicalItem(itemId) && itemId !== 'limb_breaker' && itemId !== 'trauma_inflict') {
        return FAIL('That is not a medical item');
    }
    const targetLimb = limbId || bestLimbFor(pctx.stats, itemId);
    if (!targetLimb || !pctx.stats.limbHp[targetLimb]) {
        const msg = itemId === 'antidote' ? 'NO INFECTION TO TREAT' : 'NO INJURED LIMB TO TREAT';
        return FAIL(msg);
    }
    const before = JSON.parse(JSON.stringify(pctx.stats.limbHp[targetLimb]));
    const item = removeResolved(pctx, res);
    if (!item) return FAIL('Could not take the item');
    const med = { itemId, durability: item.durability, maxDurability: item.maxDurability };
    let restored = false;
    const putBack = (leftover) => {
        const restoredItem = {
            itemId: leftover.itemId, count: 1,
            durability: leftover.durability, maxDurability: leftover.maxDurability,
        };
        const r = restoreToSource(pctx, res, restoredItem);
        restored = !!(r && r.ok);
    };
    let result;
    try {
        result = applyMedicalItemToLimb({
            stats: pctx.stats,
            limbId: targetLimb,
            item: med,
            hooks: { putBack },
        });
    } catch (e) {
        result = { applied: false, consumed: false };
    }
    if (!result || !result.applied) {
        if (!restored) restoreToSource(pctx, res, item);
        return FAIL(itemId === 'antidote' ? 'NO INFECTION TO TREAT' : 'CANNOT TREAT THAT LIMB');
    }
    const limbName = (LIMB_DISPLAY_NAMES[targetLimb] || targetLimb).toUpperCase();
    const after = pctx.stats.limbHp[targetLimb];
    const healed = Math.max(0, (after.hp || 0) - (before.hp || 0));
    const effectsCleared = (before.effects || []).some((e) => !(after.effects || []).includes(e));
    let message;
    if (itemId === 'antidote') message = 'INFECTION CLEARED';
    else if (healed > 0) message = `${limbName} HEALED +${Math.round(healed)}`;
    else if (effectsCleared) message = `${limbName} TREATED`;
    else if (itemId === 'limb_breaker') message = `${limbName} BROKEN`;
    else if (itemId === 'trauma_inflict') message = `${limbName} TRAUMA`;
    else message = `${limbName} TREATED`;
    return OK(message, 'ok', { limbId: targetLimb, consumed: result.consumed });
}

/* ---------- equipping ---------- */

export function canEquipItem(ctx, itemId) {
    if (!itemId) return false;
    if (CONFIG.WEAPON_SLOTS && CONFIG.WEAPON_SLOTS[itemId]) return true;
    if (['helmet', 'headset', 'vest', 'nvg', 'rig', 'backpack_default', 'secure_container_default', 'med_bag_default'].includes(itemId)) return true;
    return false;
}

function equipHint(itemId) {
    if (CONFIG.WEAPON_SLOTS && CONFIG.WEAPON_SLOTS[itemId]) {
        if (itemId === 'pistol') return 'Equip to the sidearm slot';
        return 'Equip to a long-gun slot';
    }
    if (itemId === 'helmet' || itemId === 'headset') return 'Equip to head';
    if (itemId === 'vest') return 'Equip body armor';
    if (itemId === 'nvg') return 'Equip night vision';
    if (itemId === 'rig') return 'Equip the rig';
    if (itemId === 'backpack_default') return 'Equip the backpack';
    if (itemId === 'secure_container_default') return 'Swap in the secure case';
    if (itemId === 'med_bag_default') return 'Swap in the med bag';
    return 'Equip';
}

function weaponSlotFor(stats, itemId) {
    if (itemId === 'pistol') return 'sidearm';
    if (LONG_GUNS.includes(itemId)) {
        if (!stats.weaponSlots.primary) return 'primary';
        if (!stats.weaponSlots.secondary) return 'secondary';
        return 'primary';
    }
    return null;
}

function defaultArmorEntry(slotId, itemId, item) {
    const def = getDefaultDurability(itemId);
    const durability = item.durability != null ? item.durability : (def ? def.durability : undefined);
    const maxDurability = item.maxDurability != null ? item.maxDurability : (def ? def.maxDurability : undefined);
    if (slotId === 'head') return { name: itemId === 'headset' ? 'HEADSET' : 'HELMET', durability, maxDurability, itemId };
    if (slotId === 'body') return { name: 'VEST', durability, maxDurability, itemId: 'vest' };
    if (slotId === 'ears') return { name: 'HEADSET', durability, maxDurability, itemId: 'headset' };
    if (slotId === 'nvg') return { itemId: 'nvg', name: 'NVG' };
    return { name: labelOf(itemId).toUpperCase(), durability, maxDurability, itemId };
}

/** Equip a weapon / armor / rig / backpack / case from any container. */
export function equipItem(ctx, ref, options = {}) {
    const pctx = prepareContext(ctx);
    const stats = pctx.stats;
    const res = resolveRef(pctx, ref);
    if (!res || (res.kind !== 'grid' && res.kind !== 'pocket')) return FAIL('No item selected');
    const itemId = res.itemId;
    if (!canEquipItem(pctx, itemId)) return FAIL('That cannot be equipped');
    if (CONFIG.WEAPON_SLOTS && CONFIG.WEAPON_SLOTS[itemId]) return equipWeapon(pctx, res, options);
    if (itemId === 'rig') return equipRig(pctx, res);
    if (itemId === 'backpack_default') return equipBackpack(pctx, res);
    if (itemId === 'secure_container_default') return equipCase(pctx, res, 'secureContainer');
    if (itemId === 'med_bag_default') return equipCase(pctx, res, 'medBag');
    if (['helmet', 'headset', 'vest', 'nvg'].includes(itemId)) return equipArmor(pctx, res);
    return FAIL('That cannot be equipped');
}

function equipWeapon(pctx, res, options) {
    const stats = pctx.stats;
    const itemId = res.itemId;
    let slotId = options && options.slotId ? options.slotId : weaponSlotFor(stats, itemId);
    const okSlot = ((slotId === 'primary' || slotId === 'secondary') && LONG_GUNS.includes(itemId))
        || (slotId === 'sidearm' && itemId === 'pistol')
        || (slotId === 'melee' && (LONG_GUNS.includes(itemId) || itemId === 'pistol'));
    if (!slotId || !okSlot) return FAIL('No slot fits that weapon');
    const item = removeResolved(pctx, res);
    if (!item) return FAIL('Weapon could not be removed');
    ensureEquippedMods(stats);
    const oldWeapon = stats.weaponSlots[slotId] || null;
    const oldMods = oldWeapon ? stats.weaponSlotMods[slotId] : null;
    let displaced = null;
    if (oldWeapon) {
        const oldItem = { itemId: oldWeapon, count: 1 };
        if (oldMods && typeof oldMods === 'object') oldItem.mods = oldMods;
        displaced = restoreToSource(pctx, res, oldItem);
        if (!displaced || !displaced.ok) {
            restoreToSource(pctx, res, item);
            return FAIL('No room for the swapped weapon');
        }
    }
    stats.weaponSlots[slotId] = itemId;
    const mods = (item.mods && typeof item.mods === 'object' && Object.keys(item.mods).length)
        ? JSON.parse(JSON.stringify(item.mods))
        : createDefaultEquippedModsForWeapon(itemId);
    stats.weaponSlotMods[slotId] = mods;
    if (options && options.slotId) stats.currentWeapon = itemId;
    return OK(`EQUIPPED ${labelOf(itemId).toUpperCase()} → ${slotId.toUpperCase()}`, 'ok');
}

function equipArmor(pctx, res) {
    const stats = pctx.stats;
    const itemId = res.itemId;
    let slotId;
    if (itemId === 'vest') slotId = 'body';
    else if (itemId === 'nvg') slotId = 'nvg';
    else if (itemId === 'helmet') slotId = 'head';
    else if (itemId === 'headset') slotId = (!stats.armor.head ? 'head' : 'ears');
    if (!slotId) return FAIL('No slot fits that armor');
    const item = removeResolved(pctx, res);
    if (!item) return FAIL('Armor could not be removed');
    const old = stats.armor[slotId];
    if (old) {
        const oldItem = {
            itemId: armorItemId(slotId, old), count: 1,
            durability: old.durability, maxDurability: old.maxDurability,
        };
        const displaced = restoreToSource(pctx, res, oldItem);
        if (!displaced || !displaced.ok) {
            restoreToSource(pctx, res, item);
            return FAIL('No room for the swapped armor');
        }
    }
    stats.armor[slotId] = defaultArmorEntry(slotId, itemId, item);
    return OK(`EQUIPPED ${labelOf(itemId).toUpperCase()}`, 'ok');
}

function equipRig(pctx, res) {
    const stats = pctx.stats;
    const item = removeResolved(pctx, res);
    if (!item) return FAIL('Rig could not be removed');
    const newGrid = takeInnerGrid(pctx, res.container, res.ref.placementId, 'rig') || createInnerGridFor('rig');
    const oldRig = stats.armor.rig;
    const oldGrid = stats.rigGrid || createInnerGridFor('rig');
    let oldPlaced = null;
    if (oldRig) {
        oldPlaced = restoreToSource(pctx, res, { itemId: 'rig', count: 1 });
        if (!oldPlaced || !oldPlaced.ok) {
            restoreToSource(pctx, res, item);
            storeInnerGrid(pctx, res.container, res.ref.placementId, 'rig', newGrid);
            return FAIL('No room for the equipped rig');
        }
        if (oldPlaced.container === 'pocket') {
            // pockets cannot hold a 3x2 rig; hop to carried instead
        } else {
            storeInnerGrid(pctx, oldPlaced.container, oldPlaced.placementId, 'rig', oldGrid);
        }
    }
    stats.armor.rig = { name: 'Rig', itemId: 'rig' };
    ensureGridItems(newGrid);
    newGrid.gridW = 4;
    newGrid.gridH = 2;
    stats.rigGrid = newGrid;
    return OK('RIG EQUIPPED', 'ok');
}

function equipBackpack(pctx, res) {
    const stats = pctx.stats;
    const item = removeResolved(pctx, res);
    if (!item) return FAIL('Backpack could not be removed');
    const newGrid = takeInnerGrid(pctx, res.container, res.ref.placementId, 'backpack_default') || getDefaultBackpack();
    const oldGrid = (stats.backpackInventories && stats.backpackInventories['equipped']) || stats.backpack || getDefaultBackpack();
    const oldPlaced = restoreToSource(pctx, res, { itemId: 'backpack_default', count: 1 });
    if (!oldPlaced || !oldPlaced.ok) {
        restoreToSource(pctx, res, item);
        storeInnerGrid(pctx, res.container, res.ref.placementId, 'backpack_default', newGrid);
        return FAIL('No room for the old backpack');
    }
    if (oldPlaced.container !== 'pocket') {
        storeInnerGrid(pctx, oldPlaced.container, oldPlaced.placementId, 'backpack_default', oldGrid);
    }
    stats.equippedBackpack = { itemId: 'backpack_default', placementId: 'equipped' };
    if (!stats.backpackInventories) stats.backpackInventories = {};
    ensureGridItems(newGrid);
    newGrid.gridW = 6;
    newGrid.gridH = 9;
    stats.backpackInventories['equipped'] = newGrid;
    stats.backpack = newGrid;
    return OK('BACKPACK EQUIPPED', 'ok');
}

function equipCase(pctx, res, which) {
    const stats = pctx.stats;
    const itemId = res.itemId;
    const gridField = which === 'secureContainer' ? 'secureContainerGrid' : 'medBagGrid';
    const item = removeResolved(pctx, res);
    if (!item) return FAIL('Case could not be removed');
    const newGrid = takeInnerGrid(pctx, res.container, res.ref.placementId, itemId) || createInnerGridFor(itemId);
    const oldGrid = stats[gridField] || createInnerGridFor(itemId);
    const oldPlaced = restoreToSource(pctx, res, { itemId, count: 1 });
    if (!oldPlaced || !oldPlaced.ok) {
        restoreToSource(pctx, res, item);
        storeInnerGrid(pctx, res.container, res.ref.placementId, itemId, newGrid);
        return FAIL('No room for the old case');
    }
    if (oldPlaced.container !== 'pocket') {
        storeInnerGrid(pctx, oldPlaced.container, oldPlaced.placementId, itemId, oldGrid);
    }
    ensureGridItems(newGrid);
    if (which === 'secureContainer') { newGrid.gridW = 2; newGrid.gridH = 3; } else { newGrid.gridW = 2; newGrid.gridH = 2; }
    stats[gridField] = newGrid;
    return OK(`${labelOf(itemId).toUpperCase()} EQUIPPED`, 'ok');
}

/** Unequip a weapon / armor / rig into carried gear. */
export function unequipSlot(ctx, ref) {
    const pctx = prepareContext(ctx);
    const res = resolveRef(pctx, ref);
    if (!res) return FAIL('No equipped item selected');
    if (res.kind === 'armor') {
        if (res.slotId === 'backpack') return FAIL('Swap backpacks from the PACK panel instead');
        const item = removeResolved(pctx, res);
        if (!item) return FAIL('Nothing to unequip');
        const inner = item._innerGrid || null;
        delete item._innerGrid;
        const placed = addToCarried(pctx, item);
        if (!placed) {
            // restore
            if (res.slotId === 'rig') {
                pctx.stats.armor.rig = { name: 'Rig', itemId: 'rig' };
                pctx.stats.rigGrid = inner;
            } else {
                pctx.stats.armor[res.slotId] = defaultArmorEntry(res.slotId, item.itemId, item);
            }
            return FAIL('No room to stow that gear');
        }
        if (inner && 'backpackInventories' in CONTAINER_INV_FIELD && placed.placementId != null) {
            const field = CONTAINER_INV_FIELD[item.itemId];
            if (field && placed.container !== 'pocket') storeInnerGrid(pctx, placed.container, placed.placementId, item.itemId, inner);
        }
        return OK(`UNEQUIPPED ${labelOf(item.itemId).toUpperCase()}`, 'ok');
    }
    if (res.kind === 'weaponSlot') {
        const item = removeResolved(pctx, res);
        if (!item) return FAIL('No weapon in that slot');
        const placed = addToCarried(pctx, item);
        if (!placed) {
            pctx.stats.weaponSlots[res.slotId] = item.itemId;
            pctx.stats.weaponSlotMods[res.slotId] = item.mods || null;
            return FAIL('No room to stow that weapon');
        }
        return OK(`UNEQUIPPED ${labelOf(item.itemId).toUpperCase()}`, 'ok');
    }
    return FAIL('That cannot be unequipped');
}

/* ---------- transfers ---------- */

export function transferItemTo(ctx, ref, target) {
    const pctx = prepareContext(ctx);
    const res = resolveRef(pctx, ref);
    if (!res || (res.kind !== 'grid' && res.kind !== 'pocket')) return FAIL('No item selected');
    if (target === 'stash' && pctx.mode !== 'hideout') return FAIL('No stash during a raid');
    const item = removeResolved(pctx, res);
    if (!item) return FAIL('Item could not be moved');
    let placed = null;
    if (target === 'stash') {
        const r = addToGrid(pctx.persistent.stash, item);
        if (r) placed = { ok: true, container: 'stash', placementId: r.placementId };
    } else if (target === 'rig') {
        if (!pctx.stats.armor.rig || !pctx.stats.rigGrid) {
            restoreToSource(pctx, res, item);
            return FAIL('No rig equipped');
        }
        const r = addToGrid(pctx.stats.rigGrid, item);
        if (r) placed = { ok: true, container: 'rig', placementId: r.placementId };
    } else {
        placed = addToCarried(pctx, item);
    }
    if (!placed || !placed.ok) {
        restoreToSource(pctx, res, item);
        return FAIL(target === 'stash' ? 'Stash has no room' : 'No room in carried gear');
    }
    migrateInnerGrid(pctx, item.itemId, res.container, res.ref.placementId, placed.container, placed.placementId);
    const label = labelOf(item.itemId).toUpperCase();
    const where = target === 'stash' ? 'STASH' : target === 'rig' ? 'RIG' : 'PACK';
    return OK(`${label} → ${WHERE_LABEL(placed.container) || where}`, 'ok');
}

function WHERE_LABEL(container) {
    return { backpack: 'BACKPACK', rig: 'RIG', stash: 'STASH', pocket: 'POCKETS', secureContainer: 'SECURE', medBag: 'MED BAG' }[container];
}

/** Move an item to a specific grid cell (cross-container or within the same grid). */
export function moveItemToCell(ctx, ref, container, row, col) {
    const pctx = prepareContext(ctx);
    const res = resolveRef(pctx, ref);
    if (!res || (res.kind !== 'grid' && res.kind !== 'pocket')) return FAIL('No item selected');
    const targetGrid = gridFor(pctx, container);
    if (!targetGrid) return FAIL('No such container');
    if (res.kind === 'grid' && res.container === container) {
        const ok = moveItemInGrid(targetGrid, res.ref.placementId, row, col);
        return ok ? OK('MOVED', 'ok') : FAIL('No room there');
    }
    const item = removeResolved(pctx, res);
    if (!item) return FAIL('Item could not be moved');
    const cfg = cfgOf(item.itemId);
    const w = (cfg && cfg.sizeW) || 1;
    const h = (cfg && cfg.sizeH) || 1;
    let size = { sizeW: w, sizeH: h };
    let can = canPlace(targetGrid, row, col, w, h, null);
    if (!can && w !== h && canPlace(targetGrid, row, col, h, w, null)) {
        can = true;
        size = { sizeW: h, sizeH: w };
    }
    let newPid = null;
    if (can) {
        newPid = placeItem(targetGrid, item.itemId, item.count || 1, row, col, itemExtra(item), size);
    }
    if (newPid == null) {
        // Fall back to first fit in the target container.
        const r = addToGrid(targetGrid, item);
        if (r) newPid = r.placementId;
    }
    if (newPid == null) {
        restoreToSource(pctx, res, item);
        return FAIL('No room there');
    }
    migrateInnerGrid(pctx, item.itemId, res.container, res.ref.placementId, container, newPid);
    return OK('MOVED', 'ok');
}

/** Move an item into a specific pocket slot. */
export function moveItemToPocket(ctx, ref, pocketIndex, slotIndex) {
    const pctx = prepareContext(ctx);
    const res = resolveRef(pctx, ref);
    if (!res || (res.kind !== 'grid' && res.kind !== 'pocket')) return FAIL('No item selected');
    if (res.kind === 'pocket' && res.ref.pocketIndex === pocketIndex && res.ref.slotIndex === slotIndex) return OK('MOVED', 'ok');
    const item = removeResolved(pctx, res);
    if (!item) return FAIL('Item could not be moved');
    const placed = addToPocket(pctx, item, { pocketIndex, slotIndex });
    if (!placed) {
        restoreToSource(pctx, res, item);
        return FAIL('Pocket slot does not fit that item');
    }
    migrateInnerGrid(pctx, item.itemId, res.container, res.ref.placementId, 'pocket', null);
    return OK('MOVED TO POCKETS', 'ok');
}

/** Drop an item to the ground (raid only — GameScene spawns the pickup). */
export function dropItem(ctx, ref) {
    const pctx = prepareContext(ctx);
    const res = resolveRef(pctx, ref);
    if (!res || (res.kind !== 'grid' && res.kind !== 'pocket')) return FAIL('No item selected');
    if (pctx.mode !== 'raid') return FAIL('Drop is only available in a raid');
    if (typeof pctx.onDrop !== 'function') return FAIL('Drop is unavailable');
    const item = removeResolved(pctx, res);
    if (!item) return FAIL('Item could not be dropped');
    const payload = { itemId: item.itemId, count: item.count || 1 };
    const extra = extraFromPlacement(item);
    if (extra) Object.assign(payload, extra);
    if (item.rounds != null || item.maxRounds != null) {
        payload.rounds = item.rounds ?? 0;
        payload.maxRounds = item.maxRounds ?? getMagazineCapacity(item.itemId);
    }
    try {
        pctx.onDrop(payload);
    } catch (e) {
        restoreToSource(pctx, res, item);
        return FAIL('Drop failed');
    }
    return OK(`DROPPED ${labelOf(item.itemId).toUpperCase()}`, 'ok');
}

/* ---------- context actions ---------- */

function canFitInRig(pctx, res) {
    if (!pctx.stats.armor.rig || !pctx.stats.rigGrid) return false;
    if (res.container === 'rig') return false;
    const { w, h } = sizeOf(res.itemId);
    const grid = pctx.stats.rigGrid;
    if (canPlace(grid, 0, 0, w, h, null)) return true;
    if (w !== h && canPlace(grid, 0, 0, h, w, null)) return true;
    for (let row = 0; row <= (grid.gridH || 2) - h; row++) {
        for (let col = 0; col <= (grid.gridW || 4) - w; col++) {
            if (canPlace(grid, row, col, w, h, null)) return true;
            if (w !== h && canPlace(grid, row, col, h, w, null)) return true;
        }
    }
    return false;
}

/** Bottom Context Action Bar model for the selected ref. */
export function buildActions(ctx, ref) {
    const pctx = prepareContext(ctx);
    if (!ref) return [];
    const res = resolveRef(pctx, ref);
    if (!res) return [];
    const actions = [];
    const itemId = res.itemId;
    const p = res.placement;

    if (res.kind === 'weaponMag') {
        if ((p.rounds || 0) > 0) actions.push({ id: 'unload', label: 'UNLOAD', hint: 'Strip rounds into ammo stacks' });
        return actions;
    }
    if (res.kind === 'weaponSlot') {
        actions.push({ id: 'unequip', label: 'UNEQUIP', hint: 'Move weapon into carried gear' });
        return actions;
    }
    if (res.kind === 'armor') {
        if (res.slotId === 'backpack') return actions;
        actions.push({ id: 'unequip', label: 'UNEQUIP', hint: 'Move into carried gear' });
        if (res.slotId === 'rig') return actions;
        return actions;
    }

    const medicalLike = isMedicalItem(itemId) || itemId === 'limb_breaker' || itemId === 'trauma_inflict';
    if (medicalLike) {
        const limbs = applicableLimbIds(pctx.stats, itemId);
        actions.push({
            id: 'heal', label: 'HEAL LIMB', enabled: limbs.length > 0,
            hint: limbs.length ? 'Quick-heal the worst matching limb — or tap a limb' : 'No matching injury',
        });
    }
    if (isMagazineItem(itemId)) {
        const slot = findWeaponSlotForMag(pctx.stats, itemId);
        actions.push({
            id: 'load-mag', label: 'LOAD MAG', enabled: !!slot,
            hint: slot ? `Load into the ${slot} weapon` : 'No matching weapon equipped',
        });
        if ((p.rounds || 0) > 0) actions.push({ id: 'unload', label: 'UNLOAD', hint: 'Strip rounds into ammo stacks' });
    } else if (isAmmoItemId(itemId)) {
        const target = findFillTarget(pctx, res);
        actions.push({
            id: 'load-mag', label: 'LOAD MAG', enabled: !!target,
            hint: target ? 'Load rounds into a matching magazine' : 'No matching magazine with room',
        });
    }
    if (canEquipItem(pctx, itemId)) actions.push({ id: 'equip', label: 'EQUIP', hint: equipHint(itemId) });

    if (pctx.mode === 'hideout') {
        if (res.container === 'stash') {
            actions.push({ id: 'to-pack', label: 'TO PACK', hint: 'Move into carried gear' });
        } else {
            actions.push({ id: 'to-stash', label: 'TO STASH', hint: 'Move into the stash' });
            if (res.container !== 'rig' && canFitInRig(pctx, res)) {
                actions.push({ id: 'to-rig', label: 'TO RIG', hint: 'Move into the rig' });
            }
        }
    } else {
        if (res.container !== 'backpack') actions.push({ id: 'to-pack', label: 'TO PACK', hint: 'Move into the backpack' });
        else if (canFitInRig(pctx, res)) actions.push({ id: 'to-rig', label: 'TO RIG', hint: 'Move into the rig' });
        actions.push({ id: 'drop', label: 'DROP', danger: true, hint: 'Drop on the ground' });
    }
    return actions;
}

/** Execute a named action against the current selection. */
export function runInventoryAction(ctx, actionId, ref, payload = {}) {
    switch (actionId) {
        case 'heal': return applyMedToLimb(ctx, ref, payload.limbId || null);
        case 'load-mag': {
            const pctx = prepareContext(ctx);
            const res = resolveRef(pctx, ref);
            if (!res) return FAIL('No item selected');
            if (isMagazineItem(res.itemId)) return loadMagIntoWeapon(pctx, ref);
            if (isAmmoItemId(res.itemId)) return fillMag(pctx, ref, payload.magRef || null);
            return FAIL('Nothing to load');
        }
        case 'unload': return unloadMag(ctx, ref);
        case 'equip': return equipItem(ctx, ref, payload);
        case 'unequip': return unequipSlot(ctx, ref);
        case 'to-stash': return transferItemTo(ctx, ref, 'stash');
        case 'to-pack': return transferItemTo(ctx, ref, 'pack');
        case 'to-rig': return transferItemTo(ctx, ref, 'rig');
        case 'drop': return dropItem(ctx, ref);
        default: return FAIL('Unknown action');
    }
}

/* ==========================================================================
   DOM overlay
   ========================================================================== */

function tileHtml(p, ref, opts = {}) {
    const m = itemTileModel(p);
    const style = opts.style || '';
    const cls = ['io-tile', `cat-${m.category}`];
    if (opts.selected) cls.push('is-selected');
    if (opts.cleared) cls.push('is-cleared');
    return `<button type="button" class="${cls.join(' ')}" data-ref="${escapeHtml(encodeRef(ref))}" data-item="${escapeHtml(p.itemId)}"
        style="${style}" aria-label="${escapeHtml(m.aria)}" aria-pressed="${opts.selected ? 'true' : 'false'}">
        <span class="io-tile-icon">${escapeHtml(m.icon)}</span>
        ${m.count > 1 ? `<span class="io-count">x${m.count}</span>` : ''}
        ${m.magBadge ? `<span class="io-mag">${escapeHtml(m.magBadge)}</span>` : ''}
        ${m.durability ? `<span class="io-dura" aria-hidden="true"><i style="width:${m.durability.pct}%"></i></span>` : ''}
        <span class="io-tile-name">${escapeHtml(m.shortName)}</span>
    </button>`;
}

function gridHtml(pctx, spec, selection) {
    const grid = spec.grid;
    ensureGridItems(grid);
    const cols = grid.gridW || spec.cols;
    const rows = grid.gridH || spec.rows;
    let cells = '';
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            cells += `<div class="io-cell" data-container="${spec.container}" data-row="${r}" data-col="${c}" style="grid-column:${c + 1};grid-row:${r + 1};"></div>`;
        }
    }
    let tiles = '';
    for (const p of grid.items || []) {
        if (p.row == null || p.col == null) continue;
        if (p.row < 0 || p.col < 0 || p.row >= rows || p.col >= cols) continue;
        const sw = Math.min(p.sizeW || 1, cols - p.col);
        const sh = Math.min(p.sizeH || 1, rows - p.row);
        const ref = { container: spec.container, placementId: p.placementId };
        tiles += tileHtml(p, ref, {
            selected: sameRef(selection, ref),
            style: `grid-column:${p.col + 1} / span ${sw};grid-row:${p.row + 1} / span ${sh};`,
        });
    }
    const used = countUsedCells(grid);
    const sub = spec.container === 'stash'
        ? `${used}/${cols * rows} CELLS`
        : `${used}/${cols * rows} CELLS`;
    return `
        <section class="io-panel-block io-grid-block" aria-label="${escapeHtml(spec.label)}">
            <div class="io-block-head"><h3>${escapeHtml(spec.label)}</h3><span class="io-block-sub">${sub}</span></div>
            <div class="io-grid-scroll" data-scroll="${spec.container}">
                <div class="io-grid" data-grid="${spec.container}" data-container="${spec.container}"
                    style="--cols:${cols};grid-template-columns:repeat(${cols}, var(--io-cell));">
                    ${cells}${tiles}
                </div>
            </div>
        </section>`;
}

function pocketsHtml(pctx, selection) {
    const stats = pctx.stats;
    ensurePockets(stats);
    const pockets = stats.pockets;
    const pocketBox = (pi) => {
        const layout = POCKET_LAYOUT[pi];
        const row = pockets[pi] || [];
        if (!layout) return '';
        let slots = '';
        for (let si = 0; si < layout.w; si++) {
            const slot = row[si];
            if (slot && slot._spansFrom !== undefined) continue;
            const ref = { container: 'pocket', pocketIndex: pi, slotIndex: si };
            const occupied = slot && slot.itemId;
            const span = occupied && slot.sizeW === 2 && slot.sizeH === 1 && layout.w >= 2;
            const cellCls = ['io-cell', 'io-pocket-cell'];
            if (span) cellCls.push('is-span2');
            slots += `<div class="${cellCls.join(' ')}" data-container="pocket" data-pocket-index="${pi}" data-slot-index="${si}"
                style="${span ? 'grid-column: span 2;' : ''}">${occupied ? tileHtml(slot, ref, { selected: sameRef(selection, ref) }) : '<span class="io-pocket-empty">·</span>'}</div>`;
        }
        return `<div class="io-pocket" data-pocket="${pi}" style="grid-template-columns:repeat(${layout.w}, var(--io-cell));">
            <span class="io-pocket-label">P${pi + 1}</span>${slots}</div>`;
    };
    return `
        <section class="io-panel-block io-pockets-block" aria-label="Pockets">
            <div class="io-block-head"><h3>POCKETS</h3><span class="io-block-sub">4 POCKETS</span></div>
            <div class="io-pockets">
                ${pocketBox(2)}${pocketBox(3)}${pocketBox(0)}${pocketBox(1)}
            </div>
        </section>`;
}

function gearPanelHtml(pctx, selection, healLimbIds) {
    const g = buildGearModel(pctx.stats);
    const weapons = g.weapons.map((w) => {
        const ref = w.ref;
        const selected = sameRef(selection, ref);
        if (w.empty) {
            return `<div class="io-slot io-slot--weapon is-empty" data-drop="weaponSlot:${w.slotId}" data-slot="weapon-${w.slotId}">
                <span class="io-slot-label">${w.label}</span><span class="io-slot-empty">EMPTY — drop a weapon</span></div>`;
        }
        const m = itemTileModel({ itemId: w.weaponId, count: 1 });
        return `<button type="button" class="io-slot io-slot--weapon cat-${m.category}${selected ? ' is-selected' : ''}" data-ref="${escapeHtml(encodeRef(ref))}"
            data-drop="weaponSlot:${w.slotId}" data-slot="weapon-${w.slotId}" aria-pressed="${selected}">
            <span class="io-slot-label">${w.label}</span>
            <span class="io-slot-main"><b>${escapeHtml(w.weaponLabel)}</b><em>${escapeHtml(w.ammo)}</em></span>
            ${w.active ? '<span class="io-tag">ACTIVE</span>' : ''}
        </button>`;
    }).join('');

    const armor = g.armor.map((a) => {
        const ref = a.ref;
        const selected = sameRef(selection, ref);
        const dur = a.durability
            ? `<span class="io-dura" aria-hidden="true"><i style="width:${a.durability.pct}%"></i></span>`
            : '';
        if (a.empty) {
            return `<div class="io-slot io-slot--armor is-empty" data-drop="armor:${a.slotId}" data-slot="armor-${a.slotId}">
                <span class="io-slot-label">${escapeHtml(a.label)}</span><span class="io-slot-empty">EMPTY</span></div>`;
        }
        return `<button type="button" class="io-slot io-slot--armor${selected ? ' is-selected' : ''}" data-ref="${escapeHtml(encodeRef(ref))}"
            data-drop="armor:${a.slotId}" data-slot="armor-${a.slotId}" aria-pressed="${selected}">
            <span class="io-slot-label">${escapeHtml(a.label)}</span>
            <span class="io-slot-main"><b>${escapeHtml(a.name)}</b><em>${escapeHtml(a.detail || '')}</em></span>${dur}
        </button>`;
    }).join('');

    const limbs = g.limbs.map((l) => {
        const cls = ['io-limb', `is-${l.state}`];
        if (l.injured) cls.push('is-injured');
        if (healLimbIds && healLimbIds.includes(l.id)) cls.push('is-heal-target');
        return `<button type="button" class="${cls.join(' ')}" data-limb="${l.id}" data-drop="limb:${l.id}" aria-label="${escapeHtml(`${l.label} ${l.hp}/${l.maxHp} ${l.status || ''}`)}">
            <span class="io-limb-name">${escapeHtml(l.label)}</span>
            <span class="io-limb-bar"><i style="width:${l.pct}%"></i></span>
            <span class="io-limb-val">${l.hp}/${l.maxHp}${l.status ? ` · ${escapeHtml(l.status)}` : ''}</span>
        </button>`;
    }).join('');

    const v = g.vitals;
    return `
        <section class="io-panel is-gear" data-panel="gear" aria-label="Gear and condition">
            <div class="io-vitals" aria-label="Vitals">
                <span class="io-chip ${v.hp < v.maxHp ? 'is-warn' : ''}"><b>${v.hp}/${v.maxHp}</b> HP</span>
                <span class="io-chip ${v.blood < v.maxBlood ? 'is-warn' : ''}"><b>${v.blood}/${v.maxBlood}</b> BLOOD</span>
                <span class="io-chip ${v.infection > 0 ? 'is-danger' : ''}"><b>${v.infection}%</b> INF</span>
            </div>
            <div class="io-block-head"><h3>WEAPONS</h3><span class="io-block-sub">SLOTS</span></div>
            <div class="io-slot-list">${weapons}</div>
            <div class="io-block-head"><h3>ARMOR</h3><span class="io-block-sub">PROTECTION</span></div>
            <div class="io-slot-list io-slot-list--armor">${armor}</div>
            <div class="io-block-head"><h3>CONDITION</h3><span class="io-block-sub">TAP A LIMB WITH A MED ITEM</span></div>
            <div class="io-limbs" data-scroll="limbs">${limbs}</div>
        </section>`;
}

function packPanelHtml(pctx, selection) {
    const specs = listContainerSpecs(pctx);
    const rig = specs.find((s) => s.container === 'rig');
    const backpack = specs.find((s) => s.container === 'backpack');
    const medBag = specs.find((s) => s.container === 'medBag');
    const secure = specs.find((s) => s.container === 'secureContainer');
    return `
        <section class="io-panel is-pack" data-panel="pack" aria-label="Pack">
            ${pocketsHtml(pctx, selection)}
            ${rig ? gridHtml(pctx, rig, selection) : '<section class="io-panel-block"><div class="io-block-head"><h3>RIG</h3><span class="io-block-sub">NONE EQUIPPED</span></div><div class="io-empty">Equip a rig from your pack or stash to carry more.</div></section>'}
            ${backpack ? gridHtml(pctx, backpack, selection) : ''}
            <div class="io-pack-extra">
                ${medBag ? gridHtml(pctx, medBag, selection) : ''}
                ${secure ? gridHtml(pctx, secure, selection) : ''}
            </div>
        </section>`;
}

function stashPanelHtml(pctx, selection) {
    if (pctx.mode !== 'hideout') return '';
    const stash = pctx.persistent.stash;
    const spec = { container: 'stash', label: 'STASH', grid: stash, cols: 14, rows: 54 };
    return `
        <section class="io-panel is-stash" data-panel="stash" aria-label="Stash">
            ${gridHtml(pctx, spec, selection)}
        </section>`;
}

function panelVisibleClass(tab, activeTab) {
    return activeTab === tab ? 'is-active' : '';
}

/**
 * Create the inventory overlay.
 * opts: { mode, embedded, mountEl, getState, getActiveTab, onSave, onDrop, onClose, onSound, initialTab }
 */
export function createInventoryOverlay(opts = {}) {
    if (typeof document === 'undefined') return null;
    const mount = opts.mountEl || document.getElementById('ui-root');
    if (!mount) return null;
    const mode = opts.mode === 'hideout' ? 'hideout' : 'raid';
    const embedded = !!opts.embedded;
    const rootClass = embedded ? 'io-embedded' : 'io-root';

    // Only one instance per mount.
    mount.querySelectorAll(embedded ? '.io-embedded' : '.io-root').forEach((n) => n.remove());

    const el = document.createElement('div');
    el.className = rootClass;
    el.dataset.mode = mode;
    el.dataset.ui = 'inventory-overlay';
    if (!embedded) {
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-modal', 'true');
        el.setAttribute('aria-label', 'Inventory');
    }
    mount.appendChild(el);

    let activeTab = INV_TABS.some((t) => t.id === opts.initialTab)
        ? opts.initialTab
        : (typeof opts.getActiveTab === 'function' && INV_TABS.some((t) => t.id === opts.getActiveTab()) ? opts.getActiveTab() : 'gear');
    let selection = null; // ref
    let healTargetMode = false;
    let toastTimer = null;
    let suppressClick = false;
    let dragState = null;
    let touchTimer = null;
    let tooltipEl = null;
    let lastState = null;
    let toastState = { message: '', kind: 'ok', show: false };

    const getState = typeof opts.getState === 'function' ? opts.getState : () => ({ stats: {}, persistent: {} });
    const sound = (kind) => {
        if (typeof opts.onSound === 'function') {
            try { opts.onSound(kind); } catch (e) { /* audio is best-effort */ }
        }
    };

    function makeCtx() {
        const state = getState() || {};
        return {
            stats: state.stats || {},
            persistent: state.persistent || {},
            mode,
            onDrop: opts.onDrop,
        };
    }

    function selectedRes(pctx) {
        return selection ? resolveRef(pctx, selection) : null;
    }

    function toast(message, kind = 'ok') {
        toastState = { message: message || '', kind, show: true };
        const node = el.querySelector('[data-ref="toast"]');
        if (!node) return;
        node.textContent = toastState.message;
        node.dataset.kind = kind;
        node.classList.add('is-show');
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            node.classList.remove('is-show');
            toastState.show = false;
            toastTimer = null;
        }, 2600);
    }

    function shellHtml(pctx) {
        const selected = selectedRes(pctx);
        const healLimbIds = (selected && (isMedicalItem(selected.itemId) || selected.itemId === 'limb_breaker' || selected.itemId === 'trauma_inflict'))
            ? applicableLimbIds(pctx.stats, selected.itemId)
            : [];
        const actions = buildActions(pctx, selection);
        const tabs = INV_TABS.filter((t) => t.id !== 'stash' || mode === 'hideout')
            .map((t) => `<button type="button" class="io-tab${activeTab === t.id ? ' is-active' : ''}" role="tab"
                aria-selected="${activeTab === t.id ? 'true' : 'false'}" data-action="tab" data-tab="${t.id}">${t.label}</button>`).join('');
        const header = embedded ? '' : `
            <header class="io-top">
                <div class="io-title">
                    <span class="io-kicker">${mode === 'hideout' ? 'SAFE HOUSE' : 'FIELD LOADOUT'}</span>
                    <h2>${mode === 'hideout' ? 'GEAR · PACK · STASH' : 'INVENTORY'}</h2>
                </div>
                <nav class="io-tabs" role="tablist" aria-label="Inventory sections">${tabs}</nav>
                <button type="button" class="io-close" data-action="close" aria-label="Close inventory">CLOSE</button>
            </header>`;
        const healHint = healLimbIds.length > 0 && selection
            ? `<span class="io-action-hint io-action-hint--heal">TAP A HIGHLIGHTED LIMB — OR PRESS HEAL LIMB</span>`
            : '';
        const actionBar = `<div class="io-actionbar" role="toolbar" aria-label="Context actions">
                    ${selection
                        ? actions.map((a, i) => `<button type="button" class="io-action${a.danger ? ' is-danger' : ''}${i === 0 && a.enabled !== false ? ' is-primary' : ''}"
                            data-action="io-action" data-id="${a.id}" title="${escapeHtml(a.hint || '')}"
                            ${a.enabled === false ? 'disabled aria-disabled="true"' : ''}>${escapeHtml(a.label)}</button>`).join('')
                        : '<span class="io-action-hint">TAP AN ITEM TO ACT · DRAG TO MOVE · RIGHT-CLICK FOR ACTIONS</span>'}
                    ${healHint}
                    ${!embedded && selection ? '<button type="button" class="io-action io-action--ghost" data-action="deselect">DESELECT</button>' : ''}
               </div>`;
        const gearPanel = gearPanelHtml(pctx, selection, healLimbIds)
            .replace('<section class="io-panel is-gear"', `<section class="io-panel is-gear ${panelVisibleClass('gear', activeTab)}"`);
        const packPanel = packPanelHtml(pctx, selection)
            .replace('<section class="io-panel is-pack"', `<section class="io-panel is-pack ${panelVisibleClass('pack', activeTab)}"`);
        const stashPanel = mode === 'hideout'
            ? stashPanelHtml(pctx, selection).replace('<section class="io-panel is-stash"', `<section class="io-panel is-stash ${panelVisibleClass('stash', activeTab)}"`)
            : '';
        return `
            ${header}
            <main class="io-body">
                <div class="io-panels" data-active-tab="${activeTab}">
                    ${gearPanel}
                    ${packPanel}
                    ${stashPanel}
                </div>
            </main>
            ${actionBar}
            <div class="io-tooltip" data-ref="tooltip" hidden></div>
            <div class="io-toast${toastState.show ? ' is-show' : ''}" data-kind="${escapeHtml(toastState.kind)}" data-ref="toast" role="status" aria-live="polite">${escapeHtml(toastState.message)}</div>
        `;
    }

    function render() {
        const pctx = prepareContext(makeCtx());
        lastState = pctx;
        const scrollMap = {};
        el.querySelectorAll('[data-scroll]').forEach((n) => { scrollMap[n.dataset.scroll] = n.scrollTop; });
        el.innerHTML = shellHtml(pctx);
        el.querySelectorAll('[data-scroll]').forEach((n) => {
            const v = scrollMap[n.dataset.scroll];
            if (v != null) n.scrollTop = v;
        });
        tooltipEl = el.querySelector('[data-ref="tooltip"]');
    }

    function applyResult(res, { keepSelection = false } = {}) {
        if (!res) return;
        if (res.ok) {
            if (typeof opts.onSave === 'function') {
                try { opts.onSave(); } catch (e) { console.error('inventory save failed', e); }
            }
            sound('success');
            if (!keepSelection) { selection = null; healTargetMode = false; }
            render();
            toast(res.message, 'ok');
        } else {
            toast(res.message || 'Cannot do that', 'error');
            sound('error');
        }
    }

    /* ---------- click handling ---------- */

    function selectRef(ref, keepHealMode = false) {
        const pctx = prepareContext(makeCtx());
        if (!resolveRef(pctx, ref)) return;
        if (sameRef(selection, ref)) {
            selection = null;
            healTargetMode = false;
        } else if (selection && !keepHealMode) {
            // Ammo + magazine combine directly on second tap.
            const prevRes = resolveRef(pctx, selection);
            const nextRes = resolveRef(pctx, ref);
            if (prevRes && nextRes && isAmmoItemId(prevRes.itemId) && isMagazineItem(nextRes.itemId)) {
                applyResult(fillMag(pctx, selection, ref));
                return;
            }
            if (prevRes && nextRes && isMagazineItem(prevRes.itemId) && nextRes.itemId === 'ammo') {
                applyResult(fillMag(pctx, ref, selection));
                return;
            }
            if (prevRes && nextRes && isMedicalItem(prevRes.itemId) && nextRes.kind === 'armor') {
                applyResult(equipItem(pctx, selection, { slotId: nextRes.slotId }));
                return;
            }
            if (prevRes && nextRes && canEquipItem(pctx, prevRes.itemId) && nextRes.kind === 'weaponSlot') {
                applyResult(equipItem(pctx, selection, { slotId: nextRes.slotId }));
                return;
            }
            if (prevRes && isMagazineItem(prevRes.itemId) && nextRes.kind === 'weaponSlot') {
                const weaponSlotWeapon = pctx.stats.weaponSlots[nextRes.slotId];
                if (weaponSlotWeapon === getMagazineWeapon(prevRes.itemId)) applyResult(loadMagIntoWeapon(pctx, selection));
                else { selection = ref; healTargetMode = false; }
                render();
                return;
            }
            if (prevRes && nextRes && !sameRef(selection, ref)) {
                // Second tap on a different tile replaces the selection (tap-select model).
                selection = ref;
                healTargetMode = isMedicalItem(nextRes.itemId);
                render();
                return;
            }
        } else if (selection && keepHealMode) {
            selection = ref;
            healTargetMode = true;
            render();
            return;
        }
        selection = ref;
        const res = resolveRef(pctx, ref);
        healTargetMode = !!(res && isMedicalItem(res.itemId) && applicableLimbIds(pctx.stats, res.itemId).length > 0);
        render();
        if (healTargetMode) {
            const n = el.querySelectorAll('.io-limb.is-heal-target').length;
            if (n > 1) toast('TAP A HIGHLIGHTED LIMB — OR PRESS HEAL LIMB', 'info');
        }
    }

    function onClick(e) {
        if (suppressClick) {
            suppressClick = false;
            e.preventDefault();
            return;
        }
        const actionEl = e.target.closest('[data-action]');
        if (actionEl && el.contains(actionEl)) {
            const action = actionEl.dataset.action;
            if (action === 'tab') {
                const tab = actionEl.dataset.tab;
                if (INV_TABS.some((t) => t.id === tab)) { activeTab = tab; sound('click'); render(); }
                return;
            }
            if (action === 'close') { sound('close'); if (typeof opts.onClose === 'function') opts.onClose(); else destroy(); return; }
            if (action === 'deselect') { selection = null; healTargetMode = false; render(); return; }
            if (action === 'cancel-heal') { healTargetMode = false; render(); return; }
            if (action === 'io-action') {
                const id = actionEl.dataset.id;
                if (!selection) return;
                const pctx = prepareContext(makeCtx());
                const res = runInventoryAction(pctx, id, selection);
                applyResult(res);
                return;
            }
        }
        const limbEl = e.target.closest('.io-limb');
        if (limbEl && el.contains(limbEl)) {
            const limbId = limbEl.dataset.limb;
            const pctx = prepareContext(makeCtx());
            if (selection) {
                const res = resolveRef(pctx, selection);
                if (res && (isMedicalItem(res.itemId) || res.itemId === 'limb_breaker' || res.itemId === 'trauma_inflict')) {
                    applyResult(applyMedToLimb(pctx, selection, limbId));
                    return;
                }
            }
            toast('SELECT A MEDICAL ITEM FIRST', 'info');
            return;
        }
        const tileEl = e.target.closest('.io-tile');
        if (tileEl && el.contains(tileEl)) {
            const ref = decodeRef(tileEl.dataset.ref);
            if (ref) selectRef(ref);
            return;
        }
        const slotEl = e.target.closest('.io-slot[data-ref]');
        if (slotEl && el.contains(slotEl)) {
            const ref = decodeRef(slotEl.dataset.ref);
            if (ref) selectRef(ref);
        }
    }

    /* ---------- context menu / tooltips ---------- */

    function describeRef(ref) {
        const pctx = prepareContext(makeCtx());
        const res = resolveRef(pctx, ref);
        if (!res) return '';
        const m = itemTileModel(res.placement);
        const bits = [m.label.toUpperCase(), `· ${CATEGORY_LABELS[m.category] || ''}`];
        if (m.count > 1) bits.push(`· x${m.count}`);
        if (m.magBadge) bits.push(`· ${m.magBadge} RDS`);
        if (m.durability) bits.push(`· DUR ${m.durability.current}/${m.durability.max}`);
        if (res.kind === 'armor' || res.kind === 'weaponSlot') bits.push('· EQUIPPED');
        return bits.filter(Boolean).join(' ');
    }

    function showTooltip(text, x, y) {
        if (!tooltipEl) return;
        tooltipEl.textContent = text;
        tooltipEl.hidden = false;
        const pad = 12;
        const rect = el.getBoundingClientRect();
        const w = 280;
        let left = x - rect.left + 14;
        if (left + w > rect.width - pad) left = Math.max(pad, x - rect.left - w - 14);
        let top = y - rect.top + 16;
        if (top > rect.height - 70) top = Math.max(pad, y - rect.top - 48);
        tooltipEl.style.left = `${left}px`;
        tooltipEl.style.top = `${top}px`;
    }

    function hideTooltip() {
        if (tooltipEl) tooltipEl.hidden = true;
    }

    function onContextMenu(e) {
        const tileEl = e.target.closest('.io-tile, .io-slot[data-ref]');
        if (!tileEl || !el.contains(tileEl)) return;
        e.preventDefault();
        const ref = decodeRef(tileEl.dataset.ref);
        if (!ref) return;
        selection = ref;
        const pctx = prepareContext(makeCtx());
        const res = resolveRef(pctx, ref);
        healTargetMode = !!(res && isMedicalItem(res.itemId) && applicableLimbIds(pctx.stats, res.itemId).length > 0);
        render();
        const text = describeRef(ref);
        if (text && tooltipEl) showTooltip(text, e.clientX, e.clientY);
        sound('click');
    }

    function onPointerOver(e) {
        if (e.pointerType === 'touch') return;
        const tileEl = e.target.closest('.io-tile, .io-slot[data-ref]');
        if (!tileEl || !el.contains(tileEl)) return;
        const ref = decodeRef(tileEl.dataset.ref);
        if (!ref) return;
        showTooltip(describeRef(ref), e.clientX, e.clientY);
    }

    function onPointerMoveHover(e) {
        if (!tooltipEl || tooltipEl.hidden) return;
        const tileEl = e.target.closest('.io-tile, .io-slot[data-ref]');
        if (!tileEl) { hideTooltip(); return; }
        showTooltip(tooltipEl.textContent, e.clientX, e.clientY);
    }

    function onPointerOut(e) {
        const tileEl = e.target.closest('.io-tile, .io-slot[data-ref]');
        if (!tileEl) return;
        const related = e.relatedTarget;
        if (related && tileEl.contains(related)) return;
        hideTooltip();
    }

    /* ---------- drag and drop ---------- */

    function clearDrag() {
        if (touchTimer) { clearTimeout(touchTimer); touchTimer = null; }
        if (dragState && dragState.ghost) dragState.ghost.remove();
        dragState = null;
        el.classList.remove('is-dragging');
    }

    function makeGhost(ref, x, y) {
        const pctx = prepareContext(makeCtx());
        const res = resolveRef(pctx, ref);
        const m = res ? itemTileModel(res.placement) : { icon: '?', category: 'key' };
        const ghost = document.createElement('div');
        ghost.className = `io-drag-ghost cat-${m.category}`;
        ghost.textContent = m.icon;
        ghost.style.left = `${x}px`;
        ghost.style.top = `${y}px`;
        document.body.appendChild(ghost);
        return ghost;
    }

    function beginDrag(ref, pointerType) {
        const pctx = prepareContext(makeCtx());
        const res = resolveRef(pctx, ref);
        if (!res) return;
        if (res.kind === 'weaponMag') return;
        selection = ref;
        render();
        el.classList.add('is-dragging');
        const ghost = makeGhost(ref, dragState.lastX, dragState.lastY);
        dragState.active = true;
        dragState.ghost = ghost;
        sound('click');
    }

    function onPointerDown(e) {
        if (e.button != null && e.button !== 0) return;
        const tileEl = e.target.closest('.io-tile');
        if (!tileEl || !el.contains(tileEl)) return;
        if (tileEl.disabled) return;
        const ref = decodeRef(tileEl.dataset.ref);
        if (!ref) return;
        hideTooltip();
        dragState = {
            ref, pointerId: e.pointerId, pointerType: e.pointerType || 'mouse',
            startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY,
            active: false, ghost: null, moved: false,
        };
        if (dragState.pointerType === 'touch') {
            touchTimer = setTimeout(() => {
                touchTimer = null;
                if (dragState && dragState.ref && !dragState.moved) {
                    dragState.active = true;
                    el.classList.add('is-dragging');
                    dragState.ghost = makeGhost(dragState.ref, dragState.lastX, dragState.lastY);
                    sound('click');
                }
            }, 220);
        }
    }

    function onWindowPointerMove(e) {
        if (!dragState || dragState.pointerId !== e.pointerId) return;
        dragState.lastX = e.clientX;
        dragState.lastY = e.clientY;
        const dx = e.clientX - dragState.startX;
        const dy = e.clientY - dragState.startY;
        const dist = Math.hypot(dx, dy);
        if (!dragState.active) {
            if (dragState.pointerType !== 'touch') {
                if (dist > 6) {
                    dragState.moved = true;
                    beginDrag(dragState.ref, dragState.pointerType);
                    if (dragState && dragState.ghost) {
                        dragState.ghost.style.left = `${e.clientX}px`;
                        dragState.ghost.style.top = `${e.clientY}px`;
                    }
                }
            } else if (dist > 10) {
                // Touch movement before long-press = native scroll.
                if (touchTimer) { clearTimeout(touchTimer); touchTimer = null; }
                dragState.moved = true;
                dragState = null;
            }
            return;
        }
        e.preventDefault();
        if (dragState.ghost) {
            dragState.ghost.style.left = `${e.clientX}px`;
            dragState.ghost.style.top = `${e.clientY}px`;
        }
    }

    function dropTargetFromEvent(e) {
        const prevGhost = dragState && dragState.ghost;
        if (prevGhost) prevGhost.style.display = 'none';
        const target = document.elementFromPoint(e.clientX, e.clientY);
        if (prevGhost) prevGhost.style.display = '';
        if (!target || !el.contains(target)) return null;
        const cell = target.closest('.io-cell');
        if (cell) {
            if (cell.dataset.container === 'pocket') {
                return { type: 'pocket', pocketIndex: Number(cell.dataset.pocketIndex), slotIndex: Number(cell.dataset.slotIndex) };
            }
            return { type: 'cell', container: cell.dataset.container, row: Number(cell.dataset.row), col: Number(cell.dataset.col) };
        }
        const dropEl = target.closest('[data-drop]');
        if (dropEl) return { type: 'drop', drop: dropEl.dataset.drop };
        const tileEl = target.closest('.io-tile');
        if (tileEl) {
            const ref = decodeRef(tileEl.dataset.ref);
            if (ref) return { type: 'tile', ref };
        }
        const gridEl = target.closest('.io-grid');
        if (gridEl) {
            const r = gridEl.getBoundingClientRect();
            const container = gridEl.dataset.container;
            const cols = getComputedStyle(gridEl).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
            const step = r.width / cols;
            const col = Math.max(0, Math.min(cols - 1, Math.floor((e.clientX - r.left) / step)));
            const rows = Math.round(r.height / step) || 1;
            const row = Math.max(0, Math.min(rows - 1, Math.floor((e.clientY - r.top) / step)));
            return { type: 'cell', container, row, col };
        }
        const dropZone = target.closest('[data-drop-zone="drop"]');
        if (dropZone) return { type: 'drop', drop: 'drop' };
        return null;
    }

    function performDrop(sourceRef, t) {
        const pctx = prepareContext(makeCtx());
        if (!t) {
            // Dropped on general background: treat as deselect / no-op.
            selection = sourceRef;
            healTargetMode = false;
            render();
            return;
        }
        if (t.type === 'pocket') return applyResult(moveItemToPocket(pctx, sourceRef, t.pocketIndex, t.slotIndex));
        if (t.type === 'cell') return applyResult(moveItemToCell(pctx, sourceRef, t.container, t.row, t.col));
        if (t.type === 'drop') {
            if (t.drop === 'drop') return applyResult(dropItem(pctx, sourceRef));
            const [kind, key] = String(t.drop).split(':');
            if (kind === 'limb') return applyResult(applyMedToLimb(pctx, sourceRef, key));
            if (kind === 'armor') return applyResult(equipItem(pctx, sourceRef, { slotId: key }));
            if (kind === 'weaponSlot') {
                const res = resolveRef(pctx, sourceRef);
                if (res && isMagazineItem(res.itemId) && pctx.stats.weaponSlots[key] === getMagazineWeapon(res.itemId)) {
                    return applyResult(loadMagIntoWeapon(pctx, sourceRef));
                }
                return applyResult(equipItem(pctx, sourceRef, { slotId: key }));
            }
            return;
        }
        if (t.type === 'tile') {
            const targetRes = resolveRef(pctx, t.ref);
            const sourceRes = resolveRef(pctx, sourceRef);
            if (!targetRes || !sourceRes) return;
            if (isAmmoItemId(sourceRes.itemId) && isMagazineItem(targetRes.itemId)) {
                return applyResult(fillMag(pctx, sourceRef, t.ref));
            }
            if (isMagazineItem(sourceRes.itemId) && isAmmoItemId(targetRes.itemId)) {
                return applyResult(fillMag(pctx, t.ref, sourceRef));
            }
            if (targetRes.kind === 'weaponSlot' || targetRes.kind === 'armor') {
                const payload = targetRes.kind === 'weaponSlot' ? { slotId: targetRes.slotId } : { slotId: targetRes.slotId };
                return applyResult(equipItem(pctx, sourceRef, payload));
            }
            // Drop onto another container tile -> transfer into that container.
            if (targetRes.kind === 'grid' || targetRes.kind === 'pocket') {
                if (targetRes.container === 'stash') return applyResult(transferItemTo(pctx, sourceRef, 'stash'));
                if (targetRes.container === 'rig') return applyResult(transferItemTo(pctx, sourceRef, 'rig'));
                if (targetRes.container === 'backpack') return applyResult(transferItemTo(pctx, sourceRef, 'pack'));
                if (targetRes.container === 'medBag' || targetRes.container === 'secureContainer') {
                    const grid = gridFor(pctx, targetRes.container);
                    const item = removeResolved(pctx, sourceRes);
                    if (!item) return;
                    const r = addToGrid(grid, item);
                    if (!r) { restoreToSource(pctx, sourceRes, item); return applyResult(FAIL('No room there')); }
                    migrateInnerGrid(pctx, item.itemId, sourceRes.container, sourceRes.ref.placementId, targetRes.container, r.placementId);
                    return applyResult(OK('MOVED', 'ok'));
                }
            }
            return applyResult(FAIL('Cannot combine those items'));
        }
    }

    function onWindowPointerUp(e) {
        if (!dragState || dragState.pointerId !== e.pointerId) return;
        const state = dragState;
        if (touchTimer) { clearTimeout(touchTimer); touchTimer = null; }
        if (!state.active) {
            dragState = null;
            return;
        }
        const target = dropTargetFromEvent(e);
        clearDrag();
        suppressClick = true;
        setTimeout(() => { suppressClick = false; }, 60);
        performDrop(state.ref, target);
    }

    function onPointerCancel() {
        clearDrag();
    }

    function onKeyDown(e) {
        if (e.key !== 'Escape') return;
        if (embedded) return;
        if (selection) {
            e.stopPropagation();
            selection = null;
            healTargetMode = false;
            render();
            return;
        }
        if (typeof opts.onClose === 'function') {
            e.stopPropagation();
            opts.onClose();
        }
    }

    function onTouchMove(e) {
        if (dragState && dragState.active) e.preventDefault();
    }

    el.addEventListener('click', onClick);
    el.addEventListener('contextmenu', onContextMenu);
    el.addEventListener('pointerover', onPointerOver);
    el.addEventListener('pointermove', onPointerMoveHover);
    el.addEventListener('pointerout', onPointerOut);
    el.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onWindowPointerMove, { passive: false });
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('touchmove', onTouchMove, { passive: false });

    render();

    function destroy() {
        el.removeEventListener('click', onClick);
        el.removeEventListener('contextmenu', onContextMenu);
        el.removeEventListener('pointerover', onPointerOver);
        el.removeEventListener('pointermove', onPointerMoveHover);
        el.removeEventListener('pointerout', onPointerOut);
        el.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointermove', onWindowPointerMove);
        window.removeEventListener('pointerup', onWindowPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        window.removeEventListener('keydown', onKeyDown);
        document.removeEventListener('touchmove', onTouchMove);
        clearDrag();
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = null;
        el.remove();
    }

    return {
        root: el,
        refresh: render,
        destroy,
        getSelection: () => selection,
        select: (ref) => { selection = ref; healTargetMode = false; render(); },
        setTab: (tab) => { if (INV_TABS.some((t) => t.id === tab)) { activeTab = tab; render(); } },
        getActiveTab: () => activeTab,
        toast,
    };
}

export default createInventoryOverlay;
