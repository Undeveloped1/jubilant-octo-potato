import Phaser from 'phaser';
import { createTouchControls, shouldEnableTouchControls } from './ui/touchControls.js';

/**
 * Normalized per-frame gameplay input state. Every control source (keyboard,
 * mouse, twin-stick touch) is collapsed into this one object so GameScene only
 * ever reads intent, never raw key/pointer bindings.
 *
 * Required core fields:
 *   moveX, moveY, aimAngle, isAiming, fire, reload, melee, dodge, interact,
 *   toggleFlashlight, toggleInventory
 * Additional fields preserve the desktop hotkeys that existed before the
 * InputController refactor (sprint, crouch, switch, grenade, consumables,
 * nvg/laser/vision-debug/damage-log, pause, wheel, firePressed).
 */
export function createFrameState() {
    return {
        // --- core normalized frame state ---
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        isAiming: false,
        fire: false,
        reload: false,
        melee: false,
        dodge: false,
        interact: false,
        toggleFlashlight: false,
        toggleInventory: false,
        // --- desktop hotkey parity ---
        firePressed: false,
        sprint: false,
        crouch: false,
        toggleNvg: false,
        toggleLaser: false,
        toggleVisionDebug: false,
        toggleDamageLog: false,
        pause: false,
        throwGrenade: false,
        useConsumable1: false,
        useConsumable2: false,
        useConsumable3: false,
        switchWeapon: false,
        wheelSwitch: 0
    };
}

const CODE_TO_ACTION = {
    KeyR: 'reload',
    KeyE: 'melee',
    Space: 'dodge',
    KeyF: 'interact',
    KeyT: 'toggleFlashlight',
    KeyI: 'toggleInventory',
    Tab: 'toggleInventory',
    Escape: 'pause',
    KeyN: 'toggleNvg',
    KeyL: 'toggleLaser',
    KeyV: 'toggleVisionDebug',
    Backquote: 'toggleDamageLog',
    KeyC: 'crouch',
    KeyG: 'throwGrenade',
    Digit1: 'useConsumable1',
    Digit2: 'useConsumable2',
    Digit3: 'useConsumable3',
    KeyQ: 'switchWeapon'
};

const KEY_BINDINGS = {
    W: Phaser.Input.Keyboard.KeyCodes.W,
    A: Phaser.Input.Keyboard.KeyCodes.A,
    S: Phaser.Input.Keyboard.KeyCodes.S,
    D: Phaser.Input.Keyboard.KeyCodes.D,
    UP: Phaser.Input.Keyboard.KeyCodes.UP,
    DOWN: Phaser.Input.Keyboard.KeyCodes.DOWN,
    LEFT: Phaser.Input.Keyboard.KeyCodes.LEFT,
    RIGHT: Phaser.Input.Keyboard.KeyCodes.RIGHT,
    SHIFT: Phaser.Input.Keyboard.KeyCodes.SHIFT,
    SPACE: Phaser.Input.Keyboard.KeyCodes.SPACE,
    R: Phaser.Input.Keyboard.KeyCodes.R,
    E: Phaser.Input.Keyboard.KeyCodes.E,
    F: Phaser.Input.Keyboard.KeyCodes.F,
    T: Phaser.Input.Keyboard.KeyCodes.T,
    I: Phaser.Input.Keyboard.KeyCodes.I,
    TAB: Phaser.Input.Keyboard.KeyCodes.TAB,
    ESC: Phaser.Input.Keyboard.KeyCodes.ESC,
    N: Phaser.Input.Keyboard.KeyCodes.N,
    L: Phaser.Input.Keyboard.KeyCodes.L,
    V: Phaser.Input.Keyboard.KeyCodes.V,
    BACKTICK: Phaser.Input.Keyboard.KeyCodes.BACKTICK,
    Q: Phaser.Input.Keyboard.KeyCodes.Q,
    G: Phaser.Input.Keyboard.KeyCodes.G,
    C: Phaser.Input.Keyboard.KeyCodes.C,
    ONE: Phaser.Input.Keyboard.KeyCodes.ONE,
    TWO: Phaser.Input.Keyboard.KeyCodes.TWO,
    THREE: Phaser.Input.Keyboard.KeyCodes.THREE
};

