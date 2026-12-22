import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p) => readFileSync(resolve(process.cwd(), p), 'utf8');

const scene = read('src/levels/suburbsScene.js');
const game = read('src/game.js');
const mainMenu = read('src/ui/mainMenu.js');
const hideoutRadio = read('src/ui/hideoutRadio.js');
const hideoutCss = read('src/ui/hideoutRadio.css');
const suburbsHud = read('src/ui/suburbsHud.js');
const suburbsHudCss = read('src/ui/suburbsHud.css');

describe('SuburbsScene registration + entry points', () => {
    it('registers SuburbsScene in the Phaser scene list under the SuburbsScene key', () => {
        expect(game).toContain("import { SuburbsScene } from './levels/suburbsScene.js'");
        expect(game).toMatch(/scene:\s*\[[^\]]*SuburbsScene[^\]]*\]/);
        expect(scene).toContain("super(SUBURBS_SCENE_KEY)");
        expect(scene).toContain("export const SUBURBS_SCENE_KEY = 'SuburbsScene'");
        expect(scene).toContain('export class SuburbsScene extends Phaser.Scene');
    });

    it('boots straight into the Cul-de-Sac on /?level=suburbs', () => {
        expect(game).toMatch(/URLSearchParams\(window\.location\.search\)\.get\('level'\)/);
        expect(game).toMatch(/levelParam === 'suburbs'[\s\S]{0,120}this\.scene\.start\('SuburbsScene'\)/);
    });

    it('offers a walkthrough button on the main menu wired to onSuburbs', () => {
        expect(mainMenu).toContain('data-action="suburbs"');
        expect(mainMenu).toContain('Suburbs Cul-de-Sac (Walkthrough)');
        expect(mainMenu).toMatch(/action === 'suburbs'[\s\S]{0,160}opts\.onSuburbs/);
        expect(game).toContain('onSuburbs: () => this.startSuburbsWalkthrough()');
        expect(game).toMatch(/startSuburbsWalkthrough\(\)[\s\S]{0,140}this\.scene\.start\('SuburbsScene'\)/);
    });

    it('offers a walkthrough button on the Radio Desk MAP tab wired to onSuburbsWalkthrough', () => {
        expect(hideoutRadio).toContain('data-action="suburbs-walkthrough"');
        expect(hideoutRadio).toContain('SUBURBS CUL-DE-SAC (WALKTHROUGH)');
        expect(hideoutRadio).toMatch(/case 'suburbs-walkthrough'[\s\S]{0,200}opts\.onSuburbsWalkthrough/);
        expect(hideoutRadio).toMatch(/function mapHtml[\s\S]*hr-walkthrough/);
        expect(hideoutCss).toContain('.hr-walkthrough');
        expect(hideoutCss).toMatch(/\.hr-walkthrough-btn\s*{[^}]*min-height:\s*44px/);
        expect(game).toContain('onSuburbsWalkthrough: () =>');
    });
});

describe('SuburbsScene overworld render contract', () => {
    it('draws the locked Suburban Dusk palette', () => {
        expect(scene).toContain('SUBURBAN_DUSK_PALETTE as PAL');
        expect(scene).toContain('PAL.indigo');
        expect(scene).toContain('PAL.amber');
        expect(scene).toContain('PAL.amberHot');
        expect(scene).toContain('PAL.fire');
        expect(scene).toContain('PAL.lawn');
        expect(scene).toContain('PAL.asphalt');
        expect(scene).toContain('PAL.concrete');
        expect(scene).toContain('PAL.forest');
    });

    it('renders every overworld landmark from the S8 level data', () => {
        // Roads, forest trees, center island (oak/hedges/mailboxes/streetlamp), crash site, houses, vehicles
        expect(scene).toContain('_drawRoads');
        expect(scene).toContain('_drawForest');
        expect(scene).toContain('SUBURBS_CUL_DE_SAC.overworld.forest.trees');
        expect(scene).toContain('_drawIsland');
        expect(scene).toContain('CENTER_ISLAND');
        expect(scene).toContain('features.oakTree');
        expect(scene).toContain('features.streetlamp');
        expect(scene).toContain('island-mailboxes');
        expect(scene).toContain('_drawCrashSite');
        expect(scene).toContain('CRASH_SITE');
        expect(scene).toContain('CRASH_SITE.fireBarrier.stages');
        expect(scene).toContain('_drawHouses');
        expect(scene).toContain('HOUSES');
        expect(scene).toContain('_drawVehicles');
        expect(scene).toContain('VEHICLES');
    });

    it('starts the player at Start X facing north', () => {
        expect(scene).toMatch(/this\.pos = \{ x: START_SPAWN\.x, y: START_SPAWN\.y \}/);
        expect(scene).toContain("this.aimAngle = -Math.PI / 2");
    });
});

