# Suburban Dusk — Character & Enemy Art Direction (L01)

> **Status:** Art Direction Brief (docs-only slice, replaces legacy Kenney recipe in `ART_GUIDE.md` for `redesign/suburban-dusk-mobile`)
> **Target:** Level 01 — The Suburbs Cul-de-Sac (`src/levels/suburbsScene.js`, `docs/levels/L01_SUBURBS_CUL_DE_SAC.md`)
> **Rendering Contract:** Single packed RGBA atlas (`suburbs_atlas`), pooled `Phaser.Sprite` / `Phaser.Image` instances, zero per-frame `Phaser.Graphics` (`docs/ARCHITECTURE_RENDER_AND_ENTITIES.md`)

---

## 1. Direction in one paragraph

**Suburban Dusk / Graphic-Novel Americana** — grounded, inked, painterly-flat top-down illustration tuned for a quiet Michigan tract neighborhood twenty minutes after the lights went out. Every character uses bold, high-contrast silhouettes wrapped in crisp `#0c1018` ink outlines (`2–3px` in `96×96` source art, ~`1–1.5` world px on screen) over the locked dusk palette: deep indigo twilight `#141b29`, sodium-vapor amber `#e8a245` (hot core `#ffb347`), and faded lawn green `#2d4234`, extended only by defensible character accents — rim-lit bone cream `#f0e4cc` (skin highlights, henley, motion smear), dried rust-crimson `#9e2f2b` (wounds, old blood), police navy `#1e2d44` with muted brass `#d4a94e` (officer uniform/badge), and infected sage-pallor `#7f8f7a` (dead skin that separates cleanly from both indigo asphalt `#232a38` and green grass). All sprites are strictly overhead top-down facing **`+X` (right)** and sized large enough to read cleanly at arm's length on a phone — honoring Joe's explicit rejection of tiny sprites. What this art must **not** look like: generic fantasy (glowing runes, undead wizards), tacticool military shooter (replacing the old Kenney `soldier1_gun` pass in `ART_GUIDE.md`), or pixel-art nostalgia.

---

## 2. Player survivor

Replaces the placeholder circle drawn in `SuburbsScene._drawDynamic` (`PLAYER_RADIUS = 10`, `20px` white/amber circle + `18px` aim line).

- **Silhouette & clothing:** Civilian suburban survivor — worn slate-blue field overshirt (`#4d5b68`) over a bone-cream henley collar (`#f0e4cc`) and dark jeans (`#283242`), short matte hair, zero tactical vest or helmet. Broad top-down shoulders (`28–30` world px across) with a distinct oval head (`14–16` world px) offset slightly aft (`-2` world px on X) and `2–3px` `#0c1018` ink outline.
- **Facing & pivot:** Native facing **`+X` (right)**, centered pivot `(0.5, 0.5)` at torso midpoint so `sprite.setRotation(this.aimAngle)` maps 1:1 to movement and the `72px` Aim-and-Release stick.
- **Phone display size:** Authored at **`96×96` px**, rendered at **`48×48` world px** (`scale = 0.5`). At `WALKTHROUGH_TUNING.visibleHeight = 440` (`src/levels/suburbsScene.js`) on the verified `986×443 @2.4x` Vanadium viewport (`docs/ARCHITECTURE_RENDER_AND_ENTITIES.md`), `zoom ≈ 1.10`: the survivor displays at **`~53×53` CSS px** (**`~127` physical px**, **~12% of screen height** — **2.4×** the `20px` placeholder circle, zero upscaling blur). Collision stays `PLAYER_RADIUS = 10`; the `28px` shoulder core visually clears `45px` (`2.5 ft × 18 px/ft` `INTERIOR_SCALE`) bathroom and WIC doorways without clipping awkwardly.
- **At-a-glance aim read:** Asymmetric forward lead arm/weapon projecting `14–24` world px along `+X`, paired with a subtle `#f0e4cc` / `#e8a245` top-edge rim highlight on the brow and lead hand. The weapon axis aligns directly with the 71° (`CONE_HALF_ANGLE = 0.62`, `src/vision.js`) flashlight cone.
- **Weapon readability (melee-first → RE2 pistol breadcrumb per `L01_SUBURBS_CUL_DE_SAC.md` §4):**
  - **Unarmed (Start X):** Compact guard hands tucked forward along `+X` (`~10` world px past torso).
  - **Bat / melee (H1 / garage):** Pale ash bat (`#c9a878`, `24` world px long, `#1a1f29` grip tape) held across the right shoulder and forearm projecting clearly past the torso silhouette. `swing_01..02` sweeps a **`~110°`** forward arc with a single inked cream motion smear (`#f0e4cc` at `60%` alpha).
  - **Pistol (Dead Cop breadcrumb, ~3 rounds):** Two-handed forward extension (`18` world px along `+X`), brushed gunmetal slide (`#8c96a6`) with crisp top specular line. `aim` pulls shoulders square and narrows stance; `fire` bakes a sharp 1-frame `#ffb347` muzzle wedge.
