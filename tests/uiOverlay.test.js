import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describeContinueButton, KEYBOARD_CONTROLS } from '../src/ui/mainMenu.js';
import {
  formatAmmo,
  limbStateClass,
  buildMinimapModel,
  weaponLabel,
  consumableInfo,
  LIMB_PARTS,
  WEAPON_LABELS,
  CONSUMABLE_INFO,
} from '../src/ui/raidHud.js';

const root = resolve(__dirname, '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

describe('Suburban Dusk design tokens (tokens.css)', () => {
  const tokens = read('src/ui/tokens.css');

  it('locks the required palette values', () => {
    expect(tokens).toContain('--bg-void: #0b0d10');
    expect(tokens).toContain('--panel: rgba(16, 19, 24, 0.90)');
    expect(tokens).toContain('--amber: #e2a447');
    expect(tokens).toContain('--olive: #6f8f5c');
    expect(tokens).toContain('--danger: #d94b4b');
    expect(tokens).toContain('--blood: #9e2234');
  });

  it('locks the type stack and 44px+ touch targets', () => {
    expect(tokens).toMatch(/Barlow Condensed/);
    expect(tokens).toMatch(/JetBrains Mono/);
    expect(tokens).toContain('--touch-min: 44px');
    expect(tokens).toMatch(/@media \(pointer: coarse\)/);
    expect(tokens).toMatch(/@media \(max-height: 520px\)/);
  });
});

describe('index.html overlay layer', () => {
  const html = read('index.html');

  it('mounts #ui-root above the game canvas and loads both fonts', () => {
    expect(html).toMatch(/<div id="ui-root"><\/div>/);
    expect(html).toMatch(/#ui-root\s*{[^}]*position:\s*fixed/);
    expect(html).toMatch(/Barlow\+Condensed/);
    expect(html).toMatch(/JetBrains\+Mono/);
  });
});

describe('mainMenu helpers', () => {
  it('describes the Continue button from save info', () => {
    expect(describeContinueButton(null)).toMatchObject({ label: 'Continue', disabled: true });
    expect(describeContinueButton({ hasSave: false })).toMatchObject({ disabled: true });
    const state = describeContinueButton({
      hasSave: true,
      level: 3,
      levelName: 'Rooftop',
      hp: 120,
      maxHp: 190,
      weaponLabel: 'RIFLE',
    });
    expect(state.disabled).toBe(false);
    expect(state.meta).toBe('LV3 Rooftop · HP 120/190 · RIFLE');
  });

  it('lists keyboard and touch controls for the settings sheet', () => {
    const keys = KEYBOARD_CONTROLS.map(([k]) => k);
    expect(keys).toEqual(expect.arrayContaining(['WASD', 'Space', 'Tab / I', 'Touch']));
  });
});

describe('raidHud helpers', () => {
  it('formats magazine-fed ammo readouts', () => {
    expect(formatAmmo({ weapon: 'pistol', equippedMag: { rounds: 7, maxRounds: 15 } }))
      .toEqual({ main: '7', sub: '/ 15', empty: false });
    expect(formatAmmo({ weapon: 'rifle', equippedMag: null }))
      .toMatchObject({ main: '—', empty: true });
    expect(formatAmmo({ weapon: 'smg', equippedMag: { rounds: 0, maxRounds: 30 } }))
      .toMatchObject({ main: '0', empty: true });
  });

  it('formats tube/bolt weapon ammo readouts with reserve', () => {
    expect(formatAmmo({ weapon: 'shotgun', magazineRounds: 2, magSize: 4, reserve: 12 }))
      .toEqual({ main: '2/4', sub: '12 reserve', empty: false });
    expect(formatAmmo({ weapon: 'crossbow', magazineRounds: 0, magSize: 1, reserve: 0 }))
      .toEqual({ main: '0/1', sub: 'no reserve', empty: true });
  });

  it('maps limb hp and status effects to CSS classes', () => {
    expect(limbStateClass({ hp: 10, maxHp: 10, effects: [] })).toBe('rh-limb hp-ok');
    expect(limbStateClass({ hp: 4, maxHp: 10, effects: [] })).toBe('rh-limb hp-hurt');
    expect(limbStateClass({ hp: 2, maxHp: 10, effects: ['major_bleed'] })).toBe('rh-limb hp-crit fx-bleed-major');
    expect(limbStateClass({ hp: 3, maxHp: 10, effects: ['break'] })).toBe('rh-limb hp-crit fx-break');
    expect(limbStateClass({ hp: 0, maxHp: 10, effects: [] })).toBe('rh-limb hp-dead');
    expect(limbStateClass({ hp: 10, maxHp: 10 }, true)).toBe('rh-limb fx-flash');
  });

  it('builds the minimap model only when the map is held outside risk rooms', () => {
    const grid = {
      cols: 2,
      rows: 2,
      currentRoom: 0,
      rooms: [
        { col: 0, row: 0, visited: true, cleared: true, isExit: false },
        { col: 1, row: 0, visited: true, cleared: false, isExit: true },
      ],
    };
    expect(buildMinimapModel({ hasMap: false, roomGrid: grid }).visible).toBe(false);
    expect(buildMinimapModel({ hasMap: true, inRiskRoom: true, roomGrid: grid }).visible).toBe(false);

    const model = buildMinimapModel({ hasMap: true, roomGrid: grid });
    expect(model.visible).toBe(true);
    expect(model.cells[0]).toMatchObject({ col: 0, row: 0, state: 'current' });
    expect(model.cells[1]).toMatchObject({ col: 1, row: 0, state: 'exit', isExit: true });
  });

  it('covers every weapon and quickslot consumable in the game', () => {
    expect(Object.keys(WEAPON_LABELS)).toEqual(expect.arrayContaining(['pistol', 'smg', 'rifle', 'shotgun', 'crossbow']));
    expect(weaponLabel('pistol')).toBe('9MM PISTOL');
    expect(weaponLabel(null)).toBe('UNARMED');
    expect(Object.keys(CONSUMABLE_INFO)).toEqual(expect.arrayContaining(['adrenaline', 'armor_patch', 'antidote']));
    expect(consumableInfo('antidote')).toMatchObject({ code: 'AN', filled: true });
    expect(consumableInfo(null)).toMatchObject({ filled: false });
    expect(LIMB_PARTS).toHaveLength(8);
  });
});

describe('raidHud DOM + CSS contract', () => {
  const js = read('src/ui/raidHud.js');
  const css = read('src/ui/raidHud.css');

  it('renders the five required HUD regions', () => {
    const regions = ['rh-top', 'rh-minimap', 'rh-vitals', 'rh-quick', 'rh-weapon'];
    for (const cls of regions) expect(js).toContain(cls);
    for (const cls of regions) expect(css).toContain(`.${cls}`);
    expect(js).toContain('rh-limbs');
    expect(css).toContain('.rh-limb');
    expect(css).toContain('.rh-fill-hp');
    expect(css).toContain('.rh-fill-blood');
    expect(css).toContain('.rh-fill-stamina');
    expect(css).toContain('.rh-fill-infection');
  });

  it('lifts the bottom HUD clear of the touch thumbstick zones at phone landscape height', () => {
    const mobile = css.slice(css.indexOf('@media (max-height: 520px)'));
    expect(mobile).toMatch(/\.rh-vitals\s*{[^}]*bottom:\s*calc\(186px/);
    expect(mobile).toMatch(/\.rh-weapon\s*{[^}]*bottom:\s*calc\(210px/);
  });
});
