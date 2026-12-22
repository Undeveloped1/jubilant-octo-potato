import './touchControls.css';

const STICK_RADIUS = 52; // px of thumb travel for full deflection
const STICK_DEADZONE = 0.14;
const OUTER_PULL = 0.85;

/** Auto-enable on touch devices, or force with ?touch=1 (disable with ?touch=0). */
export function shouldEnableTouchControls() {
    try {
        const params = new URLSearchParams(window.location.search);
        const flag = params.get('touch');
        if (flag === '1') return true;
        if (flag === '0') return false;
    } catch (e) { /* ignore */ }
    if (typeof window === 'undefined') return false;
    return (
        ('ontouchstart' in window) ||
        (navigator && navigator.maxTouchPoints > 0) ||
        (window.matchMedia && window.matchMedia('(pointer: coarse)').matches)
    );
}

function applyDeadzone(nx, ny) {
    const mag = Math.hypot(nx, ny);
    if (mag <= STICK_DEADZONE) return { x: 0, y: 0, magnitude: 0 };
    const scaled = Math.min(1, (mag - STICK_DEADZONE) / (1 - STICK_DEADZONE));
    return { x: (nx / mag) * scaled, y: (ny / mag) * scaled, magnitude: scaled };
}

class FloatingStick {
    /**
     * @param {HTMLElement} zone
     * @param {object} opts { stickClass, onChange(x, y, magnitude, active), outerPull?: bool, onOuterPull?(active) }
     */
    constructor(zone, opts) {
        this.zone = zone;
        this.opts = opts;
        this.pointerId = null;
        this.baseX = 0;
        this.baseY = 0;
        this.stickEl = zone.querySelector('.tc-stick');
        this.knobEl = zone.querySelector('.tc-stick-knob');
        this._outer = false;

        this._down = this._down.bind(this);
        this._move = this._move.bind(this);
        this._up = this._up.bind(this);
        zone.addEventListener('pointerdown', this._down);
        zone.addEventListener('pointermove', this._move);
        zone.addEventListener('pointerup', this._up);
        zone.addEventListener('pointercancel', this._up);
        zone.addEventListener('lostpointercapture', this._up);
    }

