/**
 * src/levels/suburbsScene.js
 *
 * Suburbs Cul-de-Sac walkthrough scene — Playable architecture pass (S9).
 *
 *   • Cul-de-Sac Overworld (2400x2400) rendered in the locked Suburban Dusk
 *     palette: indigo twilight, warm sodium-vapor amber lamps/flames, lawns,
 *     dense forest border, keyhole road, landscaped center island, 3 parked
 *     vehicles, south plane-crash fuselage + flickering jet-fuel flames and
 *     9 Allen Edwin house exteriors with porch / garage / back entry markers.
 *   • NES TMNT-style fade transitions into all 9 houses (Floor 1), 1F <-> 2F
 *     stairwells (5 two-story colonials with linked landings), and back out
 *     to the exact doorstep that matches a house exit.
 *   • Unified InputController: left stick move, right Aim-and-Release stick
 *     sweeping the two-layer raycast vision cone (occluded by walls, trees,
 *     hedges, houses and vehicles), Contextual Interact Popup Pill (verb +
 *     target at bottom-center, only when near an interactable) + PACK / PAUSE
 *     pills. Desktop WASD + mouse + F work identically.
 *   • STRICTLY ZERO enemies and ZERO loot spawns in this architecture pass.
 *
 * Note: this module imports Phaser, so the pure geometry lives in
 * suburbsGeometry.js (unit tested in node).
 */

import Phaser from 'phaser';
import {
    HOUSES,
    CENTER_ISLAND,
    CRASH_SITE,
    VEHICLES,
    START_SPAWN,
    SUBURBS_CUL_DE_SAC,
    SUBURBS_DIMENSIONS,
} from './suburbsCulDeSac.js';
import { getFloorPlan } from './floorPlans.js';
import {
    SUBURBAN_DUSK_PALETTE as PAL,
    INTERIOR_SCALE,
    PLAYER_RADIUS,
    WALL_THICKNESS_FT,
    buildFloorGeometry,
    buildOverworldGeometry,
    roomAtPixel,
    isFloorWalkable,
    moveOnFloor,
    moveOnOverworld,
    findNearbyOverworldPortal,
    findNearbyFloorPortal,
    findExteriorExitPoint,
} from './suburbsGeometry.js';
import { computeVisionPolygon, DUSK_VISION } from '../vision.js';
import { createInputController } from '../inputController.js';
import { createSuburbsHud } from '../ui/suburbsHud.js';
import { createInteractPrompt } from '../ui/interactPrompt.js';

/* ------------------------------------------------------------------------- *\
 * Tuning
 * ------------------------------------------------------------------------- */

export const SUBURBS_SCENE_KEY = 'SuburbsScene';

export const WALKTHROUGH_TUNING = Object.freeze({
    overworldSpeed: 210,
    interiorSpeed: 155,
    overworldConeRange: 360,
    interiorConeRange: 300,
    overworldConeHalfAngle: DUSK_VISION.CONE_HALF_ANGLE,
    interiorConeHalfAngle: DUSK_VISION.CONE_HALF_ANGLE,
    visibleWidth: 900,
    visibleHeight: 440,
    overlayAlphaOverworld: 0.26,
    overlayAlphaInterior: 0.34,
    transitionOutMs: 170,
    transitionInMs: 220,
});

/** Floor tint per room type — concrete garage, wood living, tile wet, carpet beds. */
export const ROOM_TINTS = Object.freeze({
    porch: 0x3a404c,
    garage: 0x343b48,
    foyer: 0x4b3b2b,
    hall: 0x473829,
    living: 0x4c3c2c,
    dining: 0x47372a,
    kitchen: 0x4d5059,
    nook: 0x4a4d57,
    bathroom: 0x46525b,
    utility: 0x414753,
    pantry: 0x42454f,
    bedroom: 0x3e3b4b,
    closet: 0x393646,
    stairs: 0x41392f,
});

/* ------------------------------------------------------------------------- *\
 * Small pure drawing helpers
 * ------------------------------------------------------------------------- */

function rotRectPoints(cx, cy, w, h, deg) {
    const a = (deg * Math.PI) / 180;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const hw = w / 2;
    const hh = h / 2;
    return [
        [-hw, -hh],
        [hw, -hh],
        [hw, hh],
        [-hw, hh],
    ].map(([x, y]) => ({ x: cx + x * c - y * s, y: cy + x * s + y * c }));
}

function shortHouseName(name) {
    return String(name || '').replace(/\s*\(H\d[^)]*\)\s*/g, ' ').trim();
}

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
}

/* ------------------------------------------------------------------------- *\
 * SuburbsScene
 * ------------------------------------------------------------------------- */

export class SuburbsScene extends Phaser.Scene {
    constructor() {
        super(SUBURBS_SCENE_KEY);
    }

    create() {
        this.cameras.main.setBackgroundColor('#141b29');

        /* ---------- geometry ---------- */
        this.overworldGeom = buildOverworldGeometry();
        this._floorGeomCache = new Map();

        /* ---------- state ---------- */
        this.mode = 'overworld'; // 'overworld' | 'interior'
        this.house = null;
        this.floorNumber = 0;
        this.geom = this.overworldGeom;
        this.pos = { x: START_SPAWN.x, y: START_SPAWN.y };
        this.aimAngle = -Math.PI / 2; // Start X faces north up the entrance stem
        this.camPos = { x: this.pos.x, y: this.pos.y };
        this.transitioning = false;
        this.paused = false;
        this._snapCamera = true;
        this._lastPrompt = '';
        this._clock = 0;
        this._lastFxDrawMs = -999;
        this._lastPerfMs = -999;
        this._visionCache = { mode: null, x: NaN, y: NaN, angle: NaN, outerPts: null, innerPts: null };

        /* ---------- render layers ---------- */
        this.worldGfx = this.add.graphics().setDepth(0);
        this.overworldRT = null;
        this._interiorRTCache = new Map();
        this._activeInteriorRT = null;
        this.labelLayer = this.add.container(0, 0).setDepth(3);
        this.overlayGfx = this.add.graphics().setDepth(10);
        this.fxGfx = this.add.graphics().setDepth(11);
        this.visionGfx = this.add.graphics().setDepth(12);
        this.playerGfx = this.add.graphics().setDepth(13);

        /* ---------- HUD ---------- */
        this.hud = createSuburbsHud({
            onMenu: () => this._setPaused(true),
            onResume: () => this._setPaused(false),
            onPauseMenu: () => this._goMainMenu(),
        });

        /* ---------- unified input ---------- */
        this.inputController = createInputController(this, {
            getPlayer: () => this.pos,
        });
        this.inputController._lastAimAngle = this.aimAngle;
        // No firearms in the walkthrough — keep the RELOAD pill hidden.
        this.inputController.setReloadVisible(false);

        /* ---------- contextual interact popup (replaces stationary USE) ---------- */
        this.interactPrompt = createInteractPrompt({
            onTrigger: () => {
                if (this.inputController) this.inputController.queueAction('interact');
            },
        });

        /* ---------- initial render ---------- */
        this._renderOverworld();

        /* ---------- camera ---------- */
        this.cameras.main.fadeIn(WALKTHROUGH_TUNING.transitionInMs, 20, 27, 41);

        this.events.once('shutdown', () => this._onShutdown());
    }

