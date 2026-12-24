import './suburbsHud.css';

/**
 * Suburbs Cul-de-Sac walkthrough HUD (HTML/CSS overlay in #ui-root).
 *
 * Top strip shows the current location cleanly — e.g. "H5 · 1F · FOYER" —
 * plus a contextual USE prompt and a Menu button. Also owns the pause card
 * and a short-lived toast for PACK/pause feedback. No combat HUD: the
 * architecture pass has zero enemies and zero loot.
 */
export function createSuburbsHud(opts = {}) {
    if (typeof document === 'undefined') return null;
    const mount = opts.mountEl || document.getElementById('ui-root') || document.body;
    if (!mount) return null;

    mount.querySelectorAll('.sh-root').forEach((n) => n.remove());

    const el = document.createElement('div');
    el.className = 'sh-root';
    el.dataset.ui = 'suburbs-hud';
    el.innerHTML = `
        <header class="sh-strip">
            <div class="sh-loc">
                <span class="sh-kicker" data-ref="kicker">SUBURBS WALKTHROUGH · H1 SLICE</span>
                <span class="sh-title" data-ref="title">SUBURBS CUL-DE-SAC</span>
                <span class="sh-sub" data-ref="sub">OVERWORLD · START X</span>
            </div>
            <div class="sh-right">
                <span class="sh-prompt" data-ref="prompt" aria-live="polite"></span>
            </div>
        </header>
        <div class="sh-perf" data-ref="perf"></div>
        <div class="sh-toast" data-ref="toast" role="status" aria-live="polite"></div>
        <div class="sh-pause" data-ref="pause" hidden>
            <div class="sh-pause-card">
                <span class="sh-kicker">SUBURBS WALKTHROUGH</span>
                <h2>PAUSED</h2>
                <p>No enemies. Open doors. Search containers. Watch noise.</p>
                <div class="sh-pause-actions">
                    <button type="button" class="sh-btn sh-btn--primary" data-ref="resume">RESUME</button>
                    <button type="button" class="sh-btn" data-ref="pauseMenu">MAIN MENU</button>
                </div>
            </div>
        </div>
        <div class="sh-pause" data-ref="complete" hidden>
            <div class="sh-pause-card">
                <span class="sh-kicker">LEVEL 01 · CUL-DE-SAC CLEARED</span>
                <h2>ROAD TO ZONE 2 OPEN</h2>
                <p>Jet-fuel fire barrier extinguished (3/3). Zone 2 — Main Road is not built yet.</p>
                <div class="sh-pause-actions">
                    <button type="button" class="sh-btn sh-btn--primary" data-ref="completeMenu">MAIN MENU</button>
                    <button type="button" class="sh-btn" data-ref="completeExplore">KEEP EXPLORING</button>
                </div>
            </div>
        </div>
    `;
    mount.appendChild(el);

    const refs = {
        kicker: el.querySelector('[data-ref="kicker"]'),
        title: el.querySelector('[data-ref="title"]'),
        sub: el.querySelector('[data-ref="sub"]'),
        prompt: el.querySelector('[data-ref="prompt"]'),
        perf: el.querySelector('[data-ref="perf"]'),
        toast: el.querySelector('[data-ref="toast"]'),
        pause: el.querySelector('[data-ref="pause"]'),
        complete: el.querySelector('[data-ref="complete"]'),
    };

    let _toastTimer = null;
    let _lastKey = '';
    let _completeVisible = false;

    const onClick = (e) => {
        const btn = e.target.closest('[data-ref]');
        if (!btn || !el.contains(btn)) return;
        const ref = btn.dataset.ref;
        if (ref === 'menu') {
            if (typeof opts.onMenu === 'function') opts.onMenu();
        } else if (ref === 'pauseMenu') {
            if (typeof opts.onPauseMenu === 'function') opts.onPauseMenu();
            else if (typeof opts.onMenu === 'function') opts.onMenu();
        } else if (ref === 'resume') {
            if (typeof opts.onResume === 'function') opts.onResume();
        } else if (ref === 'completeMenu') {
            if (typeof opts.onCompleteMenu === 'function') opts.onCompleteMenu();
            else if (typeof opts.onPauseMenu === 'function') opts.onPauseMenu();
            else if (typeof opts.onMenu === 'function') opts.onMenu();
        } else if (ref === 'completeExplore') {
            if (typeof opts.onCompleteExplore === 'function') opts.onCompleteExplore();
        }
    };
    el.addEventListener('click', onClick);

    function update(state = {}) {
        const title = state.title || '';
        const sub = state.sub || '';
        const prompt = state.prompt || '';
        const key = `${title}|${sub}|${prompt}`;
        if (key === _lastKey) return;
        _lastKey = key;
        if (refs.title) refs.title.textContent = title;
        if (refs.sub) refs.sub.textContent = sub;
        if (refs.prompt) {
            refs.prompt.textContent = prompt;
            refs.prompt.classList.toggle('is-on', !!prompt);
        }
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
        }, 2200);
    }

    function setPaused(paused) {
        if (!refs.pause) return;
        if (paused) refs.pause.removeAttribute('hidden');
        else refs.pause.setAttribute('hidden', '');
    }

    function setComplete(show) {
        const next = !!show;
        if (!refs.complete || next === _completeVisible) return;
        _completeVisible = next;
        if (next) refs.complete.removeAttribute('hidden');
        else refs.complete.setAttribute('hidden', '');
    }

    function setPerf(text) {
        if (refs.perf && refs.perf.textContent !== text) {
            refs.perf.textContent = text || '';
        }
    }

    return {
        root: el,
        update,
        toast,
        setPaused,
        setComplete,
        setPerf,
        destroy() {
            el.removeEventListener('click', onClick);
            if (_toastTimer) clearTimeout(_toastTimer);
            _toastTimer = null;
            el.remove();
        },
    };
}

export default createSuburbsHud;
