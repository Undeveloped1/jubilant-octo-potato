import './hideoutRadio.css';
import { createInventoryOverlay } from './inventoryOverlay.js';
import { CONFIG, LIMB_MAX_HP, LIMB_DISPLAY_NAMES, getDefaultLimbHp } from '../config.js';
import {
    ensureGridItems,
    getInventoryItemConfig,
    removeItem,
    removeItemFromGrid,
    removeItemFromGrids,
    countItemInGrids,
    countItemInGrid,
    tryAddItem,
    modFitsSlot,
    getWeaponSlotNames,
    getMagazineCapacity,
    isMagazineItem,
    createDefaultEquippedModsForWeapon,
} from '../inventory.js';
import { ensureLimbVisStats, cureInfectionOnStats, sumLimbHp, sumLimbMaxHp } from '../medical.js';
import { KEYBOARD_CONTROLS } from './mainMenu.js';

/**
 * Suburban Dusk — Joe's Radio Desk (HTML/CSS hideout hub).
 *
 * Replaces the Phaser HideoutScene chrome (header, tabs, footer), the Trader
 * modal, the Facilities cards and the Phaser Mission Map with a single
 * diegetic Field Radio Desk rendered inside #ui-root.
 *
 * Tabs: RADIO | GEAR | PACK | STASH | MAP
 *   RADIO — diegetic radio contacts (Caravan Trader, Doc / Med Bay, Tinker /
 *           Gun Bench) + the safe-house upgrade board. Contacts are gated by
 *           world discovery (highestLevelUnlocked) — no daily/weekly reset
 *           timers and no insurance wait timers anywhere.
 *   GEAR  — equipped weapons (+ mods, ammo), armor, vitals/limbs, bonuses.
 *   PACK  — backpack contents with move-to-stash actions.
 *   STASH — stash contents with move-to-pack / quick-sell actions.
 *   MAP   — neighbourhood sector map + selected sector detail + DEPLOY.
 *
 * Everything mutates the SAME `stats` / `persistent` objects the legacy
 * HideoutScene used, and persists through the callbacks the scene supplies
 * (`onSave` → savePersistent + CONFIG.SAVE_KEY). No new save fields are
 * introduced, so old saves keep loading.
 *
 *   MAP also carries the Suburbs Cul-de-Sac (Walkthrough) launcher which calls
 *   opts.onSuburbsWalkthrough() so the scene can boot the architecture pass.
 *
 * The pure model builders + actions are exported and unit-tested in node;
 * the DOM layer is a thin renderer over them.
 */

// ============================================================================
// Static definitions
// ============================================================================

export const RADIO_TABS = [
    { id: 'radio', label: 'RADIO' },
    { id: 'gear', label: 'GEAR' },
    { id: 'pack', label: 'PACK' },
    { id: 'stash', label: 'STASH' },
    { id: 'map', label: 'MAP' },
];

export const SECTOR_LEVELS = [
    { id: 1, name: 'Street', desc: 'Urban streets with scattered zombies', x: 15, y: 62 },
    { id: 2, name: 'Apartment', desc: 'Multi-floor building, find the key', x: 33, y: 30 },
    { id: 3, name: 'Rooftop', desc: 'Night sky, collect molotov, burn debris', x: 55, y: 17 },
    { id: 4, name: 'Sewers', desc: 'Dark tunnels, need flashlight', x: 34, y: 76 },
    { id: 5, name: 'Hospital', desc: 'BOSS FIGHT - Heavy zombie', x: 60, y: 50 },
    { id: 6, name: 'Mall', desc: 'Shopping center with breach waves', x: 79, y: 68 },
    { id: 7, name: 'Cemetery', desc: 'FINAL BOSS - Necromancer awaits', x: 88, y: 31 },
];

export const SECTOR_ROADS = [[1, 2], [2, 3], [1, 4], [4, 5], [3, 5], [5, 6], [6, 7]];

export const RADIO_CONTACTS = [
    { id: 'trader', channel: 'CH 03', name: 'CARAVAN TRADER', role: 'Supply line — buy, sell, jobs', unlockAt: 1 },
    { id: 'doc', channel: 'CH 07', name: 'DOC — MED BAY', role: 'Cure infection, transfusion, patch-up', unlockAt: 1 },
    { id: 'tinker', channel: 'CH 11', name: 'TINKER — GUN BENCH', role: 'Ammo press, bench upgrade, weapon mods', unlockAt: 2 },
];

export const WEAPON_LABELS = {
    pistol: '9MM PISTOL',
    smg: 'SMG',
    rifle: 'ASSAULT RIFLE',
    shotgun: 'SHOTGUN',
    crossbow: 'CROSSBOW',
};

export const WEAPON_SLOT_LABELS = { primary: 'PRIMARY', secondary: 'SECONDARY', sidearm: 'SIDEARM', melee: 'MELEE' };

export const ARMOR_SLOTS = [
    ['head', 'HEAD'], ['body', 'BODY'], ['ears', 'EARS'], ['arms', 'ARMS'],
    ['feet', 'FEET'], ['rig', 'RIG'], ['nvg', 'NVG'],
];

const SLOT_NAME_LABELS = {
    flashlight_laser: 'LIGHT/LASER',
    muzzle: 'MUZZLE',
    grip: 'GRIP',
    optic: 'OPTIC',
    magazine: 'MAGAZINE',
    magazine_mod: 'MAG TUBE',
    extra_modifier: 'EXTRA',
};

const MAG_WEAPONS = new Set(['pistol', 'smg', 'rifle']);
const DEFAULT_SETTINGS = { masterVolume: 0.3, sfxVolume: 1.0, screenShake: true, hitIndicators: true };

// ============================================================================
// Small shared helpers
// ============================================================================

export function mapLegacyTab(tab) {
    switch (tab) {
        case 'stash': return 'stash';
        case 'character': return 'gear';
        case 'pack': return 'pack';
        case 'map': return 'map';
        case 'shop':
        case 'facilities':
        case 'extras':
        default: return 'radio';
    }
}

export function getTopUnlocked(stats) {
    const n = Number(stats && stats.highestLevelUnlocked);
    return Math.max(1, Math.min(SECTOR_LEVELS.length, Number.isFinite(n) ? n : 1));
}

export function sectorName(id) {
    const s = SECTOR_LEVELS.find((l) => l.id === id);
    return s ? s.name : '';
}

export function slotLabel(slotName) {
    return SLOT_NAME_LABELS[slotName] || String(slotName || '').replace(/_/g, ' ').toUpperCase();
}

export function findMod(modId) {
    if (!modId || !CONFIG.MODS) return null;
    return Object.values(CONFIG.MODS).find((m) => m.id === modId) || null;
}

export function currencyLabel(currency) {
    return String(currency || '').toUpperCase();
}

export function gridItemLabel(itemId) {
    const cfg = getInventoryItemConfig(itemId);
    if (cfg && cfg.label) return cfg.label;
    const mod = findMod(itemId);
    if (mod) return mod.name;
    if (WEAPON_LABELS[itemId]) return WEAPON_LABELS[itemId];
    if (itemId === 'nvg') return 'Night Vision';
    return String(itemId || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function itemDetail(p) {
    if (!p) return '';
    const bits = [];
    if ((p.count || 1) > 1) bits.push(`x${p.count}`);
    if (p.durability != null && p.maxDurability != null) bits.push(`${p.durability}/${p.maxDurability} dur`);
    if (isMagazineItem(p.itemId)) bits.push(`${p.rounds ?? 0}/${p.maxRounds ?? getMagazineCapacity(p.itemId)} rnd`);
    if ((p.sizeW || 1) > 1 || (p.sizeH || 1) > 1) bits.push(`${p.sizeW || 1}x${p.sizeH || 1}`);
    return bits.join(' · ');
}

export function fmtCountdown(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
}

export function restEffectText(lvl) {
    if (!lvl) return 'Sleep on floor — no heal on deploy';
    if (lvl === 1) return 'Mattress — +50% HP on deploy';
    return 'Med bay cot — +100% HP on deploy, +Max HP';
}

function weaponAmmoLine(stats, weaponId) {
    const key = String(weaponId || '').toUpperCase();
    const magSize = (CONFIG.WEAPONS && CONFIG.WEAPONS[key] && CONFIG.WEAPONS[key].MAG_SIZE) || 0;
    const raw = stats.magazines && stats.magazines[weaponId] != null ? stats.magazines[weaponId] : 0;
    if (MAG_WEAPONS.has(weaponId)) {
        const em = stats.equippedMagazines && stats.equippedMagazines[weaponId];
        if (em && typeof em === 'object') {
            return `${em.rounds ?? 0}/${em.maxRounds ?? magSize} in mag`;
        }
        return `${raw}/${magSize} in mag`;
    }
    return `${raw}/${magSize} loaded`;
}

function modsListForSlot(stats, slotId, weaponId) {
    const out = [];
    if (!weaponId) return out;
    const slotMods = (stats.weaponSlotMods && stats.weaponSlotMods[slotId]) || null;
    if (slotMods && typeof slotMods === 'object') {
        for (const [slotName, modId] of Object.entries(slotMods)) {
            if (!modId) continue;
            const cfg = findMod(modId);
            out.push({ slotName, slotLabel: slotLabel(slotName), modId, name: cfg ? cfg.name : modId });
        }
    }
    return out;
}

// ============================================================================
// Pure model builders
// ============================================================================

export function medBayState(state) {
    const stats = (state && state.stats) || {};
    ensureLimbVisStats(stats);
    const infection = Math.floor(stats.infection || 0);
    const blood = Math.floor(stats.blood || 0);
    const maxBlood = stats.maxBlood || 100;
    const hp = Math.round(stats.hp || 0);
    const maxHp = Math.round(stats.maxHp || 0);
    let limbHurt = false;
    const limbs = stats.limbHp || {};
    for (const k of Object.keys(limbs)) {
        const l = limbs[k];
        if (!l) continue;
        if ((l.hp ?? 0) < (l.maxHp ?? 0) || (Array.isArray(l.effects) && l.effects.length > 0)) {
            limbHurt = true;
            break;
        }
    }
    const needsCure = infection > 0;
    const needsBlood = blood < maxBlood;
    const needsHp = hp < maxHp;
    const needs = needsCure || needsBlood || needsHp || limbHurt;
    return {
        infection, blood, maxBlood, hp, maxHp,
        needsCure, needsBlood, needsHp, limbHurt, needs,
        cost: (CONFIG.HIDEOUT && CONFIG.HIDEOUT.MED_BAY_COST) || 8,
    };
}

export function buildModsModel(state) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    const weaponSlots = stats.weaponSlots || {};
    const slots = [];
    ['primary', 'secondary', 'sidearm'].forEach((slotId) => {
        const weaponId = weaponSlots[slotId];
        if (!weaponId) return;
        const slotNames = getWeaponSlotNames(weaponId);
        if (!slotNames.length) return;
        const slotMods = (stats.weaponSlotMods && stats.weaponSlotMods[slotId]) || {};
        slots.push({
            slotId,
            slotLabel: WEAPON_SLOT_LABELS[slotId],
            weaponId,
            weaponLabel: WEAPON_LABELS[weaponId] || String(weaponId).toUpperCase(),
            mounted: slotNames.map((slotName) => {
                const modId = slotMods[slotName] || null;
                const cfg = modId ? findMod(modId) : null;
                return { slotName, slotLabel: slotLabel(slotName), modId, name: cfg ? cfg.name : modId };
            }),
        });
    });

    const counts = {};
    (persistent.modInventory || []).forEach((id) => {
        if (findMod(id)) counts[id] = (counts[id] || 0) + 1;
    });
    const owned = Object.entries(counts).map(([modId, count]) => {
        const cfg = findMod(modId);
        const fits = [];
        slots.forEach((sl) => {
            for (const slotName of getWeaponSlotNames(sl.weaponId)) {
                if (!modFitsSlot(modId, slotName, sl.weaponId)) continue;
                const cur = ((stats.weaponSlotMods && stats.weaponSlotMods[sl.slotId]) || {})[slotName] || null;
                const curCfg = cur ? findMod(cur) : null;
                fits.push({
                    slotId: sl.slotId,
                    slotName,
                    label: `${sl.slotLabel} · ${slotLabel(slotName)}`,
                    swap: cur && cur !== modId ? (curCfg ? curCfg.name : cur) : null,
                });
                break; // one fit target per weapon slot
            }
        });
        return { modId, name: cfg ? cfg.name : modId, desc: cfg ? cfg.desc : '', count, fits };
    });
    owned.sort((a, b) => a.name.localeCompare(b.name));
    return { owned, slots };
}

export function buildGearModel(state) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    const weaponSlots = stats.weaponSlots || {};

    const weapons = ['primary', 'secondary', 'sidearm', 'melee'].map((slotId) => {
        const weaponId = weaponSlots[slotId] || null;
        return {
            slotId,
            slotLabel: WEAPON_SLOT_LABELS[slotId] || slotId.toUpperCase(),
            weaponId,
            label: weaponId ? (WEAPON_LABELS[weaponId] || String(weaponId).toUpperCase()) : 'EMPTY',
            empty: !weaponId,
            ammo: weaponId ? weaponAmmoLine(stats, weaponId) : '',
            mods: modsListForSlot(stats, slotId, weaponId),
            isCurrent: !!weaponId && stats.currentWeapon === weaponId,
        };
    });

    const armorRaw = stats.armor || {};
    const armor = ARMOR_SLOTS.map(([slot, label]) => {
        const a = armorRaw[slot];
        if (!a) return { slot, label, empty: true, name: '—', detail: '' };
        const name = a.name || a.itemId || label;
        const detail = a.durability != null
            ? `${a.durability}/${a.maxDurability ?? a.durability} dur`
            : 'Intact';
        return { slot, label, empty: false, name, detail, damaged: a.durability != null && a.durability < (a.maxDurability ?? a.durability) };
    });

    const h = stats.hideout || {};
    const bonuses = [];
    if (h.workbenchLvl > 0) bonuses.push(`Workbench: +${Math.round(CONFIG.HIDEOUT.WORKBENCH_DAMAGE_BONUS * 100)}% weapon damage`);
    if (h.generatorLvl > 0) bonuses.push('Generator: auto-flashlight on deploy');
    if (h.restAreaLvl > 0) bonuses.push(`Rest area LVL ${h.restAreaLvl}: ${restEffectText(h.restAreaLvl)}`);
    if (h.gunBench && (h.gunBench.level || 1) > 1) bonuses.push('Gun bench LVL 2: 9mm + shells press');
    if (h.repairStationLvl > 0) bonuses.push('Repair station: armor repairs at the bench');
    if (!bonuses.length) bonuses.push('No safe-house upgrades built yet');

    const limbsRaw = stats.limbHp || {};
    const limbs = Object.keys(LIMB_MAX_HP).map((id) => {
        const l = limbsRaw[id];
        return {
            id,
            label: LIMB_DISPLAY_NAMES[id] || id,
            hp: l ? Math.round(l.hp ?? 0) : 0,
            maxHp: l ? Math.round(l.maxHp ?? 0) : 0,
            effects: l && Array.isArray(l.effects) ? l.effects.slice() : [],
        };
    });

    ensureLimbVisStats(stats);
    const vitalState = buildVitalState(stats);

    const clsKey = String(persistent.selectedClass || 'survivor').toUpperCase();
    const cls = (CONFIG.CLASSES && CONFIG.CLASSES[clsKey]) || CONFIG.CLASSES.SURVIVOR;

    return {
        weapons,
        armor,
        limbs,
        vitals: vitalState,
        bonuses,
        operator: {
            className: cls ? cls.name : 'Survivor',
            classDesc: cls ? cls.desc : '',
            skillPoints: persistent.skillPoints || 0,
            runsCompleted: persistent.runsCompleted || 0,
            totalKills: persistent.totalKills || 0,
            totalDeaths: persistent.totalDeaths || 0,
            itemsBought: persistent.itemsBought || 0,
            itemsSold: persistent.itemsSold || 0,
        },
    };
}

