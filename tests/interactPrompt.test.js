import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    createInteractPrompt,
    resolveInteractPrompt,
    INTERACT_VERBS,
} from '../src/ui/interactPrompt.js';

const root = resolve(__dirname, '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

const scene = read('src/levels/suburbsScene.js');
const game = read('src/game.js');
const touchJs = read('src/ui/touchControls.js');
const touchCss = read('src/ui/touchControls.css');
const promptCss = read('src/ui/interactPrompt.css');

/* ------------------------------------------------------------------------- *
 * Minimal DOM stub — tests run in node env, so the pill is exercised against
 * just enough element surface to verify show/hide/tap behavior.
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
            this.textContent = '';
            this.dataset = {};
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

describe('Interact prompt verb mapping', () => {
    it('maps doors to OPEN and ENTER', () => {
        expect(resolveInteractPrompt({ kind: 'door', label: 'FRONT DOOR' }))
            .toMatchObject({ verb: 'OPEN', label: 'FRONT DOOR', text: 'OPEN · FRONT DOOR' });
        expect(resolveInteractPrompt({ kind: 'door', action: 'enter', label: 'H5 GARAGE' }))
            .toMatchObject({ verb: 'ENTER', text: 'ENTER · H5 GARAGE' });
        expect(resolveInteractPrompt({ kind: 'door', action: 'open', label: 'back door' }).text)
            .toBe('OPEN · BACK DOOR');
    });

    it('maps stairs to GO UPSTAIRS / GO DOWNSTAIRS', () => {
        expect(resolveInteractPrompt({ kind: 'stairs', direction: 'up' }))
            .toMatchObject({ verb: 'GO UPSTAIRS', label: '', text: 'GO UPSTAIRS' });
        expect(resolveInteractPrompt({ kind: 'stairs', direction: 'down' }))
            .toMatchObject({ verb: 'GO DOWNSTAIRS', label: '', text: 'GO DOWNSTAIRS' });
    });

    it('maps container -> SEARCH, body -> LOOT, switch -> USE, pickup -> PICK UP, extinguish -> EXTINGUISH', () => {
        expect(resolveInteractPrompt({ kind: 'container', label: 'CABINET' }).text)
            .toBe('SEARCH · CABINET');
        expect(resolveInteractPrompt({ kind: 'body', label: 'BODY' }).text)
            .toBe('LOOT · BODY');
        expect(resolveInteractPrompt({ kind: 'switch', label: 'SWITCH' }).text)
            .toBe('USE · SWITCH');
        expect(resolveInteractPrompt({ kind: 'pickup', label: 'ITEM' }).text)
            .toBe('PICK UP · ITEM');
        expect(resolveInteractPrompt({ kind: 'extinguish', label: 'JET-FUEL FIRE' }).text)
            .toBe('EXTINGUISH · JET-FUEL FIRE');
        expect(resolveInteractPrompt({ kind: 'fire', label: 'JET-FUEL FIRE' }).text)
            .toBe('EXTINGUISH · JET-FUEL FIRE');
    });

    it('maps exits to EXIT and accepts aliases', () => {
        expect(resolveInteractPrompt({ kind: 'exit', label: 'SUBURBS' }).text)
            .toBe('EXIT · SUBURBS');
        expect(resolveInteractPrompt({ kind: 'crate', label: 'CABINET' }).text)
            .toBe('SEARCH · CABINET');
        expect(resolveInteractPrompt({ kind: 'skull', label: 'BODY' }).text)
            .toBe('LOOT · BODY');
        expect(resolveInteractPrompt({ kind: 'mag', label: 'MAG' }).text)
            .toBe('PICK UP · MAG');
    });

    it('returns null for nothing interactable / unknown kinds', () => {
        expect(resolveInteractPrompt(null)).toBeNull();
        expect(resolveInteractPrompt(undefined)).toBeNull();
        expect(resolveInteractPrompt({})).toBeNull();
        expect(resolveInteractPrompt({ kind: 'mystery' })).toBeNull();
    });

    it('exports the canonical verb table', () => {
        expect(INTERACT_VERBS).toMatchObject({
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
    });
});

describe('Contextual Interact Popup Pill show/hide behavior', () => {
    it('starts hidden and stays hidden when nothing is in range', () => {
        const doc = makeFakeDoc();
        const prompt = createInteractPrompt({ document: doc, touch: true });
        expect(prompt.root.hidden).toBe(true);
        expect(prompt.root.classList.contains('is-on')).toBe(false);
        expect(prompt.isVisible()).toBe(false);

        expect(prompt.setTarget(null)).toBe(false);
        expect(prompt.isVisible()).toBe(false);
        expect(prompt.root.hidden).toBe(true);

        prompt.destroy();
    });

    it('pops in with the verb + label when a target is in range, and hides when it leaves', () => {
        const doc = makeFakeDoc();
        const prompt = createInteractPrompt({ document: doc, touch: false });
        expect(doc.uiRoot.querySelectorAll('.ip-root').length).toBe(1);

        expect(prompt.show({ kind: 'door', label: 'FRONT DOOR' })).toBe(true);
        expect(prompt.isVisible()).toBe(true);
        expect(prompt.root.hidden).toBe(false);
        expect(prompt.root.classList.contains('is-on')).toBe(true);
        expect(prompt.getText()).toBe('OPEN · FRONT DOOR');
        expect(prompt.pill.getAttribute('aria-label')).toBe('OPEN · FRONT DOOR');

        // Swap target updates the label without re-toggling visibility
        expect(prompt.show({ kind: 'container', label: 'CABINET' })).toBe(true);
        expect(prompt.getText()).toBe('SEARCH · CABINET');
        expect(prompt.root.classList.contains('is-on')).toBe(true);

        // Target goes out of range → hidden again
        prompt.hide();
        expect(prompt.isVisible()).toBe(false);
        expect(prompt.root.hidden).toBe(true);
        expect(prompt.root.classList.contains('is-on')).toBe(false);
        expect(prompt.root.getAttribute('aria-hidden')).toBe('true');

        prompt.destroy();
        expect(doc.uiRoot.querySelectorAll('.ip-root').length).toBe(0);
    });

    it('omits the separator when the verb has no target label (stairs)', () => {
        const doc = makeFakeDoc();
        const prompt = createInteractPrompt({ document: doc, touch: true });
        prompt.show({ kind: 'stairs', direction: 'up' });
        expect(prompt.getText()).toBe('GO UPSTAIRS');
        const sep = prompt.pill.children.find((c) => c.classList.contains('ip-sep'));
        const label = prompt.pill.children.find((c) => c.classList.contains('ip-label'));
        expect(sep.hidden).toBe(true);
        expect(label.textContent).toBe('');
        prompt.destroy();
    });

    it('tapping the pill fires onTrigger with the current target', () => {
        const doc = makeFakeDoc();
        const onTrigger = vi.fn();
        const prompt = createInteractPrompt({ document: doc, touch: true, onTrigger });

        // Hidden pill does not fire.
        prompt.pill.dispatch('click', { preventDefault() {}, stopPropagation() {} });
        expect(onTrigger).not.toHaveBeenCalled();

        const target = { kind: 'body', label: 'BODY' };
        prompt.show(target);
        const ev = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
        prompt.pill.dispatch('click', ev);
        expect(onTrigger).toHaveBeenCalledTimes(1);
        expect(onTrigger).toHaveBeenCalledWith(target);
        expect(ev.preventDefault).toHaveBeenCalled();

        prompt.destroy();
    });

    it('marks touch mode and hides the [F] keycap via CSS on touch/coarse pointers', () => {
        const doc = makeFakeDoc();
        const touchPrompt = createInteractPrompt({ document: doc, touch: true });
        expect(touchPrompt.root.classList.contains('ip-root--touch')).toBe(true);
        touchPrompt.destroy();

        const desktopPrompt = createInteractPrompt({ document: doc, touch: false });
        expect(desktopPrompt.root.classList.contains('ip-root--touch')).toBe(false);
        desktopPrompt.destroy();

        expect(promptCss).toMatch(/\.ip-root--touch\s+\.ip-keycap/);
        expect(promptCss).toMatch(/@media\s*\(pointer:\s*coarse\)/);
    });
});

describe('Stationary USE button removed from touch controls', () => {
    it('has no .tc-btn-interact USE button in touchControls.js or CSS', () => {
        expect(touchJs).not.toContain('tc-btn-interact');
        expect(touchCss).not.toContain('tc-btn-interact');
        expect(touchJs).not.toMatch(/>\s*USE\s*</);
        expect(touchJs).not.toMatch(/\['interact',\s*'\.tc-btn-interact'\]/);
    });

    it('keeps DODGE + RELOAD in the bottom-right and can hide RELOAD', () => {
        expect(touchJs).toContain('tc-btn-dodge');
        expect(touchJs).toContain('tc-btn-reload');
        expect(touchJs).toContain('setReloadVisible');
        expect(touchCss).toMatch(/\.tc-btn\[hidden\]\s*{\s*display:\s*none;/);
        expect(touchCss).toMatch(/\.tc-btn-dodge\s*{/);
        expect(touchCss).toMatch(/\.tc-btn-reload\s*{/);
    });

    it('pill CSS targets at least 48px touch height and Suburban Dusk amber tokens', () => {
        expect(promptCss).toMatch(/\.ip-pill\s*{[^}]*min-height:\s*48px/);
        expect(promptCss).toContain('var(--amber');
        expect(promptCss).toContain('pointer-events: none');
        expect(promptCss).toMatch(/left:\s*50%/);
        expect(promptCss).toMatch(/bottom:\s*calc\(/);
    });
});

describe('Interact prompt wired into SuburbsScene and GameScene', () => {
    it('SuburbsScene mounts the pill, maps portals/stairs/exit, and taps queue interact', () => {
        expect(scene).toContain("import { createInteractPrompt } from '../ui/interactPrompt.js'");
        expect(scene).toMatch(/createInteractPrompt\(\{[\s\S]{0,160}queueAction\('interact'\)/);
        expect(scene).toContain('_currentInteractTarget');
        expect(scene).toContain('_syncInteractPrompt');
        expect(scene).toMatch(/kind: 'door', action: 'enter', label: `\$\{portal\.house\} GARAGE`/);
        expect(scene).toMatch(/kind: 'stairs', direction: p\.direction === 'down' \? 'down' : 'up'/);
        expect(scene).toMatch(/kind: 'exit', label: 'SUBURBS'/);
        expect(scene).toMatch(/this\.interactPrompt\.setTarget\(this\._currentInteractTarget\(\)\)/);
        expect(scene).toContain('setReloadVisible(false)');
    });

    it('GameScene mounts the pill and maps doors, containers, bodies, pickups, switches, exits', () => {
        expect(game).toContain("import { createInteractPrompt } from './ui/interactPrompt.js'");
        expect(game).toMatch(/createInteractPrompt\(\{[\s\S]{0,160}queueAction\('interact'\)/);
        expect(game).toContain('getInteractTarget()');
        expect(game).toContain("kind: 'door'");
        expect(game).toContain("kind: 'container'");
        expect(game).toContain("kind: 'body'");
        expect(game).toContain("kind: 'pickup'");
        expect(game).toContain("kind: 'switch'");
        expect(game).toContain("kind: 'exit'");
        expect(game).toMatch(/this\.interactPrompt\.setTarget\(this\.getInteractTarget\(\)\)/);
    });

    it('GameScene hides the touch RELOAD pill when no firearm is slotted', () => {
        expect(game).toContain('getSlottedWeaponList()');
        expect(game).toMatch(/setReloadVisible\(hasFirearm\)/);
    });
});
