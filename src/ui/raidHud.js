import './raidHud.css';

/**
 * Suburban Dusk — Raid HUD (HTML/CSS overlay).
 *
 * GameScene.drawUI() builds a plain snapshot object every frame and hands it
 * to `update()`. All DOM writes are cached so unchanged values cost nothing.
 * The HUD never reads game state directly and never draws into the Phaser
 * canvas — pause / death recap / level-complete overlays stay on Phaser and
 * simply hide this layer while they own the screen.
 */

export const WEAPON_LABELS = {
    pistol: '9MM PISTOL',
    smg: 'SMG',
    rifle: 'ASSAULT RIFLE',
    shotgun: 'SHOTGUN',
    crossbow: 'CROSSBOW'
};

export const CONSUMABLE_INFO = {
    adrenaline: { code: 'AD', name: 'ADRENALINE' },
    armor_patch: { code: 'AP', name: 'ARMOR PATCH' },
    antidote: { code: 'AN', name: 'ANTIDOTE' }
};

/** Limb ids rendered in the SVG silhouette, in layout order. */
export const LIMB_PARTS = ['head', 'chest', 'abdomen', 'crotch', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];

const MAG_WEAPONS = new Set(['pistol', 'smg', 'rifle']);

export function weaponLabel(weapon) {
    if (!weapon) return 'UNARMED';
    return WEAPON_LABELS[weapon] || String(weapon).toUpperCase();
}

export function consumableInfo(id) {
    if (!id) return { code: '—', name: 'EMPTY', filled: false };
    const known = CONSUMABLE_INFO[id];
    if (known) return { code: known.code, name: known.name, filled: true };
    const s = String(id).toUpperCase();
    return { code: s.slice(0, 2), name: s, filled: true };
}

/**
 * Pure: format the ammo readout for the bottom-right panel.
 * Mag-fed weapons show `rounds` / `maxRounds`; tube/bolt weapons show
 * `inMag/magSize` with a reserve label.
 */
export function formatAmmo({ weapon, equippedMag, magazineRounds, magSize, reserve } = {}) {
    if (MAG_WEAPONS.has(weapon)) {
        if (!equippedMag) return { main: '—', sub: 'NO MAG', empty: true };
        const rounds = Math.max(0, Number(equippedMag.rounds) || 0);
        const max = Math.max(0, Number(equippedMag.maxRounds) || 0);
        return { main: String(rounds), sub: `/ ${max}`, empty: rounds === 0 };
    }
    const rounds = Math.max(0, Number(magazineRounds) || 0);
    const max = Math.max(0, Number(magSize) || 0);
    const rsv = Math.max(0, Number(reserve) || 0);
    return {
        main: `${rounds}/${max}`,
        sub: rsv > 0 ? `${rsv} reserve` : 'no reserve',
        empty: rounds === 0
    };
}

/** Pure: CSS class string for one limb part in the SVG silhouette. */
export function limbStateClass(limb, isFlash = false) {
    const classes = ['rh-limb'];
    if (isFlash) {
        classes.push('fx-flash');
        return classes.join(' ');
    }
    const maxHp = (limb && limb.maxHp) || 1;
    const hp = (limb && limb.hp) || 0;
    const pct = Math.max(0, Math.min(1, hp / maxHp));
    if (pct <= 0) classes.push('hp-dead');
    else if (pct >= 0.5) classes.push('hp-ok');
    else if (pct >= 0.35) classes.push('hp-hurt');
    else classes.push('hp-crit');

    const effects = (limb && Array.isArray(limb.effects)) ? limb.effects : [];
    if (effects.includes('major_bleed')) classes.push('fx-bleed-major');
    else if (effects.includes('minor_bleed')) classes.push('fx-bleed-minor');
    if (effects.includes('break')) classes.push('fx-break');
    return classes.join(' ');
}

