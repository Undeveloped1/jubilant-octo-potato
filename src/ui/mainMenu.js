import './mainMenu.css';

/**
 * Suburban Dusk — HTML/CSS main menu.
 *
 * Replaces the flat Phaser MainMenuScene rectangles/text/emoji with a crisp
 * DOM overlay inside #ui-root. The module owns only presentation + local
 * modal state (settings, confirm, toast). Everything that touches game state
 * (save loading, scene transitions, persistence, audio volume) is delegated
 * to the callbacks provided by MainMenuScene.
 *
 * Callbacks (all optional):
 *   onContinue()               -> resume the saved run / open the Hideout
 *   onNewGame()                -> reset progress and start a fresh run
 *   onSuburbs()                -> boot the Suburbs Cul-de-Sac walkthrough scene
 *   onExport()                 -> download save JSON
 *   onImport()                 -> open the save-file picker
 *   getSettings()              -> { masterVolume, sfxVolume, screenShake, hitIndicators }
 *   onSettingsChange(settings) -> persist + apply settings
 *   onCheat(code)              -> returns true when the code was accepted
 *   onSound(kind)              -> 'click' | 'open' | 'close' | 'error' | 'success'
 */

export const KEYBOARD_CONTROLS = [
    ['WASD', 'Move'],
    ['Mouse', 'Aim / Fire'],
    ['Space', 'Dodge'],
    ['R', 'Reload'],
    ['G', 'Grenade'],
    ['Tab / I', 'Inventory'],
    ['N', 'NVG'],
    ['F', 'Interact / Loot'],
    ['Q', 'Switch Weapon'],
    ['E', 'Melee'],
    ['1 / 2 / 3', 'Consumables'],
    ['Esc', 'Pause'],
    ['`', 'Combat Log'],
    ['Touch', 'Left stick move · Right stick aim / fire']
];

const SLIDERS = [
    { key: 'masterVolume', label: 'Master Volume' },
    { key: 'sfxVolume', label: 'SFX Volume' }
];

const TOGGLES = [
    { key: 'screenShake', label: 'Screen Shake' },
    { key: 'hitIndicators', label: 'Hit Indicators' }
];

const DEFAULT_SETTINGS = {
    masterVolume: 0.3,
    sfxVolume: 1.0,
    screenShake: true,
    hitIndicators: true
};