export function buildVitalState(stats) {
    ensureLimbVisStats(stats);
    return {
        hp: Math.round(stats.hp || 0),
        maxHp: Math.round(stats.maxHp || 0),
        blood: Math.floor(stats.blood || 0),
        maxBlood: stats.maxBlood || 100,
        infection: Math.floor(stats.infection || 0),
    };
}

function listGridItems(grid, source) {
    const items = (grid && grid.items) || [];
    let used = 0;
    const rows = items.map((p) => {
        used += (p.sizeW || 1) * (p.sizeH || 1);
        return {
            placementId: p.placementId,
            itemId: p.itemId,
            label: gridItemLabel(p.itemId),
            detail: itemDetail(p),
            source,
        };
    });
    const gridW = (grid && grid.gridW) || 0;
    const gridH = (grid && grid.gridH) || 0;
    return { gridW, gridH, used, capacity: gridW * gridH, items: rows };
}

export function buildPackModel(state) {
    const stats = (state && state.stats) || {};
    const backpack = listGridItems(stats.backpack || { gridW: 6, gridH: 9, items: [] }, 'pack');
    const pockets = [];
    (stats.pockets || []).forEach((row, pi) => {
        (row || []).forEach((slot) => {
            if (!slot || slot._spansFrom !== undefined) return;
            pockets.push({ label: gridItemLabel(slot.itemId), detail: itemDetail(slot), pocketIndex: pi });
        });
    });
    const rig = listGridItems(stats.rigGrid || { items: [] }, 'rig');
    const secure = listGridItems(stats.secureContainerGrid || { items: [] }, 'secure');
    const medBag = listGridItems(stats.medBagGrid || { items: [] }, 'medbag');
    return { backpack, pockets, rig, secure, medBag };
}

export function buildStashModel(state) {
    const persistent = (state && state.persistent) || {};
    const stash = persistent.stash || { gridW: 12, gridH: 16, items: [] };
    const base = listGridItems(stash, 'stash');
    const sellGrid = (CONFIG.TRADER && CONFIG.TRADER.SELL_GRID) || {};
    const items = base.items.map((row) => {
        const price = sellGrid[row.itemId];
        let sell = null;
        if (price) {
            const p = stash.items.find((x) => x.placementId === row.placementId);
            const count = (p && p.count) || 1;
            const currency = price.credits != null ? 'credits' : 'materials';
            const per = currency === 'credits' ? price.credits : price.materials;
            const value = per * count;
            sell = { value, currency, label: `+${value} ${currencyLabel(currency)}` };
        }
        return { ...row, sell };
    });

    const modCounts = {};
    (persistent.modInventory || []).forEach((id) => {
        if (findMod(id)) modCounts[id] = (modCounts[id] || 0) + 1;
    });
    const looseMods = Object.entries(modCounts).map(([modId, count]) => {
        const cfg = findMod(modId);
        const baseCost = (cfg && cfg.cost && cfg.cost.amount) || 15;
        const value = Math.floor(baseCost * 0.5);
        return { modId, name: cfg ? cfg.name : modId, desc: cfg ? cfg.desc : '', count, value, sellLabel: `+${value} MATERIALS` };
    });

    return {
        gridW: base.gridW,
        gridH: base.gridH,
        used: base.used,
        capacity: base.capacity,
        items,
        looseMods,
    };
}

export function buildSellList(state) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    const rate = (CONFIG.TRADER && CONFIG.TRADER.SELL_RATE) || 0.5;
    const out = [];

    ['head', 'body', 'arms', 'feet'].forEach((slot) => {
        const a = stats.armor && stats.armor[slot];
        if (!a) return;
        out.push({
            key: `armor:${slot}`,
            type: 'armor',
            slot,
            name: a.name || slot.toUpperCase(),
            detail: 'Armor',
            value: Math.floor(20 * rate),
            currency: 'credits',
        });
    });

    (stats.consumables || []).forEach((cons, idx) => {
        if (!cons) return;
        const cfg = CONFIG.CONSUMABLES && CONFIG.CONSUMABLES[cons];
        out.push({
            key: `consumable:${idx}`,
            type: 'consumable',
            slot: idx,
            name: cfg ? cfg.name : String(cons),
            detail: 'Consumable',
            value: Math.floor(25 * rate),
            currency: 'credits',
        });
    });

    const modCounts = {};
    (persistent.modInventory || []).forEach((id) => {
        modCounts[id] = (modCounts[id] || 0) + 1;
    });
    Object.entries(modCounts).forEach(([modId, count]) => {
        const cfg = findMod(modId);
        if (!cfg) return;
        const baseCost = (cfg.cost && cfg.cost.amount) || 15;
        out.push({
            key: `mod:${modId}`,
            type: 'mod',
            modId,
            name: cfg.name,
            detail: `Loose mod${count > 1 ? ` x${count}` : ''} — sells one`,
            value: Math.floor(baseCost * 0.5),
            currency: 'materials',
        });
    });

    const sellGrid = (CONFIG.TRADER && CONFIG.TRADER.SELL_GRID) || {};
    const grids = [
        ['stash', persistent.stash, 'Stash'],
        ['pack', stats.backpack, 'Backpack'],
    ];
    grids.forEach(([source, grid, sourceLabel]) => {
        if (!grid || !Array.isArray(grid.items)) return;
        grid.items.forEach((p) => {
            const price = sellGrid[p.itemId];
            if (!price) return;
            const count = p.count || 1;
            const currency = price.credits != null ? 'credits' : 'materials';
            const per = currency === 'credits' ? price.credits : price.materials;
            const detail = itemDetail(p);
            out.push({
                key: `grid:${source}:${p.placementId}`,
                type: 'grid',
                source,
                placementId: p.placementId,
                itemId: p.itemId,
                count,
                name: gridItemLabel(p.itemId) + (count > 1 ? ` x${count}` : ''),
                detail: `${sourceLabel}${detail ? ' · ' + detail : ''}`,
                value: per * count,
                currency,
            });
        });
    });

    return out;
}

export function buildTraderModel(state, tab = 'buy') {
    const persistent = (state && state.persistent) || {};
    const stats = (state && state.stats) || {};
    const activeTab = tab === 'sell' || tab === 'quests' ? tab : 'buy';
    const haggler = !!(persistent.unlockedSkills && persistent.unlockedSkills.includes('haggler'));
    const currencies = {
        scrap: persistent.scrap || 0,
        credits: persistent.credits || 0,
        materials: persistent.materials || 0,
    };

    const buy = ((CONFIG.TRADER && CONFIG.TRADER.HIDEOUT_STOCK) || []).map((item) => {
        const discounted = haggler ? Math.floor(item.cost * 0.85) : item.cost;
        let desc = '';
        if (item.type === 'ammo') desc = `+${item.amount} ammo (to stash)`;
        else if (item.type === 'heal') desc = `+${item.amount} HP`;
        else if (item.type === 'grenade') desc = `+${item.amount} grenade (to backpack)`;
        else if (item.type === 'consumable') desc = (CONFIG.CONSUMABLES && CONFIG.CONSUMABLES[item.id] && CONFIG.CONSUMABLES[item.id].name) || 'Consumable';
        else if (item.type === 'mod') {
            const cfg = findMod(item.id);
            desc = cfg ? cfg.desc : 'Weapon mod';
        } else if (item.type === 'magazine') desc = 'Empty mag (to stash)';
        return {
            id: item.id,
            name: item.name,
            desc,
            type: item.type,
            cost: discounted,
            currency: item.currency,
            currencyLabel: currencyLabel(item.currency),
            discounted: haggler && discounted < item.cost,
            canAfford: currencies[item.currency] >= discounted,
        };
    });

    const sell = activeTab === 'sell' ? buildSellList(state).map((item) => ({
        ...item,
        valueLabel: `+${item.value} ${currencyLabel(item.currency)}`,
    })) : [];

    let quests = [];
    if (activeTab === 'quests') {
        quests = buildQuests(state).map((q) => ({
            ...q,
            turnInMax: q.state === 'active' ? Math.max(0, Math.min(q.have, q.need - q.turnedIn)) : 0,
            progressLabel: q.state === 'done'
                ? 'DONE'
                : q.state === 'active'
                    ? `${q.itemLabel}: ${q.turnedIn}/${q.need} turned in · ${q.have} in stash/pack`
                    : `${q.itemLabel}: ${q.have}/${q.need}`,
        }));
    }

    // Basic stats for the sheet header — keep the stats ref alive for linters.
    void stats;

    return { tab: activeTab, currencies, buy, sell, quests };
}

export function buildQuests(state) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    const stash = persistent.stash || { gridW: 12, gridH: 16, items: [] };
    const backpack = stats.backpack || { gridW: 6, gridH: 9, items: [] };
    const active = persistent.activeQuests || [];
    const completed = persistent.completedQuests || [];
    const turnIn = persistent.questTurnInProgress || {};
    return ((CONFIG.TRADER_QUESTS) || []).map((q) => {
        const req = q.require || {};
        const need = req.count || 1;
        const itemId = req.itemId || '';
        const done = completed.includes(q.id);
        const accepted = active.includes(q.id);
        const have = countItemInGrids(stash, backpack, itemId);
        const turnedIn = turnIn[q.id] || 0;
        return {
            id: q.id,
            name: q.name,
            desc: q.desc,
            itemId,
            itemLabel: gridItemLabel(itemId),
            need,
            have,
            turnedIn,
            state: done ? 'done' : accepted ? 'active' : 'open',
            reward: q.reward || {},
            canTurnIn: accepted && !done && have >= 1 && turnedIn < need,
        };
    });
}

