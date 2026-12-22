/**
 * Responsive viewport helpers for the fixed 800x600 game design space.
 *
 * - Menu / Hideout scenes render their 800x600 layout through a single
 *   "contain" camera (same framing as the old Phaser.Scale.FIT behaviour).
 * - GameScene renders the 800x600 room on the main camera zoomed to COVER the
 *   viewport (rooms fill the screen, sprites stay large) with a clamped follow
 *   camera, while the legacy 800x600 HUD/inventory/modals render on a second
 *   "hud" camera zoomed to CONTAIN 800x600 so they remain usable until the HTML
 *   UI layer replaces them.
 */

export const DESIGN_WIDTH = 800;
export const DESIGN_HEIGHT = 600;

/** Current viewport size in CSS/game pixels (Phaser Scale.RESIZE keeps these in sync). */
export function getViewportSize(scene) {
    const gs = scene.scale && scene.scale.gameSize;
    const w = gs ? gs.width : (scene.scale ? scene.scale.width : DESIGN_WIDTH);
    const h = gs ? gs.height : (scene.scale ? scene.scale.height : DESIGN_HEIGHT);
    return { width: Math.max(1, w || DESIGN_WIDTH), height: Math.max(1, h || DESIGN_HEIGHT) };
}

/**
 * Fit an 800x600 scene into the viewport (letterboxed, centered).
 * Used by MainMenuScene, HideoutScene and GameScene inventory-only mode.
 */
export function installFixedStageCamera(scene) {
    const cam = scene.cameras.main;
    if (!cam || !scene.scale) return null;

    const apply = () => {
        const { width: w, height: h } = getViewportSize(scene);
        const zoom = Math.min(w / DESIGN_WIDTH, h / DESIGN_HEIGHT);
        cam.setSize(w, h);
        cam.setZoom(zoom);
        // Put design-space (400,300) in the middle of the viewport.
        cam.setScroll(DESIGN_WIDTH / 2 - w / 2, DESIGN_HEIGHT / 2 - h / 2);
    };

    apply();
    const onResize = () => apply();
    scene.scale.on('resize', onResize);
    const dispose = () => {
        scene.scale.off('resize', onResize);
        if (scene._disposeFixedStage === dispose) scene._disposeFixedStage = null;
    };
    scene.events.once('shutdown', dispose);
    scene._disposeFixedStage = dispose;
    scene._applyFixedStage = apply;
    return apply;
}

/**
 * Install the responsive GameScene viewport.
 *
 * @param {Phaser.Scene} scene
 * @param {{ inventoryOnly?: boolean }} [opts]
 * @returns {() => void | null} viewport apply function
 */
export function installGameStage(scene, opts = {}) {
    const main = scene.cameras.main;
    if (!main || !scene.scale) return null;

    scene._uiLayerDepth = 0;

    // Inventory-only mode (Hideout loadout screen reusing GameScene's InvUI) is
    // a pure 800x600 UI scene: fit it as a single camera, no HUD split needed.
    if (opts.inventoryOnly) {
        scene._hudCam = null;
        scene._worldCam = main;
        return installFixedStageCamera(scene);
    }

    const dl = scene.sys.displayList;
    const origAdd = dl.add;
    const { width: startW, height: startH } = getViewportSize(scene);

    const hudCam = scene.cameras.add(0, 0, startW, startH, false, 'hud');
    scene._worldCam = main;
    scene._hudCam = hudCam;
    scene._origDisplayListAdd = origAdd;

    /**
     * Route every newly created game object to the right camera.
     * World objects -> main camera only; UI objects -> hud camera only.
     * UI is detected by the `withUiLayer()` depth counter or by the inventory
     * being open (drag ghosts, rig popup, delete confirms are created lazily).
     */
    dl.add = function patchedDisplayListAdd(child, skipCallback) {
        const res = origAdd.call(this, child, skipCallback);
        if (child && typeof child === 'object' && child.cameraFilter !== undefined) {
            const isUi = (scene._uiLayerDepth || 0) > 0 || scene.isInventoryOpen === true;
            if (isUi) {
                child.cameraFilter |= main.id;
                // The hud camera is scroll-offset (not scroll-zero), so UI
                // objects must always use scrollFactor 1 to stay in design space.
                if (typeof child.setScrollFactor === 'function') {
                    const origSetScrollFactor = child.setScrollFactor.bind(child);
                    child.setScrollFactor = function keepUiScrollFactor() {
                        return origSetScrollFactor(1, 1);
                    };
                }
            } else {
                child.cameraFilter |= hudCam.id;
            }
        }
        return res;
    };

    main.setBounds(0, 0, DESIGN_WIDTH, DESIGN_HEIGHT);

    const apply = () => {
        const { width: w, height: h } = getViewportSize(scene);

        // --- World camera: cover the viewport (never tiny), follow player inside the room ---
        main.setSize(w, h);
        const worldZoom = Math.max(1, w / DESIGN_WIDTH, h / DESIGN_HEIGHT);
        main.setZoom(worldZoom);
        if (scene.player && main._follow !== scene.player) {
            main.startFollow(scene.player, true, 0.2, 0.2);
        }

        // --- HUD camera: contain the legacy 800x600 UI layout, centered ---
        hudCam.setSize(w, h);
        const hudZoom = Math.min(w / DESIGN_WIDTH, h / DESIGN_HEIGHT);
        hudCam.setZoom(hudZoom);
        hudCam.setScroll(DESIGN_WIDTH / 2 - w / 2, DESIGN_HEIGHT / 2 - h / 2);
    };

    apply();
    const onResize = () => apply();
    scene.scale.on('resize', onResize);

    const dispose = () => {
        scene.scale.off('resize', onResize);
        if (scene._origDisplayListAdd) {
            scene.sys.displayList.add = scene._origDisplayListAdd;
            scene._origDisplayListAdd = null;
        }
        scene._hudCam = null;
        if (scene._disposeGameStage === dispose) scene._disposeGameStage = null;
    };
    scene.events.once('shutdown', dispose);
    scene._disposeGameStage = dispose;
    scene._applyGameViewport = apply;

    return apply;
}

/** Run fn with all objects it creates tagged as HUD/UI layer objects. */
export function withUiLayer(scene, fn) {
    scene._uiLayerDepth = (scene._uiLayerDepth || 0) + 1;
    try {
        return fn();
    } finally {
        scene._uiLayerDepth = Math.max(0, (scene._uiLayerDepth || 1) - 1);
    }
}