- **Frame list (20 frames, `96×96`):**
  - Unarmed (5): `player_unarmed_idle`, `player_unarmed_walk_01`..`04`
  - Bat (7): `player_bat_idle`, `player_bat_walk_01`..`04`, `player_bat_swing_01`, `player_bat_swing_02`
  - Pistol (7): `player_pistol_idle`, `player_pistol_walk_01`..`04`, `player_pistol_aim`, `player_pistol_fire`
  - Shared hit (1): `player_hit` (`120ms` shoulder-recoil flinch, works with any weapon state)

---

## 3. L01 enemy roster

**Canon faction rule:** **Zombies never attack zombies.** **Bandits** are the separate hostile human enemy type (tied to future Wave 4 `survivor_holdout` occupancy in H4/H7 per `docs/levels/ROOM_ARCHETYPES_AND_TENSION.md`).

L01 uses a **minimal 3-sprite grounded infected roster** — enough silhouette variety across 9 Allen Edwin houses while honoring melee-first tutorial pacing:

| ID | Role & Stance (`DESIGN.md` §5a) | Posture & Silhouette Rule | Colors / Tint | Source → Display px | Frames |
|---|---|---|---|---|---|
| **`walker_a`** | Primary cul-de-sac & interior threat (`stance: 'upright'` — arms/chest/head) | Broad slumped `30px` shoulders, canted head, **both arms reaching** `14–18` world px along `+X` (instant tell vs. armed player). | Sage pallor `#7f8f7a`, faded burgundy-brown jacket `#5c3b3a`, dark trousers `#252a36`, dried crimson collar smear `#9e2f2b`. Optional light tint `0xdedede`–`0xffffff` only. | `96×96` → **`48×48`** (~`53` CSS px) | 8: `walker_a_idle`, `walker_a_walk_01`..`04`, `walker_a_lunge`, `walker_a_hit`, `walker_a_down` |
| **`walker_b`** | Visual sibling for variety across houses (`stance: 'upright'`) | Narrower `26px` shoulders, crooked neck, **half-torn hood**, one dragging arm + one forward claw along `+X` (breaks up clone packs). | Ash-sage skin `#869082`, faded teal-olive hoodie `#344a4c`, charcoal sweats `#262b36`, bloodied forearms `#9e2f2b`. Light tint only. | `96×96` → **`46×46`** (~`51` CSS px) | 8: `walker_b_idle`, `walker_b_walk_01`..`04`, `walker_b_lunge`, `walker_b_hit`, `walker_b_down` |
| **`walker_crawler`** | Sparse ambush threat, 1–2 total in L01 (`stance: 'onAllFours'` — legs/abdomen) | **Prone elongated silhouette** (`~46×28` world px along X — roughly 2:1 length:width so it reads instantly at cone edge), splayed grasping hands forward, torn trailing legs. | Pallor `#7f8f7a`, shredded denim/flannel `#3e4a59`, dark blood trail `#7d2220`. No neon tint. | `96×96` → **`52×52`** (~`57` CSS px) | 6: `crawler_idle`, `crawler_crawl_01`..`03`, `crawler_bite`, `crawler_down` |

**Legacy `DESIGN.md` roster verdict for L01:**

- **Leaper — DEFER to Zone 2 (Main Road):** High-speed pounce + `+break` limb modifier punishes melee-first players inside tight `18 px/ft` rooms before splints, armor, or ammo exist.
- **Spitter — EXCLUDE (defer Zone 3+):** Ranged acid (`+black` limb) breaks melee-first tutorial pacing and grounded dusk Americana tone.
- **Bandit — EXCLUDE from active L01 combat (defer Zone 2 / Wave 4 occupancy):** Hostile human gunman; introduce on the open Main Road or inside H4/H7 `survivor_holdout` standoffs once the player has firearms.
- **Exploder / Boss / Necromancer — EXCLUDE:** Late-zone arcade escalation; Necromancer conflicts directly with Suburban Dusk realism unless fully reimagined.

---

## 4. Bodies & set-dressing characters

Static Layer 2 atlas sprites (`suburbs_atlas`, depth 2, zero live `Phaser.Graphics`) delivering L01's zero-arrow breadcrumbs (`docs/levels/L01_SUBURBS_CUL_DE_SAC.md` §1, §4).

