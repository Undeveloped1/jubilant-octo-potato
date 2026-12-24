import './lootDrawer.css';

/**
 * Search / Loot bottom-sheet drawer — Suburban Dusk (HTML/CSS in #ui-root).
 *
 * Layer 4 of docs/ARCHITECTURE_RENDER_AND_ENTITIES.md:
 *   - Zero `backdrop-filter: blur()`; matte opaque sheet.
 *   - 44px+ touch targets (48px on coarse pointers).
 *   - Opens when the Contextual Interact Popup fires SEARCH / BREAK IN /
 *     UNLOCK on a container, shows found items with cell-size badge (1×2) and
 *     category color, and TAKE / TAKE ALL / CLOSE buttons.
 *
 * Pure container loot-state helpers live here too (no DOM needed) so the
 * scene's sprite refresh and the drawer's UI stay in sync, and so the loot
 * state transitions are unit-testable.
 */

export const LOOT_CATEGORY_COLORS = Object.freeze({
    tool: '#9aa6b8',
    weapon: '#d94b4b',
    gear: '#7f9a6a',
    food: '#c9a24a',
    water: '#4f94c4',
    medical: '#d97a8a',
    electronics: '#69c0c9',
    toy: '#e2a447',
    valuable: '#d7c36a',
    key: '#e2a447',
    ammo: '#b8503a',
    lead: '#ffc266',
    misc: '#8b929a',
});

const DEFAULT_CATEGORY_COLOR = '#8b929a';

export function categoryColor(category) {
    const key = String(category || '').toLowerCase();
    return LOOT_CATEGORY_COLORS[key] || DEFAULT_CATEGORY_COLOR;
}

/** `1×2` style inventory cell badge for an item. */
export function itemSizeLabel(item) {
    const s = item && item.size;
    if (!Array.isArray(s) || s.length < 2) return '1×1';
    return `${s[0]}×${s[1]}`;
}

/**
 * Contextual verb for a container's current state:
 *   locked → its unlock verb (`UNLOCK · BEDROOM SAFE`)
 *   un-breached break-in container → `BREAK IN · CAR CABIN`
 *   everything else → `SEARCH · …`
 */
export function containerInteractVerb(container) {
    if (!container) return 'SEARCH';
    if (container.locked) return container.verb || 'SEARCH';
    if (container.verb === 'BREAK IN' && !container.brokenIn) return 'BREAK IN';
    if (container.verb === 'LOOT') return 'LOOT';
    return 'SEARCH';
}

/** Mark a container as opened → state `unsearched` → `searched` (or `empty`). */
export function markContainerOpened(container) {
    if (!container) return container;
    container.opened = true;
    if (container.state === 'unsearched') container.state = 'searched';
    if (!container.loot || !Array.isArray(container.loot.items) || container.loot.items.length === 0) {
        container.state = 'empty';
    }
    return container;
}

/** Take ONE unit of an item stack out of a container. Returns snapshot or null. */
export function takeItemFromContainer(container, itemId) {
    const items = container && container.loot && container.loot.items;
    if (!Array.isArray(items) || !items.length) return null;
    const idx = items.findIndex((it) => it && it.id === itemId);
    if (idx === -1) return null;
    const item = items[idx];
    const taken = { ...item, qty: 1 };
    item.qty = (item.qty || 1) - 1;
    if (item.qty <= 0) items.splice(idx, 1);
    container.loot.totalValue = items.reduce((s, it) => s + (it.value || 0) * (it.qty || 1), 0);
    if (!items.length) container.state = 'empty';
    else if (container.state === 'unsearched') container.state = 'searched';
    return taken;
}

/** Take every remaining item out of a container. Returns array of snapshots. */
export function takeAllFromContainer(container) {
    const items = container && container.loot && container.loot.items;
    if (!Array.isArray(items) || !items.length) return [];
    const taken = items.map((it) => ({ ...it }));
    items.length = 0;
    container.loot.totalValue = 0;
    container.state = 'empty';
    return taken;
}