export function buildSafehouseModel(state) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    const h = stats.hideout || {};
    const scrap = persistent.scrap || 0;
    const H = CONFIG.HIDEOUT || {};
    const cards = [];

    // REST AREA
    {
        const lvl = h.restAreaLvl || 0;
        const cost = (lvl + 1) * 5;
        cards.push({
            id: 'rest',
            name: 'REST AREA',
            status: `LVL ${lvl}`,
            desc: restEffectText(lvl),
            button: {
                action: 'safehouse-rest',
                label: `UPGRADE (${cost} SCRAP)`,
                disabled: scrap < cost,
            },
        });
    }

    // GENERATOR
    {
        const online = (h.generatorLvl || 0) > 0;
        const stash = persistent.stash || { items: [] };
        const hasPlug = !!h.hasSparkPlug || countItemInGrid(stash, 'plug') > 0;
        const cost = 10;
        cards.push({
            id: 'generator',
            name: 'GENERATOR',
            status: online ? 'ONLINE' : 'OFFLINE',
            desc: online ? 'Auto-flashlight on deploy' : `Needs Spark Plug (${hasPlug ? 'in stash' : 'missing'}) + ${cost} scrap`,
            button: {
                action: 'safehouse-generator',
                label: online ? 'ONLINE' : `BUILD (${cost} SCRAP + PLUG)`,
                disabled: online || scrap < cost || !hasPlug,
            },
        });
    }

    // WORKBENCH
    {
        const built = (h.workbenchLvl || 0) > 0;
        const cost = H.WORKBENCH_COST || 15;
        cards.push({
            id: 'workbench',
            name: 'WORKBENCH',
            status: built ? 'ACTIVE' : 'OFFLINE',
            desc: `+${Math.round((H.WORKBENCH_DAMAGE_BONUS || 0.25) * 100)}% weapon damage`,
            button: {
                action: 'safehouse-workbench',
                label: built ? 'INSTALLED' : `BUILD (${cost} SCRAP)`,
                disabled: built || scrap < cost,
            },
        });
    }

    // REPAIR STATION
    {
        const built = (h.repairStationLvl || 0) > 0;
        const buildCost = H.REPAIR_STATION_COST || 20;
        const perPoint = H.REPAIR_COST_PER_POINT || 1;
        let repairCost = 0;
        ['head', 'body', 'arms', 'feet'].forEach((slot) => {
            const a = stats.armor && stats.armor[slot];
            if (a && a.durability != null && a.durability < (a.maxDurability ?? a.durability)) {
                repairCost += ((a.maxDurability ?? a.durability) - a.durability) * perPoint;
            }
        });
        cards.push({
            id: 'repair',
            name: 'REPAIR STATION',
            status: built ? 'ONLINE' : 'OFFLINE',
            desc: built
                ? (repairCost > 0 ? `Armor needs ${repairCost} scrap of work` : 'All armor at full durability')
                : `Repair damaged armor (${perPoint} scrap per point)`,
            button: built
                ? { action: 'safehouse-repair', label: repairCost > 0 ? `REPAIR ALL (${repairCost} SCRAP)` : 'NO REPAIRS NEEDED', disabled: repairCost === 0 || scrap < repairCost }
                : { action: 'safehouse-repair-build', label: `BUILD (${buildCost} SCRAP)`, disabled: scrap < buildCost },
        });
    }

    return cards;
}

export function buildRadioModel(state, selectedContact = 'trader') {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    const top = getTopUnlocked(stats);
    const h = stats.hideout || {};
    const gb = h.gunBench || { level: 1, crafting: null };
    const tb = h.tinkerBench || { crafting: null };
    const doc = medBayState(state);
    const quests = buildQuests(state);
    const jobsDone = quests.filter((q) => q.state === 'done').length;

    const contacts = RADIO_CONTACTS.map((c) => {
        const unlocked = top >= c.unlockAt;
        let status = '';
        if (c.id === 'trader') {
            const stock = (CONFIG.TRADER && CONFIG.TRADER.HIDEOUT_STOCK) || [];
            status = `${stock.length} offers · ${jobsDone}/${quests.length} jobs done`;
        } else if (c.id === 'doc') {
            if (!unlocked) status = 'No signal';
            else if (doc.needsCure) status = `Infection ${doc.infection}% — treatment advised`;
            else if (doc.needsBlood) status = `Blood ${doc.blood}/${doc.maxBlood}`;
            else if (doc.needsHp || doc.limbHurt) status = `Hurt — HP ${doc.hp}/${doc.maxHp}`;
            else status = 'Vitals stable';
        } else if (c.id === 'tinker') {
            if (!unlocked) status = 'No signal';
            else if (gb.crafting) status = 'Ammo press running';
            else if (tb.crafting) status = 'NVG fabrication active';
            else status = `Bench LVL ${gb.level || 1} · ${(persistent.modInventory || []).length} loose mods`;
        }
        return {
            ...c,
            unlocked,
            signal: unlocked ? Math.min(4, 2 + Math.max(0, top - c.unlockAt)) : 0,
            status,
            unlockText: unlocked ? '' : `Clear Sector 0${c.unlockAt - 1} ${sectorName(c.unlockAt - 1)} to raise this channel`,
        };
    });

    // stationHtml: model, contacts, channel log
    const contact = contacts.find((c) => c.id === selectedContact) || contacts[0];
    const gbCrafting = gb.crafting || null;
    const tbCrafting = tb.crafting || null;
    const now = Date.now();
    let log = [];
    if (contact.id === 'trader') {
        log = [
            '> SQUELCH OPEN — CH 03 · 148.220 MHz',
            `> STASH: ${persistent.scrap || 0} SCRAP / ${persistent.credits || 0} CREDITS / ${persistent.materials || 0} MATERIALS`,
            '> CARAVAN ROUTE: SAFE HOUSE → RING ROAD → BACK BEFORE DUSK',
        ];
    } else if (contact.id === 'doc') {
        log = [
            '> SQUELCH OPEN — CH 07 · 148.550 MHz',
            `> TRIAGE: INFECTION ${doc.infection}% · BLOOD ${doc.blood}/${doc.maxBlood} · HP ${doc.hp}/${doc.maxHp}`,
            doc.needs ? '> DOC: GET ON THE TABLE BEFORE IT GETS WORSE' : '> DOC SIGNED OFF — THE TABLE IS CLEAN',
        ];
    } else if (contact.id === 'tinker') {
        log = [
            '> SQUELCH OPEN — CH 11 · 148.870 MHz',
            `> PRESS LVL ${gb.level || 1} · ${gbCrafting ? 'JOB ACTIVE' : 'IDLE'} · NVG ${tbCrafting ? 'FABRICATING' : 'IDLE'}`,
            `> LOOSE MODS ON HAND: ${(persistent.modInventory || []).length}`,
        ];
    } else {
        log = ['> NO CARRIER — SWEEPING THE BAND...'];
    }

    return {
        top,
        selected: contact.id,
        contact,
        contacts,
        log,
        doc,
        vitals: buildVitalState(stats),
        gunBench: {
            level: gb.level || 1,
            crafting: gbCrafting,
            ready: !!(gbCrafting && now >= gbCrafting.finishTime),
            running: !!(gbCrafting && now < gbCrafting.finishTime),
            cfg9: CONFIG.HIDEOUT.GUN_BENCH_CRAFT_9MM,
            cfgShells: CONFIG.HIDEOUT.GUN_BENCH_CRAFT_SHELLS,
            upgradeCost: CONFIG.HIDEOUT.GUN_BENCH_LEVEL2_COST,
        },
        tinkerBench: {
            crafting: tbCrafting,
            ready: !!(tbCrafting && now >= tbCrafting.finishTime),
            running: !!(tbCrafting && now < tbCrafting.finishTime),
            cost: 3,
        },
        mods: buildModsModel(state),
        safehouse: buildSafehouseModel(state),
        scrap: persistent.scrap || 0,
    };
}

export function buildSectorMapModel(state, selectedLevel) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    const top = getTopUnlocked(stats);
    const next = Math.max(1, Math.min(SECTOR_LEVELS.length, Number(stats.nextLevel) || 1));
    let selected = Number(selectedLevel);
    if (!selected || selected < 1 || selected > SECTOR_LEVELS.length) selected = next;
    if (selected > top) selected = top;

    const enemies = CONFIG.ENEMIES_PER_LEVEL || {};
    const grids = CONFIG.LEVEL_GRIDS || {};
    const sectors = SECTOR_LEVELS.map((l) => {
        const unlocked = l.id <= top;
        const level7Done = l.id === 7 && !!persistent.level7Completed;
        const cleared = l.id < top || level7Done;
        const isNext = l.id === next;
        let stateId = 'locked';
        if (unlocked) stateId = cleared ? 'cleared' : (isNext ? 'target' : 'open');
        return {
            ...l,
            unlocked,
            cleared,
            isNext,
            stateId,
            selected: l.id === selected,
            stateLabel: stateId === 'locked' ? 'NO SIGNAL' : cleared ? 'CLEARED' : stateId === 'target' ? 'NEXT TARGET' : 'OPEN',
            hostiles: enemies[l.id] != null ? enemies[l.id] : null,
            cols: (grids[l.id] && grids[l.id].cols) || null,
            rows: (grids[l.id] && grids[l.id].rows) || null,
            theme: (grids[l.id] && grids[l.id].theme) || l.name.toUpperCase(),
        };
    });
    const roads = SECTOR_ROADS.map(([a, b]) => ({ a, b, open: a <= top && b <= top }));
    const sel = sectors.find((s) => s.id === selected);
    const detail = sel ? { ...sel, canDeploy: !!sel.unlocked } : null;
    return { sectors, roads, selected, detail, top, next, level7Completed: !!persistent.level7Completed };
}

// ============================================================================
// Actions — mutate { stats, persistent } and return { ok, message, kind }
// ============================================================================

const OK = (message, kind = 'success', extra = {}) => ({ ok: true, message, kind, ...extra });
const FAIL = (message, kind = 'error') => ({ ok: false, message, kind });

function ensureStash(persistent) {
    if (!persistent.stash) persistent.stash = { gridW: 12, gridH: 16, items: [], _nextId: 1 };
    ensureGridItems(persistent.stash);
    return persistent.stash;
}

function ensureStatsContainers(stats) {
    if (!stats.backpack) stats.backpack = { gridW: 6, gridH: 9, items: [], _nextId: 1 };
    ensureGridItems(stats.backpack);
    if (!Array.isArray(stats.consumables)) stats.consumables = [null, null, null];
    while (stats.consumables.length < 3) stats.consumables.push(null);
    if (!stats.magazines) stats.magazines = {};
    if (!stats.armor) stats.armor = { head: null, body: null, ears: null, arms: null, feet: null, rig: null, nvg: null };
    if (!stats.hideout) stats.hideout = {};
    if (!stats.weaponSlots) stats.weaponSlots = { primary: null, secondary: null, sidearm: 'pistol', melee: null };
    if (!stats.weaponSlotMods) stats.weaponSlotMods = { primary: null, secondary: null, sidearm: null, melee: null };
}

export function buyItem(state, itemId) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    ensureStatsContainers(stats);
    ensureStash(persistent);
    const item = ((CONFIG.TRADER && CONFIG.TRADER.HIDEOUT_STOCK) || []).find((x) => x.id === itemId);
    if (!item) return FAIL('That offer is off the air.');

    const haggler = !!(persistent.unlockedSkills && persistent.unlockedSkills.includes('haggler'));
    const cost = haggler ? Math.floor(item.cost * 0.85) : item.cost;
    if ((persistent[item.currency] || 0) < cost) {
        return FAIL(`Not enough ${item.currency}.`);
    }

    if (item.type === 'consumable' && !stats.consumables.some((c) => c === null)) {
        return FAIL('All consumable slots are full.');
    }

    let delivered = true;
    let message = `Bought ${item.name}.`;
    switch (item.type) {
        case 'ammo':
            delivered = tryAddItem(persistent.stash, 'ammo', item.amount);
            break;
        case 'heal': {
            const before = stats.hp || 0;
            const maxHp = stats.maxHp || before;
            stats.hp = Math.min(before + item.amount, maxHp);
            const healed = stats.hp - before;
            if (healed > 0) persistent.totalHPHealed = (persistent.totalHPHealed || 0) + healed;
            message = healed > 0 ? `Med kit: +${healed} HP.` : 'Med kit used — HP was already full.';
            break;
        }
        case 'grenade':
            delivered = tryAddItem(stats.backpack, 'grenade', item.amount || 1);
            break;
        case 'consumable': {
            const slot = stats.consumables.findIndex((c) => c === null);
            if (slot === -1) delivered = false;
            else stats.consumables[slot] = item.id;
            break;
        }
        case 'mod':
            if (!Array.isArray(persistent.modInventory)) persistent.modInventory = [];
            persistent.modInventory.push(item.id);
            break;
        case 'magazine':
            delivered = tryAddItem(persistent.stash, item.id, 1, { rounds: 0, maxRounds: getMagazineCapacity(item.id) });
            break;
        default:
            delivered = false;
    }
    if (!delivered) return FAIL('No room in the stash or pack for that.');

    persistent[item.currency] = (persistent[item.currency] || 0) - cost;
    persistent.itemsBought = (persistent.itemsBought || 0) + 1;
    return OK(`${message} -${cost} ${currencyLabel(item.currency)}`, 'purchase');
}

export function sellItemByKey(state, key) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    const list = buildSellList(state);
    const item = list.find((x) => x.key === key);
    if (!item) return FAIL('That item is already gone.');

    if (item.type === 'armor') {
        stats.armor[item.slot] = null;
    } else if (item.type === 'consumable') {
        stats.consumables[item.slot] = null;
    } else if (item.type === 'mod') {
        const inv = persistent.modInventory || [];
        const idx = inv.indexOf(item.modId);
        if (idx === -1) return FAIL('That mod is already gone.');
        inv.splice(idx, 1);
    } else if (item.type === 'grid') {
        const grid = item.source === 'stash' ? persistent.stash : stats.backpack;
        const removed = removeItem(grid, item.placementId);
        if (!removed) return FAIL('That item is already gone.');
    } else {
        return FAIL('Cannot sell that.');
    }

    persistent[item.currency] = (persistent[item.currency] || 0) + item.value;
    persistent.itemsSold = (persistent.itemsSold || 0) + 1;
    return OK(`Sold ${item.name} — +${item.value} ${currencyLabel(item.currency)}`, 'sell');
}