- **Fallen Neighbor (`body_neighbor`):** Placed in the **H9 driveway** beside `driveway-minivan-h9` (`1490, 2100`, `104×48` world px vehicle).
  - Size: **`128×96` source → `64×48` world px** (~`70×53` CSS px).
  - `body_neighbor_unlooted`: Sprawled civilian in faded plaid flannel (`#6e3d35`) and denim (`#344257`), splayed arm pointing toward the minivan. Beside the hand: a **switched-on flashlight** (`#ffb347` baked lens core — pairs with one low-cadence dynamic `#e8a245` light wedge in `fxGfx` over `#2d4234` grass) and a **small `3×4` canvas daypack** (`#7a7456`, `#f0e4cc` straps, `#e8a245` zipper glint).
  - `body_neighbor_looted`: Daypack and flashlight removed; darker muted tint (`#7b8089` equivalent baked pass) and `fxGfx` beam turns off so the landmark visibly resolves once collected.
- **Dead Cop (`body_cop`):** RE2 firearm breadcrumb (~3 rounds left in pistol), near the **south crash strip** (default recommendation) or **H5** (see §6).
  - Size: **`128×96` source → `64×48` world px** (~`70×53` CSS px).
  - `body_cop_unlooted`: Fallen officer in dark navy uniform (`#1e2d44`), matte utility belt (`#141820`), knocked-off peaked cap, brass chest badge glint (`#d4a94e`). Outstretched right hand frames a crisp **`18px` gunmetal service pistol** (`#9aa4b4` top highlight) and loose magazine/rounds (`#e8a245` brass edge) resting cleanly on `#232a38` asphalt.
  - `body_cop_looted`: Pistol, spare rounds, and holster contents removed; duller contrast so players know at a glance it is empty.

**Four diegetic "loot me" cues (no quest arrows or sparkle beams):**
1. **Warm light anchor:** Neighbor's amber flashlight beam; cop sits inside the south crash fire's ambient `#ff7a2a`/`#e8a245` rim glow (or H5 porch pool).
2. **High-value prop contrast:** Bright metal/canvas edges (`#9aa4b4`, `#f0e4cc`, `#e8a245`, `#d4a94e`) bounded by `2px` `#0c1018` ink outlines against dark dusk surfaces.
3. **Hard frame swap:** `_unlooted` → `_looted` physically removes the daypack/flashlight or pistol/mag on screen.
4. **Contextual prompt:** Existing proximity pill (`INTERIOR_CONTAINER_REACH = 54` px) surfaces `LOOT` only when standing next to the body.

---

## 5. Asset manifest

All character and body sprites extend the single packed atlas **`suburbs_atlas`** (currently `420×368`, 55 frames in `src/levels/suburbsAtlas.js`). Every enemy uses pooled `Phaser.Sprite` instances hidden via `sprite.setVisible(false)` outside the cached 32-ray `computeVisionPolygon` cone (`docs/ARCHITECTURE_RENDER_AND_ENTITIES.md` Layer 3).

| Sprite ID | Source px (Display px) | Frame Names | Atlas Packing Note |
|---|---|---|---|
| `player_unarmed` | `96×96` (`48×48`) | `player_unarmed_idle`, `player_unarmed_walk_01`..`04` (5) | Row shelf, `4px` gutter, pivot `(0.5, 0.5)`, faces `+X`. |
| `player_bat` | `96×96` (`48×48`) | `player_bat_idle`, `player_bat_walk_01`..`04`, `player_bat_swing_01`..`02` (7) | Same `96×96` shelf; smear stays inside cell padding. |
| `player_pistol` | `96×96` (`48×48`) | `player_pistol_idle`, `player_pistol_walk_01`..`04`, `player_pistol_aim`, `player_pistol_fire` (7) | Same `96×96` shelf; muzzle wedge baked inside `+X` margin. |
| `player_hit` | `96×96` (`48×48`) | `player_hit` (1) | Shared recoil frame across unarmed/bat/pistol. |
| `walker_a` | `96×96` (`48×48`) | `walker_a_idle`, `walker_a_walk_01`..`04`, `walker_a_lunge`, `walker_a_hit`, `walker_a_down` (8) | Pooled Layer 3 sprite; `_down` shifts to depth 1. |
| `walker_b` | `96×96` (`46×46`) | `walker_b_idle`, `walker_b_walk_01`..`04`, `walker_b_lunge`, `walker_b_hit`, `walker_b_down` (8) | Pooled Layer 3 sprite; slightly scaled to `0.48` at spawn. |
| `walker_crawler` | `96×96` (`52×52`) | `crawler_idle`, `crawler_crawl_01`..`03`, `crawler_bite`, `crawler_down` (6) | Pooled Layer 3 sprite; elongated body centered on pivot. |
| `body_neighbor` | `128×96` (`64×48`) | `body_neighbor_unlooted`, `body_neighbor_looted` (2) | Layer 2 static `Phaser.Image`; swaps frame on loot, toggles `fxGfx` beam. |
| `body_cop` | `128×96` (`64×48`) | `body_cop_unlooted`, `body_cop_looted` (2) | Layer 2 static `Phaser.Image`; swaps frame on loot. |
| *Existing props* | `48×48` / `64×16` (1:1) | 26 container pairs (`52`) + `door_closed`, `door_locked`, `door_open` (`3`) = **55** | Migrated from Canvas2D into same PNG sheet (zero behavior change). |