    _onShutdown() {
        if (this.inputController) {
            this.inputController.destroy();
            this.inputController = null;
        }
        if (this.interactPrompt) {
            this.interactPrompt.destroy();
            this.interactPrompt = null;
        }
        if (this.hud) {
            this.hud.destroy();
            this.hud = null;
        }
        if (this.labelLayer) {
            this.labelLayer.removeAll(true);
        }
        if (this.overworldRT) {
            this.overworldRT.destroy();
            this.overworldRT = null;
        }
        if (this._interiorRTCache) {
            for (const rt of this._interiorRTCache.values()) {
                try { rt.destroy(); } catch (e) { /* ignore */ }
            }
            this._interiorRTCache.clear();
            this._activeInteriorRT = null;
        }
    }

    /* --------------------------------------------------------------------- *\
     * Floor geometry cache
     * --------------------------------------------------------------------- */

    _getFloorGeom(house, floorNumber) {
        const key = `${house.id}:${floorNumber}`;
        if (!this._floorGeomCache.has(key)) {
            const plan = getFloorPlan(house.template, house.mirrored);
            this._floorGeomCache.set(key, buildFloorGeometry(plan, floorNumber, INTERIOR_SCALE));
        }
        return this._floorGeomCache.get(key);
    }

    /* --------------------------------------------------------------------- *\
     * Update loop
     * --------------------------------------------------------------------- */