export function acceptQuest(state, questId) {
    const persistent = (state && state.persistent) || {};
    const quest = (CONFIG.TRADER_QUESTS || []).find((q) => q.id === questId);
    if (!quest) return FAIL('No such job on the board.');
    if (!Array.isArray(persistent.activeQuests)) persistent.activeQuests = [];
    if (!Array.isArray(persistent.completedQuests)) persistent.completedQuests = [];
    if (persistent.completedQuests.includes(questId)) return FAIL('That job is already done.');
    if (persistent.activeQuests.includes(questId)) return FAIL('Already accepted.');
    persistent.activeQuests.push(questId);
    return OK(`Job accepted: ${quest.name}.`, 'click');
}

export function turnInQuest(state, questId, amount = 1) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    const quest = (CONFIG.TRADER_QUESTS || []).find((q) => q.id === questId);
    if (!quest) return FAIL('No such job on the board.');
    ensureStash(persistent);
    ensureStatsContainers(stats);
    if (!Array.isArray(persistent.activeQuests)) persistent.activeQuests = [];
    if (!Array.isArray(persistent.completedQuests)) persistent.completedQuests = [];
    if (!persistent.activeQuests.includes(questId)) return FAIL('Accept the job first.');
    const req = quest.require || {};
    const itemId = req.itemId || '';
    const need = req.count || 1;
    if (!persistent.questTurnInProgress || typeof persistent.questTurnInProgress !== 'object') {
        persistent.questTurnInProgress = {};
    }
    const turnedIn = persistent.questTurnInProgress[questId] || 0;
    const have = countItemInGrids(persistent.stash, stats.backpack, itemId);
    const take = Math.min(Math.max(1, amount), have, need - turnedIn);
    if (take <= 0) return FAIL(`Nothing to turn in — need ${gridItemLabel(itemId)} in stash or pack.`);
    if (!removeItemFromGrids(persistent.stash, stats.backpack, itemId, take)) {
        return FAIL('Turn-in failed — items not found.');
    }
    persistent.questTurnInProgress[questId] = turnedIn + take;

    if (persistent.questTurnInProgress[questId] >= need) {
        const r = quest.reward || {};
        if (r.scrap) persistent.scrap = (persistent.scrap || 0) + r.scrap;
        if (r.credits) persistent.credits = (persistent.credits || 0) + r.credits;
        if (r.materials) persistent.materials = (persistent.materials || 0) + r.materials;
        persistent.completedQuests.push(questId);
        const ax = persistent.activeQuests.indexOf(questId);
        if (ax !== -1) persistent.activeQuests.splice(ax, 1);
        return OK(`Job complete: ${quest.name}. Rewards delivered.`, 'success');
    }
    return OK(`Turned in ${take} ${gridItemLabel(itemId)} (${persistent.questTurnInProgress[questId]}/${need}).`, 'click');
}

export function medTreat(state) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    const doc = medBayState(state);
    if (!doc.needs) return FAIL('Doc says you are already patched up.');
    if ((persistent.scrap || 0) < doc.cost) return FAIL(`Need ${doc.cost} scrap for treatment.`);
    persistent.scrap = (persistent.scrap || 0) - doc.cost;
    cureInfectionOnStats(stats);
    stats.blood = stats.maxBlood || 100;
    if (!stats.limbHp) stats.limbHp = getDefaultLimbHp();
    Object.keys(LIMB_MAX_HP).forEach((limbId) => {
        const mx = LIMB_MAX_HP[limbId];
        const cur = stats.limbHp[limbId];
        if (cur) {
            cur.hp = mx;
            cur.maxHp = mx;
            cur.status = '';
            if (Array.isArray(cur.effects)) cur.effects.length = 0;
            else cur.effects = [];
        } else {
            stats.limbHp[limbId] = { hp: mx, maxHp: mx, status: '', effects: [] };
        }
    });
    stats.hp = sumLimbHp(stats.limbHp);
    stats.maxHp = sumLimbMaxHp(stats.limbHp);
    return OK(`Doc patched you up — infection cleared, blood and limbs restored. -${doc.cost} scrap`, 'success');
}

export function gunBenchCraft(state, kind = '9mm', now = Date.now()) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    ensureStatsContainers(stats);
    ensureStash(persistent);
    if (!stats.hideout.gunBench) stats.hideout.gunBench = { level: 1, crafting: null };
    const gb = stats.hideout.gunBench;
    if (!gb.level) gb.level = 1;

    if (gb.crafting) {
        if (now < gb.crafting.finishTime) {
            return FAIL(`Ammo press still running (${fmtCountdown(gb.crafting.finishTime - now)}).`);
        }
        const count = gb.crafting.count || 1;
        const itemId = gb.crafting.itemId;
        if (!tryAddItem(persistent.stash, itemId, count)) {
            return FAIL('Stash is full — clear space to claim the ammo.');
        }
        gb.crafting = null;
        return OK(`Collected ${count} ${gridItemLabel(itemId)} from the press.`, 'loot');
    }

    const shells = kind === 'shells';
    if (shells && (gb.level || 1) < 2) return FAIL('Bench LVL 2 is required for shells.');
    const cfg = shells ? CONFIG.HIDEOUT.GUN_BENCH_CRAFT_SHELLS : CONFIG.HIDEOUT.GUN_BENCH_CRAFT_9MM;
    if ((persistent.scrap || 0) < cfg.scrap) return FAIL(`Need ${cfg.scrap} scrap to run the press.`);
    persistent.scrap = (persistent.scrap || 0) - cfg.scrap;
    gb.crafting = { itemId: cfg.itemId, count: cfg.count, finishTime: now + cfg.timeMs };
    return OK(`Press running: ${cfg.count} ${gridItemLabel(cfg.itemId)} in ${fmtCountdown(cfg.timeMs)}.`, 'success');
}

export function gunBenchUpgrade(state) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    ensureStatsContainers(stats);
    if (!stats.hideout.gunBench) stats.hideout.gunBench = { level: 1, crafting: null };
    const gb = stats.hideout.gunBench;
    const level = gb.level || 1;
    if (level >= 2) return FAIL('Gun bench is already LVL 2.');
    const cost = CONFIG.HIDEOUT.GUN_BENCH_LEVEL2_COST;
    if ((persistent.scrap || 0) < cost) return FAIL(`Need ${cost} scrap to upgrade the gun bench.`);
    persistent.scrap = (persistent.scrap || 0) - cost;
    gb.level = 2;
    return OK('Gun bench upgraded to LVL 2 — shells unlocked.', 'success');
}

export function tinkerCraft(state, now = Date.now()) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    ensureStatsContainers(stats);
    ensureStash(persistent);
    if (!stats.hideout.tinkerBench) stats.hideout.tinkerBench = { crafting: null };
    const tb = stats.hideout.tinkerBench;

    if (tb.crafting) {
        if (now < tb.crafting.finishTime) {
            return FAIL(`NVG fabrication still running (${fmtCountdown(tb.crafting.finishTime - now)}).`);
        }
        if (!tryAddItem(persistent.stash, 'nvg', 1)) {
            return FAIL('Stash is full — clear space to claim the NVG.');
        }
        tb.crafting = null;
        return OK('Collected Night Vision — it is in your stash.', 'loot');
    }

    const COST = 3;
    if ((persistent.scrap || 0) < COST) return FAIL(`Need ${COST} scrap to fabricate NVG.`);
    persistent.scrap = (persistent.scrap || 0) - COST;
    tb.crafting = { item: 'nvg', finishTime: now + (CONFIG.TIMINGS.NVG_CRAFT || 90000) };
    return OK(`Fabricating Night Vision — ready in ${fmtCountdown(CONFIG.TIMINGS.NVG_CRAFT || 90000)}.`, 'success');
}

export function fitMod(state, modId, slotId, slotName) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    ensureStatsContainers(stats);
    const weaponId = stats.weaponSlots[slotId];
    if (!weaponId) return FAIL('No weapon in that slot.');
    if (!getWeaponSlotNames(weaponId).includes(slotName)) return FAIL('That weapon has no such mount.');
    if (!modFitsSlot(modId, slotName, weaponId)) return FAIL('That mod does not fit this weapon.');
    if (!Array.isArray(persistent.modInventory)) persistent.modInventory = [];
    const idx = persistent.modInventory.indexOf(modId);
    if (idx === -1) return FAIL('That mod is not on hand.');
    const cfg = findMod(modId);

    if (!stats.weaponSlotMods) stats.weaponSlotMods = { primary: null, secondary: null, sidearm: null, melee: null };
    if (!stats.weaponSlotMods[slotId] || typeof stats.weaponSlotMods[slotId] !== 'object') {
        stats.weaponSlotMods[slotId] = createDefaultEquippedModsForWeapon(weaponId);
    }
    const prev = stats.weaponSlotMods[slotId][slotName] || null;
    if (prev === modId) return FAIL('That mod is already mounted there.');
    persistent.modInventory.splice(idx, 1);
    if (prev) persistent.modInventory.push(prev);
    stats.weaponSlotMods[slotId][slotName] = modId;
    return OK(`${cfg ? cfg.name : modId} fitted to ${WEAPON_SLOT_LABELS[slotId] || slotId} · ${slotLabel(slotName)}.`, 'success');
}

export function removeMod(state, slotId, slotName) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    ensureStatsContainers(stats);
    const slotMods = stats.weaponSlotMods[slotId];
    if (!slotMods || typeof slotMods !== 'object' || !slotMods[slotName]) return FAIL('Nothing mounted there.');
    const modId = slotMods[slotName];
    slotMods[slotName] = null;
    if (!Array.isArray(persistent.modInventory)) persistent.modInventory = [];
    persistent.modInventory.push(modId);
    const cfg = findMod(modId);
    return OK(`${cfg ? cfg.name : modId} returned to your loose mods.`, 'click');
}

export function upgradeRestArea(state) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    ensureStatsContainers(stats);
    const lvl = stats.hideout.restAreaLvl || 0;
    const cost = (lvl + 1) * 5;
    if ((persistent.scrap || 0) < cost) return FAIL(`Need ${cost} scrap to upgrade the rest area.`);
    persistent.scrap = (persistent.scrap || 0) - cost;
    stats.hideout.restAreaLvl = lvl + 1;
    if (stats.hideout.restAreaLvl > 0) stats.hp = stats.maxHp;
    if (stats.hideout.restAreaLvl > 1) stats.maxHp = (stats.maxHp || 0) + 2;
    return OK(`Rest area LVL ${stats.hideout.restAreaLvl}: ${restEffectText(stats.hideout.restAreaLvl)}`, 'success');
}

export function buildGenerator(state) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    ensureStatsContainers(stats);
    const h = stats.hideout;
    if ((h.generatorLvl || 0) > 0) return FAIL('Generator is already online.');
    const stash = ensureStash(persistent);
    const hasPlug = !!h.hasSparkPlug || countItemInGrid(stash, 'plug') > 0;
    const cost = 10;
    if ((persistent.scrap || 0) < cost) return FAIL(`Need ${cost} scrap.`);
    if (!hasPlug) return FAIL('Need a Spark Plug in the stash.');
    persistent.scrap = (persistent.scrap || 0) - cost;
    h.generatorLvl = 1;
    if (h.hasSparkPlug) {
        h.hasSparkPlug = false;
    } else {
        removeItemFromGrid(stash, 'plug', 1);
    }
    tryAddItem(stash, 'flashlight', 1);
    return OK('Generator online — auto-flashlight on deploy.', 'success');
}

export function buildWorkbench(state) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    ensureStatsContainers(stats);
    if ((stats.hideout.workbenchLvl || 0) > 0) return FAIL('Workbench is already built.');
    const cost = CONFIG.HIDEOUT.WORKBENCH_COST || 15;
    if ((persistent.scrap || 0) < cost) return FAIL(`Need ${cost} scrap to build the workbench.`);
    persistent.scrap = (persistent.scrap || 0) - cost;
    stats.hideout.workbenchLvl = 1;
    return OK(`Workbench built: +${Math.round(CONFIG.HIDEOUT.WORKBENCH_DAMAGE_BONUS * 100)}% weapon damage.`, 'success');
}

export function buildRepairStation(state) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    ensureStatsContainers(stats);
    if ((stats.hideout.repairStationLvl || 0) > 0) return FAIL('Repair station is already built.');
    const cost = CONFIG.HIDEOUT.REPAIR_STATION_COST || 20;
    if ((persistent.scrap || 0) < cost) return FAIL(`Need ${cost} scrap to build the repair station.`);
    persistent.scrap = (persistent.scrap || 0) - cost;
    stats.hideout.repairStationLvl = 1;
    return OK('Repair station online.', 'success');
}

export function repairArmor(state) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    ensureStatsContainers(stats);
    if ((stats.hideout.repairStationLvl || 0) <= 0) return FAIL('Build the repair station first.');
    const perPoint = CONFIG.HIDEOUT.REPAIR_COST_PER_POINT || 1;
    let totalCost = 0;
    const damaged = [];
    ['head', 'body', 'arms', 'feet'].forEach((slot) => {
        const a = stats.armor[slot];
        if (a && a.durability != null && a.durability < (a.maxDurability ?? a.durability)) {
            totalCost += ((a.maxDurability ?? a.durability) - a.durability) * perPoint;
            damaged.push(a);
        }
    });
    if (!damaged.length) return FAIL('All armor is at full durability.');
    if ((persistent.scrap || 0) < totalCost) return FAIL(`Need ${totalCost} scrap for repairs.`);
    persistent.scrap = (persistent.scrap || 0) - totalCost;
    damaged.forEach((a) => { a.durability = a.maxDurability ?? a.durability; });
    return OK(`Armor repaired for ${totalCost} scrap.`, 'success');
}

