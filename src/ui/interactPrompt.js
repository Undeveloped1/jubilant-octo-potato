import './interactPrompt.css';
import { shouldEnableTouchControls } from './touchControls.js';

/**
 * Contextual Interact Popup Pill — Suburban Dusk.
 *
 * Replaces the old stationary USE circle button: the pill is hidden whenever
 * nothing interactable is in range and pops in at bottom-center with the exact
 * contextual verb for the nearest target, e.g.:
 *
 *    OPEN · FRONT DOOR        ENTER · H5 GARAGE
 *    GO UPSTAIRS              GO DOWNSTAIRS
 *    SEARCH · CABINET         LOOT · BODY
 *    PICK UP · ITEM           USE · SWITCH
 *    EXIT · SUBURBS
 *
 * Tapping the pill fires the same unified `interact` action as pressing F.
 */

export const INTERACT_VERBS = Object.freeze({
    door: 'OPEN',
    doorEnter: 'ENTER',
    exit: 'EXIT',
    stairsUp: 'GO UPSTAIRS',
    stairsDown: 'GO DOWNSTAIRS',
    container: 'SEARCH',
    body: 'LOOT',
    pickup: 'PICK UP',
    switch: 'USE',
    extinguish: 'EXTINGUISH',
});

const KIND_ALIASES = Object.freeze({
    crate: 'container',
    lootable: 'container',
    loot: 'container',
    corpse: 'body',
    skull: 'body',
    item: 'pickup',
    mag: 'pickup',
    ground: 'pickup',
    doorEnter: 'door',
});

function cleanLabel(label) {
    if (label == null) return '';
    return String(label).trim().replace(/\s+/g, ' ').toUpperCase();
}

/**
 * Map an interact target descriptor to the prompt model.
 *
 * @param {null|string|{ kind?: string, action?: string, direction?: string, label?: string, verb?: string }} target
 * @returns {null | { verb: string, label: string, text: string }}
 */
export function resolveInteractPrompt(target) {
    if (!target) return null;

    const raw = typeof target === 'string' ? { kind: target } : target;
    if (!raw || typeof raw !== 'object') return null;

    let kind = String(raw.kind || raw.type || '').trim();
    if (!kind) return null;
    if (KIND_ALIASES[kind]) kind = KIND_ALIASES[kind];
    kind = kind.toLowerCase();

    let verb = '';
    const label = cleanLabel(raw.label);

    switch (kind) {
        case 'door': {
            const action = String(raw.action || raw.variant || '').toLowerCase();
            verb = action === 'enter' ? INTERACT_VERBS.doorEnter : INTERACT_VERBS.door;
            break;
        }
        case 'exit':
            verb = INTERACT_VERBS.exit;
            break;
        case 'stairs': {
            const dir = String(raw.direction || raw.dir || '').toLowerCase();
            verb = (dir === 'down' || dir === 'downstairs') ? INTERACT_VERBS.stairsDown : INTERACT_VERBS.stairsUp;
            break;
        }
        case 'stairsup':
        case 'up':
            verb = INTERACT_VERBS.stairsUp;
            break;
        case 'stairsdown':
        case 'down':
            verb = INTERACT_VERBS.stairsDown;
            break;
        case 'container':
            verb = INTERACT_VERBS.container;
            break;
        case 'body':
            verb = INTERACT_VERBS.body;
            break;
        case 'pickup':
            verb = INTERACT_VERBS.pickup;
            break;
        case 'switch':
            verb = INTERACT_VERBS.switch;
            break;
        case 'extinguish':
        case 'fire':
            verb = INTERACT_VERBS.extinguish;
            break;
        default:
            verb = null;
            break;
    }

    // Explicit verb override (already-mapped callers) wins over kind defaults.
    if (raw.verb != null && String(raw.verb).trim() !== '') {
        verb = String(raw.verb).trim().toUpperCase();
    }
    if (!verb) return null;

    const text = label ? `${verb} · ${label}` : verb;
    return { verb, label, text };
}

/**
 * Mount the Contextual Interact Popup Pill.
 *
 * @param {{
 *   onTrigger?: () => void,
 *   mountEl?: HTMLElement,
 *   document?: Document,
 *   touch?: boolean
 * }} [opts]
 */
export function createInteractPrompt(opts = {}) {
    const doc = opts.document || (typeof document !== 'undefined' ? document : null);
    if (!doc) return null;

    const mount = opts.mountEl || (doc.getElementById && doc.getElementById('ui-root')) || doc.body;
    if (!mount) return null;

    if (mount.querySelectorAll) {
        mount.querySelectorAll('.ip-root').forEach((n) => n.remove());
    }

    const root = doc.createElement('div');
    root.className = 'ip-root';
    root.dataset.ui = 'interact-prompt';
    root.setAttribute('aria-hidden', 'true');
    root.hidden = true;

    const pill = doc.createElement('button');
    pill.type = 'button';
    pill.className = 'ip-pill';

    const verbEl = doc.createElement('span');
    verbEl.className = 'ip-verb';

    const sepEl = doc.createElement('span');
    sepEl.className = 'ip-sep';
    sepEl.textContent = '·';
    sepEl.hidden = true;

    const labelEl = doc.createElement('span');
    labelEl.className = 'ip-label';

    const keycap = doc.createElement('span');
    keycap.className = 'ip-keycap';
    keycap.textContent = 'F';
    keycap.setAttribute('aria-hidden', 'true');

    pill.appendChild(verbEl);
    pill.appendChild(sepEl);
    pill.appendChild(labelEl);
    pill.appendChild(keycap);
    root.appendChild(pill);
    mount.appendChild(root);

    const isTouch = opts.touch != null ? !!opts.touch : shouldEnableTouchControls();
    if (isTouch) root.classList.add('ip-root--touch');

    let visible = false;
    let currentText = '';
    let currentTarget = null;
    let destroyed = false;

    const onClick = (e) => {
        if (!visible || destroyed) return;
        if (e && e.preventDefault) e.preventDefault();
        if (e && e.stopPropagation) e.stopPropagation();
        if (typeof opts.onTrigger === 'function') opts.onTrigger(currentTarget);
    };
    const swallow = (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
    };
    pill.addEventListener('click', onClick);
    pill.addEventListener('pointerdown', swallow);

    function hide() {
        currentTarget = null;
        if (!visible && root.hidden) return;
        visible = false;
        currentText = '';
        root.hidden = true;
        root.classList.remove('is-on');
        root.setAttribute('aria-hidden', 'true');
    }

    function setTarget(target) {
        if (destroyed) return false;
        const model = resolveInteractPrompt(target);
        if (!model) {
            hide();
            return false;
        }
        currentTarget = target;
        if (model.text !== currentText) {
            currentText = model.text;
            verbEl.textContent = model.verb;
            labelEl.textContent = model.label;
            sepEl.hidden = !model.label;
            pill.setAttribute('aria-label', model.text);
        }
        if (!visible) {
            visible = true;
            root.hidden = false;
            root.classList.add('is-on');
            root.setAttribute('aria-hidden', 'false');
        }
        return true;
    }

    return {
        root,
        pill,
        show(target) { return setTarget(target); },
        setTarget,
        hide,
        getText() { return currentText; },
        isVisible() { return visible; },
        destroy() {
            if (destroyed) return;
            destroyed = true;
            hide();
            pill.removeEventListener('click', onClick);
            pill.removeEventListener('pointerdown', swallow);
            root.remove();
        },
    };
}

export default createInteractPrompt;