    update(time, delta) {
        const dt = Math.min(delta, 50) / 1000;
        this._clock += dt;
        if (!this.inputController) return;
        const frame = this.inputController.update();

        // Pause toggle (Esc / PAUSE pill)
        if (frame.pause) {
            this._setPaused(!this.paused);
        }
        if (this.paused) {
            this._updateHud();
            return;
        }

        if (this.transitioning) {
            this._updateHud();
            return;
        }

        // --- Movement (keyboard / left stick) ---
        const moving = Math.abs(frame.moveX) > 0.01 || Math.abs(frame.moveY) > 0.01;
        if (moving) {
            const speed = this.mode === 'overworld'
                ? WALKTHROUGH_TUNING.overworldSpeed
                : WALKTHROUGH_TUNING.interiorSpeed;
            const dx = frame.moveX * speed * dt;
            const dy = frame.moveY * speed * dt;
            const next = this.mode === 'overworld'
                ? moveOnOverworld(this.overworldGeom, this.pos.x, this.pos.y, dx, dy, PLAYER_RADIUS)
                : moveOnFloor(this.geom, this.pos.x, this.pos.y, dx, dy, PLAYER_RADIUS);
            this.pos.x = next.x;
            this.pos.y = next.y;
        }

        // --- Aim (right stick / mouse): only adopt when actively aiming ---
        if (frame.isAiming) {
            this.aimAngle = frame.aimAngle;
        } else if (moving) {
            // Face travel direction when nobody is aiming.
            this.aimAngle = Math.atan2(frame.moveY, frame.moveX);
        }

        // --- USE (F key / USE button) ---
        if (frame.interact) {
            this._handleInteract();
        }

        // --- PACK pill / Tab ---
        if (frame.toggleInventory) {
            if (this.hud) this.hud.toast('PACK — empty (architecture pass · no loot yet)', 'info');
        }

        this._updateCamera(dt);
        this._drawDynamic(time);
        // Redraw handles fx/cone/player each frame; only update HUD when text changes.
        this._updateHud();
        if (this.hud && this.hud.setPerf && time - this._lastPerfMs >= 450) {
            this._lastPerfMs = time;
            const fps = Math.round((this.game && this.game.loop && this.game.loop.actualFps) || 0);
            const rType = this.game && this.game.renderer && this.game.renderer.type;
            const rName = rType === Phaser.WEBGL ? 'WEBGL' : (rType === Phaser.CANVAS ? 'CANVAS' : 'OTHER');
            const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) ? window.devicePixelRatio.toFixed(1) : '1';
            const vw = Math.round(this.scale.width);
            const vh = Math.round(this.scale.height);
            this.hud.setPerf(`${fps} FPS · ${rName} · ${vw}x${vh} @${dpr}x · ${this.mode.toUpperCase()}`);
        }
    }

    /* --------------------------------------------------------------------- *\
     * Interaction (interact): enter house / stairs / exit
     * --------------------------------------------------------------------- */

    /**
     * Descriptor for the Contextual Interact Popup Pill — null when nothing is
     * in range. Overworld doors → OPEN/ENTER, stairs → GO UPSTAIRS/DOWNSTAIRS,
     * exterior exits → EXIT · SUBURBS.
     */
    _currentInteractTarget() {
        if (this.transitioning) return null;
        if (this.mode === 'overworld') {
            const portal = findNearbyOverworldPortal(this.pos.x, this.pos.y);
            if (!portal) return null;
            if (portal.exit === 'garage') {
                return { kind: 'door', action: 'enter', label: `${portal.house} GARAGE` };
            }
            if (portal.exit === 'back') {
                return { kind: 'door', action: 'open', label: `${portal.house} BACK DOOR` };
            }
            return { kind: 'door', action: 'open', label: `${portal.house} FRONT DOOR` };
        }
        const p = findNearbyFloorPortal(this.geom, this.pos.x, this.pos.y);
        if (!p) return null;
        if (p.kind === 'stairs') {
            return { kind: 'stairs', direction: p.direction === 'down' ? 'down' : 'up' };
        }
        return { kind: 'exit', label: 'SUBURBS' };
    }

    _syncInteractPrompt() {
        if (!this.interactPrompt) return;
        if (this.paused || this.transitioning) {
            this.interactPrompt.hide();
            return;
        }
        this.interactPrompt.setTarget(this._currentInteractTarget());
    }

    _handleInteract() {
        if (this.mode === 'overworld') {
            const portal = findNearbyOverworldPortal(this.pos.x, this.pos.y);
            if (portal) this._enterHouse(portal.house, portal.exit);
            return;
        }
        const p = findNearbyFloorPortal(this.geom, this.pos.x, this.pos.y);
        if (!p) return;
        if (p.kind === 'stairs') {
            this._switchFloor(this.house, p.target.floor, p.targetPx);
        } else if (p.kind === 'exterior') {
            this._exitHouse(p.exit);
        }
    }

    _enterHouse(houseId, exit) {
        const house = HOUSES.find((h) => h.id === houseId);
        if (!house) return;
        const p = house.portals[exit];
        if (!p) return;
        const geom = this._getFloorGeom(house, 1);
        let arrival = { x: p.spawn.x * INTERIOR_SCALE, y: p.spawn.y * INTERIOR_SCALE };
        if (!isFloorWalkable(geom, arrival.x, arrival.y, PLAYER_RADIUS)) {
            const match = geom.portals.find((q) => q.kind === 'exterior' && q.exit === exit);
            if (match) arrival = { x: match.standPx.x, y: match.standPx.y };
        }
        this._transition(() => {
            this.mode = 'interior';
            this.house = house;
            this.floorNumber = 1;
            this.geom = geom;
            this.pos = { x: arrival.x, y: arrival.y };
            this._renderInterior();
        });
    }

    _switchFloor(house, floorNumber, targetPx) {
        const geom = this._getFloorGeom(house, floorNumber);
        let arrival = { x: targetPx.x, y: targetPx.y };
        if (!isFloorWalkable(geom, arrival.x, arrival.y, PLAYER_RADIUS)) {
            const stairs = geom.portals.find((q) => q.kind === 'stairs');
            if (stairs) arrival = { x: stairs.standPx.x, y: stairs.standPx.y };
        }
        this._transition(() => {
            this.floorNumber = floorNumber;
            this.geom = geom;
            this.pos = { x: arrival.x, y: arrival.y };
            this._renderInterior();
        });
    }

    _exitHouse(exit) {
        if (!this.house) return;
        const house = this.house;
        const pt = findExteriorExitPoint(this.overworldGeom, house, exit, PLAYER_RADIUS);
        if (!pt) return;
        this._transition(() => {
            this.mode = 'overworld';
            this.house = null;
            this.floorNumber = 0;
            this.geom = this.overworldGeom;
            this.pos = { x: pt.x, y: pt.y };
            this._renderOverworld();
        });
    }

    /** NES TMNT-style fade transition: fade out → swap state → fade in. */
    _transition(swapFn) {
        if (this.transitioning) return;
        this.transitioning = true;
        const cam = this.cameras.main;
        if (this.inputController) this.inputController.setTouchMove(0, 0);
        cam.fadeOut(WALKTHROUGH_TUNING.transitionOutMs, 20, 27, 41);
        this.time.delayedCall(WALKTHROUGH_TUNING.transitionOutMs, () => {
            swapFn();
            this._snapCamera = true;
            this._lastPrompt = '';
            this._updateHud();
            cam.fadeIn(WALKTHROUGH_TUNING.transitionInMs, 20, 27, 41);
            this.time.delayedCall(WALKTHROUGH_TUNING.transitionInMs, () => {
                this.transitioning = false;
            });
        });
    }

    _setPaused(paused) {
        this.paused = !!paused;
        if (this.inputController) this.inputController.setTouchMove(0, 0);
        if (this.hud) this.hud.setPaused(this.paused);
        this._lastPrompt = '';
        this._updateHud();
    }

    _goMainMenu() {
        // If we were booted via /?level=suburbs, drop the query param first so the
        // Main Menu doesn't immediately redirect back into the walkthrough.
        try {
            const url = new URL(window.location.href);
            if (url.searchParams.get('level') === 'suburbs') {
                url.searchParams.delete('level');
                window.history.replaceState(null, '', url.pathname + url.search + url.hash);
            }
        } catch (e) { /* history unavailable — ignore */ }
        this.scene.start('MainMenuScene');
    }

    /* --------------------------------------------------------------------- *\
     * Camera
     * --------------------------------------------------------------------- */

    _updateCamera(dt) {
        const cam = this.cameras.main;
        const vw = this.scale.width;
        const vh = this.scale.height;
        const zoom = Math.max(
            vw / WALKTHROUGH_TUNING.visibleWidth,
            vh / WALKTHROUGH_TUNING.visibleHeight
        );
        cam.setZoom(zoom);

        const bounds = this.mode === 'overworld'
            ? { w: SUBURBS_DIMENSIONS.width, h: SUBURBS_DIMENSIONS.height }
            : { w: this.geom.widthPx, h: this.geom.heightPx };

        if (this._snapCamera) {
            this.camPos.x = this.pos.x;
            this.camPos.y = this.pos.y;
            this._snapCamera = false;
        } else {
            const k = 1 - Math.exp(-12 * dt);
            this.camPos.x += (this.pos.x - this.camPos.x) * k;
            this.camPos.y += (this.pos.y - this.camPos.y) * k;
        }

        const halfW = vw / (2 * zoom);
        const halfH = vh / (2 * zoom);
        let sx;
        let sy;
        if (bounds.w <= halfW * 2) sx = (bounds.w - halfW * 2) / 2;
        else sx = clamp(this.camPos.x - halfW, 0, bounds.w - halfW * 2);
        if (bounds.h <= halfH * 2) sy = (bounds.h - halfH * 2) / 2;
        else sy = clamp(this.camPos.y - halfH, 0, bounds.h - halfH * 2);

        cam.setScroll(sx, sy);
    }

    /* --------------------------------------------------------------------- *\
     * HUD
     * --------------------------------------------------------------------- */

    _updateHud() {
        if (!this.hud) return;
        this._syncInteractPrompt();
        if (this.mode === 'overworld') {
            const near = findNearbyOverworldPortal(this.pos.x, this.pos.y);
            const sub = near
                ? `${near.house} · ${near.exit.toUpperCase()} DOOR · ${near.template.toUpperCase()}`
                : 'OVERWORLD · START X · NO ENEMIES · NO LOOT';
            this.hud.update({ title: 'SUBURBS CUL-DE-SAC', sub });
        } else {
            const room = roomAtPixel(this.geom, this.pos.x, this.pos.y);
            const roomLabel = room ? room.label.toUpperCase() : 'HALL';
            this.hud.update({
                title: `${this.house.id} · ${this.floorNumber}F · ${roomLabel}`,
                sub: `${shortHouseName(this.house.name).toUpperCase()} · ${String(this.geom.label || `Floor ${this.floorNumber}`).toUpperCase()}${this.house.mirrored ? ' · MIRRORED' : ''}`,
            });
        }
    }

    /* --------------------------------------------------------------------- *\
     * Labels
     * --------------------------------------------------------------------- */

    _addLabel(x, y, text, opts = {}) {
        const t = this.add.text(x, y, text, {
            fontFamily: opts.font || '"JetBrains Mono", monospace',
            fontSize: `${opts.size || 11}px`,
            color: opts.color || '#d8cdb8',
            fontStyle: opts.bold ? 'bold' : 'normal',
            align: 'center',
            resolution: 2,
        });
        t.setOrigin(0.5, 0.5);
        t.setAlpha(opts.alpha == null ? 0.6 : opts.alpha);
        t.setDepth(3);
        this.labelLayer.add(t);
        return t;
    }

    _clearLabels() {
        this.labelLayer.removeAll(true);
    }

    /* --------------------------------------------------------------------- *\
     * OVERWORLD RENDER
     * --------------------------------------------------------------------- */

    _renderOverworld() {
        if (this._activeInteriorRT) {
            this._activeInteriorRT.setVisible(false);
            this._activeInteriorRT = null;
        }
        const g = this.worldGfx;
        g.clear();
        this.fxGfx.clear();
        this.visionGfx.clear();
        this._clearLabels();
        this._lastFxDrawMs = -999;
        this._visionCache.mode = null;

        const W = SUBURBS_DIMENSIONS.width;
        const H = SUBURBS_DIMENSIONS.height;

        // Bake the 402-tree / 50k-triangle static overworld vector art ONCE into a single RenderTexture
        // so mobile GPUs draw 2 triangles per frame instead of re-tessellating 1,400+ circles at 60fps.
        if (!this.overworldRT) {
            g.setVisible(true);
            // --- base twilight + lawn field between forest bands
            g.fillStyle(PAL.indigo, 1);
            g.fillRect(0, 0, W, H);
            g.fillStyle(PAL.lawnDark, 1);
            g.fillRect(200, 140, 2000, 2040);

            // --- per-house yard patches (slightly lighter lawn)
            g.fillStyle(PAL.lawn, 1);
            for (const h of HOUSES) {
                const f = h.footprint;
                g.fillRect(f.x - 46, f.y - 46, f.w + 92, f.h + 92);
            }

            // --- roads: keyhole cul-de-sac bulb + entrance stem + south cross-road
            this._drawRoads(g);

            // --- driveways
            for (const h of HOUSES) {
                const pts = h.driveway.map(([x, y]) => ({ x, y }));
                g.fillStyle(PAL.concrete, 1);
                g.fillPoints(pts, true);
                g.lineStyle(3, PAL.curb, 0.55);
                g.strokePoints(pts, true);
            }

            // --- forest floor bands + trees
            g.fillStyle(PAL.forest, 1);
            g.fillRect(0, 0, 200, H);
            g.fillRect(2200, 0, 200, H);
            g.fillRect(0, 0, W, 140);
            this._drawForest(g);

            // --- center island
            this._drawIsland(g);

            // --- plane crash debris field (fuselage static; flames are dynamic)
            this._drawCrashSite(g);

            // --- houses
            this._drawHouses(g);

            // --- parked vehicles
            this._drawVehicles(g);

            if (this.add && typeof this.add.renderTexture === 'function') {
                this.overworldRT = this.add.renderTexture(0, 0, W, H).setOrigin(0, 0).setDepth(0);
                this.overworldRT.draw(g, 0, 0);
                g.clear();
                g.setVisible(false);
            }
        } else {
            // Instant return to overworld: re-show cached texture & re-add lightweight labels
            this.overworldRT.setVisible(true);
            g.setVisible(false);
            this._drawCrashSiteLabelsOnly();
            this._drawHouseLabelsOnly();
        }

        // --- twilight dusk overlay (static, above world art)
        const og = this.overlayGfx;
        og.clear();
        og.fillStyle(PAL.indigo, WALKTHROUGH_TUNING.overlayAlphaOverworld);
        og.fillRect(-200, -200, W + 400, H + 400);

        this._applyCameraOnce();
        this._updateHud();
    }

    _drawCrashSiteLabelsOnly() {
        this._addLabel(CRASH_SITE.center.x, CRASH_SITE.center.y + 42, 'PLANE CRASH · JET-FUEL FIRE', {
            size: 11,
            color: '#ff9a4a',
            alpha: 0.9,
            bold: true,
        });
    }

    _drawHouseLabelsOnly() {
        for (const h of HOUSES) {
            const f = h.footprint;
            this._addLabel(f.x + f.w / 2, f.y + f.h / 2 - 8, h.id, {
                size: 16,
                color: '#f4e9d4',
                alpha: 0.92,
                bold: true,
            });
            this._addLabel(f.x + f.w / 2, f.y + f.h / 2 + 12, (h.subtitle || h.role || '').toUpperCase(), {
                size: 9,
                color: '#d8ccb4',
                alpha: 0.65,
            });
        }
    }

    _drawRoads(g) {
        const W = SUBURBS_DIMENSIONS.width;
        const bulb = { x: CENTER_ISLAND.x, y: CENTER_ISLAND.y, r: 540 };

        // Curb rings first (wider), then asphalt.
        g.fillStyle(PAL.curb, 1);
        g.fillCircle(bulb.x, bulb.y, bulb.r + 14);
        g.fillRect(1066, 1480, 268, 850);
        g.fillRect(0, 2166, W, 178);

        g.fillStyle(PAL.asphalt, 1);
        g.fillCircle(bulb.x, bulb.y, bulb.r);
        g.fillRect(1080, 1480, 240, 850);
        g.fillRect(0, 2180, W, 150);

        // Central asphalt tone ring inside the bulb + entrance apron.
        g.fillStyle(PAL.asphaltLit, 0.55);
        g.fillCircle(bulb.x, bulb.y, 180);

        // Dashed center lines: entrance stem + south cross-road.
        g.fillStyle(PAL.curb, 0.55);
        for (let y = 1500; y < 2180; y += 48) {
            g.fillRect(1197, y, 6, 26);
        }
        for (let x = 20; x < W - 20; x += 58) {
            g.fillRect(x, 2252, 30, 6);
        }
        // Inner dashed ring on the bulb.
        for (let i = 0; i < 28; i++) {
            const a = (i / 28) * Math.PI * 2;
            const rx = bulb.x + Math.cos(a) * 500;
            const ry = bulb.y + Math.sin(a) * 500;
            g.fillCircle(rx, ry, 4);
        }
    }

    _drawForest(g) {
        const trees = SUBURBS_CUL_DE_SAC.overworld.forest.trees || [];
        for (const t of trees) {
            g.fillStyle(PAL.forest, 1);
            g.fillCircle(t.x + 5, t.y + 6, t.r);
            g.fillStyle(PAL.forestCanopy, 1);
            g.fillCircle(t.x, t.y, t.r);
            g.fillStyle(PAL.forestCanopyLit, 0.8);
            g.fillCircle(t.x - t.r * 0.22, t.y - t.r * 0.24, t.r * 0.56);
            if (t.kind === 'pine') {
                g.fillStyle(PAL.forestCanopyLit, 0.35);
                g.fillCircle(t.x, t.y - t.r * 0.15, t.r * 0.3);
            }
        }
    }

    _drawIsland(g) {
        const isl = CENTER_ISLAND;
        // Island curb + lit grass
        g.fillStyle(PAL.curb, 1);
        g.fillCircle(isl.x, isl.y, isl.radius + 10);
        g.fillStyle(PAL.lawnLit, 1);
        g.fillCircle(isl.x, isl.y, isl.radius);
        g.fillStyle(PAL.lawn, 0.55);
        g.fillCircle(isl.x - 28, isl.y - 26, isl.radius * 0.62);

        // Hedges (match the collision obstacle rects so visuals == collision)
        for (const ob of isl.obstacles) {
            if (ob.id.includes('hedge')) {
                g.fillStyle(0x1f3527, 1);
                g.fillRect(ob.x, ob.y, ob.w, ob.h);
                g.fillStyle(0x2f4d36, 1);
                g.fillRect(ob.x + 3, ob.y + 3, ob.w - 6, ob.h - 6);
                g.fillStyle(0x3d6144, 0.7);
                g.fillRect(ob.x + 6, ob.y + 5, ob.w - 12, Math.max(3, ob.h * 0.28));
            }
        }

        // Mature oak
        const oak = isl.features.oakTree;
        g.fillStyle(0x000000, 0.35);
        g.fillCircle(oak.x + 8, oak.y + 10, oak.canopyRadius);
        g.fillStyle(PAL.forestCanopy, 1);
        g.fillCircle(oak.x, oak.y, oak.canopyRadius);
        g.fillStyle(PAL.forestCanopyLit, 0.9);
        g.fillCircle(oak.x - 18, oak.y - 16, oak.canopyRadius * 0.6);
        g.fillStyle(0x5a4630, 1);
        g.fillCircle(oak.x, oak.y, oak.trunkRadius);

        // Brick mailboxes (3 across) inside the mailbox obstacle rect
        const mbOb = isl.obstacles.find((o) => o.id === 'island-mailboxes');
        if (mbOb) {
            g.fillStyle(0x6b3a2e, 1);
            g.fillRect(mbOb.x, mbOb.y, mbOb.w, mbOb.h);
            g.fillStyle(0x8a4b3a, 1);
            for (let i = 0; i < 3; i++) {
                g.fillRect(mbOb.x + 4, mbOb.y + 4 + i * 21, mbOb.w - 8, 15);
            }
            g.fillStyle(PAL.amber, 0.85);
            for (let i = 0; i < 3; i++) {
                g.fillRect(mbOb.x + mbOb.w - 8, mbOb.y + 7 + i * 21, 3, 9);
            }
        }

        // Streetlamp post + head (flicker glow drawn dynamically)
        const lamp = isl.features.streetlamp;
        g.fillStyle(0x141a24, 1);
        g.fillCircle(lamp.x, lamp.y, 9);
        g.fillStyle(0x2c3545, 1);
        g.fillCircle(lamp.x, lamp.y, 5);
        g.fillStyle(PAL.amberHot, 1);
        g.fillCircle(lamp.x, lamp.y - 6, 7);
        g.lineStyle(2, PAL.amber, 0.5);
        g.strokeCircle(lamp.x, lamp.y, 14);
        this._addLabel(lamp.x, lamp.y - 26, 'STREETLAMP', { size: 9, color: '#e8a245', alpha: 0.65 });

        // Island scrap
        for (const sc of isl.features.scrap) {
            const pts = rotRectPoints(sc.x, sc.y, 26, 12, sc.rotationDeg || 0);
            g.fillStyle(0x727a88, 1);
            g.fillPoints(pts, true);
        }
    }

    _drawCrashSite(g) {
        const c = CRASH_SITE;
        // Scorch ground
        g.fillStyle(0x0f131c, 0.75);
        g.fillEllipse(c.center.x, c.center.y, 1080, 210);
        g.fillStyle(0x1a1f2b, 0.6);
        g.fillEllipse(c.center.x, c.center.y, 760, 150);

        // Tail section (left)
        const tailPts = c.tail.poly.map(([x, y]) => ({ x, y }));
        g.fillStyle(0x6d7482, 1);
        g.fillPoints(tailPts, true);
        g.lineStyle(3, 0x9aa2b0, 0.7);
        g.strokePoints(tailPts, true);
        // Tail fin
        const fin = c.tail.obstacles[0];
        g.fillStyle(0x8b93a1, 1);
        g.fillPoints(
            [
                { x: fin.x + 6, y: fin.y + fin.h },
                { x: fin.x + fin.w * 0.55, y: fin.y },
                { x: fin.x + fin.w, y: fin.y + fin.h * 0.35 },
                { x: fin.x + fin.w - 6, y: fin.y + fin.h },
            ],
            true
        );
        // Tail fuselage body
        const tf = c.tail.obstacles[1];
        g.fillStyle(0x7d8593, 1);
        g.fillRect(tf.x, tf.y + 8, tf.w, tf.h - 16);
        g.fillStyle(0x1c2331, 0.9);
        for (let i = 0; i < 5; i++) g.fillRect(tf.x + 26 + i * 42, tf.y + 28, 18, 12);

        // Fuselage (center, burning — blocks exit circle)
        const fus = c.fuselage;
        const fusPts = fus.poly.map(([x, y]) => ({ x, y }));
        g.fillStyle(0x8d94a2, 1);
        g.fillPoints(fusPts, true);
        g.lineStyle(3, 0xc0c6d2, 0.65);
        g.strokePoints(fusPts, true);
        // Cabin window band + torn hull stripes
        g.fillStyle(0x18202e, 1);
        g.fillRect(fus.x - 120, fus.y - 6, fus.w - 60, 26);
        g.fillStyle(0x2b3345, 1);
        for (let i = 0; i < 9; i++) g.fillRect(fus.x - 106 + i * 38, fus.y - 2, 22, 18);
        g.fillStyle(0xb84a22, 0.85);
        g.fillRect(fus.x - 150, fus.y + 40, fus.w - 60, 10);
        g.fillStyle(0x141b29, 0.9);
        g.fillRect(fus.x - 184, fus.y - 40, 46, 36);

        // Nose & debris (right)
        const nose = c.nose;
        const nosePts = nose.poly.map(([x, y]) => ({ x, y }));
        g.fillStyle(0x7f8795, 1);
        g.fillPoints(nosePts, true);
        g.lineStyle(3, 0xb0b7c4, 0.6);
        g.strokePoints(nosePts, true);
        g.fillStyle(0x16202e, 1);
        g.fillRect(nose.x + 120, nose.y - 38, 110, 24);
        for (const d of nose.debris || []) {
            const pts = rotRectPoints(d.x, d.y, d.kind === 'wing-panel' ? 70 : 40, d.kind === 'wing-panel' ? 22 : 26, d.rotationDeg || 0);
            g.fillStyle(0x6a7280, 1);
            g.fillPoints(pts, true);
        }

        this._addLabel(c.center.x, c.center.y - 96, 'PLANE CRASH · JET-FUEL FIRE', {
            size: 12,
            color: '#ff9a4d',
            alpha: 0.85,
            bold: true,
        });
    }

    _drawHouses(g) {
        for (const h of HOUSES) {
            const f = h.footprint;
            const x = f.x;
            const y = f.y;
            const w = f.w;
            const hh = f.h;

            // Ground shadow
            g.fillStyle(0x000000, 0.38);
            g.fillRect(x + 10, y + 12, w, hh);
            // Siding body
            g.fillStyle(PAL.siding, 1);
            g.fillRect(x, y, w, hh);
            // Roof plane
            g.fillStyle(PAL.roof, 1);
            g.fillRect(x + 10, y + 10, w - 20, hh - 20);
            g.lineStyle(3, 0x2a3348, 1);
            g.strokeRect(x, y, w, hh);
            // Roof ridge line along long axis
            g.lineStyle(3, 0x2f3a54, 0.9);
            if (w >= hh) {
                g.lineBetween(x + 18, y + hh / 2, x + w - 18, y + hh / 2);
                g.lineStyle(2, 0x111827, 0.8);
                g.lineBetween(x + w / 2, y + 14, x + w / 2, y + hh - 14);
            } else {
                g.lineBetween(x + w / 2, y + 18, x + w / 2, y + hh - 18);
                g.lineStyle(2, 0x111827, 0.8);
                g.lineBetween(x + 14, y + hh / 2, x + w - 14, y + hh / 2);
            }

            // Damaged houses: debris patches on the roof
            if ((h.flags || []).length) {
                g.fillStyle(0x101622, 0.9);
                g.fillRect(x + w * 0.18, y + hh * 0.2, w * 0.3, hh * 0.22);
                g.fillStyle(0x4a5264, 0.9);
                g.fillRect(x + w * 0.55, y + hh * 0.55, w * 0.24, hh * 0.18);
                g.lineStyle(2, 0x0b111c, 0.8);
                g.lineBetween(x + w * 0.2, y + hh * 0.22, x + w * 0.46, y + hh * 0.42);
            }

            // Entry markers: front (bright amber), garage (wide amber slab), back (dim)
            const pFront = h.portals.front;
            const pGarage = h.portals.garage;
            const pBack = h.portals.back;
            if (pGarage) {
                // Garage door slab sits on the footprint edge at the garage portal.
                const horiz = pGarage.y === y || pGarage.y === y + hh;
                g.fillStyle(PAL.amber, 0.95);
                if (horiz) g.fillRect(pGarage.x - 26, pGarage.y - 5, 52, 10);
                else g.fillRect(pGarage.x - 5, pGarage.y - 26, 10, 52);
                // gentle glow
                g.fillStyle(PAL.amber, 0.16);
                if (horiz) g.fillRect(pGarage.x - 40, pGarage.y - 16, 80, 32);
                else g.fillRect(pGarage.x - 16, pGarage.y - 40, 32, 80);
            }
            if (pFront) {
                g.fillStyle(PAL.amberHot, 1);
                g.fillCircle(pFront.x, pFront.y, 7);
                g.fillStyle(PAL.amber, 0.22);
                g.fillCircle(pFront.x, pFront.y, 20);
            }
            if (pBack) {
                g.fillStyle(PAL.amber, 0.6);
                g.fillCircle(pBack.x, pBack.y, 4);
            }

            // House ID + name
            this._addLabel(x + w / 2, y + hh / 2 - 12, h.id, {
                size: 28,
                color: '#f4e9d4',
                alpha: 0.82,
                bold: true,
                font: '"Barlow Condensed", sans-serif',
            });
            this._addLabel(x + w / 2, y + hh / 2 + 16, shortHouseName(h.name).toUpperCase(), {
                size: 10,
                color: '#c8bda6',
                alpha: 0.6,
            });
            if (pFront) this._addLabel(pFront.x, pFront.y + (pFront.y === y ? -16 : 16), 'FRONT', { size: 9, color: '#e8a245', alpha: 0.8, bold: true });
            if (pGarage) this._addLabel(pGarage.x, pGarage.y + (pGarage.y === y ? -16 : 16), 'GARAGE', { size: 9, color: '#e8a245', alpha: 0.8, bold: true });
            if (pBack) this._addLabel(pBack.x, pBack.y + (pBack.y === y ? -14 : 14), 'BACK', { size: 8, color: '#b8935a', alpha: 0.7 });
        }
    }

    _drawVehicles(g) {
        for (const v of VEHICLES) {
            const len = v.kind === 'minivan' ? 104 : 88;
            const wid = v.kind === 'minivan' ? 48 : 40;
            const body = g.fillStyle;
            const colors = { sedan: 0x4a5368, hatchback: 0x5a4a52, minivan: 0x3f4d5c };
            // shadow
            g.fillStyle(0x000000, 0.35);
            g.fillPoints(rotRectPoints(v.x + 4, v.y + 6, len, wid, v.rotationDeg), true);
            // body
            g.fillStyle(colors[v.kind] || 0x4a5368, 1);
            g.fillPoints(rotRectPoints(v.x, v.y, len, wid, v.rotationDeg), true);
            // roof/cabin
            g.fillStyle(0x1c2433, 0.95);
            g.fillPoints(rotRectPoints(v.x - 4, v.y, len * 0.52, wid * 0.74, v.rotationDeg), true);
            // windshield highlight
            g.fillStyle(0x7f8ca3, 0.55);
            g.fillPoints(rotRectPoints(v.x + len * 0.26, v.y, len * 0.12, wid * 0.62, v.rotationDeg), true);
            // wheels
            const rad = (v.rotationDeg * Math.PI) / 180;
            const c = Math.cos(rad);
            const s = Math.sin(rad);
            g.fillStyle(0x0c1018, 1);
            for (const [lx, ly] of [
                [len * 0.3, wid * 0.52],
                [len * 0.3, -wid * 0.52],
                [-len * 0.3, wid * 0.52],
                [-len * 0.3, -wid * 0.52],
            ]) {
                g.fillCircle(v.x + lx * c - ly * s, v.y + lx * s + ly * c, 7);
            }
            void body;
        }
    }

    /* --------------------------------------------------------------------- *\
     * INTERIOR RENDER
     * --------------------------------------------------------------------- */

    _renderInterior() {
        if (this.overworldRT) this.overworldRT.setVisible(false);
        if (this._activeInteriorRT) {
            this._activeInteriorRT.setVisible(false);
            this._activeInteriorRT = null;
        }
        const g = this.worldGfx;
        g.clear();
        this.fxGfx.clear();
        this.visionGfx.clear();
        this._clearLabels();
        this._lastFxDrawMs = -999;
        this._visionCache.mode = null;

        const geom = this.geom;
        const W = geom.widthPx;
        const H = geom.heightPx;
        const rtKey = `${this.house ? this.house.id : 'h'}:${this.floorNumber}`;
        const cachedRT = this._interiorRTCache.get(rtKey);

        // Room nameplates + portal labels (lightweight, always refreshed per floor)
        for (const room of geom.rooms) {
            let bestPart = room.partsPx[0];
            let bestArea = 0;
            for (const part of room.partsPx) {
                const area = part[2] * part[3];
                if (area > bestArea) {
                    bestArea = area;
                    bestPart = part;
                }
            }
            const cx = bestPart[0] + bestPart[2] / 2;
            const cy = bestPart[1] + bestPart[3] / 2;
            const fits = bestPart[2] > 70 && bestPart[3] > 34;
            if (fits) {
                this._addLabel(cx, cy, room.label.toUpperCase(), {
                    size: bestPart[2] < 110 ? 9 : 11,
                    color: '#e4d8c1',
                    alpha: 0.5,
                    bold: true,
                });
                this._addLabel(cx, cy + 14, `(${room.w}×${room.h} FT)`, {
                    size: 8,
                    color: '#b9ad97',
                    alpha: 0.38,
                });
            }
        }
        for (const p of geom.portals) {
            const sx = p.standPx.x;
            const sy = p.standPx.y;
            if (p.kind === 'stairs') {
                const dirUp = p.direction === 'up';
                this._addLabel(sx, sy + (dirUp ? 42 : 58), dirUp ? 'STAIRS UP ▲' : 'STAIRS DOWN ▼', {
                    size: 10,
                    color: '#ffb347',
                    alpha: 0.95,
                    bold: true,
                });
            } else {
                const label = `${(p.label || 'Exit').toUpperCase()} · EXIT`;
                this._addLabel(sx, sy - 16, label, {
                    size: 10,
                    color: '#ffb347',
                    alpha: 0.95,
                    bold: true,
                });
            }
        }

        // Bake static interior floor tiles, walls, doorways & stair treads ONCE per house floor
        // into a cached RenderTexture so interiors run at 60-90 FPS on mobile WebGL (2 triangles/frame).
        if (cachedRT) {
            cachedRT.setVisible(true);
            this._activeInteriorRT = cachedRT;
            g.setVisible(false);
        } else {
            g.setVisible(true);
            // Exterior void
            g.fillStyle(PAL.interiorVoid, 1);
            g.fillRect(0, 0, W, H);

            // ---- room floor tints
            for (const room of geom.rooms) {
                const tint = ROOM_TINTS[room.type] != null ? ROOM_TINTS[room.type] : 0x40444f;
                for (const [px, py, pw, ph] of room.partsPx) {
                    g.fillStyle(tint, 1);
                    g.fillRect(px, py, pw, ph);
                    g.lineStyle(1, 0x000000, 0.28);
                    g.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
                    if (room.type === 'kitchen' || room.type === 'bathroom' || room.type === 'nook' || room.type === 'utility') {
                        g.lineStyle(1, 0xffffff, 0.045);
                        for (let x = px + geom.scale; x < px + pw; x += geom.scale) g.lineBetween(x, py, x, py + ph);
                        for (let y = py + geom.scale; y < py + ph; y += geom.scale) g.lineBetween(px, y, px + pw, y);
                    } else if (room.type === 'living' || room.type === 'dining' || room.type === 'foyer' || room.type === 'hall' || room.type === 'bedroom') {
                        g.lineStyle(1, 0x000000, 0.09);
                        for (let y = py + geom.scale * 1.5; y < py + ph; y += geom.scale * 1.5) g.lineBetween(px, y, px + pw, y);
                    }
                }
            }

            // ---- door thresholds (cut gaps already carved in walls)
            for (const o of geom.openings) {
                if (o.group === 'exterior') continue;
                const half = o.spanPx / 2;
                g.lineStyle(2, 0xd7b27a, 0.4);
                if (o.orient === 'h') {
                    g.lineBetween(o.cx - half, o.cy, o.cx + half, o.cy);
                } else {
                    g.lineBetween(o.cx, o.cy - half, o.cx, o.cy + half);
                }
            }

            // ---- walls: dark body pass, then a crisp light top edge
            const wallPx = Math.max(6, Math.round(WALL_THICKNESS_FT * geom.scale * 2));
            g.lineStyle(wallPx + 4, 0x0e1420, 1);
            for (const s of geom.wallSegments) g.lineBetween(s.x1, s.y1, s.x2, s.y2);
            g.lineStyle(Math.max(3, wallPx - 3), 0x99a2b6, 1);
            for (const s of geom.wallSegments) g.lineBetween(s.x1, s.y1, s.x2, s.y2);
            g.fillStyle(0x0e1420, 1);
            for (const s of geom.wallSegments) {
                g.fillCircle(s.x1, s.y1, (wallPx + 4) / 2);
                g.fillCircle(s.x2, s.y2, (wallPx + 4) / 2);
            }
            g.fillStyle(0x99a2b6, 1);
            for (const s of geom.wallSegments) {
                g.fillCircle(s.x1, s.y1, (wallPx - 3) / 2);
                g.fillCircle(s.x2, s.y2, (wallPx - 3) / 2);
            }

            // ---- portals: exterior doors + stairwells
            for (const p of geom.portals) {
                const sx = p.standPx.x;
                const sy = p.standPx.y;
                if (p.kind === 'stairs') {
                    const dirUp = p.direction === 'up';
                    g.fillStyle(0x2a2219, 0.9);
                    g.fillRect(sx - 26, sy - 28, 52, 56);
                    g.lineStyle(2, 0xd7b27a, 0.85);
                    for (let i = 0; i < 4; i++) {
                        const yy = sy - 20 + i * 13;
                        g.lineBetween(sx - 20, yy, sx + 20, yy);
                    }
                    g.lineStyle(3, PAL.amber, 1);
                    g.strokeRect(sx - 26, sy - 28, 52, 56);
                    const arrowY = dirUp ? sy - 42 : sy + 42;
                    g.fillStyle(PAL.amberHot, 1);
                    if (dirUp) {
                        g.fillTriangle(sx - 9, arrowY + 8, sx + 9, arrowY + 8, sx, arrowY - 6);
                    } else {
                        g.fillTriangle(sx - 9, arrowY - 8, sx + 9, arrowY - 8, sx, arrowY + 6);
                    }
                    continue;
                }

                const open = geom.openings.find((o) => o.id === p.id);
                if (open) {
                    const half = open.spanPx / 2;
                    g.lineStyle(Math.min(12, open.spanPx * 0.7), PAL.amber, 0.95);
                    if (open.orient === 'h') g.lineBetween(open.cx - half, open.cy, open.cx + half, open.cy);
                    else g.lineBetween(open.cx, open.cy - half, open.cx, open.cy + half);
                } else {
                    g.fillStyle(PAL.amber, 1);
                    g.fillCircle(p.px.x, p.px.y, 8);
                }
                g.lineStyle(2, PAL.amber, 0.7);
                g.strokeCircle(sx, sy, 18);
            }

            if (this.add && typeof this.add.renderTexture === 'function') {
                const pad = 64;
                const rt = this.add.renderTexture(-pad, -pad, W + pad * 2, H + pad * 2).setOrigin(0, 0).setDepth(0);
                rt.draw(g, pad, pad);
                this._interiorRTCache.set(rtKey, rt);
                this._activeInteriorRT = rt;
                g.clear();
                g.setVisible(false);
            }
        }

        // ---- dusk overlay
        const og = this.overlayGfx;
        og.clear();
        og.fillStyle(PAL.indigo, WALKTHROUGH_TUNING.overlayAlphaInterior);
        og.fillRect(-600, -600, W + 1200, H + 1200);

        this._applyCameraOnce();
        this._updateHud();
    }

    _applyCameraOnce() {
        // Snap the camera to the player immediately after a mode/floor swap.
        this._snapCamera = true;
        this._updateCamera(1);
        this._drawDynamic(this._clock * 1000);
    }

    /* --------------------------------------------------------------------- *\
     * Dynamic layer: vision cone, player, flames, lamp flicker
     * --------------------------------------------------------------------- */

    _drawDynamic(time) {
        const fx = this.fxGfx;
        const vg = this.visionGfx;
        const pg = this.playerGfx;
        vg.clear();
        pg.clear();

        const x = this.pos.x;
        const y = this.pos.y;

        // Throttle overworld flame/lamp flicker redraws to ~15 Hz (saves 4x mobile GPU uploads)
        if (this.mode === 'overworld' && (time - this._lastFxDrawMs >= 66 || this._lastFxDrawMs < 0)) {
            this._lastFxDrawMs = time;
            fx.clear();
            // --- flickering sodium-vapor streetlamp glow
            const lamp = CENTER_ISLAND.features.streetlamp;
            const flick = 0.85 + 0.15 * Math.sin(time * 0.006) * Math.sin(time * 0.017 + 1.3);
            for (let i = 2; i >= 1; i--) {
                fx.fillStyle(PAL.amber, 0.065 * flick * i);
                fx.fillCircle(lamp.x, lamp.y, 95 * i * flick);
            }
            // porch lights
            for (const pool of SUBURBS_CUL_DE_SAC.overworld.lightPools) {
                if (pool.kind === 'porch-light') {
                    fx.fillStyle(PAL.amber, 0.12);
                    fx.fillCircle(pool.x, pool.y, 26);
                }
            }
            // --- jet-fuel flames on the crash fuselage (flicker)
            const fus = CRASH_SITE.fuselage;
            for (let i = 0; i < 7; i++) {
                const fx0 = fus.x - 160 + i * 52;
                const ph = time * 0.011 + i * 1.7;
                const h = 26 + 18 * Math.abs(Math.sin(ph)) + 8 * Math.sin(ph * 2.3);
                const w = 15 + 5 * Math.sin(ph * 1.9);
                fx.fillStyle(PAL.fire, 0.55 + 0.2 * Math.sin(ph * 3.1));
                fx.fillTriangle(fx0 - w, fus.y + 8, fx0 + w, fus.y + 8, fx0 + Math.sin(ph) * 6, fus.y - h);
                fx.fillStyle(PAL.amberHot, 0.75);
                fx.fillTriangle(fx0 - w * 0.45, fus.y + 8, fx0 + w * 0.45, fus.y + 8, fx0 + Math.sin(ph) * 3, fus.y - h * 0.55);
            }
            // fire-barrier stages glow (3-stage barrier across the exit circle)
            for (const st of CRASH_SITE.fireBarrier.stages) {
                const pulse = 0.75 + 0.25 * Math.sin(time * 0.009 + st.index);
                fx.fillStyle(0xff7a2a, 0.16 * pulse);
                fx.fillCircle(st.x, st.y, st.radius);
                fx.fillStyle(0xffb347, 0.22 * pulse);
                fx.fillCircle(st.x, st.y, st.radius * 0.5);
            }
            // ambient crash glow
            const glow = 0.88 + 0.12 * Math.sin(time * 0.004);
            fx.fillStyle(0xff7a2a, 0.05 * glow);
            fx.fillCircle(CRASH_SITE.center.x, CRASH_SITE.center.y, 340);
        }

        // --- two-layer raycast vision cone (single 32-ray pass + pose cache; inner cone derived cheaply)
        const vc = this._visionCache;
        const moved = vc.mode !== this.mode
            || Math.abs(x - vc.x) > 0.5
            || Math.abs(y - vc.y) > 0.5
            || Math.abs(this.aimAngle - vc.angle) > 0.008;

        if (moved || !vc.outerPts) {
            const walls = this.mode === 'overworld' ? this.overworldGeom.sightRects : this.geom.wallRects;
            const range = this.mode === 'overworld'
                ? WALKTHROUGH_TUNING.overworldConeRange
                : WALKTHROUGH_TUNING.interiorConeRange;
            const halfAngle = this.mode === 'overworld'
                ? WALKTHROUGH_TUNING.overworldConeHalfAngle
                : WALKTHROUGH_TUNING.interiorConeHalfAngle;

            const outerPts = computeVisionPolygon(x, y, this.aimAngle, halfAngle, range, walls, 32);
            const innerPts = outerPts.map((pt) => ({
                x: x + (pt.x - x) * 0.52,
                y: y + (pt.y - y) * 0.52,
            }));
            vc.mode = this.mode;
            vc.x = x;
            vc.y = y;
            vc.angle = this.aimAngle;
            vc.outerPts = outerPts;
            vc.innerPts = innerPts;
        }

        vg.fillStyle(PAL.amberHot, 0.1);
        vg.fillPoints([{ x, y }, ...vc.outerPts], true);
        vg.fillStyle(PAL.amberHot, 0.14);
        vg.fillPoints([{ x, y }, ...vc.innerPts], true);
        vg.lineStyle(1, PAL.amber, 0.28);
        vg.strokePoints([{ x, y }, ...vc.outerPts], true);

        // --- nearby portal pulse
        const nearPortal = this.mode === 'overworld'
            ? findNearbyOverworldPortal(x, y)
            : findNearbyFloorPortal(this.geom, x, y);
        let px = null;
        let py = null;
        if (nearPortal) {
            if (this.mode === 'overworld') {
                px = nearPortal.x;
                py = nearPortal.y;
            } else {
                px = nearPortal.standPx.x;
                py = nearPortal.standPx.y;
            }
            const pulse = 18 + 4 * Math.sin(time * 0.008);
            vg.lineStyle(2, PAL.amber, 0.85);
            vg.strokeCircle(px, py, pulse);
            vg.lineStyle(1, PAL.amberHot, 0.4);
            vg.strokeCircle(px, py, pulse + 6);
        }

        // --- player marker
        pg.fillStyle(PAL.amber, 0.22);
        pg.fillCircle(x, y, 20);
        pg.fillStyle(0xf4e9d4, 1);
        pg.fillCircle(x, y, PLAYER_RADIUS);
        pg.fillStyle(PAL.amber, 1);
        pg.fillCircle(x, y, PLAYER_RADIUS * 0.52);
        pg.lineStyle(3, 0xf4e9d4, 0.9);
        pg.lineBetween(x, y, x + Math.cos(this.aimAngle) * 18, y + Math.sin(this.aimAngle) * 18);
    }
}

export default SuburbsScene;