/** View-model for the drawer (also used by tests / render). */
export function buildLootViewModel(container) {
    const items = (container && container.loot && Array.isArray(container.loot.items) && container.loot.items) || [];
    const verb = containerInteractVerb(container);
    const title = String((container && container.label) || 'Container').trim().toUpperCase();
    const room = container && container.roomLabel ? String(container.roomLabel).trim().toUpperCase() : '';
    const rows = items.map((it) => {
        const category = String((it && it.category) || 'misc');
        const qty = (it && it.qty) || 1;
        return {
            id: it.id,
            label: String((it && it.label) || it.id || 'Item'),
            category,
            color: categoryColor(category),
            size: Array.isArray(it && it.size) ? it.size.slice(0, 2) : [1, 1],
            sizeLabel: itemSizeLabel(it),
            qty,
            qtyLabel: qty > 1 ? `×${qty}` : '',
            value: (it && it.value) || 0,
        };
    });
    const totalValue = rows.reduce((s, r) => s + r.value * r.qty, 0);
    return {
        id: container && container.id,
        title,
        kicker: room ? `${verb} · ${room}` : verb,
        verb,
        items: rows,
        count: rows.length,
        totalValue,
        metaLabel: rows.length
            ? `${rows.length} ITEM${rows.length === 1 ? '' : 'S'}`
            : 'EMPTY',
        empty: rows.length === 0,
    };
}

/**
 * Mount the Search / Loot bottom-sheet drawer in #ui-root.
 *
 * @param {{
 *   onOpen?: (container) => void,
 *   onClose?: (container) => void,
 *   onTake?: (container, detail: { item, qtyTaken, state }) => void,
 *   onTakeAll?: (container, detail: { items, state }) => void,
 *   mountEl?: HTMLElement,
 *   document?: Document
 * }} [opts]
 */