describe('SuburbsScene input + vision cone contract', () => {
    it('uses the unified InputController (touch sticks + WASD/mouse/F)', () => {
        expect(scene).toContain("import { createInputController } from '../inputController.js'");
        expect(scene).toMatch(/createInputController\(this,\s*\{\s*getPlayer: \(\) => this\.pos/);
        expect(scene).toContain('frame.interact');
        expect(scene).toContain('frame.moveX');
        expect(scene).toContain('frame.moveY');
        expect(scene).toContain('frame.isAiming');
        expect(scene).toContain('frame.pause');
        expect(scene).toContain('frame.toggleInventory');
    });

    it('sweeps a two-layer raycast vision cone clipped by collision walls', () => {
        expect(scene).toContain("import { computeVisionPolygon, DUSK_VISION } from '../vision.js'");
        expect(scene).toContain('this.overworldGeom.sightRects');
        expect(scene).toContain('this.geom.wallRects');
        // outer + inner cone polygons
        expect(scene).toContain('outerPts');
        expect(scene).toContain('innerPts');
        expect(scene).toMatch(/computeVisionPolygon\(x, y, this\.aimAngle, halfAngle, range, walls/);
        expect(scene).toMatch(/computeVisionPolygon\(x, y, this\.aimAngle, halfAngle \* 0\.6, range \* 0\.52, walls/);
    });

    it('shows the top HUD strip with the location format H5 · 1F · FOYER', () => {
        expect(scene).toContain("import { createSuburbsHud } from '../ui/suburbsHud.js'");
        expect(scene).toContain('createSuburbsHud(');
        expect(scene).toMatch(/title: `\$\{this\.house\.id\} · \$\{this\.floorNumber\}F · \$\{roomLabel\}`/);
        expect(suburbsHud).toContain('sh-strip');
        expect(suburbsHudCss).toContain('.sh-strip');
    });

    it('returns to the main menu cleanly from pause and drops the ?level=suburbs param', () => {
        expect(suburbsHud).toMatch(/ref === 'pauseMenu'[\s\S]{0,160}opts\.onPauseMenu/);
        expect(scene).toMatch(/onPauseMenu: \(\) => this\._goMainMenu\(\)/);
        expect(scene).toMatch(/searchParams\.get\('level'\) === 'suburbs'[\s\S]{0,200}history\.replaceState/);
    });

    it('wires PACK and PAUSE pills through the HUD + pause card', () => {
        expect(suburbsHud).toContain('data-ref="pause"');
        expect(suburbsHud).toContain('data-ref="resume"');
        expect(suburbsHud).toContain('opts.onResume');
        expect(scene).toMatch(/frame\.toggleInventory[\s\S]{0,140}this\.hud\.toast/);
        expect(scene).toMatch(/onMenu: \(\) => this\._setPaused\(true\)/);
        expect(scene).toContain('onResume: () => this._setPaused(false)');
    });
});

describe('SuburbsScene interior transitions + multi-floor stairs', () => {
    it('enters a house Floor 1 from any overworld door portal', () => {
        expect(scene).toContain('findNearbyOverworldPortal(this.pos.x, this.pos.y)');
        expect(scene).toMatch(/_enterHouse\(houseId, exit\)[\s\S]{0,500}this\._getFloorGeom\(house, 1\)/);
        expect(scene).toMatch(/p\.spawn\.x \* INTERIOR_SCALE/);
    });

    it('switches 1F <-> 2F via stairwell portals at the matching landing', () => {
        expect(scene).toMatch(/p\.kind === 'stairs'[\s\S]{0,120}this\._switchFloor\(this\.house, p\.target\.floor, p\.targetPx\)/);
        expect(scene).toMatch(/_switchFloor\(house, floorNumber, targetPx\)/);
    });

    it('exits to the cul-de-sac right outside the exact door', () => {
        expect(scene).toContain('findExteriorExitPoint(this.overworldGeom, house, exit, PLAYER_RADIUS)');
        expect(scene).toMatch(/p\.kind === 'exterior'[\s\S]{0,80}this\._exitHouse\(p\.exit\)/);
    });

    it('uses fade transitions (NES TMNT style) that swap state mid-fade', () => {
        expect(scene).toContain('cam.fadeOut(');
        expect(scene).toContain('cam.fadeIn(');
        expect(scene).toMatch(/_transition\(swapFn\)/);
    });

    it('renders authentic interior walls, doorways, room tints and floor nameplates', () => {
        expect(scene).toContain('geom.wallSegments');
        expect(scene).toContain('geom.openings');
        expect(scene).toContain('ROOM_TINTS');
        for (const type of ['garage', 'living', 'kitchen', 'bathroom', 'bedroom']) {
            expect(scene).toContain(`${type}:`);
        }
        expect(scene).toMatch(/room\.label\.toUpperCase\(\)/);
        expect(scene).toContain('geom.portal');
    });
});

describe('Architecture pass invariants — ZERO enemies, ZERO loot', () => {
    it('suburbsScene.js contains no enemy or loot spawning code', () => {
        expect(scene).not.toMatch(/enemySpawns\s*:\s*\[[^\]]+\]/);
        expect(scene).not.toMatch(/lootTables\s*:\s*\[[^\]]+\]/);
        expect(scene).not.toMatch(/spawnEnemy|addEnemy|spawnLoot|dropLoot|createEnemy/);
        expect(scene).not.toMatch(/from '\.\.\/enemy|from '\.\.\/loot|inventory\.js|medical\.js/);
    });

    it('does not add enemy or loot systems to the menu/hideout wiring', () => {
        expect(hideoutRadio).toContain('no enemies');
        expect(mainMenu).toContain('no enemies');
    });
});