export function transferItem(state, direction, placementId) {
    const stats = (state && state.stats) || {};
    const persistent = (state && state.persistent) || {};
    ensureStatsContainers(stats);
    ensureStash(persistent);
    const fromStash = direction === 'stash-to-pack';
    const from = fromStash ? persistent.stash : stats.backpack;
    const to = fromStash ? stats.backpack : persistent.stash;
    const p = (from.items || []).find((x) => x.placementId === placementId);
    if (!p) return FAIL('Item not found.');
    const snapshot = JSON.stringify(to);
    const removed = removeItem(from, placementId);
    if (!removed) return FAIL('Item not found.');
    const extra = {};
    if (p.durability != null) { extra.durability = p.durability; extra.maxDurability = p.maxDurability; }
    if (p.mods) extra.mods = JSON.parse(JSON.stringify(p.mods));
    if (p.rounds != null) { extra.rounds = p.rounds; extra.maxRounds = p.maxRounds; }
    const ok = tryAddItem(to, p.itemId, p.count || 1, Object.keys(extra).length ? extra : undefined);
    if (!ok) {
        const restored = JSON.parse(snapshot);
        to.gridW = restored.gridW;
        to.gridH = restored.gridH;
        to.items = restored.items;
        to._nextId = restored._nextId;
        from.items.push(removed);
        return FAIL(fromStash ? 'Backpack is full.' : 'Stash is full.');
    }
    const label = gridItemLabel(p.itemId);
    return OK(`Moved ${label} to ${fromStash ? 'backpack' : 'stash'}.`, 'click');
}

export function prepareDeploy(state, level) {
    const stats = (state && state.stats) || {};
    ensureStatsContainers(stats);
    const lvl = Number(level);
    const top = getTopUnlocked(stats);
    if (!lvl || lvl < 1 || lvl > SECTOR_LEVELS.length) return FAIL('Pick a sector.');
    if (lvl > top) return FAIL('That sector is still dark. Clear the sector before it first.');

    const h = stats.hideout;
    if ((h.restAreaLvl || 0) > 0) {
        const heal = h.restAreaLvl >= 2 ? stats.maxHp : Math.floor((stats.maxHp || 0) / 2);
        stats.hp = Math.min((stats.hp || 0) + heal, stats.maxHp || 0);
    }
    if ((h.generatorLvl || 0) > 0 && stats.backpack) {
        ensureGridItems(stats.backpack);
        tryAddItem(stats.backpack, 'flashlight', 1);
    }
    ['PISTOL', 'SHOTGUN', 'SMG', 'CROSSBOW', 'RIFLE'].forEach((W) => {
        stats.magazines[W.toLowerCase()] = CONFIG.WEAPONS[W].MAG_SIZE;
    });
    stats.nextLevel = lvl;
    return OK(`Deploying to Sector 0${lvl} — ${sectorName(lvl)}.`, 'success');
}

export const radioActions = {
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
};

// ============================================================================
// DOM layer
// ============================================================================