function escapeHtml(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** Pure: label + value shown on the Continue button. */
export function describeContinueButton(info) {
    if (!info || !info.hasSave) {
        return { label: 'Continue', meta: 'No run in progress', disabled: true };
    }
    const parts = [];
    if (info.levelName) parts.push(`LV${info.level} ${info.levelName}`);
    else if (info.level) parts.push(`LV${info.level}`);
    if (info.hp != null && info.maxHp != null) parts.push(`HP ${info.hp}/${info.maxHp}`);
    if (info.weaponLabel) parts.push(info.weaponLabel);
    return { label: 'Continue', meta: parts.join(' · ') || 'Resume run', disabled: false };
}

export function createMainMenu(opts = {}) {
    if (typeof document === 'undefined') return null;
    const mount = opts.mountEl || document.getElementById('ui-root');
    if (!mount) return null;

    // One menu at a time.
    mount.querySelectorAll('.mm-root').forEach((n) => n.remove());

    const el = document.createElement('div');
    el.className = 'mm-root';
    el.dataset.ui = 'main-menu';
    el.innerHTML = `
        <div class="mm-shell">
            <header class="mm-brand">
                <div class="mm-kicker">Suburban Dusk · Extraction Protocol</div>
                <h1 class="mm-title">Zombie<em>Extraction</em></h1>
                <p class="mm-tagline">Get in. Get the key. Get out before the dusk gives you away.</p>
            </header>
            <div class="mm-actions">
                <button type="button" class="ui-btn ui-btn--primary mm-btn" data-action="continue">
                    <span class="mm-btn-label" data-ref="continueLabel">Continue</span>
                    <span class="mm-btn-meta" data-ref="continueMeta"></span>
                </button>
                <button type="button" class="ui-btn ui-btn--danger mm-btn" data-action="new">
                    <span class="mm-btn-label">New Run</span>
                    <span class="mm-btn-meta">Wipes save · fresh start</span>
                </button>
                <button type="button" class="ui-btn mm-btn" data-action="suburbs">
                    <span class="mm-btn-label">Suburbs Cul-de-Sac (Walkthrough)</span>
                    <span class="mm-btn-meta">All 9 Allen Edwin houses · 1F↔2F stairs · no enemies</span>
                </button>
                <div class="mm-row">
                    <button type="button" class="ui-btn ui-btn--ghost mm-btn" data-action="settings">Settings</button>
                    <button type="button" class="ui-btn ui-btn--ghost mm-btn" data-action="export">Export</button>
                    <button type="button" class="ui-btn ui-btn--ghost mm-btn" data-action="import">Import</button>
                </div>
                <p class="mm-footer">Build 24.1 · Suburban Dusk UI · Saves stay on this device</p>
            </div>
        </div>
        <div class="mm-layer" data-ref="layer"></div>
        <div class="mm-toast" data-ref="toast" role="status" aria-live="polite"></div>
    `;
    mount.appendChild(el);

    const refs = {
        continueBtn: el.querySelector('[data-action="continue"]'),
        continueLabel: el.querySelector('[data-ref="continueLabel"]'),
        continueMeta: el.querySelector('[data-ref="continueMeta"]'),
        layer: el.querySelector('[data-ref="layer"]'),
        toast: el.querySelector('[data-ref="toast"]')
    };

    let _toastTimer = null;
    let _confirmResolve = null;
    let _modal = null; // current modal element (backdrop)

    const sound = (kind) => {
        if (typeof opts.onSound === 'function') {
            try { opts.onSound(kind); } catch (e) { /* audio is best-effort */ }
        }
    };

    function refreshContinue() {
        if (!refs.continueBtn) return;
        const info = typeof opts.getContinueInfo === 'function'
            ? opts.getContinueInfo()
            : opts.continueInfo;
        const state = describeContinueButton(info);
        refs.continueLabel.textContent = state.label;
        refs.continueMeta.textContent = state.meta;
        refs.continueBtn.disabled = state.disabled;
        refs.continueBtn.setAttribute('aria-disabled', state.disabled ? 'true' : 'false');
    }

    function toast(message, kind = 'info') {
        if (!refs.toast) return;
        refs.toast.textContent = message || '';
        refs.toast.dataset.kind = kind;
        refs.toast.classList.add('is-show');
        if (_toastTimer) clearTimeout(_toastTimer);
        _toastTimer = setTimeout(() => {
            refs.toast.classList.remove('is-show');
            _toastTimer = null;
        }, 3200);
    }

    function closeModal() {
        if (_modal) {
            _modal.remove();
            _modal = null;
        }
        if (_confirmResolve) {
            const resolve = _confirmResolve;
            _confirmResolve = null;
            resolve(false);
        }
    }

    /** Promise-based confirm dialog rendered in the overlay (replaces window.confirm). */
    function confirmDialog({ title, body, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false } = {}) {
        closeModal();
        return new Promise((resolve) => {
            _confirmResolve = resolve;
            const backdrop = document.createElement('div');
            backdrop.className = 'mm-backdrop';
            backdrop.dataset.modal = 'confirm';
            backdrop.innerHTML = `
                <div class="ui-card mm-confirm" role="dialog" aria-modal="true" aria-label="${escapeHtml(title || 'Confirm')}">
                    <h3>${escapeHtml(title || 'Confirm')}</h3>
                    <p>${escapeHtml(body || '')}</p>
                    <div class="mm-confirm-actions">
                        <button type="button" class="ui-btn ui-btn--ghost" data-confirm="cancel">${escapeHtml(cancelLabel)}</button>
                        <button type="button" class="ui-btn ${danger ? 'ui-btn--danger' : 'ui-btn--primary'}" data-confirm="ok">${escapeHtml(confirmLabel)}</button>
                    </div>
                </div>
            `;
            const finish = (result) => {
                if (!_confirmResolve) return;
                const r = _confirmResolve;
                _confirmResolve = null;
                closeModal();
                r(result);
            };
            backdrop.addEventListener('click', (e) => {
                if (e.target === backdrop) finish(false);
                const btn = e.target.closest('[data-confirm]');
                if (!btn) return;
                sound(btn.dataset.confirm === 'ok' ? 'click' : 'close');
                finish(btn.dataset.confirm === 'ok');
            });
            _modal = backdrop;
            refs.layer.appendChild(backdrop);
        });
    }

    /** Settings sheet — sliders/toggles persist through opts.onSettingsChange. */
    function openSettings() {
        closeModal();
        const current = Object.assign({}, DEFAULT_SETTINGS, (typeof opts.getSettings === 'function' ? opts.getSettings() : opts.settings) || {});

        const controlsHtml = KEYBOARD_CONTROLS
            .map(([key, desc]) => `<div><b>${escapeHtml(key)}</b><span>${escapeHtml(desc)}</span></div>`)
            .join('');
        const slidersHtml = SLIDERS.map(({ key, label }) => {
            const pct = Math.round((Number(current[key]) || 0) * 100);
            return `
                <label class="mm-field" data-setting="${key}">
                    <span class="mm-field-head"><span>${escapeHtml(label)}</span><b data-ref="val-${key}">${pct}%</b></span>
                    <input class="mm-range" type="range" min="0" max="100" step="1" value="${pct}" data-setting="${key}" style="--pct:${pct}%">
                </label>
            `;
        }).join('');
        const togglesHtml = TOGGLES.map(({ key, label }) => {
            const on = !!current[key];
            return `
                <div class="mm-toggle-row">
                    <span class="mm-field-head">${escapeHtml(label)}</span>
                    <button type="button" class="mm-toggle" role="switch" aria-checked="${on ? 'true' : 'false'}" data-toggle="${key}">${on ? 'On' : 'Off'}</button>
                </div>
            `;
        }).join('');

        const backdrop = document.createElement('div');
        backdrop.className = 'mm-backdrop';
        backdrop.dataset.modal = 'settings';
        backdrop.innerHTML = `
            <div class="mm-sheet" role="dialog" aria-modal="true" aria-label="Settings">
                <div class="mm-sheet-head">
                    <h3 class="mm-sheet-title">Settings</h3>
                    <button type="button" class="ui-btn ui-btn--ghost mm-close" data-ref="close">Close</button>
                </div>
                <div class="mm-section-label">Controls</div>
                <div class="mm-controls-list">${controlsHtml}</div>
                <div class="mm-section-label">Audio &amp; Feedback</div>
                <div class="mm-settings-grid">
                    ${slidersHtml}
                    ${togglesHtml}
                </div>
                <div class="mm-section-label">Debug</div>
                <div class="mm-cheat">
                    <input type="text" autocomplete="off" spellcheck="false" placeholder="Enter cheat code" aria-label="Cheat code" data-ref="cheat">
                    <button type="button" class="ui-btn ui-btn--ghost" data-ref="cheatApply">Apply</button>
                </div>
            </div>
        `;

        const emit = () => {
            if (typeof opts.onSettingsChange === 'function') {
                try { opts.onSettingsChange(current); } catch (e) { console.error('onSettingsChange failed', e); }
            }
        };

        backdrop.addEventListener('input', (e) => {
            const input = e.target.closest('.mm-range');
            if (!input) return;
            const key = input.dataset.setting;
            const pct = Math.max(0, Math.min(100, Number(input.value) || 0));
            current[key] = pct / 100;
            input.style.setProperty('--pct', `${pct}%`);
            const val = backdrop.querySelector(`[data-ref="val-${key}"]`);
            if (val) val.textContent = `${pct}%`;
            emit();
        });

        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) {
                sound('close');
                closeModal();
                return;
            }
            const toggle = e.target.closest('[data-toggle]');
            if (toggle) {
                const key = toggle.dataset.toggle;
                current[key] = !current[key];
                toggle.setAttribute('aria-checked', current[key] ? 'true' : 'false');
                toggle.textContent = current[key] ? 'On' : 'Off';
                sound('click');
                emit();
                return;
            }
            if (e.target.closest('[data-ref="close"]')) {
                sound('close');
                closeModal();
                return;
            }
            if (e.target.closest('[data-ref="cheatApply"]')) {
                submitCheat(backdrop);
            }
        });

        const cheatInput = backdrop.querySelector('[data-ref="cheat"]');
        cheatInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                submitCheat(backdrop);
            }
        });

        function submitCheat(scope) {
            const input = scope.querySelector('[data-ref="cheat"]');
            const code = (input.value || '').trim();
            if (!code) return;
            const accepted = typeof opts.onCheat === 'function' ? opts.onCheat(code) : false;
            if (accepted) {
                sound('success');
                closeModal();
            } else {
                sound('error');
                toast('Unknown cheat code.', 'error');
                input.value = '';
                input.focus();
            }
        }

        _modal = backdrop;
        refs.layer.appendChild(backdrop);
        sound('open');
    }

    // ---- Root-level actions ----
    function handleAction(action) {
        if (action === 'continue') {
            if (refs.continueBtn.disabled) return;
            sound('click');
            if (typeof opts.onContinue === 'function') opts.onContinue();
            return;
        }
        if (action === 'suburbs') {
            sound('click');
            if (typeof opts.onSuburbs === 'function') opts.onSuburbs();
            return;
        }
        if (action === 'new') {
            sound('click');
            confirmDialog({
                title: 'Start a new run?',
                body: 'This resets everything: classes, skills, challenges, upgrades, mods, and run progress. There is no undo.',
                confirmLabel: 'Wipe & Start',
                cancelLabel: 'Keep Save',
                danger: true
            }).then((ok) => {
                if (ok && typeof opts.onNewGame === 'function') opts.onNewGame();
            });
            return;
        }
        if (action === 'settings') {
            openSettings();
            return;
        }
        if (action === 'export') {
            sound('click');
            if (typeof opts.onExport === 'function') opts.onExport();
            return;
        }
        if (action === 'import') {
            sound('click');
            if (typeof opts.onImport === 'function') opts.onImport();
        }
    }

    const onClick = (e) => {
        const btn = e.target.closest('[data-action]');
        if (!btn || !el.contains(btn)) return;
        e.preventDefault();
        handleAction(btn.dataset.action);
    };

    const onKeyDown = (e) => {
        if (e.key === 'Escape' && _modal) {
            e.stopPropagation();
            sound('close');
            closeModal();
        }
    };

    el.addEventListener('click', onClick);
    window.addEventListener('keydown', onKeyDown);

    refreshContinue();

    return {
        root: el,
        refreshContinue,
        toast,
        openSettings,
        closeSettings: closeModal,
        confirm: confirmDialog,
        destroy() {
            el.removeEventListener('click', onClick);
            window.removeEventListener('keydown', onKeyDown);
            if (_toastTimer) clearTimeout(_toastTimer);
            _toastTimer = null;
            if (_modal) _modal.remove();
            if (_confirmResolve) {
                const resolve = _confirmResolve;
                _confirmResolve = null;
                resolve(false);
            }
            _modal = null;
            el.remove();
        }
    };
}