export class InputController {
    /**
     * @param {Phaser.Scene} scene
     * @param {{ getPlayer?: () => Phaser.GameObjects.GameObject, camera?: Phaser.Cameras.Scene2D.Camera }} [opts]
     */
    constructor(scene, opts = {}) {
        this.scene = scene;
        this.getPlayer = opts.getPlayer || (() => scene.player);
        this.camera = opts.camera || scene.cameras.main;
        this.frame = createFrameState();

        this._touch = {
            moveX: 0,
            moveY: 0,
            aimX: 0,
            aimY: 0,
            aimActive: false,
            releaseFirePulse: false,
            fireButton: false
        };
        this._queued = {
            reload: false,
            melee: false,
            dodge: false,
            interact: false,
            toggleFlashlight: false,
            toggleInventory: false,
            pause: false,
            toggleNvg: false,
            toggleLaser: false,
            toggleVisionDebug: false,
            toggleDamageLog: false,
            crouch: false,
            throwGrenade: false,
            useConsumable1: false,
            useConsumable2: false,
            useConsumable3: false,
            switchWeapon: false
        };
        this._firePressQueued = false;
        this._mouseMoved = false;
        this._lastAimAngle = 0;
        this._wheelQueue = 0;
        this._aimPoint = { x: 0, y: 0 };

        // --- Keyboard ---
        // `keys` is used for held state (WASD / arrows / shift); one-shot actions
        // are latched from keydown events so a fast tap between two frames is
        // never lost (Phaser's JustDown is cleared by keyup).
        const kb = scene.input.keyboard;
        this.keys = kb ? kb.addKeys(KEY_BINDINGS) : null;
        this._onKeyDown = (event) => {
            if (!event || event.repeat) return;
            const action = CODE_TO_ACTION[event.code];
            if (action) this._queued[action] = true;
        };
        if (kb) kb.on('keydown', this._onKeyDown);

        // --- Mouse ---
        this._onPointerDown = (pointer) => {
            if (!pointer) return;
            // Touch pointers are handled by the DOM touch controls; canvas touches
            // must not also fire the mouse path.
            if (pointer.wasTouch) return;
            const isLeft = pointer.button === 0 || pointer.leftButtonDown();
            if (isLeft) this._firePressQueued = true;
        };
        this._onPointerMove = (pointer) => {
            if (!pointer || pointer.wasTouch) return;
            this._mouseMoved = true;
        };
        this._onWheel = (pointer, gameObjects, deltaX, deltaY) => {
            if (this.scene.isPaused || this.scene.isInventoryOpen) return;
            if (deltaY > 0) this._wheelQueue = 1;
            else if (deltaY < 0) this._wheelQueue = -1;
        };
        scene.input.on('pointerdown', this._onPointerDown);
        scene.input.on('pointermove', this._onPointerMove);
        scene.input.on('wheel', this._onWheel);

        // --- Touch twin-stick overlay ---
        this.touchEnabled = shouldEnableTouchControls();
        this.touchControls = null;
        if (this.touchEnabled) {
            this.touchControls = createTouchControls({
                onMove: (x, y) => this.setTouchMove(x, y),
                onAim: (x, y, magnitude, active) => this.setTouchAim(x, y, magnitude, active),
                onReleaseFire: () => {
                    this._firePressQueued = true;
                    this._touch.releaseFirePulse = true;
                },
                onAction: (action) => this.queueAction(action)
            });
        }
    }

    setTouchMove(x, y) {
        this._touch.moveX = x;
        this._touch.moveY = y;
    }

    setTouchAim(x, y, magnitude, active) {
        this._touch.aimX = x;
        this._touch.aimY = y;
        this._touch.aimActive = !!active;
        if (active && magnitude > 0) {
            // InputController computes aimAngle from the stick vector; only update
            // it while there is a real direction so a neutral stick keeps the last aim.
            if (Math.hypot(x, y) > 0.001) {
                this._lastAimAngle = Math.atan2(y, x);
            }
        }
    }

    setTouchFire(held) {
        const next = !!held;
        if (next && !this._touch.fireButton) this._firePressQueued = true;
        this._touch.fireButton = next;
    }

    queueAction(action) {
        if (Object.prototype.hasOwnProperty.call(this._queued, action)) {
            this._queued[action] = true;
        }
    }

    /**
     * Show/hide the touch RELOAD button (hidden when the player has no firearm
     * equipped, and in scenes without weapons such as the Suburbs walkthrough).
     */
    setReloadVisible(visible) {
        if (this.touchControls && typeof this.touchControls.setReloadVisible === 'function') {
            this.touchControls.setReloadVisible(!!visible);
        }
    }

    /**
     * Show/hide the touch PACK pill (hidden at spawn before a daypack is picked up).
     */
    setPackVisible(visible) {
        if (this.touchControls && typeof this.touchControls.setPackVisible === 'function') {
            this.touchControls.setPackVisible(!!visible);
        }
    }

    getAimAngle() {
        return this.frame.aimAngle;
    }