    _down(e) {
        if (this.pointerId !== null) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        this.pointerId = e.pointerId;
        try { this.zone.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        const rect = this.zone.getBoundingClientRect();
        this.baseX = e.clientX;
        this.baseY = e.clientY;
        this.zone.classList.add('tc-active');
        if (this.stickEl) {
            this.stickEl.style.left = `${e.clientX - rect.left}px`;
            this.stickEl.style.top = `${e.clientY - rect.top}px`;
        }
        this._setKnob(0, 0);
        this._emit(0, 0, 0);
    }

    _move(e) {
        if (this.pointerId === null || e.pointerId !== this.pointerId) return;
        e.preventDefault();
        const dx = e.clientX - this.baseX;
        const dy = e.clientY - this.baseY;
        const dist = Math.hypot(dx, dy);
        const clamped = Math.min(dist, STICK_RADIUS);
        const kx = dist > 0.0001 ? (dx / dist) * clamped : 0;
        const ky = dist > 0.0001 ? (dy / dist) * clamped : 0;
        this._setKnob(kx, ky);
        const nx = kx / STICK_RADIUS;
        const ny = ky / STICK_RADIUS;
        const d = applyDeadzone(nx, ny);
        this._emit(d.x, d.y, d.magnitude);

        if (this.opts.outerPull && this.opts.onOuterPull) {
            const isOuter = d.magnitude >= OUTER_PULL;
            if (isOuter !== this._outer) {
                this._outer = isOuter;
                this.opts.onOuterPull(isOuter);
            }
        }
    }

    _up(e) {
        if (this.pointerId === null || (e && e.pointerId !== this.pointerId)) return;
        if (e) e.preventDefault();
        this.pointerId = null;
        this.zone.classList.remove('tc-active');
        this._setKnob(0, 0);
        this._emit(0, 0, 0);
        if (this.opts.outerPull && this.opts.onOuterPull && this._outer) {
            this._outer = false;
            this.opts.onOuterPull(false);
        }
    }

    _setKnob(kx, ky) {
        if (!this.knobEl) return;
        this.knobEl.style.transform = `translate(-50%, -50%) translate(${kx}px, ${ky}px)`;
    }

    _emit(x, y, magnitude) {
        if (this.opts.onChange) this.opts.onChange(x, y, magnitude, this.pointerId !== null);
    }

    destroy() {
        this.zone.removeEventListener('pointerdown', this._down);
        this.zone.removeEventListener('pointermove', this._move);
        this.zone.removeEventListener('pointerup', this._up);
        this.zone.removeEventListener('pointercancel', this._up);
        this.zone.removeEventListener('lostpointercapture', this._up);
    }
}

class TouchButton {
    constructor(el, action, onDown, onUp) {
        this.el = el;
        this.action = action;
        this.onDown = onDown;
        this.onUp = onUp;
        this.pointerId = null;
        this._down = this._down.bind(this);
        this._up = this._up.bind(this);
        el.addEventListener('pointerdown', this._down);
        el.addEventListener('pointerup', this._up);
        el.addEventListener('pointercancel', this._up);
        el.addEventListener('lostpointercapture', this._up);
        el.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    _down(e) {
        if (this.pointerId !== null) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        this.pointerId = e.pointerId;
        try { this.el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        this.el.classList.add('tc-pressed');
        if (this.onDown) this.onDown(this.action);
    }

    _up(e) {
        if (this.pointerId === null) return;
        if (e && e.pointerId !== undefined && e.pointerId !== this.pointerId) return;
        e.preventDefault();
        this.pointerId = null;
        this.el.classList.remove('tc-pressed');
        if (this.onUp) this.onUp(this.action);
    }

    destroy() {
        this.el.removeEventListener('pointerdown', this._down);
        this.el.removeEventListener('pointerup', this._up);
        this.el.removeEventListener('pointercancel', this._up);
        this.el.removeEventListener('lostpointercapture', this._up);
    }
}

/**
 * Mount the touch twin-stick overlay.
 *
 * @param {{
 *   onMove?: (x:number, y:number, magnitude:number) => void,
 *   onAim?: (x:number, y:number, magnitude:number, active:boolean) => void,
 *   onFire?: (held:boolean) => void,
 *   onAction?: (action:'reload'|'dodge'|'interact') => void
 * }} handlers
 */
export function createTouchControls(handlers = {}) {
    if (typeof document === 'undefined') return null;

    const existing = document.getElementById('touch-controls');
    if (existing) existing.remove();

    const root = document.createElement('div');
    root.id = 'touch-controls';
    root.className = 'tc-root';
    root.setAttribute('aria-hidden', 'true');
    root.innerHTML = `
        <div class="tc-zone tc-zone-move" data-role="move">
            <div class="tc-hint tc-hint-move"></div>
            <div class="tc-stick tc-stick-move">
                <div class="tc-stick-base"></div>
                <div class="tc-stick-knob"></div>
            </div>
        </div>
        <div class="tc-zone tc-zone-aim" data-role="aim">
            <div class="tc-hint tc-hint-aim"></div>
            <div class="tc-stick tc-stick-aim">
                <div class="tc-stick-base"></div>
                <div class="tc-stick-knob"></div>
            </div>
        </div>
        <div class="tc-buttons">
            <button type="button" class="tc-btn tc-btn-fire" data-action="fire">FIRE</button>
            <button type="button" class="tc-btn tc-btn-reload" data-action="reload">RELOAD</button>
            <button type="button" class="tc-btn tc-btn-dodge" data-action="dodge">DODGE</button>
            <button type="button" class="tc-btn tc-btn-interact" data-action="interact">USE</button>
        </div>
    `;
    document.body.appendChild(root);

    const cleanup = [];
    const moveZone = root.querySelector('.tc-zone-move');
    const aimZone = root.querySelector('.tc-zone-aim');

    const moveStick = new FloatingStick(moveZone, {
        onChange: (x, y, mag) => { if (handlers.onMove) handlers.onMove(x, y, mag); }
    });
    cleanup.push(() => moveStick.destroy());

    const aimStick = new FloatingStick(aimZone, {
        outerPull: true,
        onChange: (x, y, mag, active) => { if (handlers.onAim) handlers.onAim(x, y, mag, active); },
        onOuterPull: (outer) => { if (handlers.onOuterPull) handlers.onOuterPull(outer); }
    });
    cleanup.push(() => aimStick.destroy());

    const fireBtn = new TouchButton(
        root.querySelector('.tc-btn-fire'),
        'fire',
        () => { if (handlers.onFire) handlers.onFire(true); },
        () => { if (handlers.onFire) handlers.onFire(false); }
    );
    cleanup.push(() => fireBtn.destroy());

    ['reload', 'dodge', 'interact'].forEach((action) => {
        const btnEl = root.querySelector(`.tc-btn-${action}`);
        if (!btnEl) return;
        const btn = new TouchButton(
            btnEl,
            action,
            (a) => { if (handlers.onAction) handlers.onAction(a); },
            null
        );
        cleanup.push(() => btn.destroy());
    });

    const prevent = (e) => { e.preventDefault(); };
    root.addEventListener('touchstart', prevent, { passive: false });
    root.addEventListener('touchmove', prevent, { passive: false });
    cleanup.push(() => root.remove());

    return {
        root,
        destroy() {
            cleanup.forEach((fn) => { try { fn(); } catch (e) { /* ignore */ } });
            cleanup.length = 0;
        }
    };
}
