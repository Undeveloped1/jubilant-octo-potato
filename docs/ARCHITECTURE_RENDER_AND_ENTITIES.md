# Mobile-First Rendering & Entity Architecture (60+ FPS Budget)

> **Verified on GrapheneOS Vanadium (WebGL, 986×443 @2.4x, 2026-12-22):**
> - Live unbaked `Phaser.Graphics` interior = **19 FPS**
> - Baked `RenderTexture` overworld (2 triangles/frame) = **76 FPS**

Every future level, house interior, enemy, searchable container, and pop-up UI **MUST** follow this 4-layer architecture so mobile FPS stays locked at 60+ FPS even with 30+ enemies, lootable containers, and UI drawers active.

---

## Layer 1 — Static World & Interiors (Depth 0 · 1 Draw Call)
- **NEVER leave static floor grids, walls, roads, trees, or room lines in a live `Phaser.Graphics` object.**
- All static map art (Overworld AND every House Interior floor) must be either:
  1. **Baked once into a cached GPU `RenderTexture`** (current whitebox/procedural phase — 2 triangles/frame, instant floor/overworld swaps), OR
  2. **Phaser `TilemapLayer`s** from a single tileset texture (art phase — auto frustum-culls off-screen tiles in 1 batched draw call).
- Destroy cached `RenderTexture`s cleanly on scene shutdown (`_onShutdown`).

## Layer 2 — Searchable Areas, Containers & Props (Depth 2 · Single Sprite Atlas)
- Searchable containers (garage shelves, kitchen cabinets, fridges, toolboxes, car trunks, fallen-neighbor bodies) and physical ground pickups (fire extinguishers, daypack, flashlight, headset) are **pooled `Phaser.Image` / `Phaser.Sprite` instances from ONE packed Sprite Atlas** (`suburbs_atlas`).
- State changes (`unsearched` → `searched` → `empty`) swap sprite frame or tint — **zero `Phaser.Graphics` redraws**.
- **Proximity Interact Lookup:** Store searchable objects partitioned by floor (`overworld` vs `H5:1F` vs `H5:2F`). Per-frame proximity check for the Contextual Interact Popup Pill only scans the current floor's container list (~5–15 entries, <0.01ms).

## Layer 3 — Enemies, Vision-Cone Gating & Sound Flags (Depth 5–12 · Single Sprite Atlas)
- All enemies (walkers, leapers, bandits) are **pooled `Phaser.Sprite` objects from the same packed Sprite Atlas** (1 batched WebGL draw call for 40+ enemies).
- **Vision-Cone Culling:** Run ONE cached 32-ray `computeVisionPolygon` only when player `(x, y, aimAngle)` changes. Enemies outside the cone set `sprite.setVisible(false)` — zero GPU draw cost outside your cone.
- **Proximity Sound Flags:** Only active enemies within hearing radius outside the cone emit ripples; cap concurrent ripple rings at ~12 in `fxGfx` and throttle ambient flicker (`fxGfx`) to ~15 Hz.
- **Floor/Distance AI Culling:** Enemies on other house floors or >1200px away in the overworld sleep/tick at low cadence so 9 houses never burn CPU simultaneously.

## Layer 4 — Pop-Up UI & HUD (`#ui-root` HTML/CSS · Zero GPU Readbacks)
- All UI (Contextual Interact Popup Pill, Search/Loot Drawer, Inventory/Pack Overlay, Progressive HUD, Radio Desk) lives in `#ui-root` HTML/CSS — never Phaser canvas rectangles.
- **STRICT BAN on `backdrop-filter: blur(...)`** over the live WebGL canvas (triggers full-screen GPU readback + blur on Android Chromium/Vanadium every frame). Use opaque/matte `rgba(16, 19, 24, 0.92)` instead.
- **Cache every DOM write:** Never assign `.textContent`, `.innerHTML`, or `.className` inside `update()` unless the serialized state key actually changed.