/** Pure: model for the CSS sector minimap. */
export function buildMinimapModel({ hasMap, inRiskRoom, roomGrid } = {}) {
    if (!hasMap || inRiskRoom || !roomGrid || !Array.isArray(roomGrid.rooms)) {
        return { visible: false, cols: 0, rows: 0, cells: [] };
    }
    const { cols, rows, rooms, currentRoom } = roomGrid;
    const cells = rooms.map((room, idx) => {
        let state = 'unvisited';
        if (room.visited && !room.cleared) state = 'visited';
        if (room.cleared) state = 'cleared';
        if (room.isExit) state = 'exit';
        if (idx === currentRoom) state = 'current';
        return {
            col: room.col,
            row: room.row,
            state,
            isExit: !!room.isExit,
            risk: !!(room.hasRiskRoom && !room.riskRoomCleared)
        };
    });
    return { visible: true, cols, rows, cells };
}

const SVG_PARTS = [
    { id: 'head', tag: 'circle', attrs: 'cx="30" cy="11" r="7"' },
    { id: 'chest', tag: 'rect', attrs: 'x="21" y="21" width="18" height="22" rx="3"' },
    { id: 'abdomen', tag: 'rect', attrs: 'x="23" y="45" width="14" height="10" rx="2"' },
    { id: 'crotch', tag: 'rect', attrs: 'x="25" y="56" width="10" height="6" rx="2"' },
    { id: 'leftArm', tag: 'rect', attrs: 'x="11" y="22" width="7" height="24" rx="3"' },
    { id: 'rightArm', tag: 'rect', attrs: 'x="42" y="22" width="7" height="24" rx="3"' },
    { id: 'leftLeg', tag: 'rect', attrs: 'x="20" y="63" width="8" height="25" rx="3"' },
    { id: 'rightLeg', tag: 'rect', attrs: 'x="32" y="63" width="8" height="25" rx="3"' }
];

const BAR_DEFS = [
    { key: 'hp', label: 'Vitality' },
    { key: 'blood', label: 'Blood' },
    { key: 'stamina', label: 'Stamina' },
    { key: 'infection', label: 'Infection' }
];

function pctOf(value, max) {
    const m = Number(max) || 0;
    if (m <= 0) return 0;
    return Math.max(0, Math.min(1, (Number(value) || 0) / m));
}

