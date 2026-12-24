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
    findNearbyInteriorDoor,
    findNearbyContainer,
    INTERIOR_DOOR_REACH,
    INTERIOR_CONTAINER_REACH,
    findExteriorExitPoint,
} from './suburbsGeometry.js';
import { computeVisionPolygon, DUSK_VISION } from '../vision.js';
import { createInputController } from '../inputController.js';
import { createSuburbsHud } from '../ui/suburbsHud.js';
import { createInteractPrompt } from '../ui/interactPrompt.js';
import {
    populateHouseFloor,
    buildPopulationCollisionGeom,
    openDoor,
    NOISE_RADIUS,
} from './roomArchetypes.js';
import {
    ATLAS_KEY,
    CHARACTER_SHEET_KEY,
    CHARACTER_SHEET_PATH,
    registerSuburbsAtlas,
    containerFrameName,
    containerTint,
    doorFrameName,
    pickupFrameName,
} from './suburbsAtlas.js';
import {
    SPRITE_DISPLAY_SIZE,
    NEIGHBOR_BODY_PLACEMENT,
    SPRITE_ANIM_TUNING,
    walkerDisplaySize,
    resolvePlayerFrame,
    resolveWalkerFrame,
    resolveWalkerDownFrame,
    resolveNeighborBodyFrame,
    resolveDeadCopFrame,
} from './suburbsSprites.js';
import {
    createPickupState,
    isPickupTaken,
    takePickup,
    markFirearmEquipped,
    hudLoadout,
    pickupsForContext,
    resolvePickupPosition,
    findNearbyPickup,
    pickupPromptTarget,
    pickupToCollectedLootEntry,
    getPickupById,
} from './tutorialPickups.js';
import { createNoisePulse, stepNoisePulses, noisePulseRadius } from './noisePulses.js';
import {
    createFireBarrierState,
    extinguishStage,
    isBarrierCleared,
    remainingStages,
    clearedStageCount,
    getActiveFireStages,
    getClearedFireStages,
    countCarriedExtinguishers,
    consumeExtinguisher,
    findNearbyFireStage,
    fireStagePromptTarget,
    findNearbyExitGate,
    exitGatePromptTarget,
    applyFireBarrierToOverworld,
    createSmokePlume,
    stepSmokePlumes,
    smokePlumeProgress,
} from './fireBarrier.js';
import { createLootDrawer, containerInteractVerb, markContainerOpened } from '../ui/lootDrawer.js';
import {
    WALKER_STATES,
    WALKER_TUNING,
    getWalkerDef,
    createWalkerState,
    stepWalkers,
    collectSoundFlags,
} from './walkers.js';
import {
    createCombatState,
    isDead,
    buildHealthHudModel,
    isDamageFlashActive,
    performMeleeSwing,
    activeSlashProgress,
    stepPlayerDamage,
} from './combat.js';
import {
    createDeadCopBody,
    isDeadCopLooted,
    findNearbyDeadCop,
    deadCopPromptTarget,
    createFirearmState,
    equipPistol,
    addReserveAmmo,
    startReload,
    stepReload,
    fireShot,
    activeTracerProgress,
    buildAmmoHudModel,
} from './firearm.js';
import { isPointInVision } from '../vision.js';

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

    preload() {
        if (
            this.load
            && typeof this.load.image === 'function'
            && (!this.textures || (
                !(typeof this.textures.exists === 'function' && this.textures.exists(ATLAS_KEY))
                && !(typeof this.textures.exists === 'function' && this.textures.exists(CHARACTER_SHEET_KEY))
            ))
        ) {
            this.load.image(CHARACTER_SHEET_KEY, CHARACTER_SHEET_PATH);
        }
    }

    create() {
        this.cameras.main.setBackgroundColor('#141b29');

        /* ---------- geometry ---------- */
        this._baseOverworldGeom = buildOverworldGeometry();
        this.fireBarrierState = createFireBarrierState(CRASH_SITE.fireBarrier.stages);
        this.overworldGeom = applyFireBarrierToOverworld(this._baseOverworldGeom, this.fireBarrierState);
        this._floorGeomCache = new Map();
        this._populationCache = new Map();
        this._collisionGeomCache = new Map();
        this._currentPopulation = null;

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
        this.completed = false;
        this.dead = false;
        this._snapCamera = true;
        this._lastPrompt = '';
        this._clock = 0;
        this._lastFxDrawMs = -999;
        this._lastPerfMs = -999;
        this._visionCache = { mode: null, x: NaN, y: NaN, angle: NaN, outerPts: null, innerPts: null };
        this.noisePulses = [];
        this.smokePlumes = [];
        this.collectedLoot = [];
        this.pickupState = createPickupState();
        this._lastLoadoutKey = '';
        this._crashSiteLabel = null;
        this.walkerState = createWalkerState(SUBURBS_CUL_DE_SAC.overworld.ambientSpawns);
        this.combatState = createCombatState();
        this.deadCopBody = createDeadCopBody();
        this.firearmState = createFirearmState();
        this.defeatedMarks = [];
        this._soundFlagLabels = [];
        this._lastAcousticToastMs = -9999;
        this._playerMoving = false;
        this._playerAiming = false;
        this._playerWalkSec = 0;
        this._lastPlayerFrame = '';
        this._lastDeadCopFrame = '';
        this._lastNeighborFrame = '';

        /* ---------- render layers ---------- */
        this.worldGfx = this.add.graphics().setDepth(0);
        this.overworldRT = null;
        this._interiorRTCache = new Map();
        this._activeInteriorRT = null;
        // Layer 1.5: defeated walker corpse sprites (_down frames, depth 1).
        this._downWalkerLayer = this.add.container(0, 0).setDepth(1);
        this._downWalkerSprites = [];
        // Layer 2: interactive containers + one-way door panels + ground pickups + bodies from ONE atlas texture.
        this._propLayer = this.add.container(0, 0).setDepth(2);
        this._containerSprites = new Map();
        this._doorSprites = new Map();
        this._pickupLayer = this.add.container(0, 0).setDepth(2);
        this._pickupPool = [];
        this._activePickupSprites = new Map();
        this._bodyLayer = this.add.container(0, 0).setDepth(2);
        this.labelLayer = this.add.container(0, 0).setDepth(3);
        // Layer 3: pooled living walker sprites from ONE atlas texture (depth 6).
        this._walkerLayer = this.add.container(0, 0).setDepth(6);
        this._walkerPool = [];
        this._walkerSprites = new Map();
        this.overlayGfx = this.add.graphics().setDepth(10);
        this.fxGfx = this.add.graphics().setDepth(11);
        this.noiseGfx = this.add.graphics().setDepth(11);
        this.visionGfx = this.add.graphics().setDepth(12);
        this.playerGfx = this.add.graphics().setDepth(13);

        // Runtime packed Sprite Atlas (suburbs_atlas) — composites preloaded character sheet + Canvas2D props.
        registerSuburbsAtlas(this);

        // Layer 2 static body sprites (H9 fallen neighbor + south crash strip dead officer).
        this._deadCopSprite = this.add.image(
            this.deadCopBody.x,
            this.deadCopBody.y,
            ATLAS_KEY,
            resolveDeadCopFrame(this.deadCopBody)
        ).setOrigin(0.5, 0.5)
            .setDisplaySize(SPRITE_DISPLAY_SIZE.body_cop.w, SPRITE_DISPLAY_SIZE.body_cop.h)
            .setRotation(this.deadCopBody.facing || 0);
        this._lastDeadCopFrame = resolveDeadCopFrame(this.deadCopBody);
        this._bodyLayer.add(this._deadCopSprite);

        this._neighborBodySprite = this.add.image(
            NEIGHBOR_BODY_PLACEMENT.x,
            NEIGHBOR_BODY_PLACEMENT.y,
            ATLAS_KEY,
            resolveNeighborBodyFrame(this.pickupState)
        ).setOrigin(0.5, 0.5)
            .setDisplaySize(SPRITE_DISPLAY_SIZE.body_neighbor.w, SPRITE_DISPLAY_SIZE.body_neighbor.h)
            .setRotation(NEIGHBOR_BODY_PLACEMENT.facing || 0);
        this._lastNeighborFrame = resolveNeighborBodyFrame(this.pickupState);
        this._bodyLayer.add(this._neighborBodySprite);

        // Player survivor sprite (96×96 → 48×48 world px, native +X facing, pivot 0.5/0.5).
        this._playerSprite = this.add.image(this.pos.x, this.pos.y, ATLAS_KEY, 'player_unarmed_idle')
            .setOrigin(0.5, 0.5)
            .setDisplaySize(SPRITE_DISPLAY_SIZE.player.w, SPRITE_DISPLAY_SIZE.player.h)
            .setRotation(this.aimAngle)
            .setDepth(13);
        this._lastPlayerFrame = 'player_unarmed_idle';

        /* ---------- HUD ---------- */
        this.hud = createSuburbsHud({
            onMenu: () => this._setPaused(true),
            onResume: () => this._setPaused(false),
            onPauseMenu: () => this._goMainMenu(),
            onCompleteMenu: () => this._goMainMenu(),
            onCompleteExplore: () => this._setComplete(false),
            onRetry: () => this._restartRun(),
            onDeadMenu: () => this._goMainMenu(),
        });

        /* ---------- search / loot bottom-sheet drawer ---------- */
        this.lootDrawer = createLootDrawer({
            onOpen: (container) => {
                this._refreshContainerSprite(container);
            },
            onTake: (container, detail) => {
                let equipRes = null;
                if (detail && detail.item) {
                    const qty = detail.qtyTaken || detail.item.qty || 1;
                    this.collectedLoot.push({
                        id: detail.item.id,
                        label: detail.item.label,
                        category: detail.item.category,
                        containerId: container.id,
                    });
                    equipRes = this._onLootItemTaken(detail.item, qty);
                    if (this.hud) {
                        if (equipRes && equipRes.equippedNow) {
                            this.hud.toast(`PISTOL EQUIPPED · ${equipRes.loadedAdded} ROUNDS LOADED`, 'info');
                        } else {
                            this.hud.toast(`TAKEN · ${String(detail.item.label).toUpperCase()}`, 'info');
                        }
                    }
                }
                if (container === this.deadCopBody) {
                    this._lastFxDrawMs = -999;
                    this._syncBodySprites();
                }
                this._refreshContainerSprite(container);
                this._updateHud();
            },
            onTakeAll: (container, detail) => {
                const items = (detail && detail.items) || [];
                let equippedNow = false;
                for (const it of items) {
                    this.collectedLoot.push({ id: it.id, label: it.label, category: it.category, containerId: container.id });
                    const res = this._onLootItemTaken(it, it.qty || 1);
                    if (res && res.equippedNow) equippedNow = true;
                }
                if (container === this.deadCopBody) {
                    this._lastFxDrawMs = -999;
                    this._syncBodySprites();
                }
                this._refreshContainerSprite(container);
                if (this.hud) {
                    if (equippedNow && container === this.deadCopBody) {
                        this.hud.toast('DEAD OFFICER LOOTED · PISTOL + 9MM', 'info');
                    } else {
                        this.hud.toast(`${String(container.label).toUpperCase()} — EMPTIED`, 'info');
                    }
                }
                this._updateHud();
            },
            onClose: (container) => {
                if (container) this._refreshContainerSprite(container);
                this._lastPrompt = '';
                this._updateHud();
            },
        });

        /* ---------- unified input ---------- */
        this.inputController = createInputController(this, {
            getPlayer: () => this.pos,
        });
        this.inputController._lastAimAngle = this.aimAngle;
        // No firearms in the walkthrough — keep the RELOAD pill hidden.
        this.inputController.setReloadVisible(false);
        this._syncHudLoadout();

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
        if (this.lootDrawer) {
            this.lootDrawer.destroy();
            this.lootDrawer = null;
        }
        if (this.hud) {
            this.hud.destroy();
            this.hud = null;
        }
        if (this._propLayer) {
            this._propLayer.removeAll(true);
            this._propLayer.destroy();
            this._propLayer = null;
        }
        if (this._pickupLayer) {
            this._pickupLayer.removeAll(true);
            this._pickupLayer.destroy();
            this._pickupLayer = null;
        }
        if (this._bodyLayer) {
            this._bodyLayer.removeAll(true);
            this._bodyLayer.destroy();
            this._bodyLayer = null;
        }
        if (this._walkerLayer) {
            this._walkerLayer.removeAll(true);
            this._walkerLayer.destroy();
            this._walkerLayer = null;
        }
        if (this._downWalkerLayer) {
            this._downWalkerLayer.removeAll(true);
            this._downWalkerLayer.destroy();
            this._downWalkerLayer = null;
        }
        if (this._playerSprite) {
            this._playerSprite.destroy();
            this._playerSprite = null;
        }
        this._deadCopSprite = null;
        this._neighborBodySprite = null;
        this._walkerPool = [];
        this._walkerSprites && this._walkerSprites.clear();
        this._downWalkerSprites = [];
        this._pickupPool = [];
        this._activePickupSprites && this._activePickupSprites.clear();
        this._containerSprites && this._containerSprites.clear();
        this._doorSprites && this._doorSprites.clear();
        this.noisePulses = [];
        this.smokePlumes = [];
        this._crashSiteLabel = null;
        if (this._soundFlagLabels) {
            for (const lbl of this._soundFlagLabels) {
                try { lbl.destroy(); } catch (e) { /* ignore */ }
            }
            this._soundFlagLabels = [];
        }
        this.walkerState = null;
        this.combatState = null;
        this.deadCopBody = null;
        this.firearmState = null;
        this.defeatedMarks = [];
        this.dead = false;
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

    /**
     * Deterministic Room Archetype population for a house floor (furniture,
     * containers + rolled loot, one-way doors, room decor). Cached for the whole
     * run so container states and opened doors persist across house/overworld
     * transitions.
     */
    _getFloorPopulation(house, floorNumber) {
        const key = `${house.id}:${floorNumber}`;
        if (!this._populationCache.has(key)) {
            const base = this._getFloorGeom(house, floorNumber);
            this._populationCache.set(key, populateHouseFloor(house, base, floorNumber));
        }
        return this._populationCache.get(key);
    }

    /**
     * Floor geometry with SOLID furniture/containers + closed/locked door rects
     * merged into `wallRects` — used by both `moveOnFloor` collision and the
     * 32-ray vision-cone occlusion. Rebuilt whenever a one-way door opens.
     */
    _getFloorCollisionGeom(house, floorNumber) {
        const key = `${house.id}:${floorNumber}`;
        if (!this._collisionGeomCache.has(key)) {
            const base = this._getFloorGeom(house, floorNumber);
            const pop = this._getFloorPopulation(house, floorNumber);
            this._collisionGeomCache.set(key, buildPopulationCollisionGeom(base, pop));
        }
        return this._collisionGeomCache.get(key);
    }

    _refreshCollisionGeom() {
        if (!this.house || !this._currentPopulation) return;
        const key = `${this.house.id}:${this.floorNumber}`;
        const base = this._getFloorGeom(this.house, this.floorNumber);
        const next = buildPopulationCollisionGeom(base, this._currentPopulation);
        this._collisionGeomCache.set(key, next);
        this.geom = next;
        // Force the cached 32-ray vision cone to recompute against new blockers.
        this._visionCache.mode = null;
        this._visionCache.outerPts = null;
    }

    /* --------------------------------------------------------------------- *\
     * Update loop
     * --------------------------------------------------------------------- */

    update(time, delta) {
        const dt = Math.min(delta, 50) / 1000;
        if (!this.inputController) return;
        const frame = this.inputController.update();

        if (this.dead) {
            this._updateHud();
            return;
        }

        // Pause toggle (Esc / PAUSE pill) — Esc/PAUSE closes loot sheet or end-card first.
        if (frame.pause) {
            if (this.lootDrawer && this.lootDrawer.isOpen()) this._closeLootDrawer();
            else if (this.completed) this._setComplete(false);
            else this._setPaused(!this.paused);
        }
        const lootOpen = !!(this.lootDrawer && this.lootDrawer.isOpen());
        if (this.paused || this.completed) {
            this._updateHud();
            return;
        }

        this._clock += dt;

        if (this.transitioning) {
            this._updateHud();
            return;
        }

        if (lootOpen) {
            // Freeze the player while the Search/Loot bottom sheet is open, but
            // keep camera + dynamic FX (noise rings) alive underneath it.
            this._updateCamera(dt);
            this._drawDynamic(time);
            this._updateHud();
            return;
        }

        // --- Movement (keyboard / left stick) ---
        const moving = Math.abs(frame.moveX) > 0.01 || Math.abs(frame.moveY) > 0.01;
        this._playerMoving = moving;
        this._playerAiming = !!frame.isAiming;
        if (moving) {
            this._playerWalkSec += dt;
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
        } else {
            this._playerWalkSec = 0;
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

        // --- Timed firearm reload ---
        const nowMs = this._clock * 1000;
        const loadout = hudLoadout(this.pickupState);
        if (this.firearmState && this.firearmState.reloading) {
            const rel = stepReload(this.firearmState, dt);
            if (rel.completed && this.hud) {
                this.hud.toast(`RELOADED · ${rel.loaded} / ${rel.reserve}`, 'info');
            }
        }

        // --- Reload (R / touch RELOAD pill) ---
        if (frame.reload && loadout.hasFirearm) {
            this._handleFirearmReload();
        }

        // --- Combat: firearm (armed) vs melee swing ---
        if (loadout.hasFirearm) {
            if (frame.fire || frame.firePressed) {
                this._handleFirearmShot(loadout, nowMs);
            }
            if (frame.melee) {
                this._handleMeleeSwing(loadout, nowMs, { allowWithFirearm: true });
            }
        } else if (frame.melee || frame.firePressed) {
            this._handleMeleeSwing(loadout, nowMs);
        }

        // --- PACK pill / Tab (silent until daypack is picked up, per L01 §4) ---
        if (frame.toggleInventory && this.hud && hudLoadout(this.pickupState).hasPack) {
            const n = this.collectedLoot.length;
            this.hud.toast(n ? `PACK — ${n} ITEM${n === 1 ? '' : 'S'} COLLECTED` : 'PACK — empty', 'info');
        }

        this._updateCamera(dt);
        if (this.mode === 'overworld' && this.walkerState) {
            const wv = this.cameras.main && this.cameras.main.worldView;
            const viewBounds = (wv && wv.width > 0 && wv.height > 0)
                ? { x: wv.x, y: wv.y, width: wv.width, height: wv.height }
                : null;
            const hasHeadset = loadout.hasHeadset;
            const walkerEvents = stepWalkers(this.walkerState, dt, {
                playerPos: this.pos,
                noisePulses: this.noisePulses,
                nowMs,
                geom: this.overworldGeom,
                sightRects: this.overworldGeom.sightRects,
                viewBounds,
                cullMargin: WALKER_TUNING.cullMarginPx,
                hasHeadset,
            });
            this._handleWalkerEvents(walkerEvents, hasHeadset, time);
            if (this.combatState) {
                const dmgRes = stepPlayerDamage(this.combatState, {
                    playerPos: this.pos,
                    walkerState: this.walkerState,
                    nowMs,
                });
                if (dmgRes.damaged) {
                    this._lastFxDrawMs = -999;
                }
                if (dmgRes.died) {
                    this._setDead(true);
                }
            }
        }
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
     * Progressive HUD gate (DOM-write cached): PACK stays hidden until the
     * daypack is picked up; RELOAD stays hidden until a firearm is equipped.
     */
    _syncHudLoadout() {
        if (!this.inputController) return;
        const loadout = hudLoadout(this.pickupState);
        const key = `${loadout.hasPack ? 1 : 0}|${loadout.hasMelee ? 1 : 0}|${loadout.hasFirearm ? 1 : 0}|${loadout.hasHeadset ? 1 : 0}`;
        if (key === this._lastLoadoutKey) return;
        this._lastLoadoutKey = key;
        this.inputController.setPackVisible(loadout.hasPack);
        this.inputController.setReloadVisible(loadout.hasFirearm);
    }

    _pickupContext() {
        return {
            mode: this.mode,
            houseId: this.house ? this.house.id : null,
            floorNumber: this.floorNumber,
        };
    }

    _releasePickupSprites() {
        if (this._pickupPool) {
            for (const img of this._pickupPool) {
                img.setVisible(false);
                img.setActive(false);
            }
        }
        if (this._activePickupSprites) this._activePickupSprites.clear();
    }

    /**
     * Layer 2 pooled ground-pickup sprites from `suburbs_atlas`.
     * Zero Phaser.Graphics allocations; sprites are recycled across transitions.
     */
    _syncPickupSprites() {
        this._releasePickupSprites();
        if (!this._pickupLayer) return;
        const list = pickupsForContext(this._pickupContext(), this.pickupState);
        const floorGeom = this.mode === 'interior' ? this.geom : null;
        for (const pickup of list) {
            const pos = resolvePickupPosition(pickup, floorGeom);
            if (!pos) continue;
            const frame = pickupFrameName(pickup.atlasFrame);
            let img = this._pickupPool.find((spr) => !spr.active);
            if (!img) {
                img = this.add.image(pos.x, pos.y, ATLAS_KEY, frame);
                img.setOrigin(0.5, 0.5);
                this._pickupPool.push(img);
                this._pickupLayer.add(img);
            } else {
                img.setPosition(pos.x, pos.y);
                img.setFrame(frame);
            }
            const size = pickup.displaySize || 32;
            img.setDisplaySize(size, size);
            img.setVisible(true);
            img.setActive(true);
            this._activePickupSprites.set(pickup.id, img);
        }
    }

    /**
     * Descriptor for the Contextual Interact Popup Pill — null when nothing is
     * in range. Overworld doors → OPEN/ENTER, ground pickups → PICK UP,
     * stairs → GO UPSTAIRS/DOWNSTAIRS, exterior exits → EXIT · SUBURBS.
     */
    _currentInteractTarget() {
        if (this.transitioning) return null;
        if (this.mode === 'overworld') {
            const hit = this._findOverworldInteractable();
            return hit ? hit.target : null;
        }
        const hit = this._findInteriorInteractable();
        return hit ? hit.target : null;
    }

    _findOverworldInteractable() {
        let best = null;
        const portal = findNearbyOverworldPortal(this.pos.x, this.pos.y);
        if (portal) {
            const dist = Math.hypot(this.pos.x - portal.x, this.pos.y - portal.y);
            let target;
            if (portal.exit === 'garage') {
                target = { kind: 'door', action: 'enter', label: `${portal.house} GARAGE` };
            } else if (portal.exit === 'back') {
                target = { kind: 'door', action: 'open', label: `${portal.house} BACK DOOR` };
            } else {
                target = { kind: 'door', action: 'open', label: `${portal.house} FRONT DOOR` };
            }
            best = { type: 'portal', item: portal, dist, target };
        }
        const pickupHit = findNearbyPickup(this._pickupContext(), this.pos.x, this.pos.y, this.pickupState);
        if (pickupHit && (!best || pickupHit.dist < best.dist)) {
            best = {
                type: 'pickup',
                item: pickupHit.pickup,
                dist: pickupHit.dist,
                target: pickupPromptTarget(pickupHit.pickup),
            };
        }
        const copHit = findNearbyDeadCop(this.deadCopBody, this.pos.x, this.pos.y);
        if (copHit && (!best || copHit.dist < best.dist)) {
            best = {
                type: 'body',
                item: copHit.body,
                dist: copHit.dist,
                target: deadCopPromptTarget(copHit.body),
            };
        }
        const carriedExt = countCarriedExtinguishers(this.collectedLoot);
        if (carriedExt > 0) {
            const fireHit = findNearbyFireStage(this.fireBarrierState, this.pos.x, this.pos.y);
            if (fireHit && (!best || fireHit.dist < best.dist)) {
                best = {
                    type: 'fire',
                    item: fireHit,
                    dist: fireHit.dist,
                    target: fireStagePromptTarget(fireHit, carriedExt),
                };
            }
        }
        const exitHit = findNearbyExitGate(this.fireBarrierState, this.pos.x, this.pos.y);
        if (exitHit && (!best || exitHit.dist < best.dist)) {
            best = {
                type: 'exit',
                item: exitHit,
                dist: exitHit.dist,
                target: exitGatePromptTarget(exitHit),
            };
        }
        return best;
    }

    /**
     * Nearest interactable on the current interior floor: exterior/stairs
     * portal, closed/locked one-way door, searchable container, or ground pickup.
     * Each entry carries the Contextual Interact Popup target descriptor.
     */
    _findInteriorInteractable() {
        const x = this.pos.x;
        const y = this.pos.y;
        const pop = this._currentPopulation;
        let best = null;

        const p = findNearbyFloorPortal(this.geom, x, y);
        if (p) {
            const dist = Math.hypot(x - p.standPx.x, y - p.standPx.y);
            best = {
                type: 'portal',
                item: p,
                dist,
                target: p.kind === 'stairs'
                    ? { kind: 'stairs', direction: p.direction === 'down' ? 'down' : 'up' }
                    : { kind: 'exit', label: 'SUBURBS' },
            };
        }

        const doorHit = pop ? findNearbyInteriorDoor(pop, x, y, INTERIOR_DOOR_REACH) : null;
        if (doorHit && (!best || doorHit.dist < best.dist)) {
            const d = doorHit.door;
            const locked = d.state === 'locked' || d.verb === 'FORCE OPEN';
            best = {
                type: 'door',
                item: d,
                dist: doorHit.dist,
                target: locked
                    ? { kind: 'door', verb: 'FORCE OPEN', label: `LOCKED ${d.label.toUpperCase()}`, source: 'interior-door', id: d.id }
                    : { kind: 'door', verb: 'OPEN', label: d.label.toUpperCase(), source: 'interior-door', id: d.id },
            };
        }

        const contHit = pop ? findNearbyContainer(pop, x, y, INTERIOR_CONTAINER_REACH) : null;
        if (contHit && (!best || contHit.dist < best.dist)) {
            const c = contHit.container;
            best = {
                type: 'container',
                item: c,
                dist: contHit.dist,
                target: {
                    kind: 'container',
                    verb: containerInteractVerb(c),
                    label: c.label.toUpperCase(),
                    source: 'container',
                    id: c.id,
                },
            };
        }

        const pickupHit = findNearbyPickup(this._pickupContext(), x, y, this.pickupState, this.geom);
        if (pickupHit && (!best || pickupHit.dist < best.dist)) {
            best = {
                type: 'pickup',
                item: pickupHit.pickup,
                dist: pickupHit.dist,
                target: pickupPromptTarget(pickupHit.pickup),
            };
        }
        return best;
    }

    _syncInteractPrompt() {
        if (!this.interactPrompt) return;
        if (this.dead || this.paused || this.completed || this.transitioning || (this.lootDrawer && this.lootDrawer.isOpen())) {
            this.interactPrompt.hide();
            return;
        }
        this.interactPrompt.setTarget(this._currentInteractTarget());
    }

    _onLootItemTaken(item, qty = 1) {
        if (!item || !this.firearmState) return null;
        if (item.id === 'pistol') {
            const res = equipPistol(this.firearmState);
            this.pickupState = markFirearmEquipped(this.pickupState);
            this._syncHudLoadout();
            this._lastFxDrawMs = -999;
            return res;
        }
        if (item.id === 'ammo_9mm') {
            const added = Math.max(0, Math.floor(Number(qty) || 1));
            addReserveAmmo(this.firearmState, added);
            return { ammoAdded: added };
        }
        return null;
    }

    _handleFirearmReload() {
        if (!this.firearmState || !this.combatState || isDead(this.combatState)) return;
        const res = startReload(this.firearmState);
        if (!this.hud) return;
        if (res.started) {
            this.hud.toast('RELOADING…', 'info');
        } else if (res.reason === 'no_reserve') {
            this.hud.toast('NO SPARE 9MM AMMO', 'warn');
        }
    }

    _handleFirearmShot(loadout, nowMs) {
        if (!this.firearmState || !this.combatState || isDead(this.combatState)) return;
        const sightRects = this.mode === 'overworld'
            ? this.overworldGeom.sightRects
            : (this.geom && this.geom.wallRects) || [];
        const res = fireShot(this.firearmState, {
            playerPos: this.pos,
            aimAngle: this.aimAngle,
            loadout,
            walkerState: this.mode === 'overworld' ? this.walkerState : null,
            combatState: this.combatState,
            sightRects,
            nowMs,
            emitNoise: (nx, ny, radius, loud) => this._emitNoisePulse(nx, ny, radius, loud),
        });
        if (res.dryClick) {
            if (this.hud) {
                this.hud.toast(res.needsReload ? 'CLICK · EMPTY MAG — RELOAD' : 'CLICK · OUT OF AMMO', 'warn');
            }
            return;
        }
        if (!res.fired) return;
        this._lastFxDrawMs = -999;
        if (res.killed && res.hit) {
            this._recordDefeatedWalker(res.hit, this.aimAngle);
        }
    }

    _handleMeleeSwing(loadout, nowMs, opts = {}) {
        if (!this.combatState || isDead(this.combatState)) return;
        const res = performMeleeSwing(this.combatState, {
            playerPos: this.pos,
            aimAngle: this.aimAngle,
            loadout,
            walkerState: this.mode === 'overworld' ? this.walkerState : null,
            nowMs,
            geom: this.mode === 'overworld' ? this.overworldGeom : null,
            emitNoise: (nx, ny, radius, loud) => this._emitNoisePulse(nx, ny, radius, loud),
            allowWithFirearm: !!opts.allowWithFirearm,
        });
        if (!res.swung) return;
        this._lastFxDrawMs = -999;
        for (const k of res.kills) {
            this._recordDefeatedWalker(k, this.aimAngle);
        }
    }

    _recordDefeatedWalker(kill, facingAngle = 0) {
        if (!kill) return;
        this.defeatedMarks.push({ x: kill.x, y: kill.y, radius: kill.radius || 11 });
        if (this.defeatedMarks.length > SPRITE_ANIM_TUNING.maxDownSprites) this.defeatedMarks.shift();
        if (!this._downWalkerLayer) return;
        const frame = resolveWalkerDownFrame(kill.walkerType);
        const sz = walkerDisplaySize(kill.walkerType);
        let spr;
        if (this._downWalkerSprites.length >= SPRITE_ANIM_TUNING.maxDownSprites) {
            spr = this._downWalkerSprites.shift();
            spr.setPosition(kill.x, kill.y);
            spr.setFrame(frame);
        } else {
            spr = this.add.image(kill.x, kill.y, ATLAS_KEY, frame).setOrigin(0.5, 0.5);
            this._downWalkerLayer.add(spr);
        }
        spr.setDisplaySize(sz.w, sz.h);
        spr.setRotation(Number.isFinite(facingAngle) ? facingAngle : 0);
        spr.setVisible(this.mode === 'overworld');
        this._downWalkerSprites.push(spr);
    }

    _setDead(show) {
        this.dead = !!show;
        if (this.dead) {
            if (this.lootDrawer && this.lootDrawer.isOpen()) this.lootDrawer.close();
            if (this.inputController) this.inputController.setTouchMove(0, 0);
            if (this.interactPrompt) this.interactPrompt.hide();
        }
        if (this.hud && this.hud.setDead) this.hud.setDead(this.dead);
        this._lastPrompt = '';
        this._updateHud();
    }

    _restartRun() {
        this.dead = false;
        this.paused = false;
        this.completed = false;
        this.transitioning = false;
        this.scene.restart();
    }

    _handleInteract() {
        if (this.mode === 'overworld') {
            const hit = this._findOverworldInteractable();
            if (!hit) return;
            if (hit.type === 'pickup') this._interactPickup(hit.item);
            else if (hit.type === 'body') this._interactBody(hit.item);
            else if (hit.type === 'fire') this._interactFireStage(hit.item);
            else if (hit.type === 'exit') this._interactZoneExit();
            else if (hit.type === 'portal') this._enterHouse(hit.item.house, hit.item.exit);
            return;
        }
        const hit = this._findInteriorInteractable();
        if (hit && hit.type === 'pickup') {
            this._interactPickup(hit.item);
            return;
        }
        if (hit && hit.type === 'door') {
            this._interactDoor(hit.item);
            return;
        }
        if (hit && hit.type === 'container') {
            this._interactContainer(hit.item);
            return;
        }
        const p = hit && hit.type === 'portal' ? hit.item : findNearbyFloorPortal(this.geom, this.pos.x, this.pos.y);
        if (!p) return;
        if (p.kind === 'stairs') {
            this._switchFloor(this.house, p.target.floor, p.targetPx);
        } else if (p.kind === 'exterior') {
            this._exitHouse(p.exit);
        }
    }

    /** Consume one extinguisher to clear a jet-fuel fire stage. */
    _interactFireStage(fireHit) {
        if (!fireHit) return;
        const res = consumeExtinguisher(this.collectedLoot);
        if (!res.consumed) return;
        this.collectedLoot = res.nextLoot;
        this.fireBarrierState = extinguishStage(this.fireBarrierState, fireHit.stageIndex);
        this.overworldGeom = applyFireBarrierToOverworld(this._baseOverworldGeom, this.fireBarrierState);
        if (this.mode === 'overworld') {
            this.geom = this.overworldGeom;
            this._visionCache.mode = null;
            this._visionCache.outerPts = null;
        }
        this.smokePlumes.push(createSmokePlume({
            x: fireHit.x,
            y: fireHit.y,
            now: this._clock * 1000,
        }));
        this._lastFxDrawMs = -999;
        this._updateCrashSiteLabel();
        if (this.hud) {
            if (isBarrierCleared(this.fireBarrierState)) {
                this.hud.toast('FIRE BARRIER CLEARED — ROAD TO ZONE 2 OPEN', 'info');
            } else {
                const cleared = clearedStageCount(this.fireBarrierState);
                const total = this.fireBarrierState.stages.length;
                this.hud.toast(`FIRE STAGE ${cleared}/${total} EXTINGUISHED`, 'info');
            }
        }
        this._lastPrompt = '';
        this._updateHud();
    }

    /** Trigger the Zone 2 end-card once the south fire barrier is 3/3 cleared. */
    _interactZoneExit() {
        if (!isBarrierCleared(this.fireBarrierState)) return;
        if (this.hud) this.hud.toast('LEAVING CUL-DE-SAC — ZONE 2: MAIN ROAD', 'info');
        this._setComplete(true);
    }

    _setComplete(show) {
        this.completed = !!show;
        if (this.inputController) this.inputController.setTouchMove(0, 0);
        if (this.hud && this.hud.setComplete) this.hud.setComplete(this.completed);
        this._lastPrompt = '';
        this._updateHud();
    }

    /** Consume a ground pickup, update run state, push to collectedLoot, refresh HUD. */
    _interactPickup(pickup) {
        if (!pickup || isPickupTaken(this.pickupState, pickup.id)) return;
        this.pickupState = takePickup(this.pickupState, pickup.id);
        const entry = pickupToCollectedLootEntry(pickup);
        if (entry) this.collectedLoot.push(entry);
        const spr = this._activePickupSprites && this._activePickupSprites.get(pickup.id);
        if (spr) {
            spr.setVisible(false);
            spr.setActive(false);
            this._activePickupSprites.delete(pickup.id);
        }
        // Force FX layer refresh so the H9 flashlight beam turns off immediately
        // and swap body_neighbor_unlooted -> _looted once both pickups are taken.
        this._lastFxDrawMs = -999;
        this._syncBodySprites();
        this._syncHudLoadout();
        if (this.hud) this.hud.toast(`PICKED UP · ${String(pickup.label).toUpperCase()}`, 'info');
        this._lastPrompt = '';
        this._updateHud();
    }

    /** One-way interior door: push open (quiet) or force locked (noisy ring). */
    _interactDoor(door) {
        if (!door || !door.operable || door.state === 'open') return;
        const forced = door.state === 'locked' || door.verb === 'FORCE OPEN';
        const opened = openDoor(door, { forced });
        const pop = this._currentPopulation;
        if (pop && Array.isArray(pop.doors)) {
            const idx = pop.doors.findIndex((d) => d.id === door.id);
            if (idx >= 0) pop.doors[idx] = opened;
        }
        this._refreshCollisionGeom();
        const spr = this._doorSprites && this._doorSprites.get(opened.id);
        if (spr) {
            spr.setFrame(doorFrameName('open'));
            spr.setAlpha(0.38);
        }
        if (forced) {
            this._emitNoisePulse(opened.cx, opened.cy, NOISE_RADIUS.forceLockedDoor, true);
            if (this.hud) this.hud.toast(`${String(opened.label).toUpperCase()} — FORCED OPEN`, 'warn');
        } else if (this.hud) {
            this.hud.toast(`${String(opened.label).toUpperCase()} — OPENED`, 'info');
        }
    }

    /** Loot a corpse (e.g. dead officer on the crash strip) via the shared drawer. */
    _interactBody(body) {
        if (!body) return;
        markContainerOpened(body);
        if (this.lootDrawer) this.lootDrawer.open(body);
        this._lastPrompt = '';
        this._updateHud();
    }

    /** Search / Break In / Unlock a container → open the bottom-sheet loot drawer. */
    _interactContainer(container) {
        if (!container) return;
        const verb = containerInteractVerb(container);
        let noiseRadius = 0;
        let loud = false;
        if (verb === 'UNLOCK') {
            container.locked = false;
            noiseRadius = container.noiseRadius || NOISE_RADIUS.crackSafe;
            loud = false;
        } else if (verb === 'BREAK IN') {
            container.brokenIn = true;
            container.locked = false;
            noiseRadius = container.noiseRadius || NOISE_RADIUS.carCabinBreakIn;
            loud = true;
        }
        if (noiseRadius > 0) {
            this._emitNoisePulse(
                container.x + container.width / 2,
                container.y + container.height / 2,
                noiseRadius,
                loud
            );
        }
        markContainerOpened(container);
        this._refreshContainerSprite(container);
        if (this.lootDrawer) this.lootDrawer.open(container);
        this._lastPrompt = '';
        this._updateHud();
    }

    _closeLootDrawer() {
        if (this.lootDrawer && this.lootDrawer.isOpen()) this.lootDrawer.close();
        this._lastPrompt = '';
        this._updateHud();
    }

    _refreshContainerSprite(container) {
        if (!container || !this._containerSprites) return;
        const img = this._containerSprites.get(container.id);
        if (!img) return;
        img.setFrame(containerFrameName(container));
        if (typeof img.setTint === 'function') img.setTint(containerTint(container));
        if (typeof img.setAlpha === 'function') {
            img.setAlpha(container.state === 'empty' ? 0.7 : (container.solid ? 1 : 0.92));
        }
    }

    _emitNoisePulse(x, y, radius, loud = true) {
        const pulse = createNoisePulse({
            x,
            y,
            radius: Math.max(60, radius || NOISE_RADIUS.carCabinBreakIn),
            loud,
            now: this._clock * 1000,
        });
        this.noisePulses.push(pulse);
        return pulse;
    }

    _enterHouse(houseId, exit) {
        const house = HOUSES.find((h) => h.id === houseId);
        if (!house) return;
        const p = house.portals[exit];
        if (!p) return;
        const geom = this._getFloorGeom(house, 1);
        const collision = this._getFloorCollisionGeom(house, 1);
        let arrival = { x: p.spawn.x * INTERIOR_SCALE, y: p.spawn.y * INTERIOR_SCALE };
        if (!isFloorWalkable(collision, arrival.x, arrival.y, PLAYER_RADIUS)) {
            const match = geom.portals.find((q) => q.kind === 'exterior' && q.exit === exit);
            if (match) arrival = { x: match.standPx.x, y: match.standPx.y };
        }
        this._transition(() => {
            this.mode = 'interior';
            this.house = house;
            this.floorNumber = 1;
            this._currentPopulation = this._getFloorPopulation(house, 1);
            this.geom = this._getFloorCollisionGeom(house, 1);
            this.pos = { x: arrival.x, y: arrival.y };
            this._renderInterior();
        });
    }

    _switchFloor(house, floorNumber, targetPx) {
        const geom = this._getFloorGeom(house, floorNumber);
        const collision = this._getFloorCollisionGeom(house, floorNumber);
        let arrival = { x: targetPx.x, y: targetPx.y };
        if (!isFloorWalkable(collision, arrival.x, arrival.y, PLAYER_RADIUS)) {
            const stairs = geom.portals.find((q) => q.kind === 'stairs');
            if (stairs) arrival = { x: stairs.standPx.x, y: stairs.standPx.y };
        }
        this._transition(() => {
            this.floorNumber = floorNumber;
            this._currentPopulation = this._getFloorPopulation(house, floorNumber);
            this.geom = this._getFloorCollisionGeom(house, floorNumber);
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
            this._currentPopulation = null;
            this.geom = this.overworldGeom;
            this.noisePulses.length = 0;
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
        if (this.hud.setHealth && this.combatState) {
            this.hud.setHealth(buildHealthHudModel(this.combatState));
        }
        if (this.hud.setAmmo && this.firearmState) {
            this.hud.setAmmo(buildAmmoHudModel(this.firearmState, hudLoadout(this.pickupState)));
        }
        if (this.hud.setDamageFlash && this.combatState) {
            this.hud.setDamageFlash(isDamageFlashActive(this.combatState, this._clock * 1000));
        }
        if (this.mode === 'overworld') {
            const near = findNearbyOverworldPortal(this.pos.x, this.pos.y);
            const nearPickup = !near ? findNearbyPickup(this._pickupContext(), this.pos.x, this.pos.y, this.pickupState) : null;
            const nearBody = !near && !nearPickup ? findNearbyDeadCop(this.deadCopBody, this.pos.x, this.pos.y) : null;
            const nearExit = !near && !nearPickup && !nearBody ? findNearbyExitGate(this.fireBarrierState, this.pos.x, this.pos.y) : null;
            const nearFire = !near && !nearPickup && !nearBody && !nearExit && countCarriedExtinguishers(this.collectedLoot) > 0
                ? findNearbyFireStage(this.fireBarrierState, this.pos.x, this.pos.y)
                : null;
            const sub = near
                ? `${near.house} · ${near.exit.toUpperCase()} DOOR · ${near.template.toUpperCase()}`
                : (nearPickup
                    ? `OVERWORLD · ${nearPickup.pickup.label.toUpperCase()}`
                    : (nearBody
                        ? 'CRASH STRIP · DEAD OFFICER'
                        : (nearExit
                            ? 'SOUTH EXIT · ROAD TO ZONE 2 OPEN'
                            : (nearFire
                                ? 'PLANE CRASH · JET-FUEL FIRE'
                                : 'OVERWORLD · START X · WATCH SIGHTLINES & SOUND'))));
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
        if (this.noiseGfx) this.noiseGfx.clear();
        this.noisePulses.length = 0;
        this._clearInteriorProps();
        this._clearLabels();
        this._hideSoundFlagLabels();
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

        // --- Layer 2 pooled overworld ground pickups (daypack + flashlight by H9 minivan)
        this._syncPickupSprites();
        if (this._bodyLayer) this._bodyLayer.setVisible(true);
        if (this._downWalkerLayer) this._downWalkerLayer.setVisible(true);
        if (this._walkerLayer) this._walkerLayer.setVisible(true);
        this._syncBodySprites();

        // --- twilight dusk overlay (static, above world art)
        const og = this.overlayGfx;
        og.clear();
        og.fillStyle(PAL.indigo, WALKTHROUGH_TUNING.overlayAlphaOverworld);
        og.fillRect(-200, -200, W + 400, H + 400);

        this._applyCameraOnce();
        this._updateHud();
    }

    _drawCrashSiteLabelsOnly() {
        const cleared = isBarrierCleared(this.fireBarrierState);
        this._crashSiteLabel = this._addLabel(
            CRASH_SITE.center.x,
            CRASH_SITE.center.y + 42,
            cleared ? 'MAIN ROAD · PATH TO ZONE 2 CLEAR' : 'PLANE CRASH · JET-FUEL FIRE',
            {
                size: 11,
                color: cleared ? '#e8a245' : '#ff9a4a',
                alpha: 0.9,
                bold: true,
            }
        );
    }

    _updateCrashSiteLabel() {
        if (!this._crashSiteLabel) return;
        const cleared = isBarrierCleared(this.fireBarrierState);
        this._crashSiteLabel.setText(cleared ? 'MAIN ROAD · PATH TO ZONE 2 CLEAR' : 'PLANE CRASH · JET-FUEL FIRE');
        this._crashSiteLabel.setColor(cleared ? '#e8a245' : '#ff9a4a');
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

        const cleared = isBarrierCleared(this.fireBarrierState);
        this._crashSiteLabel = this._addLabel(
            c.center.x,
            c.center.y - 96,
            cleared ? 'MAIN ROAD · PATH TO ZONE 2 CLEAR' : 'PLANE CRASH · JET-FUEL FIRE',
            {
                size: 12,
                color: cleared ? '#e8a245' : '#ff9a4d',
                alpha: 0.85,
                bold: true,
            }
        );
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

    _clearInteriorProps() {
        if (this._propLayer) this._propLayer.removeAll(true);
        if (this._containerSprites) this._containerSprites.clear();
        if (this._doorSprites) this._doorSprites.clear();
    }

    /**
     * Layer 2: interactive containers + one-way door panels as Phaser Images
     * from the ONE packed `suburbs_atlas` texture. State changes swap frames /
     * tint — zero Phaser.Graphics redraws.
     */
    _buildInteriorProps(pop) {
        this._clearInteriorProps();
        if (!this._propLayer || !pop) return;
        this._propLayer.setVisible(true);

        for (const d of pop.doors || []) {
            if (!d.operable) continue;
            const span = Math.max(18, d.spanPx || Math.max(d.width, d.height));
            const img = this.add.image(d.cx, d.cy, ATLAS_KEY, doorFrameName(d));
            img.setOrigin(0.5, 0.5);
            img.setDisplaySize(span, 15);
            if (d.orient === 'v') img.setAngle(90);
            if (d.state === 'open') {
                img.setAlpha(0.36);
            }
            this._propLayer.add(img);
            this._doorSprites.set(d.id, img);
        }

        for (const c of pop.containers || []) {
            const img = this.add.image(c.x + 1, c.y + 1, ATLAS_KEY, containerFrameName(c));
            img.setOrigin(0, 0);
            img.setDisplaySize(Math.max(8, c.width - 2), Math.max(8, c.height - 2));
            img.setTint(containerTint(c));
            if (!c.solid) img.setAlpha(0.92);
            if (c.state === 'empty') img.setAlpha(0.7);
            this._propLayer.add(img);
            this._containerSprites.set(c.id, img);
        }
    }

    /** Baked per-room floor pattern (concrete / slate / checker / hardwood / tile / carpet). */
    _drawFloorPattern(g, pattern, px, py, pw, ph, alt, tint, scale) {
        switch (pattern) {
            case 'checker': {
                const step = scale;
                let row = 0;
                for (let y = py; y < py + ph; y += step, row++) {
                    let col = 0;
                    for (let x = px; x < px + pw; x += step, col++) {
                        if ((row + col) % 2 === 0) {
                            g.fillStyle(alt, 0.55);
                            g.fillRect(x, y, Math.min(step, px + pw - x), Math.min(step, py + ph - y));
                        }
                    }
                }
                break;
            }
            case 'tile': {
                g.lineStyle(1, alt, 0.6);
                for (let x = px + scale; x < px + pw; x += scale) g.lineBetween(x, py, x, py + ph);
                for (let y = py + scale; y < py + ph; y += scale) g.lineBetween(px, y, px + pw, y);
                break;
            }
            case 'hardwood': {
                const plank = Math.max(4, scale * 0.36);
                g.lineStyle(1, alt, 0.55);
                for (let y = py + plank; y < py + ph; y += plank) g.lineBetween(px, y, px + pw, y);
                let row = 0;
                for (let y = py; y < py + ph; y += plank, row++) {
                    const offset = row % 2 ? scale * 0.9 : scale * 0.35;
                    const y2 = Math.min(y + plank, py + ph);
                    for (let x = px + offset; x < px + pw; x += scale * 1.8) g.lineBetween(x, y + 1, x, Math.max(y + 1, y2 - 1));
                }
                break;
            }
            case 'carpet': {
                g.fillStyle(alt, 0.26);
                g.fillRect(px + 2, py + 2, Math.max(2, pw - 4), Math.max(2, ph - 4));
                g.lineStyle(1, tint, 0.35);
                for (let y = py + 6; y < py + ph; y += 8) g.lineBetween(px + 3, y, px + pw - 3, y);
                break;
            }
            case 'slate': {
                const step = scale * 1.5;
                g.lineStyle(1, alt, 0.5);
                for (let x = px + step; x < px + pw; x += step) g.lineBetween(x, py, x, py + ph);
                for (let y = py + step; y < py + ph; y += step) g.lineBetween(px, y, px + pw, y);
                break;
            }
            case 'concrete':
            default: {
                const step = scale * 2;
                g.lineStyle(1, alt, 0.35);
                for (let x = px + step; x < px + pw; x += step) g.lineBetween(x, py, x, py + ph);
                for (let y = py + step; y < py + ph; y += step) g.lineBetween(px, y, px + pw, y);
                g.fillStyle(alt, 0.35);
                for (let y = py + 7; y < py + ph; y += 17) {
                    for (let x = px + 9; x < px + pw; x += 23) g.fillRect(x, y, 2, 2);
                }
                break;
            }
        }
    }

    _drawRug(g, rug) {
        const { x, y, width: w, height: h } = rug;
        g.fillStyle(0x000000, 0.25);
        g.fillRect(x + 3, y + 4, w, h);
        g.fillStyle(rug.color, 1);
        g.fillRect(x, y, w, h);
        g.lineStyle(3, rug.border, 0.95);
        g.strokeRect(x + 1.5, y + 1.5, Math.max(2, w - 3), Math.max(2, h - 3));
        g.lineStyle(1, rug.accent != null ? rug.accent : rug.border, 0.8);
        g.strokeRect(x + 7, y + 7, Math.max(2, w - 14), Math.max(2, h - 14));
        g.fillStyle(rug.border, 0.55);
        for (let yy = y + 6; yy < y + h - 4; yy += 9) {
            g.fillRect(x - 3, yy, 3, 4);
            g.fillRect(x + w, yy, 3, 4);
        }
    }

    _drawStain(g, d) {
        g.fillStyle(d.color != null ? d.color : 0x1b1e24, 0.42);
        g.fillEllipse(d.x + d.width / 2, d.y + d.height / 2, d.width * 0.78, d.height * 0.72);
        g.fillStyle(0x000000, 0.22);
        g.fillEllipse(d.x + d.width * 0.42, d.y + d.height * 0.56, d.width * 0.32, d.height * 0.28);
    }

    _drawPoster(g, p) {
        g.fillStyle(0x000000, 0.35);
        g.fillRect(p.x + 2, p.y + 2, p.width, p.height);
        g.fillStyle(p.color, 1);
        g.fillRect(p.x, p.y, p.width, p.height);
        g.lineStyle(1.5, 0xf4e9d4, 0.7);
        g.strokeRect(p.x + 1, p.y + 1, Math.max(2, p.width - 2), Math.max(2, p.height - 2));
        g.fillStyle(p.accent != null ? p.accent : 0x1f2937, 0.85);
        g.fillTriangle(
            p.x + p.width * 0.15, p.y + p.height - 2,
            p.x + p.width * 0.45, p.y + 2,
            p.x + p.width * 0.62, p.y + p.height - 2
        );
    }

    /** Static solid furniture silhouettes baked into the floor RenderTexture. */
    _drawFurnitureSilhouette(g, f) {
        const { x, y, width: w, height: h } = f;
        const style = f.style || {};
        const fill = style.fill != null ? style.fill : 0x5a4a3e;
        const stroke = style.stroke != null ? style.stroke : 0x2e2620;
        const accent = style.accent != null ? style.accent : 0x8a6d4f;

        // soft drop shadow
        g.fillStyle(0x000000, 0.3);
        g.fillRoundedRect(x + 3, y + 4, w, h, 6);

        switch (f.silhouette) {
            case 'car': {
                const horizontal = w >= h;
                g.fillStyle(fill, 1);
                g.fillRoundedRect(x, y, w, h, 12);
                g.lineStyle(2, stroke, 1);
                g.strokeRoundedRect(x, y, w, h, 12);
                if (!horizontal) {
                    g.fillStyle(0x141b26, 0.92);
                    g.fillRoundedRect(x + w * 0.14, y + h * 0.26, w * 0.72, h * 0.44, 8);
                    g.fillStyle(accent, 0.65);
                    g.fillRect(x + w * 0.2, y + h * 0.21, w * 0.6, 7);
                    g.fillRect(x + w * 0.2, y + h * 0.71, w * 0.6, 7);
                    g.fillStyle(0x0c1018, 1);
                    for (const wy of [y + h * 0.17, y + h * 0.72]) {
                        g.fillRoundedRect(x - 5, wy, 8, 26, 3);
                        g.fillRoundedRect(x + w - 3, wy, 8, 26, 3);
                    }
                    g.lineStyle(1.5, stroke, 0.9);
                    g.lineBetween(x + w * 0.16, y + h * 0.82, x + w * 0.84, y + h * 0.82);
                } else {
                    g.fillStyle(0x141b26, 0.92);
                    g.fillRoundedRect(x + w * 0.26, y + h * 0.14, w * 0.44, h * 0.72, 8);
                    g.fillStyle(accent, 0.65);
                    g.fillRect(x + w * 0.21, y + h * 0.2, 7, h * 0.6);
                    g.fillRect(x + w * 0.71, y + h * 0.2, 7, h * 0.6);
                    g.fillStyle(0x0c1018, 1);
                    for (const wx of [x + w * 0.17, x + w * 0.72]) {
                        g.fillRoundedRect(wx, y - 5, 26, 8, 3);
                        g.fillRoundedRect(wx, y + h - 3, 26, 8, 3);
                    }
                    g.lineStyle(1.5, stroke, 0.9);
                    g.lineBetween(x + w * 0.82, y + h * 0.16, x + w * 0.82, y + h * 0.84);
                }
                break;
            }
            case 'bed': {
                g.fillStyle(fill, 1);
                g.fillRoundedRect(x, y, w, h, 5);
                g.lineStyle(2, stroke, 1);
                g.strokeRoundedRect(x, y, w, h, 5);
                if (h >= w) {
                    g.fillStyle(0xd9d2c0, 0.9);
                    g.fillRoundedRect(x + 6, y + 6, Math.max(2, w - 12), Math.min(22, h * 0.16), 4);
                    g.fillStyle(accent, 0.5);
                    g.fillRect(x + 3, y + h * 0.38, Math.max(2, w - 6), h * 0.34);
                    g.lineStyle(1.5, stroke, 0.7);
                    g.lineBetween(x + 3, y + h * 0.38, x + w - 3, y + h * 0.38);
                } else {
                    g.fillStyle(0xd9d2c0, 0.9);
                    g.fillRoundedRect(x + 6, y + 6, Math.min(22, w * 0.16), Math.max(2, h - 12), 4);
                    g.fillStyle(accent, 0.5);
                    g.fillRect(x + w * 0.38, y + 3, w * 0.34, Math.max(2, h - 6));
                    g.lineStyle(1.5, stroke, 0.7);
                    g.lineBetween(x + w * 0.38, y + 3, x + w * 0.38, y + h - 3);
                }
                break;
            }
            case 'couch': {
                g.fillStyle(fill, 1);
                g.fillRoundedRect(x, y, w, h, 6);
                g.lineStyle(2, stroke, 1);
                g.strokeRoundedRect(x, y, w, h, 6);
                g.fillStyle(accent, 0.55);
                if (h >= w) {
                    g.fillRect(x + 2, y + 4, w * 0.28, Math.max(2, h - 8));
                    g.lineStyle(1.5, stroke, 0.8);
                    for (let i = 1; i < 3; i++) {
                        const yy = y + (h * i) / 3;
                        g.lineBetween(x + w * 0.3, yy, x + w - 3, yy);
                    }
                } else {
                    g.fillRect(x + 4, y + 2, Math.max(2, w - 8), h * 0.28);
                    g.lineStyle(1.5, stroke, 0.8);
                    for (let i = 1; i < 3; i++) {
                        const xx = x + (w * i) / 3;
                        g.lineBetween(xx, y + h * 0.3, xx, y + h - 3);
                    }
                }
                break;
            }
            case 'counter':
            case 'island': {
                g.fillStyle(fill, 1);
                g.fillRect(x, y, w, h);
                g.lineStyle(2, stroke, 1);
                g.strokeRect(x + 0.5, y + 0.5, Math.max(2, w - 1), Math.max(2, h - 1));
                g.fillStyle(accent, 0.35);
                g.fillRect(x + 3, y + 3, Math.max(2, w - 6), Math.max(2, h - 6));
                g.lineStyle(1, stroke, 0.55);
                const edge = Math.min(Math.max(w, h) * 0.4, 12);
                if (h >= w) g.lineBetween(x + 3, y + edge, x + w - 3, y + edge);
                else g.lineBetween(x + edge, y + 3, x + edge, y + h - 3);
                break;
            }
            case 'table': {
                g.fillStyle(fill, 1);
                g.fillRoundedRect(x, y, w, h, 4);
                g.lineStyle(2, stroke, 1);
                g.strokeRoundedRect(x, y, w, h, 4);
                g.lineStyle(1, accent, 0.55);
                g.strokeRect(x + 4, y + 4, Math.max(2, w - 8), Math.max(2, h - 8));
                break;
            }
            case 'bathtub': {
                g.fillStyle(fill, 1);
                g.fillRoundedRect(x, y, w, h, 8);
                g.lineStyle(2, stroke, 1);
                g.strokeRoundedRect(x, y, w, h, 8);
                g.fillStyle(accent, 0.4);
                g.fillRoundedRect(x + 5, y + 5, Math.max(2, w - 10), Math.max(2, h - 10), 6);
                g.fillStyle(PAL.curb, 1);
                g.fillCircle(x + w * 0.85, y + h * 0.5, 3);
                break;
            }
            case 'toilet': {
                g.fillStyle(fill, 1);
                g.fillRoundedRect(x, y, w, Math.max(2, h * 0.34), 3);
                g.lineStyle(1.5, stroke, 1);
                g.strokeRoundedRect(x, y, w, Math.max(2, h * 0.34), 3);
                g.fillStyle(fill, 1);
                g.fillEllipse(x + w / 2, y + h * 0.66, w * 0.78, h * 0.56);
                g.lineStyle(1.5, stroke, 1);
                g.strokeEllipse(x + w / 2, y + h * 0.66, w * 0.78, h * 0.56);
                break;
            }
            case 'workbench': {
                g.fillStyle(fill, 1);
                g.fillRect(x, y, w, h);
                g.lineStyle(2, stroke, 1);
                g.strokeRect(x + 0.5, y + 0.5, Math.max(2, w - 1), Math.max(2, h - 1));
                g.fillStyle(accent, 0.5);
                if (h >= w) g.fillRect(x + 3, y + 3, Math.max(2, w - 6), Math.min(10, h * 0.12));
                else g.fillRect(x + 3, y + 3, Math.min(10, w * 0.12), Math.max(2, h - 6));
                g.lineStyle(1, stroke, 0.6);
                for (let i = 1; i < 3; i++) {
                    if (h >= w) {
                        const yy = y + (h * i) / 3;
                        g.lineBetween(x + 3, yy, x + w - 3, yy);
                    } else {
                        const xx = x + (w * i) / 3;
                        g.lineBetween(xx, y + 3, xx, y + h - 3);
                    }
                }
                break;
            }
            case 'appliance': {
                g.fillStyle(fill, 1);
                g.fillRoundedRect(x, y, w, h, 4);
                g.lineStyle(2, stroke, 1);
                g.strokeRoundedRect(x, y, w, h, 4);
                g.fillStyle(accent, 0.45);
                const rr = Math.min(w, h) * 0.3;
                g.fillCircle(x + w / 2, y + h / 2, rr);
                g.lineStyle(1.5, stroke, 0.8);
                g.strokeCircle(x + w / 2, y + h / 2, rr);
                break;
            }
            default: {
                g.fillStyle(fill, 1);
                g.fillRect(x, y, w, h);
                g.lineStyle(2, stroke, 1);
                g.strokeRect(x + 0.5, y + 0.5, Math.max(2, w - 1), Math.max(2, h - 1));
                g.lineStyle(1, accent, 0.5);
                g.strokeRect(x + 4, y + 4, Math.max(2, w - 8), Math.max(2, h - 8));
                break;
            }
        }
    }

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
        if (this.noiseGfx) this.noiseGfx.clear();
        this._clearLabels();
        this._hideSoundFlagLabels();
        this._lastFxDrawMs = -999;
        this._visionCache.mode = null;

        const geom = this.geom;
        const W = geom.widthPx;
        const H = geom.heightPx;
        const rtKey = `${this.house ? this.house.id : 'h'}:${this.floorNumber}`;
        const cachedRT = this._interiorRTCache.get(rtKey);
        const pop = this._currentPopulation
            || (this.house ? this._getFloorPopulation(this.house, this.floorNumber) : null);
        this._currentPopulation = pop;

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

            const decor = (pop && pop.roomDecor) || [];
            const floorByRoom = new Map();
            for (const d of decor) if (d.kind === 'floor') floorByRoom.set(d.roomId, d);

            // ---- room-specific floor tints + baked patterns (Room Archetypes)
            for (const room of geom.rooms) {
                const dec = floorByRoom.get(room.id);
                const tint = dec
                    ? dec.floorTint
                    : (ROOM_TINTS[room.type] != null ? ROOM_TINTS[room.type] : 0x40444f);
                const alt = dec && dec.floorAlt != null ? dec.floorAlt : tint;
                const pattern = dec ? dec.pattern : null;
                for (const [px, py, pw, ph] of room.partsPx) {
                    g.fillStyle(tint, 1);
                    g.fillRect(px, py, pw, ph);
                    if (pattern) {
                        this._drawFloorPattern(g, pattern, px, py, pw, ph, alt, tint, geom.scale);
                    } else if (room.type === 'kitchen' || room.type === 'bathroom' || room.type === 'nook' || room.type === 'utility') {
                        g.lineStyle(1, 0xffffff, 0.045);
                        for (let x = px + geom.scale; x < px + pw; x += geom.scale) g.lineBetween(x, py, x, py + ph);
                        for (let y = py + geom.scale; y < py + ph; y += geom.scale) g.lineBetween(px, y, px + pw, y);
                    } else if (room.type === 'living' || room.type === 'dining' || room.type === 'foyer' || room.type === 'hall' || room.type === 'bedroom') {
                        g.lineStyle(1, 0x000000, 0.09);
                        for (let y = py + geom.scale * 1.5; y < py + ph; y += geom.scale * 1.5) g.lineBetween(px, y, px + pw, y);
                    }
                    g.lineStyle(1, 0x000000, 0.28);
                    g.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
                }
            }

            // ---- baked decor: rugs → stains → wall posters (zero live Graphics)
            for (const d of decor) if (d.kind === 'rug') this._drawRug(g, d);
            for (const d of decor) if (d.kind === 'stain') this._drawStain(g, d);
            for (const d of decor) if (d.kind === 'poster') this._drawPoster(g, d);

            // ---- baked static furniture silhouettes (beds, couches, counters, garage car)
            for (const f of (pop && pop.furnitureRects) || []) {
                this._drawFurnitureSilhouette(g, f);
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

        // ---- Layer 2: interactive containers + one-way door panels + ground pickups from the atlas
        this._buildInteriorProps(pop);
        this._syncPickupSprites();
        if (this._bodyLayer) this._bodyLayer.setVisible(false);
        if (this._downWalkerLayer) this._downWalkerLayer.setVisible(false);
        if (this._walkerLayer) this._walkerLayer.setVisible(false);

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
        const nowMs = this._clock * 1000;

        // Throttle fxGfx redraws (flame/lamp flicker, walkers, defeated marks, slash arc) to ~15 Hz
        if (time - this._lastFxDrawMs >= 66 || this._lastFxDrawMs < 0) {
            this._lastFxDrawMs = time;
            fx.clear();
            if (this.mode === 'overworld') {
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
                // --- jet-fuel flames on un-cleared barrier stages only (flicker)
                const activeStages = getActiveFireStages(this.fireBarrierState);
                const clearedStages = getClearedFireStages(this.fireBarrierState);
                const totalStages = this.fireBarrierState.stages.length || 3;
                const remaining = remainingStages(this.fireBarrierState);

                for (const st of clearedStages) {
                    fx.fillStyle(0x11151e, 0.45);
                    fx.fillCircle(st.x, st.y, st.radius * 0.65);
                    fx.lineStyle(2, 0x7d8796, 0.18);
                    fx.strokeCircle(st.x, st.y, st.radius * 0.5);
                }

                for (const st of activeStages) {
                    const pulse = 0.75 + 0.25 * Math.sin(time * 0.009 + st.index);
                    fx.fillStyle(0xff7a2a, 0.16 * pulse);
                    fx.fillCircle(st.x, st.y, st.radius);
                    fx.fillStyle(0xffb347, 0.22 * pulse);
                    fx.fillCircle(st.x, st.y, st.radius * 0.5);
                    for (let j = -1; j <= 1; j++) {
                        const fx0 = st.x + j * 30;
                        const ph = time * 0.011 + st.index * 2.1 + (j + 1) * 1.4;
                        const h = 24 + 16 * Math.abs(Math.sin(ph)) + 6 * Math.sin(ph * 2.3);
                        const w = 14 + 4 * Math.sin(ph * 1.9);
                        fx.fillStyle(PAL.fire, 0.58 + 0.2 * Math.sin(ph * 3.1));
                        fx.fillTriangle(fx0 - w, st.y + 8, fx0 + w, st.y + 8, fx0 + Math.sin(ph) * 5, st.y - h);
                        fx.fillStyle(PAL.amberHot, 0.78);
                        fx.fillTriangle(fx0 - w * 0.45, st.y + 8, fx0 + w * 0.45, st.y + 8, fx0 + Math.sin(ph) * 3, st.y - h * 0.55);
                    }
                }

                // ambient crash glow scaled by remaining fire stages
                if (remaining > 0) {
                    const glow = 0.88 + 0.12 * Math.sin(time * 0.004);
                    fx.fillStyle(0xff7a2a, 0.05 * glow * (remaining / totalStages));
                    fx.fillCircle(CRASH_SITE.center.x, CRASH_SITE.center.y, 340);
                }

                // open exit beacon once all 3 fire stages are extinguished
                if (isBarrierCleared(this.fireBarrierState)) {
                    const exitR = 74 + 6 * Math.sin(time * 0.006);
                    fx.lineStyle(3, PAL.amber, 0.72);
                    fx.strokeCircle(CRASH_SITE.exitCircle.x, CRASH_SITE.exitCircle.y, exitR);
                    fx.fillStyle(PAL.amber, 0.08);
                    fx.fillCircle(CRASH_SITE.exitCircle.x, CRASH_SITE.exitCircle.y, exitR);
                }

                // CO2 extinguish hiss ring + smoke plume burst
                const activePlumes = stepSmokePlumes(this.smokePlumes, nowMs);
                for (const plume of activePlumes) {
                    const { r, alpha } = smokePlumeProgress(plume, nowMs);
                    fx.lineStyle(3, 0xd9e4ec, 0.68 * alpha);
                    fx.strokeCircle(plume.x, plume.y, r);
                    fx.fillStyle(0xc8d2dc, 0.30 * alpha);
                    fx.fillCircle(plume.x - r * 0.25, plume.y - r * 0.12, r * 0.42);
                    fx.fillStyle(0x9aa4b2, 0.26 * alpha);
                    fx.fillCircle(plume.x + r * 0.24, plume.y - r * 0.18, r * 0.36);
                    fx.fillStyle(0xc8d2dc, 0.22 * alpha);
                    fx.fillCircle(plume.x, plume.y + r * 0.15, r * 0.34);
                }

                // switched-on starter flashlight amber beam breadcrumb beside H9 minivan
                if (!isPickupTaken(this.pickupState, 'flashlight')) {
                    const fl = getPickupById('flashlight');
                    if (fl && fl.placement && fl.placement.scope === 'overworld') {
                        const bx = fl.placement.x;
                        const by = fl.placement.y;
                        const beamAngle = 2.45; // WSW toward the entrance stem
                        const beamHalf = 0.34;
                        const beamLen = 148;
                        const flFlick = 0.92 + 0.08 * Math.sin(time * 0.008);
                        fx.fillStyle(PAL.amber, 0.13 * flFlick);
                        fx.fillTriangle(
                            bx,
                            by,
                            bx + Math.cos(beamAngle - beamHalf) * beamLen,
                            by + Math.sin(beamAngle - beamHalf) * beamLen,
                            bx + Math.cos(beamAngle + beamHalf) * beamLen,
                            by + Math.sin(beamAngle + beamHalf) * beamLen
                        );
                        fx.fillStyle(PAL.amberHot, 0.85 * flFlick);
                        fx.fillCircle(bx, by, 5);
                    }
                }

                // --- dead officer placeholder, subtle ground marks, walkers & proximity sound flags
                this._drawDeadCopBody(fx, time);
                this._drawDefeatedMarks(fx);
                this._drawWalkersAndSoundFlags(fx, time, nowMs);
            }

            // --- melee bat slash arc + pistol tracer (overworld + indoors)
            this._drawMeleeSlash(fx, nowMs);
            this._drawFirearmTracer(fx, nowMs);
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

        // --- expanding noise pulse rings (BREAK IN / FORCED DOOR / safe crack)
        // Hooks directly into the future enemy alert radius (pulse.radius px).
        const activePulses = stepNoisePulses(this.noisePulses, nowMs);
        const ng = this.noiseGfx;
        if (ng) {
            ng.clear();
            for (const pulse of activePulses) {
                const { t, r } = noisePulseRadius(pulse, nowMs);
                const fade = Math.max(0, 1 - t);
                if (r < 1) continue;
                ng.lineStyle(3, pulse.color, 0.85 * fade);
                ng.strokeCircle(pulse.x, pulse.y, r);
                ng.lineStyle(1.5, PAL.amberHot, 0.5 * fade);
                ng.strokeCircle(pulse.x, pulse.y, Math.max(1, r * 0.84));
            }
        }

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

        // --- player sprite (96×96 → 48×48 world px, native +X facing, pivot 0.5/0.5)
        const damageFlashing = isDamageFlashActive(this.combatState, nowMs);
        if (damageFlashing) {
            pg.lineStyle(2.5, DUSK_VISION.CRIMSON, 0.72);
            pg.strokeCircle(x, y, PLAYER_RADIUS + 14);
        }
        if (this._playerSprite) {
            const pFrame = resolvePlayerFrame({
                loadout: hudLoadout(this.pickupState),
                moving: this._playerMoving,
                walkPhaseSec: this._playerWalkSec,
                isAiming: this._playerAiming,
                nowMs,
                combatState: this.combatState,
                firearmState: this.firearmState,
            });
            this._playerSprite.setPosition(x, y);
            this._playerSprite.setRotation(this.aimAngle);
            if (pFrame !== this._lastPlayerFrame) {
                this._playerSprite.setFrame(pFrame);
                this._lastPlayerFrame = pFrame;
            }
            if (typeof this._playerSprite.setTint === 'function') {
                if (damageFlashing) this._playerSprite.setTint(0xffc0b8);
                else if (typeof this._playerSprite.clearTint === 'function') this._playerSprite.clearTint();
                else this._playerSprite.setTint(0xffffff);
            }
        }

        // --- smooth 60fps pooled walker sprites (hidden outside overworld / camera cull)
        this._syncWalkerSprites(nowMs);
    }

    _syncBodySprites() {
        if (this._deadCopSprite && this.deadCopBody) {
            const copFrame = resolveDeadCopFrame(this.deadCopBody);
            if (copFrame !== this._lastDeadCopFrame) {
                this._deadCopSprite.setFrame(copFrame);
                this._lastDeadCopFrame = copFrame;
            }
        }
        if (this._neighborBodySprite) {
            const neighFrame = resolveNeighborBodyFrame(this.pickupState);
            if (neighFrame !== this._lastNeighborFrame) {
                this._neighborBodySprite.setFrame(neighFrame);
                this._lastNeighborFrame = neighFrame;
            }
        }
    }

    _syncWalkerSprites(nowMs = 0) {
        if (!this._walkerLayer || !this._walkerSprites) return;
        if (this.mode !== 'overworld' || !this.walkerState || !Array.isArray(this.walkerState.walkers)) {
            for (const spr of this._walkerPool) {
                spr.setVisible(false);
                spr.setActive(false);
            }
            this._walkerSprites.clear();
            return;
        }

        const px = this.pos.x;
        const py = this.pos.y;
        const sightRects = this.overworldGeom.sightRects;
        const coneRange = WALKTHROUGH_TUNING.overworldConeRange;
        const coneHalf = WALKTHROUGH_TUNING.overworldConeHalfAngle;
        const aliveIds = new Set();

        for (const w of this.walkerState.walkers) {
            if (!w || !w.active || w.dead) continue;
            aliveIds.add(w.id);

            const dist = Math.hypot(w.x - px, w.y - py);
            const inCone = dist <= DUSK_VISION.CLOSE_VISIBLE_RADIUS
                || isPointInVision(w.x, w.y, px, py, this.aimAngle, coneHalf, coneRange, sightRects);
            const alpha = inCone ? 1.0 : 0.55;
            const frame = resolveWalkerFrame(w, {
                nowMs,
                playerPos: this.pos,
                animTimeSec: this._clock,
            });
            const sz = walkerDisplaySize(w.type);
            const flashing = Number.isFinite(w.hitFlashUntilMs) && w.hitFlashUntilMs > nowMs;

            let spr = this._walkerSprites.get(w.id);
            if (!spr) {
                spr = this._walkerPool.find((s) => !s.active);
                if (!spr) {
                    spr = this.add.image(w.x, w.y, ATLAS_KEY, frame).setOrigin(0.5, 0.5);
                    this._walkerPool.push(spr);
                    this._walkerLayer.add(spr);
                }
                spr._lastFrameName = '';
                this._walkerSprites.set(w.id, spr);
            }
            spr.setPosition(w.x, w.y);
            spr.setRotation(w.facing);
            spr.setDisplaySize(sz.w, sz.h);
            spr.setAlpha(alpha);
            if (spr._lastFrameName !== frame) {
                spr.setFrame(frame);
                spr._lastFrameName = frame;
            }
            if (typeof spr.setTint === 'function') {
                if (flashing) spr.setTint(0xf4e9d4);
                else if (typeof spr.clearTint === 'function') spr.clearTint();
                else spr.setTint(0xffffff);
            }
            spr.setVisible(true);
            spr.setActive(true);
        }

        for (const [id, spr] of this._walkerSprites.entries()) {
            if (!aliveIds.has(id)) {
                spr.setVisible(false);
                spr.setActive(false);
                this._walkerSprites.delete(id);
            }
        }
    }

    _drawDeadCopBody(_fx, _time) {
        // Layer 2 atlas sprites replace the old placeholder circles & glow rings (S13b).
        this._syncBodySprites();
    }

    _drawFirearmTracer(fx, nowMs) {
        if (!this.firearmState || !this.firearmState.activeTracer) return;
        const tracer = this.firearmState.activeTracer;
        const prog = activeTracerProgress(tracer, nowMs);
        if (!prog) {
            this.firearmState.activeTracer = null;
            return;
        }
        const alpha = prog.alpha;
        // Muzzle flash
        fx.fillStyle(PAL.amberHot, 0.85 * alpha);
        fx.fillCircle(tracer.x1, tracer.y1, 9 * alpha + 2);
        // Bullet tracer line
        fx.lineStyle(3, PAL.amber, 0.55 * alpha);
        fx.lineBetween(tracer.x1, tracer.y1, tracer.x2, tracer.y2);
        fx.lineStyle(1.5, 0xf4e9d4, 0.92 * alpha);
        fx.lineBetween(tracer.x1, tracer.y1, tracer.x2, tracer.y2);
        // Impact spark ring
        if (tracer.hit) {
            fx.lineStyle(2, PAL.amberHot, 0.85 * alpha);
            fx.strokeCircle(tracer.x2, tracer.y2, 6 + 10 * prog.t);
        }
    }

    _drawDefeatedMarks(fx) {
        if (!Array.isArray(this.defeatedMarks) || !this.defeatedMarks.length) return;
        for (const m of this.defeatedMarks) {
            const r = m.radius || 11;
            fx.fillStyle(0x1b151a, 0.5);
            fx.fillCircle(m.x, m.y, r * 0.85);
            fx.fillStyle(0x6b262e, 0.32);
            fx.fillCircle(m.x + 2, m.y + 1, r * 0.45);
        }
    }

    _drawMeleeSlash(fx, nowMs) {
        if (!this.combatState || !this.combatState.activeSlash) return;
        const slash = this.combatState.activeSlash;
        const prog = activeSlashProgress(slash, nowMs);
        if (!prog) {
            this.combatState.activeSlash = null;
            return;
        }
        const alpha = prog.alpha;
        const steps = 12;
        const startA = slash.angle - slash.halfArcRad;
        const spanA = slash.halfArcRad * 2;
        const outerPts = [];
        const innerPts = [];
        for (let i = 0; i <= steps; i++) {
            const a = startA + (spanA * i) / steps;
            const c = Math.cos(a);
            const s = Math.sin(a);
            outerPts.push({ x: slash.x + c * slash.reachPx, y: slash.y + s * slash.reachPx });
            innerPts.push({ x: slash.x + c * slash.reachPx * 0.68, y: slash.y + s * slash.reachPx * 0.68 });
        }
        fx.fillStyle(PAL.amber, 0.22 * alpha);
        fx.fillPoints([{ x: slash.x, y: slash.y }, ...outerPts], true);
        fx.lineStyle(4, PAL.amberHot, 0.92 * alpha);
        fx.strokePoints(outerPts, false);
        fx.lineStyle(2, PAL.amber, 0.55 * alpha);
        fx.strokePoints(innerPts, false);
        if (slash.hitCount > 0) {
            const hx = slash.x + Math.cos(slash.angle) * (slash.reachPx * 0.72);
            const hy = slash.y + Math.sin(slash.angle) * (slash.reachPx * 0.72);
            fx.lineStyle(2, 0xf4e9d4, 0.78 * alpha);
            fx.strokeCircle(hx, hy, 8 + 10 * prog.t);
        }
    }

    _handleWalkerEvents(events, hasHeadset, timeMs) {
        if (!hasHeadset || !this.hud || !Array.isArray(events) || !events.length) return;
        if (timeMs - this._lastAcousticToastMs < 2400) return;
        const cue = events.find((ev) => (ev.kind === 'chase' || ev.kind === 'investigate') && ev.label);
        if (!cue) return;
        this._lastAcousticToastMs = timeMs;
        this.hud.toast(`HEADSET · ${cue.label}`, cue.kind === 'chase' ? 'warn' : 'info');
    }

    _hideSoundFlagLabels() {
        if (!this._soundFlagLabels) return;
        for (const lbl of this._soundFlagLabels) lbl.setVisible(false);
    }

    _acquireSoundFlagLabel(index) {
        if (!this._soundFlagLabels) this._soundFlagLabels = [];
        while (this._soundFlagLabels.length <= index) {
            const t = this.add.text(0, 0, '', {
                fontFamily: '"JetBrains Mono", monospace',
                fontSize: '9px',
                color: '#ffb347',
                fontStyle: 'bold',
                align: 'center',
                resolution: 2,
            });
            t.setOrigin(0.5, 0.5);
            t.setDepth(12);
            t.setVisible(false);
            this._soundFlagLabels.push(t);
        }
        return this._soundFlagLabels[index];
    }

    _drawWalkersAndSoundFlags(fx, time, nowMs = 0) {
        if (!this.walkerState || !Array.isArray(this.walkerState.walkers)) {
            this._hideSoundFlagLabels();
            return;
        }
        const px = this.pos.x;
        const py = this.pos.y;
        const sightRects = this.overworldGeom.sightRects;
        const coneRange = WALKTHROUGH_TUNING.overworldConeRange;
        const coneHalf = WALKTHROUGH_TUNING.overworldConeHalfAngle;

        for (const w of this.walkerState.walkers) {
            if (!w || !w.active) continue;
            const flashing = Number.isFinite(w.hitFlashUntilMs) && w.hitFlashUntilMs > nowMs;

            if (flashing) {
                fx.lineStyle(2, PAL.amberHot, 0.88);
                fx.strokeCircle(w.x, w.y, w.radius + 9);
            } else if (w.staggerTimer > 0) {
                fx.lineStyle(1.5, PAL.amber, 0.65);
                fx.strokeCircle(w.x, w.y, w.radius + 8);
            }

            // State alert pip above sprite (walker body renders via pooled Layer 3 suburbs_atlas sprite)
            if (w.state === WALKER_STATES.CHASE) {
                const pipY = w.y - w.radius - 15;
                fx.fillStyle(DUSK_VISION.CRIMSON, 0.35);
                fx.fillCircle(w.x, pipY, 6);
                fx.fillStyle(DUSK_VISION.CRIMSON, 0.95);
                fx.fillCircle(w.x, pipY, 3.5);
            } else if (w.state === WALKER_STATES.ALERT || w.state === WALKER_STATES.INVESTIGATE) {
                const pipY = w.y - w.radius - 15;
                fx.fillStyle(DUSK_VISION.AMBER, 0.95);
                fx.fillCircle(w.x, pipY, 3.2);
            }
        }

        // Proximity sound flags (bare ears → vague amber ripples; headset → wider + labeled pings)
        const hasHeadset = hudLoadout(this.pickupState).hasHeadset;
        const flags = collectSoundFlags(this.walkerState.walkers, {
            playerPos: this.pos,
            aimAngle: this.aimAngle,
            coneHalfAngle: coneHalf,
            coneRange,
            sightRects,
            hasHeadset,
        });

        let usedLabels = 0;
        for (const flag of flags) {
            const period = Math.max(200, flag.periodMs || 1000);
            for (let ring = 0; ring < 2; ring++) {
                const phase = ((time / period) + ring * 0.5) % 1;
                const r = 14 + phase * (28 + 20 * flag.intensity);
                const ringAlpha = (1 - phase) * (0.45 + 0.35 * flag.intensity);
                fx.lineStyle(2, flag.color, ringAlpha);
                fx.strokeCircle(flag.x, flag.y, r);
            }
            if (hasHeadset && flag.label && usedLabels < 8) {
                const lbl = this._acquireSoundFlagLabel(usedLabels++);
                lbl.setText(flag.label);
                lbl.setColor(flag.state === WALKER_STATES.CHASE ? '#ff6961' : '#ffb347');
                lbl.setPosition(flag.x, flag.y - 26);
                lbl.setVisible(true);
            }
        }
        if (this._soundFlagLabels) {
            for (let i = usedLabels; i < this._soundFlagLabels.length; i++) {
                this._soundFlagLabels[i].setVisible(false);
            }
        }
    }
}

export default SuburbsScene;