**Packing budget (one `1024×1024` RGBA PNG + Phaser JSON hash, `4px` gutter / `2px` edge extrude):**
- **42 × `96×96` character frames:** `10` per row (`1000px` wide) × `5` rows = **`1000×500` px**
- **4 × `128×96` body frames:** `4` across = **`528×100` px**
- **55 existing props (`52 × 48×48`, `3 × 64×16`):** `3` rows (`932px` max row width) = **`~1000×156` px**
- **Total:** **101 frames**, **`~764px`** used height (**~25% spare headroom** for Zone 2 props), **4 MB** uncompressed VRAM, **1 batched WebGL draw call** for all Layer 2 props + Layer 3 enemies. Replace the runtime Canvas2D prop generator in `suburbsAtlas.js` with this pre-packed atlas once art ships.

---

## 6. Open art calls (Joe's call)

1. **Production method: hand-inked vector/digital art vs. AI-generated sprites with manual cleanup?**
   - *Recommendation:* Hand-inked vector/digital ink.
   - *Why:* Locks `2–3px` outline weight, exact `(0.5, 0.5)` `+X` pivots, and smooth walk cycles across all 46 frames without AI cleanup drift.
2. **Dynamic player layers in L01: show equipped daypack / alternate melee tools (crowbar/knife) on the sprite?**
   - *Recommendation:* Keep one melee silhouette (bat) and omit a visual backpack overlay for L01.
   - *Why:* Prevents multiplying 20 player frames to 40+ before combat locks, while the progressive HUD backpack icon already sells the daypack moment.
3. **Dead Cop placement (south crash strip vs. H5) and optional single H5 Leaper teaser?**
   - *Recommendation:* Place Dead Cop beside the south crash strip and defer Leaper completely to Zone 2.
   - *Why:* Anchors the RE2 pistol breadcrumb at the burning fuselage landmark and keeps L01's tight interiors fair for melee-first players.

---

## 7. Do-not-draw list

1. **No glowing loot auras, sparkle rings, or quest arrows** around bodies, daypacks, extinguishers, or doors (violates zero-arrow tutorial design).
2. **No generic fantasy glow or magic effects** — no glowing green eyes, floating necromancer runes, neon acid pools, or arcane smoke.
3. **No military / tacticool gear on the L01 player** — no ballistic helmet, plate carrier, NVGs, or rifle silhouette (retires Kenney `soldier1_gun`).
4. **No tiny or pixel-art retro sprites** — no `16×16`/`32×32` nearest-neighbor nostalgia, no sub-`40` world px characters.
5. **No side-view or 3/4 isometric framing** — overhead top-down facing `+X` only so rotation matches aim angle.
6. **No full-channel neon tints** (`0x00ff00`, `0xff0000`, `0x00ffff`) on characters — muted multiply tints only.
7. **No post-apocalyptic junkyard / sci-fi clutter** — L01 is a fresh Michigan suburb (Allen Edwin homes, minivans, cardboard totes, backyard oaks) minutes after the plane crash, not Mad Max wasteland.
8. **No baked checkerboards, soft blurry drop shadows outside alpha, or per-frame `Phaser.Graphics` bodies** — true RGBA transparency inside `suburbs_atlas` only.

---

## Files read

- `docs/levels/L01_SUBURBS_CUL_DE_SAC.md`
- `docs/levels/ROOM_ARCHETYPES_AND_TENSION.md`
- `docs/ARCHITECTURE_RENDER_AND_ENTITIES.md`
- `ART_GUIDE.md`
- `DESIGN.md`
- `src/levels/suburbsScene.js`
- `src/levels/suburbsAtlas.js`
- `src/levels/suburbsGeometry.js`
- `src/levels/suburbsCulDeSac.js`
- `src/levels/roomArchetypes.js`
- `src/levels/floorPlans.js`
- `src/vision.js`