function escapeHtml(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function jobSignature(stats, now) {
    const h = (stats && stats.hideout) || {};
    const gb = h.gunBench || {};
    const tb = h.tinkerBench || {};
    const g = gb.crafting ? (now >= gb.crafting.finishTime ? 'gun:ready' : 'gun:run') : 'gun:idle';
    const t = tb.crafting ? (now >= tb.crafting.finishTime ? 'nv:ready' : 'nv:run') : 'nv:idle';
    return `${g}|${t}`;
}

function countdownHtml(finishTime, now) {
    const left = finishTime - now;
    const text = left > 0 ? fmtCountdown(left) : 'READY';
    return `<span class="hr-countdown${left <= 0 ? ' is-ready' : ''}" data-countdown="${finishTime}">${escapeHtml(text)}</span>`;
}

function signalBars(on) {
    let out = '<span class="hr-signal" aria-hidden="true">';
    for (let i = 1; i <= 4; i++) out += `<i class="${i <= on ? 'is-on' : ''}"></i>`;
    return out + '</span>';
}

/**
 * Mount the Radio Desk. Returns a controller:
 *   root, setTab(tabId), selectContact(id), openTrader(tab), openSettings(),
 *   refresh(), tick(), toast(msg, kind), destroy()
 */
export function createHideoutRadio(opts = {}) {
    if (typeof document === 'undefined') return null;
    const mount = opts.mountEl || document.getElementById('ui-root');
    if (!mount) return null;

    mount.querySelectorAll('.hr-root').forEach((n) => n.remove());

    const getState = typeof opts.getState === 'function' ? opts.getState : () => ({ stats: {}, persistent: {} });
    const sound = (kind) => {
        if (typeof opts.onSound === 'function') {
            try { opts.onSound(kind); } catch (e) { /* audio is best-effort */ }
        }
    };

    const el = document.createElement('div');
    el.className = 'hr-root';
    el.dataset.ui = 'hideout-radio';
    el.innerHTML = `
        <div class="hr-shell">
            <header class="hr-top" data-ref="top"></header>
            <nav class="hr-tabs" role="tablist" aria-label="Radio desk sections" data-ref="tabs"></nav>
            <main class="hr-body" data-ref="body"></main>
        </div>
        <div class="hr-layer" data-ref="layer"></div>
        <div class="hr-toast" data-ref="toast" role="status" aria-live="polite"></div>
    `;
    mount.appendChild(el);

    const topEl = el.querySelector('[data-ref="top"]');
    const tabsEl = el.querySelector('[data-ref="tabs"]');
    const bodyEl = el.querySelector('[data-ref="body"]');
    const layerEl = el.querySelector('[data-ref="layer"]');
    const toastEl = el.querySelector('[data-ref="toast"]');

    let activeTab = RADIO_TABS.some((t) => t.id === opts.initialTab) ? opts.initialTab : 'radio';
    let selectedContact = 'trader';
    let selectedLevel = null;
    let sheet = null; // null | { type: 'trader', tab } | { type: 'settings' }
    let _settings = null;
    let _toastTimer = null;
    let _jobsSig = '';
    let _lastTick = 0;
    let invOverlay = null;

    // ---------- toast ----------
    function toast(message, kind = 'info') {
        if (!toastEl) return;
        toastEl.textContent = message || '';
        toastEl.dataset.kind = kind;
        toastEl.classList.add('is-show');
        if (_toastTimer) clearTimeout(_toastTimer);
        _toastTimer = setTimeout(() => {
            toastEl.classList.remove('is-show');
            _toastTimer = null;
        }, 3000);
    }

    // ---------- top bar ----------
    function renderTopState(state) {
        const stats = state.stats || {};
        const persistent = state.persistent || {};
        const v = buildVitalState(stats);
        const top = getTopUnlocked(stats);
        const sectorLabel = `SECTOR 0${Math.min(top, SECTOR_LEVELS.length)} · ${sectorName(Math.min(top, SECTOR_LEVELS.length)).toUpperCase()}`;
        topEl.innerHTML = `
            <div class="hr-brand">
                <span class="hr-kicker">SAFE HOUSE · FIELD RADIO DESK</span>
                <span class="hr-title">JOE'S RADIO DESK</span>
            </div>
            <div class="hr-resources" aria-label="Stash resources">
                <span class="hr-chip"><b>${persistent.scrap || 0}</b> SCRAP</span>
                <span class="hr-chip"><b>${persistent.credits || 0}</b> CREDITS</span>
                <span class="hr-chip"><b>${persistent.materials || 0}</b> MATERIALS</span>
            </div>
            <div class="hr-vitals" aria-label="Condition">
                <span class="hr-chip ${v.hp < v.maxHp ? 'is-warn' : ''}"><b>${v.hp}/${v.maxHp}</b> HP</span>
                <span class="hr-chip hr-chip--minor ${v.infection > 0 ? 'is-danger' : ''}"><b>${v.infection}%</b> INF</span>
                <span class="hr-chip hr-chip--minor"><b>${v.blood}/${v.maxBlood}</b> BLOOD</span>
            </div>
            <span class="hr-sector-chip" title="Highest sector reached">${escapeHtml(sectorLabel)}</span>
            <div class="hr-top-actions">
                <button type="button" class="ui-btn ui-btn--ghost hr-top-btn" data-action="settings">SETTINGS</button>
                <button type="button" class="ui-btn ui-btn--ghost hr-top-btn" data-action="menu">MAIN MENU</button>
            </div>
        `;
    }

    // ---------- tabs ----------
    function renderTabs() {
        tabsEl.innerHTML = RADIO_TABS.map((t, i) => `
            <button type="button" class="hr-tab${activeTab === t.id ? ' is-active' : ''}"
                role="tab" aria-selected="${activeTab === t.id ? 'true' : 'false'}"
                data-action="tab" data-tab="${t.id}">
                <span class="hr-tab-idx">0${i + 1}</span>${escapeHtml(t.label)}
            </button>
        `).join('');
    }

    // ---------- RADIO ----------
    function contactHtml(c, state, isActive) {
        const signal = signalBars(c.signal);
        const stateCls = !c.unlocked ? 'is-locked' : (/infection|advised/i.test(c.status) ? 'is-bad' : /blood|hurt|running/i.test(c.status) ? 'is-warn' : 'is-ok');
        return `
            <button type="button" class="hr-contact${isActive ? ' is-active' : ''}${c.unlocked ? '' : ' is-locked'}"
                data-action="select-contact" data-contact="${c.id}" aria-pressed="${isActive ? 'true' : 'false'}">
                <span class="hr-contact-ch">${escapeHtml(c.channel)}</span>
                <span class="hr-contact-body">
                    <span class="hr-contact-name">${escapeHtml(c.name)}</span>
                    <span class="hr-contact-role">${escapeHtml(c.role)}</span>
                    <span class="hr-contact-status ${stateCls}">${escapeHtml(c.status)}</span>
                </span>
                ${signal}
            </button>
        `;
    }

    function stationTraderHtml(model) {
        const stock = (CONFIG.TRADER && CONFIG.TRADER.HIDEOUT_STOCK) || [];
        const preview = stock.map((item) => {
            return `<li><span>${escapeHtml(item.name)}</span><span class="hr-offer-cost">${item.cost} ${currencyLabel(item.currency)}</span></li>`;
        }).join('');
        return `
            <div class="hr-station-head">
                <span class="hr-kicker">${escapeHtml(model.contact.channel)} · LINE OPEN</span>
                <h2>CARAVAN TRADER</h2>
                <p class="hr-quote">"Show me what you hauled back. I'll show you what it's worth."</p>
            </div>
            <div class="hr-station-actions">
                <button type="button" class="ui-btn ui-btn--primary" data-action="open-trader" data-trader-tab="buy">OPEN TRADER LINE</button>
                <button type="button" class="ui-btn" data-action="open-trader" data-trader-tab="sell">SELL ITEMS</button>
                <button type="button" class="ui-btn ui-btn--ghost" data-action="open-trader" data-trader-tab="quests">JOBS</button>
            </div>
            <div class="hr-station-block">
                <h3>ON THE MANIFEST — ${stock.length} OFFERS</h3>
                <ul class="hr-offer-list">${preview}</ul>
            </div>
            <p class="hr-hint">Buy with credits and materials from the stash. Sell anything the Caravan prices.</p>
        `;
    }

    function stationDocHtml(model) {
        const d = model.doc;
        const disabled = !d.needs || model.scrap < d.cost;
        const lines = [];
        if (d.needsCure) lines.push(`Infection ${d.infection}%`);
        if (d.needsBlood) lines.push(`Blood ${d.blood}/${d.maxBlood}`);
        if (d.needsHp) lines.push(`HP ${d.hp}/${d.maxHp}`);
        if (d.limbHurt) lines.push('Limb damage / status effects');
        return `
            <div class="hr-station-head">
                <span class="hr-kicker">${escapeHtml(model.contact.channel)} · MED BAY</span>
                <h2>DOC</h2>
                <p class="hr-quote">"Hold still. If it's still bleeding, it's still yours."</p>
            </div>
            <div class="hr-vital-grid">
                <div class="hr-vital ${d.hp < d.maxHp ? 'is-warn' : ''}"><b>${d.hp}/${d.maxHp}</b><span>HP</span></div>
                <div class="hr-vital ${d.needsBlood ? 'is-warn' : ''}"><b>${d.blood}/${d.maxBlood}</b><span>BLOOD</span></div>
                <div class="hr-vital ${d.needsCure ? 'is-danger' : ''}"><b>${d.infection}%</b><span>INFECTION</span></div>
                <div class="hr-vital ${d.limbHurt ? 'is-warn' : ''}"><b>${d.limbHurt ? 'HURT' : 'OK'}</b><span>LIMBS</span></div>
            </div>
            <div class="hr-station-block">
                <h3>DIAGNOSIS</h3>
                <p class="hr-body-text">${d.needs ? escapeHtml(lines.join(' · ')) : 'Vitals stable — nothing on the table.'}</p>
            </div>
            <button type="button" class="ui-btn ui-btn--primary hr-big-btn" data-action="med-treat" ${disabled ? 'disabled aria-disabled="true"' : ''}>
                TREAT — CURE + TRANSFUSION (${d.cost} SCRAP)
            </button>
            <p class="hr-hint">Clears infection and status effects, refills blood, resets every limb. Pay from the stash's scrap.</p>
        `;
    }

    function modsHtml(model) {
        const m = model.mods;
        const ownedHtml = m.owned.length
            ? m.owned.map((mod) => {
                const fitBtns = mod.fits.length
                    ? mod.fits.map((f) => `
                        <button type="button" class="ui-btn ui-btn--ghost hr-mod-btn"
                            data-action="mod-fit" data-mod="${escapeHtml(mod.modId)}"
                            data-slot="${f.slotId}" data-slotname="${f.slotName}">
                            FIT → ${escapeHtml(f.label)}${f.swap ? ` (swap ${escapeHtml(f.swap)})` : ''}
                        </button>`).join('')
                    : '<span class="hr-mod-nofit">No compatible weapon mounted</span>';
                return `
                    <div class="hr-row hr-mod-row">
                        <div class="hr-row-main">
                            <span class="hr-row-name">${escapeHtml(mod.name)}${mod.count > 1 ? ` x${mod.count}` : ''}</span>
                            <span class="hr-row-desc">${escapeHtml(mod.desc || '')}</span>
                            <span class="hr-mod-fits">${fitBtns}</span>
                        </div>
                    </div>
                `;
            }).join('')
            : '<div class="hr-empty">No loose mods on hand. Buy mods from the Caravan or loot them.</div>';

        const mountedHtml = m.slots.map((sl) => {
            const mounted = sl.mounted.filter((x) => x.modId);
            const list = mounted.length
                ? mounted.map((x) => `
                    <span class="hr-mod-chip">
                        <em>${escapeHtml(x.slotLabel)}</em> ${escapeHtml(x.name)}
                        <button type="button" class="hr-chip-x" data-action="mod-remove"
                            data-slot="${sl.slotId}" data-slotname="${x.slotName}"
                            aria-label="Remove ${escapeHtml(x.name)} from ${escapeHtml(sl.slotLabel)}">×</button>
                    </span>`).join('')
                : '<span class="hr-mod-none">No mods mounted</span>';
            return `
                <div class="hr-mounted-row">
                    <span class="hr-mounted-weapon">${escapeHtml(sl.slotLabel)} · ${escapeHtml(sl.weaponLabel)}</span>
                    <span class="hr-mounted-mods">${list}</span>
                </div>
            `;
        }).join('');
        return `
            <div class="hr-station-block">
                <h3>WEAPON MODS — BENCH FIT</h3>
                <div class="hr-list">${ownedHtml}</div>
            </div>
            <div class="hr-station-block">
                <h3>MOUNTED</h3>
                <div class="hr-mounted-list">${mountedHtml || '<div class="hr-empty">No weapons to work on.</div>'}</div>
            </div>
        `;
    }

    function stationTinkerHtml(model) {
        if (!model.contact.unlocked) {
            return `
                <div class="hr-station-head">
                    <span class="hr-kicker">${escapeHtml(model.contact.channel)} · NO CARRIER</span>
                    <h2>TINKER — GUN BENCH</h2>
                </div>
                <div class="hr-locked-note">
                    <b>NO SIGNAL.</b>
                    <p>${escapeHtml(model.contact.unlockText)}. The Tinker's relay sits on the Apartment roof — clear one sweep through the neighbours and the frequency opens.</p>
                </div>
            `;
        }
        const gb = model.gunBench;
        const tb = model.tinkerBench;
        const now = Date.now();
        const job = gb.crafting;
        let pressStatus;
        if (gb.running) pressStatus = `Running — ${countdownHtml(job.finishTime, now)}`;
        else if (gb.ready) pressStatus = '<span class="hr-ready-text">PRESS READY — collect now</span>';
        else pressStatus = 'Idle';

        const pressActions = gb.crafting
            ? `<button type="button" class="ui-btn ui-btn--primary" data-action="gun-craft" data-kind="claim"
                 ${gb.ready ? '' : 'disabled aria-disabled="true"'}>
                 ${gb.ready ? `CLAIM ${job.count} ${escapeHtml(gridItemLabel(job.itemId)).toUpperCase()}` : `PRESS RUNNING ${countdownHtml(job.finishTime, now)}`}
               </button>`
            : `
                <button type="button" class="ui-btn ui-btn--primary" data-action="gun-craft" data-kind="9mm">
                    PRESS 9MM — ${gb.cfg9.count} RDS (${gb.cfg9.scrap} SCRAP)
                </button>
                ${gb.level >= 2
                    ? `<button type="button" class="ui-btn" data-action="gun-craft" data-kind="shells">PRESS SHELLS — ${gb.cfgShells.count} RDS (${gb.cfgShells.scrap} SCRAP)</button>`
                    : `<button type="button" class="ui-btn ui-btn--ghost" data-action="gun-upgrade">UPGRADE BENCH TO LVL 2 (${gb.upgradeCost} SCRAP)</button>`}
            `;

        let nvgStatus;
        if (tb.running) nvgStatus = `Fabricating — ${countdownHtml(tb.crafting.finishTime, now)}`;
        else if (tb.ready) nvgStatus = '<span class="hr-ready-text">NVG READY — collect now</span>';
        else nvgStatus = `Idle — 3 scrap, ${fmtCountdown(CONFIG.TIMINGS.NVG_CRAFT || 90000)}`;

        const nvgAction = tb.crafting
            ? `<button type="button" class="ui-btn ui-btn--primary" data-action="tinker-craft"
                 ${tb.ready ? '' : 'disabled aria-disabled="true"'}>
                 ${tb.ready ? 'CLAIM NIGHT VISION' : `FABRICATING ${countdownHtml(tb.crafting.finishTime, now)}`}
               </button>`
            : `<button type="button" class="ui-btn" data-action="tinker-craft">CRAFT NIGHT VISION (${tb.cost} SCRAP)</button>`;

        return `
            <div class="hr-station-head">
                <span class="hr-kicker">${escapeHtml(model.contact.channel)} · GUN BENCH</span>
                <h2>TINKER</h2>
                <p class="hr-quote">"Press is warm. Bring scrap, not excuses."</p>
            </div>
            <div class="hr-station-block hr-bench">
                <div class="hr-bench-head"><h3>AMMO PRESS — LVL ${gb.level}</h3><span class="hr-bench-status">${pressStatus}</span></div>
                <div class="hr-bench-actions">${pressActions}</div>
            </div>
            <div class="hr-station-block hr-bench">
                <div class="hr-bench-head"><h3>TINKER BENCH — NIGHT VISION</h3><span class="hr-bench-status">${nvgStatus}</span></div>
                <div class="hr-bench-actions">${nvgAction}</div>
            </div>
            ${modsHtml(model)}
        `;
    }

    function logHtml(model) {
        if (!model.log || !model.log.length) return '';
        return `<div class="hr-log">${model.log.map((line) => `<span>${escapeHtml(line)}</span>`).join('')}</div>`;
    }

    function stationHtml(model) {
        if (!model.contact.unlocked) {
            return `
                <div class="hr-station-head">
                    <span class="hr-kicker">${escapeHtml(model.contact.channel)} · NO CARRIER</span>
                    <h2>${escapeHtml(model.contact.name)}</h2>
                </div>
                <div class="hr-locked-note">
                    <b>NO SIGNAL.</b>
                    <p>${escapeHtml(model.contact.unlockText)}.</p>
                </div>
                ${logHtml(model)}
            `;
        }
        if (model.contact.id === 'trader') return stationTraderHtml(model) + logHtml(model);
        if (model.contact.id === 'doc') return stationDocHtml(model) + logHtml(model);
        return stationTinkerHtml(model) + logHtml(model);
    }

    function safehouseHtml(model) {
        const cards = model.safehouse.map((f) => `
            <div class="hr-facility" data-facility="${f.id}">
                <div class="hr-facility-head"><span class="hr-facility-name">${escapeHtml(f.name)}</span><span class="hr-facility-status">${escapeHtml(f.status)}</span></div>
                <p class="hr-facility-desc">${escapeHtml(f.desc)}</p>
                <button type="button" class="ui-btn ui-btn--ghost hr-facility-btn" data-action="${f.button.action}"
                    ${f.button.disabled ? 'disabled aria-disabled="true"' : ''}>${escapeHtml(f.button.label)}</button>
            </div>
        `).join('');
        return `
            <div class="hr-panel-head"><h2>SAFE HOUSE</h2><span class="hr-panel-sub">CONSTRUCTION BOARD</span></div>
            <div class="hr-scroll" data-scroll="safehouse"><div class="hr-facility-list">${cards}</div></div>
        `;
    }

    function radioHtml(state) {
        const model = buildRadioModel(state, selectedContact);
        selectedContact = model.selected;
        return `
            <div class="hr-radio">
                <section class="hr-panel hr-contacts" aria-label="Radio contacts">
                    <div class="hr-panel-head"><h2>RADIO CONTACTS</h2><span class="hr-panel-sub">${model.contacts.filter((c) => c.unlocked).length}/${model.contacts.length} CHANNELS OPEN</span></div>
                    <div class="hr-contact-list" data-scroll="contacts">
                        ${model.contacts.map((c) => contactHtml(c, state, c.id === model.selected)).join('')}
                    </div>
                </section>
                <section class="hr-panel hr-station" data-scroll="station" aria-label="Selected contact">
                    ${stationHtml(model)}
                </section>
                <section class="hr-panel hr-safehouse" aria-label="Safe house upgrades">
                    ${safehouseHtml(model)}
                </section>
            </div>
        `;
    }

    // ---------- GEAR ----------
    function gearHtml(state) {
        const g = buildGearModel(state);
        const weaponRows = g.weapons.map((w) => {
            const mods = w.mods.length
                ? w.mods.map((m) => `<span class="hr-tag">${escapeHtml(m.slotLabel)}: ${escapeHtml(m.name)}</span>`).join('')
                : '<span class="hr-mod-none">No attachments</span>';
            return `
                <div class="hr-gear-row${w.empty ? ' is-empty' : ''}">
                    <div class="hr-gear-slot">${escapeHtml(w.slotLabel)}</div>
                    <div class="hr-gear-main">
                        <span class="hr-gear-name">${escapeHtml(w.label)}${w.isCurrent && !w.empty ? ' <em>ACTIVE</em>' : ''}</span>
                        <span class="hr-gear-meta">${w.empty ? 'Nothing mounted' : escapeHtml(w.ammo)}</span>
                        <span class="hr-gear-mods">${mods}</span>
                    </div>
                </div>
            `;
        }).join('');

        const armorRows = g.armor.map((a) => `
            <div class="hr-gear-row${a.empty ? ' is-empty' : ''}">
                <div class="hr-gear-slot">${escapeHtml(a.label)}</div>
                <div class="hr-gear-main">
                    <span class="hr-gear-name">${escapeHtml(a.name)}</span>
                    <span class="hr-gear-meta">${escapeHtml(a.detail || 'Empty')}</span>
                </div>
            </div>
        `).join('');

        const limbRows = g.limbs.map((l) => {
            const pct = l.maxHp > 0 ? Math.max(0, Math.min(100, Math.round((l.hp / l.maxHp) * 100))) : 0;
            const cls = pct <= 0 ? 'is-dead' : pct < 35 ? 'is-crit' : pct < 65 ? 'is-hurt' : 'is-ok';
            return `
                <div class="hr-limb ${cls}">
                    <span class="hr-limb-name">${escapeHtml(l.label)}</span>
                    <span class="hr-limb-bar"><i style="width:${pct}%"></i></span>
                    <span class="hr-limb-val">${l.hp}/${l.maxHp}</span>
                </div>
            `;
        }).join('');

        return `
            <div class="hr-gear">
                <section class="hr-panel" aria-label="Weapon slots">
                    <div class="hr-panel-head"><h2>WEAPON SLOTS</h2><span class="hr-panel-sub">LOADOUT</span></div>
                    <div class="hr-scroll" data-scroll="gear-weapons"><div class="hr-list">${weaponRows}</div></div>
                </section>
                <section class="hr-panel" aria-label="Armor">
                    <div class="hr-panel-head"><h2>ARMOR</h2><span class="hr-panel-sub">PROTECTION</span></div>
                    <div class="hr-scroll" data-scroll="gear-armor"><div class="hr-list">${armorRows}</div></div>
                </section>
                <section class="hr-panel" aria-label="Condition">
                    <div class="hr-panel-head"><h2>CONDITION</h2><span class="hr-panel-sub">${escapeHtml(g.operator.className.toUpperCase())} · ${g.operator.skillPoints} SKILL PTS</span></div>
                    <div class="hr-scroll" data-scroll="gear-condition">
                        <div class="hr-vital-grid hr-vital-grid--4">
                            <div class="hr-vital"><b>${g.vitals.hp}/${g.vitals.maxHp}</b><span>HP</span></div>
                            <div class="hr-vital"><b>${g.vitals.blood}/${g.vitals.maxBlood}</b><span>BLOOD</span></div>
                            <div class="hr-vital ${g.vitals.infection > 0 ? 'is-danger' : ''}"><b>${g.vitals.infection}%</b><span>INFECTION</span></div>
                            <div class="hr-vital"><b>${g.operator.runsCompleted}</b><span>RUNS</span></div>
                        </div>
                        <div class="hr-limb-list">${limbRows}</div>
                        <div class="hr-station-block">
                            <h3>SAFE-HOUSE BONUSES</h3>
                            <ul class="hr-bonus-list">${g.bonuses.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>
                        </div>
                    </div>
                </section>
            </div>
        `;
    }

    // ---------- PACK ----------
    function packHtml(state) {
        const p = buildPackModel(state);
        const bp = p.backpack;
        const rows = bp.items.length
            ? bp.items.map((it) => `
                <div class="hr-row">
                    <div class="hr-row-main">
                        <span class="hr-row-name">${escapeHtml(it.label)}</span>
                        <span class="hr-row-desc">${escapeHtml(it.detail || 'Backpack')}</span>
                    </div>
                    <button type="button" class="ui-btn ui-btn--ghost hr-row-btn" data-action="pack-to-stash" data-id="${it.placementId}">→ STASH</button>
                </div>
            `).join('')
            : '<div class="hr-empty">Backpack is empty. Stock it from the stash.</div>';

        const pockets = p.pockets.length
            ? p.pockets.map((it) => `<div class="hr-mini-row"><span>${escapeHtml(it.label)}</span><em>${escapeHtml(it.detail || 'POCKET')}</em></div>`).join('')
            : '<div class="hr-empty">Pockets empty.</div>';

        const extraLists = [];
        if (p.rig.items.length) extraLists.push(['RIG', p.rig.items]);
        if (p.secure.items.length) extraLists.push(['SECURE CASE', p.secure.items]);
        if (p.medBag.items.length) extraLists.push(['MED BAG', p.medBag.items]);
        const extraHtml = extraLists.map(([title, items]) => `
            <div class="hr-station-block">
                <h3>${title}</h3>
                <div class="hr-list">${items.map((it) => `<div class="hr-mini-row"><span>${escapeHtml(it.label)}</span><em>${escapeHtml(it.detail || '')}</em></div>`).join('')}</div>
            </div>
        `).join('');

        return `
            <div class="hr-two-col">
                <section class="hr-panel" aria-label="Backpack">
                    <div class="hr-panel-head"><h2>BACKPACK</h2><span class="hr-panel-sub">${bp.used}/${bp.capacity || '—'} CELLS</span></div>
                    <div class="hr-scroll" data-scroll="pack"><div class="hr-list">${rows}</div></div>
                </section>
                <section class="hr-panel" aria-label="Carried">
                    <div class="hr-panel-head"><h2>CARRIED</h2><span class="hr-panel-sub">POCKETS &amp; CASES</span></div>
                    <div class="hr-scroll" data-scroll="pack-extra">
                        <div class="hr-station-block"><h3>POCKETS</h3><div class="hr-list">${pockets}</div></div>
                        ${extraHtml}
                    </div>
                </section>
            </div>
        `;
    }

    // ---------- STASH ----------
    function stashHtml(state) {
        const s = buildStashModel(state);
        const rows = s.items.length
            ? s.items.map((it) => `
                <div class="hr-row">
                    <div class="hr-row-main">
                        <span class="hr-row-name">${escapeHtml(it.label)}</span>
                        <span class="hr-row-desc">${escapeHtml(it.detail || 'Stash')}</span>
                    </div>
                    <span class="hr-row-cost">${it.sell ? escapeHtml(it.sell.label) : ''}</span>
                    <span class="hr-row-actions">
                        ${it.sell ? `<button type="button" class="ui-btn hr-row-btn" data-action="stash-sell" data-id="${it.placementId}">SELL</button>` : ''}
                        <button type="button" class="ui-btn ui-btn--ghost hr-row-btn" data-action="stash-to-pack" data-id="${it.placementId}">→ PACK</button>
                    </span>
                </div>
            `).join('')
            : '<div class="hr-empty">Stash is empty. Haul something back from a run.</div>';

        const modRows = s.looseMods.length
            ? s.looseMods.map((m) => `
                <div class="hr-row">
                    <div class="hr-row-main">
                        <span class="hr-row-name">${escapeHtml(m.name)}${m.count > 1 ? ` x${m.count}` : ''}</span>
                        <span class="hr-row-desc">${escapeHtml(m.desc || 'Loose mod — fit at the Gun Bench')}</span>
                    </div>
                    <span class="hr-row-cost">${escapeHtml(m.sellLabel)}</span>
                    <span class="hr-row-actions">
                        <button type="button" class="ui-btn hr-row-btn" data-action="stash-sell-mod" data-mod="${escapeHtml(m.modId)}">SELL</button>
                    </span>
                </div>
            `).join('')
            : '<div class="hr-empty">No loose mods. Buy or loot them, then fit them at the Gun Bench.</div>';

        return `
            <div class="hr-two-col">
                <section class="hr-panel" aria-label="Stash">
                    <div class="hr-panel-head"><h2>STASH</h2><span class="hr-panel-sub">${s.used}/${s.capacity || '—'} CELLS · ${s.items.length} STACKS</span></div>
                    <div class="hr-scroll" data-scroll="stash"><div class="hr-list">${rows}</div></div>
                </section>
                <section class="hr-panel" aria-label="Loose mods and trader">
                    <div class="hr-panel-head"><h2>LOOSE MODS</h2><span class="hr-panel-sub">GUN BENCH STOCK</span></div>
                    <div class="hr-scroll" data-scroll="stash-mods">
                        <div class="hr-list">${modRows}</div>
                        <div class="hr-station-actions hr-station-actions--stack">
                            <button type="button" class="ui-btn ui-btn--primary" data-action="open-trader" data-trader-tab="buy">OPEN TRADER LINE</button>
                            <button type="button" class="ui-btn" data-action="open-trader" data-trader-tab="sell">SELL TO CARAVAN</button>
                        </div>
                    </div>
                </section>
            </div>
        `;
    }

    // ---------- MAP ----------
    function mapHtml(state) {
        const m = buildSectorMapModel(state, selectedLevel);
        selectedLevel = m.selected;
        const byId = {};
        m.sectors.forEach((s) => { byId[s.id] = s; });
        const roadsSvg = m.roads.map((r) => {
            const a = byId[r.a];
            const b = byId[r.b];
            if (!a || !b) return '';
            return `<line class="hr-road${r.open ? ' is-open' : ''}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" />`;
        }).join('');

        const nodes = m.sectors.map((s) => {
            const cls = ['hr-sector', `is-${s.stateId}`, s.selected ? 'is-selected' : ''].filter(Boolean).join(' ');
            const mark = s.stateId === 'cleared' ? '<span class="hr-sector-mark">✓</span>'
                : s.stateId === 'locked' ? '<span class="hr-sector-mark">✕</span>'
                : s.stateId === 'target' ? '<span class="hr-sector-mark">→</span>' : '';
            return `
                <button type="button" class="${cls}" style="left:${s.x}%;top:${s.y}%"
                    data-action="select-sector" data-level="${s.id}"
                    ${s.unlocked ? '' : 'disabled aria-disabled="true"'}
                    aria-label="Sector 0${s.id} ${escapeHtml(s.name)} — ${escapeHtml(s.stateLabel)}"
                    aria-pressed="${s.selected ? 'true' : 'false'}">
                    <span class="hr-sector-num">${s.id}</span>
                    ${mark}
                    <span class="hr-sector-name">${escapeHtml(s.name)}</span>
                </button>
            `;
        }).join('');

        const d = m.detail;
        let detailHtml = '<div class="hr-empty">Pick a sector on the map.</div>';
        if (d) {
            const facts = [];
            if (d.hostiles != null) facts.push(`<div><dt>HOSTILES</dt><dd>${d.hostiles}</dd></div>`);
            if (d.cols && d.rows) facts.push(`<div><dt>LAYOUT</dt><dd>${d.cols}×${d.rows} rooms</dd></div>`);
            facts.push(`<div><dt>ZONE</dt><dd>${escapeHtml(d.theme)}</dd></div>`);
            facts.push(`<div><dt>STATUS</dt><dd>${escapeHtml(d.stateLabel)}</dd></div>`);
            const h = (state.stats && state.stats.hideout) || {};
            const prep = [];
            prep.push((h.restAreaLvl || 0) > 0 ? `Rest area heals ${h.restAreaLvl >= 2 ? '100%' : '50%'} on deploy` : 'Rest area offline — no heal on deploy');
            prep.push((h.generatorLvl || 0) > 0 ? 'Generator packs a flashlight' : 'Generator offline — bring your own light');
            prep.push('Magazines refill on deploy');
            detailHtml = `
                <div class="hr-sector-head">
                    <span class="hr-kicker">SECTOR 0${d.id} · ${escapeHtml(d.stateLabel)}</span>
                    <h2>${escapeHtml(d.name)}</h2>
                    <p class="hr-body-text">${escapeHtml(d.desc)}</p>
                </div>
                <dl class="hr-sector-facts">${facts.join('')}</dl>
                <ul class="hr-bonus-list">${prep.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>
                <button type="button" class="ui-btn ui-btn--primary hr-deploy" data-action="deploy" data-level="${d.id}"
                    ${d.canDeploy ? '' : 'disabled aria-disabled="true"'}>
                    DEPLOY TO SECTOR 0${d.id}
                </button>
            `;
        }

        return `
            <div class="hr-map-layout">
                <section class="hr-panel hr-map-panel" aria-label="Neighborhood sector map">
                    <div class="hr-panel-head"><h2>NEIGHBOURHOOD SECTORS</h2><span class="hr-panel-sub">${m.top}/${SECTOR_LEVELS.length} REACHED</span></div>
                    <div class="hr-map">
                        <svg class="hr-map-roads" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${roadsSvg}</svg>
                        ${nodes}
                    </div>
                    <div class="hr-walkthrough">
                        <div class="hr-walkthrough-copy">
                            <span class="hr-kicker">ARCHITECTURE WALKTHROUGH</span>
                            <span class="hr-walkthrough-sub">All 9 Allen Edwin houses · 1F↔2F stairs · no enemies · no loot</span>
                        </div>
                        <button type="button" class="ui-btn ui-btn--primary hr-walkthrough-btn" data-action="suburbs-walkthrough">SUBURBS CUL-DE-SAC (WALKTHROUGH)</button>
                    </div>
                </section>
                <section class="hr-panel hr-sector-detail" data-scroll="sector-detail" aria-label="Sector detail">
                    ${detailHtml}
                </section>
            </div>
        `;
    }

    function bodyHtml(state) {
        switch (activeTab) {
            // GEAR | PACK | STASH are rendered by the shared touch-first inventory
            // overlay (src/ui/inventoryOverlay.js) inside this host.
            case 'gear':
            case 'pack':
            case 'stash':
                return `<div class="hr-inventory-host" data-ref="inventoryHost" data-tab="${activeTab}"></div>`;
            case 'map': return mapHtml(state);
            case 'radio':
            default: return radioHtml(state);
        }
    }

    function mountInventoryOverlay() {
        const host = bodyEl.querySelector('[data-ref="inventoryHost"]');
        if (!host) return;
        invOverlay = createInventoryOverlay({
            embedded: true,
            mode: 'hideout',
            mountEl: host,
            initialTab: activeTab,
            getActiveTab: () => activeTab,
            getState: () => getState(),
            onSave: () => {
                if (typeof opts.onSave === 'function') opts.onSave();
                renderTopState(getState());
            },
            onSound: sound,
        });
    }

    function renderBody() {
        if (invOverlay) {
            invOverlay.destroy();
            invOverlay = null;
        }
        const state = getState();
        const scrolls = {};
        el.querySelectorAll('[data-scroll]').forEach((n) => { scrolls[n.dataset.scroll] = n.scrollTop; });
        bodyEl.innerHTML = bodyHtml(state);
        el.querySelectorAll('[data-scroll]').forEach((n) => {
            const v = scrolls[n.dataset.scroll];
            if (v != null) n.scrollTop = v;
        });
        _jobsSig = jobSignature(state.stats, Date.now());
        if (activeTab === 'gear' || activeTab === 'pack' || activeTab === 'stash') mountInventoryOverlay();
    }

    // ---------- TRADER SHEET ----------
    function traderSheetHtml(state) {
        const model = buildTraderModel(state, sheet && sheet.tab);
        const tabs = [['buy', 'BUY'], ['sell', 'SELL'], ['quests', 'QUESTS']].map(([id, label]) => `
            <button type="button" class="hr-sheet-tab${model.tab === id ? ' is-active' : ''}" role="tab"
                aria-selected="${model.tab === id ? 'true' : 'false'}"
                data-action="trader-tab" data-trader-tab="${id}">${label}</button>
        `).join('');

        let listHtml = '';
        if (model.tab === 'buy') {
            listHtml = model.buy.map((item) => `
                <div class="hr-row">
                    <div class="hr-row-main">
                        <span class="hr-row-name">${escapeHtml(item.name)}</span>
                        <span class="hr-row-desc">${escapeHtml(item.desc)}</span>
                    </div>
                    <span class="hr-row-cost${item.canAfford ? '' : ' is-short'}">${item.cost} ${escapeHtml(item.currencyLabel)}${item.discounted ? ' · HAGGLED' : ''}</span>
                    <button type="button" class="ui-btn ${item.canAfford ? 'ui-btn--primary' : ''} hr-row-btn"
                        data-action="trader-buy" data-item="${escapeHtml(item.id)}"
                        ${item.canAfford ? '' : 'disabled aria-disabled="true"'}>BUY</button>
                </div>
            `).join('');
        } else if (model.tab === 'sell') {
            listHtml = model.sell.length
                ? model.sell.map((item) => `
                    <div class="hr-row">
                        <div class="hr-row-main">
                            <span class="hr-row-name">${escapeHtml(item.name)}</span>
                            <span class="hr-row-desc">${escapeHtml(item.detail || '')}</span>
                        </div>
                        <span class="hr-row-cost hr-row-cost--sell">${escapeHtml(item.valueLabel)}</span>
                        <button type="button" class="ui-btn hr-row-btn" data-action="trader-sell" data-key="${escapeHtml(item.key)}">SELL</button>
                    </div>
                `).join('')
                : '<div class="hr-empty">Nothing the Caravan wants. Haul weapons, meds, or scrap gear out of a run.</div>';
        } else {
            listHtml = model.quests.length
                ? model.quests.map((q) => {
                    let btn = '';
                    if (q.state === 'open') {
                        btn = `<button type="button" class="ui-btn ui-btn--ghost hr-row-btn" data-action="quest-accept" data-quest="${escapeHtml(q.id)}">ACCEPT</button>`;
                    } else if (q.state === 'active') {
                        btn = `<button type="button" class="ui-btn ${q.canTurnIn ? 'ui-btn--primary' : ''} hr-row-btn" data-action="quest-turnin" data-quest="${escapeHtml(q.id)}"
                            ${q.canTurnIn ? '' : 'disabled aria-disabled="true"'}>TURN IN${q.turnInMax > 1 ? ` (${q.turnInMax})` : ''}</button>`;
                    }
                    return `
                        <div class="hr-row">
                            <div class="hr-row-main">
                                <span class="hr-row-name">${escapeHtml(q.name)}</span>
                                <span class="hr-row-desc">${escapeHtml(q.desc)}</span>
                                <span class="hr-row-desc">${escapeHtml(q.progressLabel)}</span>
                            </div>
                            ${btn}
                        </div>
                    `;
                }).join('')
                : '<div class="hr-empty">No jobs on the board.</div>';
        }

        return `
            <div class="hr-backdrop" data-action="close-sheet">
                <div class="hr-sheet" role="dialog" aria-modal="true" aria-label="Caravan Trader">
                    <header class="hr-sheet-head">
                        <div class="hr-sheet-title">
                            <span class="hr-kicker">CH 03 · LINE OPEN</span>
                            <h2>CARAVAN TRADER</h2>
                        </div>
                        <div class="hr-resources hr-resources--sheet">
                            <span class="hr-chip"><b>${model.currencies.scrap}</b> SCRAP</span>
                            <span class="hr-chip"><b>${model.currencies.credits}</b> CREDITS</span>
                            <span class="hr-chip"><b>${model.currencies.materials}</b> MATERIALS</span>
                        </div>
                        <button type="button" class="ui-btn ui-btn--ghost" data-action="close-sheet">CLOSE</button>
                    </header>
                    <div class="hr-sheet-tabs" role="tablist" aria-label="Trader sections">${tabs}</div>
                    <div class="hr-sheet-list" data-scroll="trader-list">${listHtml}</div>
                </div>
            </div>
        `;
    }

    // ---------- SETTINGS SHEET ----------
    function settingsSheetHtml() {
        const cur = _settings || Object.assign({}, DEFAULT_SETTINGS);
        const sliders = [['masterVolume', 'Master Volume'], ['sfxVolume', 'SFX Volume']].map(([key, label]) => {
            const pct = Math.round((Number(cur[key]) || 0) * 100);
            return `
                <label class="hr-field">
                    <span class="hr-field-head"><span>${escapeHtml(label)}</span><b data-ref="val-${key}">${pct}%</b></span>
                    <input class="hr-range" type="range" min="0" max="100" step="1" value="${pct}"
                        data-setting="${key}" style="--pct:${pct}%" aria-label="${escapeHtml(label)}">
                </label>
            `;
        }).join('');
        const toggles = [['screenShake', 'Screen Shake'], ['hitIndicators', 'Hit Indicators']].map(([key, label]) => {
            const on = !!cur[key];
            return `
                <div class="hr-toggle-row">
                    <span>${escapeHtml(label)}</span>
                    <button type="button" class="hr-toggle ui-btn ui-btn--ghost" role="switch"
                        aria-checked="${on ? 'true' : 'false'}" data-action="toggle-setting" data-setting="${key}">${on ? 'On' : 'Off'}</button>
                </div>
            `;
        }).join('');
        const controls = KEYBOARD_CONTROLS.map(([k, d]) => `<div><b>${escapeHtml(k)}</b><span>${escapeHtml(d)}</span></div>`).join('');
        return `
            <div class="hr-backdrop" data-action="close-sheet">
                <div class="hr-sheet hr-sheet--settings" role="dialog" aria-modal="true" aria-label="Settings">
                    <header class="hr-sheet-head">
                        <div class="hr-sheet-title">
                            <span class="hr-kicker">RADIO DESK</span>
                            <h2>SETTINGS</h2>
                        </div>
                        <button type="button" class="ui-btn ui-btn--ghost" data-action="close-sheet">CLOSE</button>
                    </header>
                    <div class="hr-sheet-list" data-scroll="settings-list">
                        <div class="hr-settings-grid">${sliders}${toggles}</div>
                        <div class="hr-station-block">
                            <h3>CONTROLS</h3>
                            <div class="hr-controls-list">${controls}</div>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }

    function renderSheet() {
        if (!sheet) {
            layerEl.innerHTML = '';
            return;
        }
        const state = getState();
        layerEl.innerHTML = sheet.type === 'trader' ? traderSheetHtml(state) : settingsSheetHtml();
    }

    function render() {
        const state = getState();
        renderTopState(state);
        renderTabs();
        renderBody();
        renderSheet();
        _jobsSig = jobSignature(state.stats, Date.now());
    }

    // ---------- state transitions ----------
    function setTab(tabId) {
        const next = RADIO_TABS.some((t) => t.id === tabId) ? tabId : 'radio';
        activeTab = next;
        sheet = null;
        render();
    }

    function selectContact(id) {
        selectedContact = id;
        if (activeTab !== 'radio') { activeTab = 'radio'; renderTabs(); }
        renderBody();
    }

    function openTrader(tab = 'buy') {
        sheet = { type: 'trader', tab: tab === 'sell' || tab === 'quests' ? tab : 'buy' };
        renderSheet();
        sound('open');
    }

    function openSettings() {
        const base = typeof opts.getSettings === 'function' ? opts.getSettings() : (opts.settings || {});
        _settings = Object.assign({}, DEFAULT_SETTINGS, base || {});
        sheet = { type: 'settings' };
        renderSheet();
        sound('open');
    }

    function closeSheet() {
        if (!sheet) return;
        sheet = null;
        renderSheet();
        sound('close');
    }

    function applySettings() {
        if (typeof opts.onSettingsChange === 'function' && _settings) {
            try { opts.onSettingsChange(_settings); } catch (e) { console.error('onSettingsChange failed', e); }
        }
    }

    function commit(res) {
        if (!res) return;
        if (res.ok) {
            if (typeof opts.onSave === 'function') {
                try { opts.onSave(); } catch (e) { console.error('Radio desk save failed', e); }
            }
            sound(res.kind || 'click');
        } else {
            sound('error');
        }
        if (res.message) toast(res.message, res.ok ? 'ok' : 'error');
        render();
    }

    // ---------- handlers ----------
    const onClick = (e) => {
        const t = e.target.closest('[data-action]');
        if (!t || !el.contains(t)) return;
        if (t.disabled) return;
        const action = t.dataset.action;
        const state = getState();

        switch (action) {
            case 'tab':
                sound('click');
                setTab(t.dataset.tab);
                return;
            case 'select-contact':
                sound('click');
                selectContact(t.dataset.contact);
                return;
            case 'open-trader':
                openTrader(t.dataset.traderTab || 'buy');
                return;
            case 'close-sheet':
                closeSheet();
                return;
            case 'trader-tab':
                if (sheet && sheet.type === 'trader') {
                    sheet.tab = t.dataset.traderTab === 'sell' || t.dataset.traderTab === 'quests' ? t.dataset.traderTab : 'buy';
                    sound('click');
                    renderSheet();
                }
                return;
            case 'trader-buy':
                commit(buyItem(state, t.dataset.item));
                return;
            case 'trader-sell':
                commit(sellItemByKey(state, t.dataset.key));
                return;
            case 'quest-accept':
                commit(acceptQuest(state, t.dataset.quest));
                return;
            case 'quest-turnin':
                commit(turnInQuest(state, t.dataset.quest, 999));
                return;
            case 'med-treat':
                commit(medTreat(state));
                return;
            case 'gun-craft':
                commit(gunBenchCraft(state, t.dataset.kind === 'shells' ? 'shells' : t.dataset.kind === 'claim' ? 'claim' : '9mm'));
                return;
            case 'gun-upgrade':
                commit(gunBenchUpgrade(state));
                return;
            case 'tinker-craft':
                commit(tinkerCraft(state));
                return;
            case 'mod-fit':
                commit(fitMod(state, t.dataset.mod, t.dataset.slot, t.dataset.slotname));
                return;
            case 'mod-remove':
                commit(removeMod(state, t.dataset.slot, t.dataset.slotname));
                return;
            case 'safehouse-rest':
                commit(upgradeRestArea(state));
                return;
            case 'safehouse-generator':
                commit(buildGenerator(state));
                return;
            case 'safehouse-workbench':
                commit(buildWorkbench(state));
                return;
            case 'safehouse-repair-build':
                commit(buildRepairStation(state));
                return;
            case 'safehouse-repair':
                commit(repairArmor(state));
                return;
            case 'pack-to-stash':
                commit(transferItem(state, 'pack-to-stash', Number(t.dataset.id)));
                return;
            case 'stash-to-pack':
                commit(transferItem(state, 'stash-to-pack', Number(t.dataset.id)));
                return;
            case 'stash-sell':
                commit(sellItemByKey(state, `grid:stash:${Number(t.dataset.id)}`));
                return;
            case 'stash-sell-mod':
                commit(sellItemByKey(state, `mod:${t.dataset.mod}`));
                return;
            case 'select-sector': {
                const lvl = Number(t.dataset.level);
                if (lvl && lvl >= 1 && lvl <= SECTOR_LEVELS.length) {
                    selectedLevel = lvl;
                    sound('click');
                    renderBody();
                }
                return;
            }
            case 'suburbs-walkthrough': {
                sound('success');
                if (typeof opts.onSuburbsWalkthrough === 'function') opts.onSuburbsWalkthrough();
                return;
            }
            case 'deploy': {
                const lvl = Number(t.dataset.level || selectedLevel);
                const res = prepareDeploy(state, lvl);
                if (!res.ok) {
                    sound('error');
                    toast(res.message, 'error');
                    return;
                }
                sound('success');
                if (typeof opts.onSave === 'function') {
                    try { opts.onSave(); } catch (e) { console.error('Radio desk save failed', e); }
                }
                if (typeof opts.onDeploy === 'function') opts.onDeploy(lvl);
                return;
            }
            case 'settings':
                openSettings();
                return;
            case 'toggle-setting': {
                const key = t.dataset.setting;
                if (!_settings) return;
                _settings[key] = !_settings[key];
                t.setAttribute('aria-checked', _settings[key] ? 'true' : 'false');
                t.textContent = _settings[key] ? 'On' : 'Off';
                sound('click');
                applySettings();
                return;
            }
            case 'menu':
                sound('close');
                if (typeof opts.onMainMenu === 'function') opts.onMainMenu();
                return;
            default:
                return;
        }
    };

    const onInput = (e) => {
        const input = e.target.closest('input[data-setting]');
        if (!input || !el.contains(input) || !_settings) return;
        const key = input.dataset.setting;
        const pct = Math.max(0, Math.min(100, Number(input.value) || 0));
        _settings[key] = pct / 100;
        input.style.setProperty('--pct', `${pct}%`);
        const val = input.closest('.hr-field')?.querySelector('[data-ref^="val-"]');
        if (val) val.textContent = `${pct}%`;
        applySettings();
    };

    const onKeyDown = (e) => {
        if (e.key === 'Escape' && sheet) {
            e.stopPropagation();
            closeSheet();
        }
    };

    el.addEventListener('click', onClick);
    el.addEventListener('input', onInput);
    window.addEventListener('keydown', onKeyDown);

    // ---------- tick (countdowns live from the scene update loop) ----------
    function tick() {
        if (!el.isConnected) return;
        const now = Date.now();
        if (now - _lastTick < 200) return;
        _lastTick = now;
        const state = getState();
        el.querySelectorAll('[data-countdown]').forEach((n) => {
            const finish = Number(n.dataset.countdown);
            const left = finish - now;
            const txt = left > 0 ? fmtCountdown(left) : 'READY';
            if (n.textContent !== txt) n.textContent = txt;
            if (left <= 0) n.classList.add('is-ready');
        });
        const sig = jobSignature(state.stats, now);
        if (sig !== _jobsSig) {
            _jobsSig = sig;
            if (activeTab === 'radio') renderBody();
        }
    }

    render();

    return {
        root: el,
        setTab,
        selectContact,
        openTrader,
        openSettings,
        closeSheet,
        refresh: render,
        tick,
        toast,
        getActiveTab: () => activeTab,
        destroy() {
            el.removeEventListener('click', onClick);
            el.removeEventListener('input', onInput);
            window.removeEventListener('keydown', onKeyDown);
            if (invOverlay) {
                invOverlay.destroy();
                invOverlay = null;
            }
            if (_toastTimer) clearTimeout(_toastTimer);
            _toastTimer = null;
            el.remove();
        },
    };
}
