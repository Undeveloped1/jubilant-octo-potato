# Room Archetypes, Solid Furniture, Doors & Occupancy Tension

> **Scope:** Reusable suburban house population system (Reference House: **H1 — Bottom-Left Starter Ranch, `integrity_1250`**).
> **Performance Contract:** Strictly obeys `docs/ARCHITECTURE_RENDER_AND_ENTITIES.md` — static room floors/rugs/wall details bake into the floor's `RenderTexture`; all containers, doors, and props render from **one packed Sprite Atlas** (`suburbs_atlas`). Zero live `Phaser.Graphics` per frame, zero `backdrop-filter: blur()`.

---

## 1. Core Design Pillars (Joe, 2026-12-22)

1. **No Manual Per-House Busywork:** Room Archetypes define realistic furniture, solid collision barriers, visual differentiation, and loot pools once. Every Allen Edwin house inherits these rules automatically, with per-house overrides only for hero POIs.
2. **One-Way Interior Doors (Sightline Tension Without Tedium):**
   - Open-concept arches (`Foyer ↔ Great Room ↔ Kitchen ↔ Nook`) remain open.
   - Real doors exist on bedrooms, bathrooms, closets, pantries, mudroom-to-garage, and exterior entries.
   - Starting states mix **ajar/open (~40%)**, **closed (~45% — blocks vision cone & movement)**, and **locked (~15% — key or noisy force-open)**.
   - Doors are **one-way open (NOT re-closable)** so players never waste taps closing doors behind them.
3. **Solid Furniture Barriers & Instant Visual Differentiation:**
   - Players **cannot walk over beds, couches, kitchen islands, dining tables, bookshelves, or parked cars** — furniture creates real indoor navigation lanes and tactical cover.
   - Every room type reads at a glance under a flashlight beam via distinct floor/rug colors, wall accents (e.g., posters in kids' rooms), and unmistakable silhouettes.
4. **House Access State & Occupancy Tension ("Enter at Your Own Risk"):**
   - **Open / Unlocked houses:** Picked-over, lower loot density, lower risk.
   - **Locked / Barricaded houses:** Higher loot density, untouched safes/garages — **and ambiguous threat**: you don't know if the house is empty, sealed full of infected who turned inside, or **occupied by living survivors hiding out** (future karma/standoff hook: back off, negotiate/help, or fight & steal for negative karma).
   - **Noise Consequence:** Breaking a car window, forcing a locked door, or prying a container emits a **noise radius** that draws zombies and alerts anyone inside.

---

## 2. Suburban Room Archetypes (Reference Template: H1 `integrity_1250`)

| Archetype | Visual Identity & Solid Barriers | Searchable Containers (Interact Verb) | Realistic Loot Pool |
|---|---|---|---|
| **Garage (`garage`)** *(High-value)* | Oil-stained concrete, **parked car (solid)**, workbench, stacked totes & cardboard boxes | `SEARCH · STORAGE TOTES`, `SEARCH · CARDBOARD BOXES`, `SEARCH · TOOL CHEST`, `SEARCH · CAR TRUNK`, `BREAK IN · CAR CABIN` *(noisy!)* | Hammers, crowbar, machete/bat, **Fire Extinguisher (`1×2`)**, backpacks/camping gear, scrap, duct tape, flashlight/batteries, spare keys |
| **Mudroom (`mudroom`)** | Slate/linoleum entry mat, cubby bench (solid), coat rack | `SEARCH · CUBBY BENCH`, `SEARCH · COAT RACK` | Spare house/car/garage keys, rags/bandages, light jacket, small gym bag |
| **Kitchen & Nook (`kitchen`, `nook`)** | Light checkered tile, L-counter + island (solid), fridge, dining table (solid) | `SEARCH · UNDER SINK`, `SEARCH · PANTRY / CABINETS`, `SEARCH · FRIDGE`, `SEARCH · KNIFE BLOCK` | **Fire Extinguisher (`1×2`, under sink)**, kitchen knife / rolling pin, canned food, bottled water, lighter/matches |
| **Great Room (`living`)** | Warm hardwood + area rug, L-couch (solid), coffee table, TV stand, bookshelf (solid) | `SEARCH · BOOKSHELF`, `SEARCH · TV CONSOLE`, `SEARCH · END TABLE` | Batteries, radio/electronics parts, neighbor notes/leads, lighters |
| **Bathroom (`bathroom`)** | Cool pale tile, bathtub (solid), vanity, toilet (solid) | `SEARCH · MED CABINET`, `SEARCH · VANITY` | Bandages, antiseptic, painkillers, first-aid kit, surgical tape |
| **Kids Room (`kids_room` — Bed 2)** | Distinct soft-blue/teal floor & rug, twin bed (solid), desk, toy chest, **wall posters** | `SEARCH · TOY CHEST`, `SEARCH · KIDS DESK`, `SEARCH · CLOSET` | Small **school daypack (`3×4`)**, flashlight, batteries, walkie-talkie/electronics, aluminum bat, toys/crayons |
| **Primary Bedroom & W.I.C. (`primary_bedroom`, `closet`)** | Muted burgundy/olive rug, queen bed (solid), 2 nightstands, dresser (solid), corner safe | `SEARCH · NIGHTSTAND`, `SEARCH · DRESSER`, `UNLOCK · BEDROOM SAFE` *(locked)*, `SEARCH · CLOSET BINS` | Valuables/barter goods, **small handgun/ammo (in safe — rare/locked)**, sturdy jacket, watch/cash, keys |

---

## 3. Occupancy & Karma Hooks (Data-Ready for Wave 4)

Every house record carries an `occupancyProfile` metadata field (not yet spawning NPCs in the H1 container pass, but wired cleanly into the schema):
- `state`: `'open' | 'closed' | 'locked'`
- `lootMultiplier`: `0.55` (open/picked-over) · `0.85` (closed) · `1.35` (locked/intact)
- `occupancyHint`: `'empty' | 'infected_sealed' | 'survivor_holdout'`
- `noiseEvents`: breaking car cabin glass (`radius: 420`), forcing a locked door (`radius: 520`), cracking a safe (`radius: 300`).