export function createLootDrawer(opts = {}) {
    const doc = opts.document || (typeof document !== 'undefined' ? document : null);
    if (!doc) return null;
    const mount = opts.mountEl || (doc.getElementById && doc.getElementById('ui-root')) || doc.body;
    if (!mount) return null;

    if (mount.querySelectorAll) {
        mount.querySelectorAll('.ld-root').forEach((n) => n.remove());
    }

    const el = (tag, cls, text) => {
        const node = doc.createElement(tag);
        if (cls) node.className = cls;
        if (text != null) node.textContent = text;
        return node;
    };

    const root = el('div', 'ld-root');
    root.dataset.ui = 'loot-drawer';
    root.hidden = true;
    root.setAttribute('aria-hidden', 'true');

    const scrim = el('div', 'ld-scrim');
    const sheet = el('section', 'ld-sheet');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', 'Container contents');

    const head = el('header', 'ld-head');
    const kicker = el('span', 'ld-kicker');
    const title = el('h2', 'ld-title');
    const meta = el('span', 'ld-meta');
    head.appendChild(kicker);
    head.appendChild(title);
    head.appendChild(meta);

    const list = el('div', 'ld-list');
    list.setAttribute('role', 'list');

    const actions = el('footer', 'ld-actions');
    const takeAllBtn = el('button', 'ld-btn ld-btn--primary ld-takeall', 'TAKE ALL');
    takeAllBtn.type = 'button';
    const closeBtn = el('button', 'ld-btn ld-btn--ghost ld-close', 'CLOSE');
    closeBtn.type = 'button';
    actions.appendChild(takeAllBtn);
    actions.appendChild(closeBtn);

    sheet.appendChild(head);
    sheet.appendChild(list);
    sheet.appendChild(actions);
    root.appendChild(scrim);
    root.appendChild(sheet);
    mount.appendChild(root);

    let visible = false;
    let current = null;
    let destroyed = false;

    function clearList() {
        if (!list.children) return;
        while (list.children.length) {
            const last = list.children[list.children.length - 1];
            if (typeof list.removeChild === 'function') list.removeChild(last);
            else break;
        }
    }

    function render() {
        if (!current) return;
        const vm = buildLootViewModel(current);
        if (kicker.textContent !== vm.kicker) kicker.textContent = vm.kicker;
        if (title.textContent !== vm.title) title.textContent = vm.title;
        if (meta.textContent !== vm.metaLabel) meta.textContent = vm.metaLabel;
        takeAllBtn.disabled = vm.items.length === 0;
        if (vm.items.length === 0) takeAllBtn.setAttribute('aria-disabled', 'true');
        else takeAllBtn.removeAttribute('aria-disabled');

        clearList();
        if (!vm.items.length) {
            const empty = el('div', 'ld-empty', 'EMPTY — NOTHING LEFT');
            list.appendChild(empty);
            return;
        }
        for (const it of vm.items) {
            const row = el('div', 'ld-item');
            row.setAttribute('role', 'listitem');
            row.dataset.itemId = it.id;

            const cat = el('span', 'ld-cat');
            if (cat.style) cat.style.backgroundColor = it.color;

            const info = el('div', 'ld-info');
            const name = el('span', 'ld-name', it.label);
            const sub = el('span', 'ld-sub', `${it.category.toUpperCase()}${it.value ? ` · VALUE ${it.value}` : ''}`);
            info.appendChild(name);
            info.appendChild(sub);

            const size = el('span', 'ld-size', it.sizeLabel);
            const qty = el('span', 'ld-qty', it.qtyLabel || '');
            if (!it.qtyLabel) qty.hidden = true;

            const takeBtn = el('button', 'ld-btn ld-take', 'TAKE');
            takeBtn.type = 'button';
            takeBtn.setAttribute('aria-label', `Take ${it.label}`);

            row.appendChild(cat);
            row.appendChild(info);
            row.appendChild(size);
            row.appendChild(qty);
            row.appendChild(takeBtn);
            list.appendChild(row);

            const itemId = it.id;
            takeBtn.addEventListener('click', (e) => {
                if (e && e.preventDefault) e.preventDefault();
                if (e && e.stopPropagation) e.stopPropagation();
                handleTake(itemId);
            });
        }
    }

    function handleTake(itemId) {
        if (!current || destroyed) return null;
        const taken = takeItemFromContainer(current, itemId);
        if (!taken) return null;
        render();
        if (typeof opts.onTake === 'function') {
            opts.onTake(current, { item: taken, qtyTaken: 1, state: current.state });
        }
        return taken;
    }

    function handleTakeAll() {
        if (!current || destroyed) return [];
        const taken = takeAllFromContainer(current);
        if (!taken.length) return [];
        render();
        if (typeof opts.onTakeAll === 'function') {
            opts.onTakeAll(current, { items: taken, state: current.state });
        }
        return taken;
    }

    function open(container) {
        if (destroyed || !container) return false;
        if (visible && current && current !== container) {
            const prev = current;
            current = null;
            visible = false;
            if (typeof opts.onClose === 'function') opts.onClose(prev);
        }
        current = container;
        markContainerOpened(container);
        visible = true;
        root.hidden = false;
        root.classList.add('is-on');
        root.setAttribute('aria-hidden', 'false');
        render();
        if (typeof opts.onOpen === 'function') opts.onOpen(container);
        return true;
    }

    function close() {
        if (destroyed || !visible) return false;
        visible = false;
        root.hidden = true;
        root.classList.remove('is-on');
        root.setAttribute('aria-hidden', 'true');
        const prev = current;
        current = null;
        if (prev && typeof opts.onClose === 'function') opts.onClose(prev);
        return true;
    }

    function onScrimClick(e) {
        if (e && e.preventDefault) e.preventDefault();
        close();
    }
    function onTakeAllClick(e) {
        if (e && e.preventDefault) e.preventDefault();
        if (e && e.stopPropagation) e.stopPropagation();
        handleTakeAll();
    }
    function onCloseClick(e) {
        if (e && e.preventDefault) e.preventDefault();
        if (e && e.stopPropagation) e.stopPropagation();
        close();
    }
    scrim.addEventListener('click', onScrimClick);
    takeAllBtn.addEventListener('click', onTakeAllClick);
    closeBtn.addEventListener('click', onCloseClick);

    return {
        root,
        sheet,
        list,
        kickerEl: kicker,
        titleEl: title,
        metaEl: meta,
        takeAllBtn,
        closeBtn,
        open,
        close,
        render,
        handleTake,
        handleTakeAll,
        isOpen() { return visible; },
        getContainer() { return current; },
        destroy() {
            if (destroyed) return;
            destroyed = true;
            visible = false;
            current = null;
            scrim.removeEventListener('click', onScrimClick);
            takeAllBtn.removeEventListener('click', onTakeAllClick);
            closeBtn.removeEventListener('click', onCloseClick);
            root.remove();
        },
    };
}

export default createLootDrawer;