export function createRaidHud(opts = {}) {
    if (typeof document === 'undefined') return null;
    const mount = opts.mountEl || document.getElementById('ui-root');
    if (!mount) return null;

    mount.querySelectorAll('.rh-root').forEach((n) => n.remove());

    const el = document.createElement('div');
    el.className = 'rh-root';
    el.dataset.ui = 'raid-hud';
    el.innerHTML = `
        <div class="rh-card rh-top" data-ref="top">
            <span class="rh-sector" data-ref="sector">LV1 · STREET</span>
            <span class="rh-sep"></span>
            <span class="rh-objective" data-ref="objective">EXIT OPEN</span>
            <span class="rh-sep"></span>
            <span class="rh-clock" data-ref="clock">8:00</span>
            <div class="rh-beacon"><i data-ref="beaconFill"></i></div>
        </div>

        <div class="rh-card rh-minimap" data-ref="minimap" data-locked="true">
            <div class="rh-mini-hdr"><span>Sector Grid</span><b data-ref="miniSize">—</b></div>
            <div class="rh-mini-grid" data-ref="minigrid"></div>
            <div class="rh-mini-locked">No map · find a map</div>
        </div>

        <div class="rh-card rh-vitals" data-ref="vitals">
            <svg class="rh-limbs" viewBox="0 0 60 92" aria-label="Limb status" role="img">
                ${SVG_PARTS.map((p) => `<${p.tag} class="rh-limb hp-ok" data-limb="${p.id}" ${p.attrs}></${p.tag}>`).join('')}
            </svg>
            <div class="rh-bars">
                ${BAR_DEFS.map((b) => `
                    <div class="rh-bar-row" data-bar="${b.key}">
                        <div class="rh-bar-meta"><span>${b.label}</span><strong data-ref="${b.key}Val">—</strong></div>
                        <div class="rh-bar-track"><div class="rh-bar-fill rh-fill-${b.key}" data-ref="${b.key}Fill"></div></div>
                    </div>
                `).join('')}
            </div>
        </div>

        <div class="rh-card rh-quick" data-ref="quick" role="group" aria-label="Quickslots">
            ${[0, 1, 2].map((i) => `
                <button type="button" class="rh-qslot" data-slot="${i}" data-filled="false" aria-label="Quickslot ${i + 1}">
                    <span class="rh-qkey">${i + 1}</span>
                    <span class="rh-qcode" data-ref="qcode${i}">—</span>
                    <span class="rh-qname" data-ref="qname${i}">EMPTY</span>
                </button>
            `).join('')}
        </div>

        <div class="rh-card rh-weapon" data-ref="weapon" data-reloading="false">
            <div class="rh-wep-top">
                <span class="rh-wep-name" data-ref="wepName">RIFLE</span>
                <span class="rh-ammo" data-ref="ammo"><b data-ref="ammoMain">—</b><small data-ref="ammoSub"></small></span>
            </div>
            <div class="rh-wep-sub">
                <span data-ref="wepSub"></span>
                <span class="rh-reloading">Reloading…</span>
            </div>
            <div class="rh-tags">
                <span class="rh-tag" data-ref="tagHeadset" data-active="false">Ears</span>
                <span class="rh-tag" data-ref="tagFlash" data-active="false">Light</span>
                <span class="rh-tag" data-ref="tagNvg" data-active="false">NVG</span>
                <span class="rh-tag rh-tag-gren" data-ref="tagGren" data-active="false" data-zero="true">Gren 0</span>
            </div>
        </div>

        <div class="rh-card rh-log" data-ref="log" hidden></div>
    `;
    mount.appendChild(el);

    const $ = (ref) => el.querySelector(`[data-ref="${ref}"]`);
    const refs = {
        top: $('top'),
        sector: $('sector'),
        objective: $('objective'),
        clock: $('clock'),
        beaconFill: $('beaconFill'),
        minimap: $('minimap'),
        miniSize: $('miniSize'),
        minigrid: $('minigrid'),
        hpVal: $('hpVal'), bloodVal: $('bloodVal'), staminaVal: $('staminaVal'), infectionVal: $('infectionVal'),
        hpFill: $('hpFill'), bloodFill: $('bloodFill'), staminaFill: $('staminaFill'), infectionFill: $('infectionFill'),
        wepName: $('wepName'), ammo: $('ammo'), ammoMain: $('ammoMain'), ammoSub: $('ammoSub'),
        wepSub: $('wepSub'), weapon: $('weapon'),
        tagHeadset: $('tagHeadset'), tagFlash: $('tagFlash'), tagNvg: $('tagNvg'), tagGren: $('tagGren'),
        log: $('log')
    };
    const limbEls = {};
    LIMB_PARTS.forEach((id) => { limbEls[id] = el.querySelector(`[data-limb="${id}"]`); });
    const barRows = {};
    BAR_DEFS.forEach((b) => { barRows[b.key] = el.querySelector(`[data-bar="${b.key}"]`); });
    const slotEls = [0, 1, 2].map((i) => ({
        el: el.querySelector(`[data-slot="${i}"]`),
        code: $(`qcode${i}`),
        name: $(`qname${i}`)
    }));

    const cache = Object.create(null);
    let minimapSig = '';
    let lastSlots = ['\u0000', '\u0000', '\u0000'];
    let lastLog = null;

    function setText(node, key, value) {
        const next = value == null ? '' : String(value);
        if (cache[key] === next) return;
        cache[key] = next;
        if (node) node.textContent = next;
    }

    function setAttr(node, key, name, value) {
        const next = String(value);
        const ck = `${key}:${name}`;
        if (cache[ck] === next) return;
        cache[ck] = next;
        if (node) node.setAttribute(name, next);
    }

    function setPct(node, key, pct) {
        const q = Math.round(Math.max(0, Math.min(1, pct)) * 1000) / 1000;
        if (cache[key] === q) return;
        cache[key] = q;
        if (node) node.style.setProperty('--pct', String(q));
    }

    // Quickslot taps are the only interactive HUD surface.
    const onQuickClick = (e) => {
        const btn = e.target.closest('[data-slot]');
        if (!btn || !el.contains(btn)) return;
        e.preventDefault();
        const slot = Number(btn.dataset.slot);
        if (typeof opts.onConsumable === 'function') opts.onConsumable(slot);
    };
    el.addEventListener('click', onQuickClick);

    function renderMinimap(minimap) {
        const model = buildMinimapModel(minimap || {});
        if (!model.visible) {
            setAttr(refs.minimap, 'minimap', 'data-locked', 'true');
            setText(refs.miniSize, 'miniSize', '—');
            if (minimapSig !== 'locked') {
                minimapSig = 'locked';
                refs.minigrid.innerHTML = '';
            }
            return;
        }
        setAttr(refs.minimap, 'minimap', 'data-locked', 'false');
        setText(refs.miniSize, 'miniSize', `${model.cols}×${model.rows}`);
        const sig = `${model.cols}x${model.rows}|` + model.cells
            .map((c) => `${c.col},${c.row}:${c.state}${c.isExit ? 'x' : ''}${c.risk ? '!' : ''}`)
            .join(';');
        if (sig === minimapSig) return;
        minimapSig = sig;

        let html = '';
        for (const c of model.cells) {
            let label = '?';
            if (c.state === 'current') label = 'YOU';
            else if (c.isExit) label = 'EXIT';
            else if (c.state === 'cleared') label = 'CLR';
            else if (c.state === 'visited') label = '·';
            const cls = [
                'rh-mini-cell',
                `state-${c.state === 'exit' ? 'exit' : c.state}`,
                c.isExit ? 'is-exit' : '',
                c.risk ? 'has-risk' : ''
            ].filter(Boolean).join(' ');
            html += `<div class="${cls}" style="grid-column:${c.col + 1};grid-row:${c.row + 1}">${label}${c.risk ? '<i class="rh-risk-dot"></i>' : ''}</div>`;
        }
        refs.minigrid.innerHTML = html;
    }

    function update(s) {
        if (!s) return;
        const hpPct = pctOf(s.hp, s.maxHp);
        const bloodPct = pctOf(s.blood, s.maxBlood);
        const stamPct = pctOf(s.stamina, s.maxStamina);
        const infPct = pctOf(s.infection, 100);
        const infection = Number(s.infection) || 0;

        // --- Top strip ---
        const sector = `LV${s.level || 1}${s.levelName ? ` · ${String(s.levelName).toUpperCase()}` : ''}`;
        setText(refs.sector, 'sector', sector);
        const obj = s.objective || {};
        setText(refs.objective, 'objective', obj.label || 'EXIT OPEN');
        setAttr(refs.objective, 'objective', 'data-kind', obj.kind || 'ready');
        setText(refs.clock, 'clock', s.clock || '8:00');
        setAttr(refs.clock, 'clock', 'data-warn', s.clockWarn ? 'true' : 'false');
        const hasBeacon = obj.kind === 'beacon' && obj.progress != null;
        setAttr(refs.top, 'top', 'data-beacon', hasBeacon ? 'true' : 'false');
        if (hasBeacon) {
            const p = Math.round(Math.max(0, Math.min(1, Number(obj.progress) || 0)) * 100);
            if (cache.beaconPct !== p) {
                cache.beaconPct = p;
                refs.beaconFill.style.width = `${p}%`;
            }
        }

        // --- Minimap ---
        renderMinimap(s.minimap);

        // --- Vitality / Blood / Stamina / Infection ---
        setText(refs.hpVal, 'hpVal', `${Math.round(Number(s.hp) || 0)}/${Math.round(Number(s.maxHp) || 0)}`);
        setPct(refs.hpFill, 'hpFill', hpPct);
        setAttr(barRows.hp, 'row:hp', 'data-warn', hpPct > 0 && hpPct < 0.3 ? 'true' : 'false');
        setAttr(barRows.hp, 'row:hp', 'data-dim', 'false');

        const bleeding = Number(s.bleedingCount) || 0;
        const bloodText = `${Math.round(bloodPct * 100)}%${bleeding > 0 ? ' · BLEED' : ''}`;
        setText(refs.bloodVal, 'bloodVal', bloodText);
        setPct(refs.bloodFill, 'bloodFill', bloodPct);
        setAttr(barRows.blood, 'row:blood', 'data-warn', (bloodPct < 0.35 || bleeding > 0) ? 'true' : 'false');
        setAttr(barRows.blood, 'row:blood', 'data-dim', 'false');

        setText(refs.staminaVal, 'staminaVal', `${Math.round(stamPct * 100)}%`);
        setPct(refs.staminaFill, 'staminaFill', stamPct);
        setAttr(barRows.stamina, 'row:stamina', 'data-warn', stamPct > 0 && stamPct < 0.2 ? 'true' : 'false');
        setAttr(barRows.stamina, 'row:stamina', 'data-dim', 'false');

        setText(refs.infectionVal, 'infectionVal', `${Math.round(infection)}%`);
        setPct(refs.infectionFill, 'infectionFill', infPct);
        setAttr(barRows.infection, 'row:infection', 'data-dim', infection <= 0 ? 'true' : 'false');
        setAttr(barRows.infection, 'row:infection', 'data-warn', infection > 70 ? 'true' : 'false');

        // --- Limb silhouette ---
        const limbHp = s.limbHp || {};
        for (const id of LIMB_PARTS) {
            const node = limbEls[id];
            if (!node) continue;
            const cls = limbStateClass(limbHp[id], s.limbFlash === id);
            if (cache[`limb:${id}`] !== cls) {
                cache[`limb:${id}`] = cls;
                node.setAttribute('class', cls);
            }
        }

        // --- Quickslots ---
        const consumables = Array.isArray(s.consumables) ? s.consumables : [null, null, null];
        for (let i = 0; i < 3; i++) {
            const id = consumables[i] || null;
            const sig = String(id);
            if (lastSlots[i] === sig) continue;
            lastSlots[i] = sig;
            const info = consumableInfo(id);
            const slot = slotEls[i];
            slot.el.dataset.filled = info.filled ? 'true' : 'false';
            slot.code.textContent = info.code;
            slot.name.textContent = info.name;
            slot.el.setAttribute('aria-label', `Quickslot ${i + 1}: ${info.name}`);
        }

        // --- Weapon panel ---
        setText(refs.wepName, 'wepName', weaponLabel(s.weapon));
        const ammo = s.ammo || {};
        setText(refs.ammoMain, 'ammoMain', ammo.main != null ? ammo.main : '—');
        setText(refs.ammoSub, 'ammoSub', ammo.sub || '');
        setAttr(refs.ammo, 'ammo', 'data-empty', ammo.empty ? 'true' : 'false');
        setText(refs.wepSub, 'wepSub', s.weaponSlotLabel || '');
        setAttr(refs.weapon, 'weapon', 'data-reloading', s.reloading ? 'true' : 'false');

        setText(refs.tagHeadset, 'tagHeadset', s.hasHeadset ? 'EARS: TACTICAL' : 'EARS: BARE');
        setAttr(refs.tagHeadset, 'tagHeadset', 'data-active', s.hasHeadset ? 'true' : 'false');
        const flashText = !s.hasFlashlight ? 'LIGHT: NONE' : (s.flashlightOn ? 'LIGHT: ON' : 'LIGHT: OFF');
        setText(refs.tagFlash, 'tagFlash', flashText);
        setAttr(refs.tagFlash, 'tagFlash', 'data-active', (s.hasFlashlight && s.flashlightOn) ? 'true' : 'false');
        setText(refs.tagNvg, 'tagNvg', s.hasNvg ? 'NVG: ON' : 'NVG: —');
        setAttr(refs.tagNvg, 'tagNvg', 'data-active', s.hasNvg ? 'true' : 'false');
        const grenades = Number(s.grenades) || 0;
        setText(refs.tagGren, 'tagGren', `GREN ${grenades}`);
        setAttr(refs.tagGren, 'tagGren', 'data-active', grenades > 0 ? 'true' : 'false');
        setAttr(refs.tagGren, 'tagGren', 'data-zero', grenades <= 0 ? 'true' : 'false');

        // --- Optional combat log ---
        if (!s.log) {
            if (lastLog !== null) {
                lastLog = null;
                refs.log.hidden = true;
            }
        } else {
            const text = 'COMBAT LOG (`)\n' + (s.log.length ? s.log.join('\n') : '(no hits yet)');
            if (lastLog !== text) {
                lastLog = text;
                refs.log.textContent = text;
                refs.log.hidden = false;
            }
        }
    }

    function setVisible(visible) {
        el.hidden = !visible;
    }

    return {
        root: el,
        update,
        setVisible,
        destroy() {
            el.removeEventListener('click', onQuickClick);
            el.remove();
        }
    };
}
