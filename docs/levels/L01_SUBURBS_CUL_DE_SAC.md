# Level 01 — The Suburbs (Cul-de-Sac Tutorial)

> **Status:** Draft v0.1 (from Joe's hand-drawn sketch + design session, 2026-12-22)
> **Aesthetic:** Suburban Dusk / Graphic-Novel Americana (deep indigo twilight `#141b29`, sodium-vapor amber `#e8a245`, faded suburban greens `#2d4234`, large readable sprites).
> **Architecture:** NES TMNT split — scrolling **Cul-de-Sac Overworld** + enterable **House Interiors** (room-by-room tactical clearing).

---

## 1. Premise & Spatial Hook

You wake up at the mouth of a quiet, isolated suburban cul-de-sac surrounded by **dense forest** (natural hard map boundary — no fake arena walls).

- **Spawn (`Start X`):** In the vertical entrance stem between Houses #1 and #9, immediately **north of the Exit**.
- **The Exit Gate:** Running across the bottom cross-road is a **crashed plane debris field** engulfed in **jet-fuel flames**, severing the cul-de-sac from the wider neighborhood (Zone 2: Main Road + second cul-de-sac).
- **Zero-Arrow Tutorial Logic:** On second one, looking south shows the roaring fuselage + flames blocking the only road out. No glowing quest arrows, no pop-up tutorial walls. Environmental breadcrumbs teach every mechanic organically:
  - **Starter gear breadcrumb:** A wrecked minivan / fallen neighbor in a nearby driveway or front yard with a **switched-on flashlight** casting a faint amber beam across the grass beside a **small starter daypack** — draws the eye naturally without UI icons.
  - **Objective intuition:** Everyone knows fire extinguishers live in **garages and kitchens**. Finding 3 physical Fire Extinguishers lets you extinguish the jet-fuel barrier in 3 visible stages and cross the debris field.

---

## 2. Overworld Layout (9-House Keyhole Cul-de-Sac)

```
            [ Dense Forest Perimeter ]
       [H4]            [H5]            [H6]
          \         (Anchor)          /
     [H3]   .------- Bulb --------.   [H7]
            |   [Center Island]   |
            |  Oak / Hedges /     |
            |  Mailboxes / Lamp   |
     [H2]  [Car]               [Car]  [H8]
            |                     |
     [H1]   |      [Start X]      |   [H9]
            |                     |
  =====[ TAIL / FLAMES (EXIT) / FUSELAGE ]=====> (Zone 2: Main Road)
```

### Key Landmarks
- **Cul-de-Sac Center Island:** Landscaped turnaround island (large oak tree, trimmed hedges, brick mailbox cluster, flickering streetlamp, scattered plane luggage/wing scrap). **Purpose:** breaks sightlines across the bulb so the player cannot sweep all 5 upper houses from the neck — forces movement and makes **proximity sound flags** essential.
- **2 Curb Vehicles:** Parked/burning cars at the left neck (by House #2) and lower-right inner curve (by House #8). Natural first sound-flag ambush points.
- **Dense Forest Border:** Surrounds left, top, and right edges cleanly; blocks movement and sightlines.
- **Plane Crash Exit Strip:** Horizontal cross-road along the south border with tail section left, fuselage + **3-stage jet-fuel flame wall** blocking the center exit circle, and nose/debris extending right.

---

## 3. The 9 Houses ("Little Boxes Made of Ticky-Tacky" — Allen Edwin Homes)

All 9 houses use real **Allen Edwin Homes** yuppie-suburb tract-home templates (flipped/mirrored across lots, attached **2-car garages**, most **2-story** with walkable 1F ↔ 2F stairs). **Build Phase 1 = architecture & traversal ONLY (zero enemies, zero loot)** so we can walk the neighborhood and place POIs/loot/threats deliberately.

### Locked Floor-Plan Templates
- **`integrity_1250` (1,252 sq ft Starter Ranch — 1F + 2-Car Garage):** Front porch → Foyer → open Great Room + Kitchen + Nook (back sliding door); 2-Car Garage → Mudroom → Kitchen; L-Hallway → Bed 2, Bath, Primary Bed + WIC.
- **`integrity_1605` (1,603 sq ft Mid-Suburb Ranch — 1F + 2-Car Garage):** Covered porch → Foyer → Central Spine Hall 1 splitting Left Wing (Primary Suite + Bath + WIC, Bed 2 & 3 + Shared Bath) from Right Wing (Great Room + Kitchen + Pantry + Mudroom/Laundry + 2-Car Garage).
- **`integrity_1520` (1,516 sq ft 2-Story Yuppie Colonial — 1F + 2F + 2-Car Garage):**
  - **1F:** Covered Porch → Foyer (Coat Closet) → Central Stairs; Left: Great Room → Kitchen → Nook (back door); Right: Pantry → Mudroom → Powder Room → huge 2-Car Garage.
  - **2F:** East Stairs Landing → horizontal central Hall 1 → North: Bed 2 (NW), Laundry alcove (N), Bed 3 (NE); South: Shared Bath 2 (W), Primary Bedroom (SW) → Walk-In Closet (SE).

| Plot | Position | Template (Floors) | Planned Role (Phase 2 POIs) |
|---|---|---|---|
| **H1** | Bottom-left stem | `integrity_1250` (1F + garage) | Intro starter house; unlocked; Extinguisher #1 candidate. |
| **H9** | Bottom-right stem | `integrity_1250` mirrored (1F + garage) | Intro house; driveway minivan + fallen neighbor (lit flashlight + small daypack). |
| **H2** | Lower-mid-left shoulder | `integrity_1520` (2F + garage) | Behind left curb car; teaches door-peeking, stairs, sound flags. |
| **H8** | Lower-mid-right shoulder | `integrity_1520` mirrored (2F + garage) | Behind right curb car; Tactical Headset candidate. |
| **H3** | Upper-mid-left bulb | `integrity_1605` (1F + garage) | Central spine hallway; Extinguisher #2 candidate. |
| **H7** | Upper-mid-right bulb | `integrity_1520` (2F + garage, debris-damaged) | Plane debris hit; high-value garage + yard shed. |
| **H4** | Top-left corner | `integrity_1520` mirrored (2F + garage) | Tight 2-story clearing; meds/scrap cache. |
| **H6** | Top-right corner | `integrity_1605` mirrored (1F + garage, damaged) | Quick garage/porch grab. |
| **H5** | Top-center bulb | **`integrity_1520` (2F + garage — Anchor)** | Crown house; Extinguisher #3 + first Radio Contact lead + RE2 firearm breadcrumb. |

---

## 4. Progressive HUD & Organic Discovery (No Scripted Tutorial)

The Suburbs should **never feel like a tutorial mission**. No pop-up walls, no frozen "Press X to continue" prompts, no glowing quest arrows. Every system introduces itself when the player physically touches it in the world:

1. **Progressive HUD Affordances:**
   - **Pockets → Backpack:** At spawn, you have **no backpack** — only your 4 pocket slots appear in the HUD/inventory. The **Backpack icon only appears on your HUD once you pick up and equip a backpack** (e.g., the small starter daypack beside the fallen neighbor's lit flashlight). The player immediately *feels* what changed without a single line of explanation.
   - **Bare Ears → Headset:** Sound flags start as vague close-range amber ripples. Equipping the headset in the cul-de-sac immediately widens the hearing ring and sharpens ripples into labeled pings (`SHAMBLE`, `GROAN`, `STEP`).
   - **Melee-First → RE2 Firearm Breadcrumb:** You start the Suburbs with **melee only** (e.g. bat/crowbar found in starter house/garage) — no ammo counter and no `RELOAD` button on screen. Your first firearm is an **RE2-style breadcrumb** (a dead cop by the crash/exit or House #5 with a pistol and ~3 bullets left in the mag), making every single round precious and organically introducing reload/ammo UI only when it matters.
   - **Touch Controls (No Separate FIRE or Stationary USE Button):** Remove the dedicated `FIRE` button and the stationary `USE` circle so the right aim thumb stays completely unobstructed. Use a larger (`72px`) right aim stick with **Aim-and-Release** (red armed ring at 65%). Replace stationary `USE` with a **Contextual Interact Popup Pill** (bottom-center, hidden when idle) that pops in ONLY when near an interactable with the exact verb: `OPEN` / `ENTER` (doors), `UPSTAIRS` / `DOWNSTAIRS` (stairs), `USE` (switches), `SEARCH` (containers/shelves/garages), `LOOT` (bodies), `PICK UP` (ground items), `EXTINGUISH` (plane crash fire). Hide `RELOAD` until armed with a firearm.
2. **Physical Fire Extinguishers (`1×2` or `2×2` cells):**
   - Carrying an extinguisher creates real Tarkov bag stress — a small starter daypack fits **only one** alongside essentials.
   - Players must decide: drop scrap/extra ammo to haul it now, or stage gear and make trips.
   - Using an extinguisher at the south crash strip physically clears **1/3 of the jet-fuel flame barrier** (audio hiss, smoke plume, shrinking fire hitbox). At 3/3 cleared, the exit path opens to Zone 2.
3. **High-Value Garages:** Garages consistently hold scrap, tools, keys, and extinguishers — rewarding real-world intuition over UI markers.

---

## 5. Ground-Loot Persistence Rule (Open for Joe's Lock)

- **Within the active run / zone:** Dropped items stay **100% persistent on the ground** across overworld and house-interior transitions. Players can tactically stage gear (e.g., pile scrap by the minivan while hauling extinguishers to the crash site).
- **Upon extracting / leaving the zone:** Loose ground items do **not** persist forever (scavenged/lost when you leave), **except** permanent world-state progress (extinguished fire stages, unlocked doors/gates, discovered radio contacts, and anything placed in a secured hideout/trunk).

---

## 6. Reusable Level Schema (Template for Zone 2+)

Future zones (Main Road, 2nd Cul-de-Sac, Hospital, Mall, etc.) will follow this same data-driven split:
- `overworld`: `{ width, height, lightingProfile, perimeterType, roads[], obstacles[], islands[], props[], lightPools[], portals[], exitGates[], ambientSpawns[] }`
- `interiors[]`: `{ id, housePlot, floorPlanTemplate, mirrored, lockedBy, rooms[], lootTables[], enemySpawns[] }`
- `progressionHooks`: `{ worldUnlocks[], radioLeads[], persistentFlags[] }`