    getState() {
        return this.frame;
    }

    /** Sample all sources and return the normalized frame state. Call once per frame. */
    update() {
        const f = this.frame;
        const keys = this.keys;

        // --- Movement: keyboard digital (normalized) + touch analog ---
        let kx = 0, ky = 0;
        if (keys) {
            if (keys.A.isDown || keys.LEFT.isDown) kx -= 1;
            if (keys.D.isDown || keys.RIGHT.isDown) kx += 1;
            if (keys.W.isDown || keys.UP.isDown) ky -= 1;
            if (keys.S.isDown || keys.DOWN.isDown) ky += 1;
        }
        if (kx !== 0 || ky !== 0) {
            const len = Math.hypot(kx, ky) || 1;
            f.moveX = kx / len;
            f.moveY = ky / len;
        } else {
            f.moveX = this._touch.moveX;
            f.moveY = this._touch.moveY;
        }

        // --- Aim ---
        const player = this.getPlayer();
        let aimAngle = this._lastAimAngle;
        let isAiming = false;
        if (this._touch.aimActive) {
            isAiming = true;
            if (Math.hypot(this._touch.aimX, this._touch.aimY) > 0.001) {
                aimAngle = Math.atan2(this._touch.aimY, this._touch.aimX);
            }
            this._lastAimAngle = aimAngle;
        } else if (this._mouseMoved && this.camera && player) {
            const pointer = this.scene.input.activePointer;
            if (pointer) {
                const point = this.camera.getWorldPoint(pointer.x, pointer.y, this._aimPoint);
                aimAngle = Math.atan2(point.y - player.y, point.x - player.x);
                this._lastAimAngle = aimAngle;
                isAiming = true;
            }
        }
        f.aimAngle = aimAngle;
        f.isAiming = isAiming;

        // --- Fire (held + press edge + aim-and-release pulse) ---
        const mouse = this.scene.input.mousePointer;
        const mouseHeld = !!(mouse && mouse.leftButtonDown && mouse.leftButtonDown());
        const releasePulse = this._touch.releaseFirePulse;
        this._touch.releaseFirePulse = false;
        const touchHeld = this._touch.fireButton || releasePulse;
        const fireHeld = mouseHeld || touchHeld;
        const firePressed = this._firePressQueued;
        this._firePressQueued = false;
        f.fire = fireHeld;
        f.firePressed = firePressed;

        // --- One-shot actions (latched keyboard keydown OR touch button) ---
        f.reload = this._take('reload');
        f.melee = this._take('melee');
        f.dodge = this._take('dodge');
        f.interact = this._take('interact');
        f.toggleFlashlight = this._take('toggleFlashlight');
        f.toggleInventory = this._take('toggleInventory');

        // --- Extended desktop hotkey parity ---
        f.pause = this._take('pause');
        f.toggleNvg = this._take('toggleNvg');
        f.toggleLaser = this._take('toggleLaser');
        f.toggleVisionDebug = this._take('toggleVisionDebug');
        f.toggleDamageLog = this._take('toggleDamageLog');
        f.sprint = !!(keys && keys.SHIFT.isDown);
        f.crouch = this._take('crouch');
        f.throwGrenade = this._take('throwGrenade');
        f.useConsumable1 = this._take('useConsumable1');
        f.useConsumable2 = this._take('useConsumable2');
        f.useConsumable3 = this._take('useConsumable3');
        f.switchWeapon = this._take('switchWeapon');
        f.wheelSwitch = this._wheelQueue;
        this._wheelQueue = 0;

        return f;
    }

    _take(name) {
        if (!this._queued[name]) return false;
        this._queued[name] = false;
        return true;
    }

    destroy() {
        const scene = this.scene;
        if (scene) {
            if (this._onPointerDown) scene.input.off('pointerdown', this._onPointerDown);
            if (this._onPointerMove) scene.input.off('pointermove', this._onPointerMove);
            if (this._onWheel) scene.input.off('wheel', this._onWheel);
            const kb = scene.input && scene.input.keyboard;
            if (kb && this._onKeyDown) {
                kb.off('keydown', this._onKeyDown);
                this._onKeyDown = null;
            }
            if (kb && this.keys) {
                Object.values(this.keys).forEach((key) => {
                    if (key) {
                        try { kb.removeKey(key, true); } catch (e) { /* ignore */ }
                    }
                });
            }
        }
        if (this.touchControls) {
            this.touchControls.destroy();
            this.touchControls = null;
        }
        this.keys = null;
    }
}

export function createInputController(scene, opts) {
    return new InputController(scene, opts);
}
