/**
 * Suburban Dusk two-layer sight + proximity sound-flag helpers.
 *
 * Pure math/geometry only (no Phaser dependency) so it can be unit tested and
 * reused by GameScene each frame.
 */

export const DUSK_VISION = {
    OVERLAY_COLOR: 0x141b29,      // twilight indigo
    OUTDOOR_ALPHA: 0.58,
    INTERIOR_ALPHA: 0.82,
    AMBER: 0xffb347,
    CRIMSON: 0xff3b30,
    CONE_RANGE: 320,
    CONE_HALF_ANGLE: 0.62,        // ~71 degree cone
    CONE_RAYS: 64,
    CLOSE_VISIBLE_RADIUS: 50,     // entities brushing against you stay readable
    HEARING_RADIUS: 250,          // base sound-flag radius
    HEADSET_HEARING_RADIUS: 430,  // headset widens hearing
    BASE_CADENCE_MS: 1500,
    MIN_CADENCE_MS: 380,
    RIPPLE_COUNT: 3
};

/** Themes that count as outdoors (dusk 0.58) vs dark interiors (0.82). */
const OUTDOOR_THEMES = new Set(['STREET', 'ROOFTOP', 'CEMETERY']);

export function isOutdoorTheme(theme) {
    return OUTDOOR_THEMES.has(theme);
}

export function getDuskAlpha(theme) {
    return isOutdoorTheme(theme) ? DUSK_VISION.OUTDOOR_ALPHA : DUSK_VISION.INTERIOR_ALPHA;
}

/** Headset counts when worn in either ear/head armor slot. */
export function hasHeadset(stats) {
    const armor = (stats && stats.armor) || {};
    return !!((armor.ears && armor.ears.itemId === 'headset') ||
        (armor.head && armor.head.itemId === 'headset'));
}

export function getHearingRadius(stats) {
    return hasHeadset(stats) ? DUSK_VISION.HEADSET_HEARING_RADIUS : DUSK_VISION.HEARING_RADIUS;
}

/** Distance along a normalized ray (dx,dy) to an axis-aligned rect, or Infinity. */
export function rayRectDistance(ox, oy, dx, dy, rect, maxDist = Infinity) {
    let tmin = 0;
    let tmax = maxDist;

    if (Math.abs(dx) < 1e-9) {
        if (ox < rect.x || ox > rect.x + rect.width) return Infinity;
    } else {
        let t1 = (rect.x - ox) / dx;
        let t2 = (rect.x + rect.width - ox) / dx;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) return Infinity;
    }

    if (Math.abs(dy) < 1e-9) {
        if (oy < rect.y || oy > rect.y + rect.height) return Infinity;
    } else {
        let t1 = (rect.y - oy) / dy;
        let t2 = (rect.y + rect.height - oy) / dy;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) return Infinity;
    }

    if (tmin < 0) return Infinity;
    return tmin <= maxDist ? tmin : Infinity;
}

/** Cast one ray from origin and return its visible endpoint (wall-occluded). */
export function castVisionRay(ox, oy, angle, range, wallRects = []) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let best = range;
    for (const rect of wallRects) {
        if (!rect || rect.width <= 0 || rect.height <= 0) continue;
        const d = rayRectDistance(ox, oy, dx, dy, rect, best);
        if (d < best) best = d;
    }
    return { x: ox + dx * best, y: oy + dy * best, dist: best };
}

/**
 * Build a wall-occluded vision cone polygon (ordered endpoints across the
 * cone sweep). Feed directly into Graphics paths / geometry masks.
 */
export function computeVisionPolygon(ox, oy, aimAngle, halfAngle, range, wallRects = [], rayCount = DUSK_VISION.CONE_RAYS) {
    const points = [];
    const rays = Math.max(2, rayCount);
    for (let i = 0; i <= rays; i++) {
        const t = i / rays;
        const a = aimAngle - halfAngle + t * halfAngle * 2;
        points.push(castVisionRay(ox, oy, a, range, wallRects));
    }
    return points;
}

/** True when a point is inside the cone, in range, and has line of sight. */
export function isPointInVision(px, py, ox, oy, aimAngle, halfAngle, range, wallRects = []) {
    const dx = px - ox;
    const dy = py - oy;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > range) return false;
    if (dist < 1e-6) return true;
    let diff = Math.atan2(dy, dx) - aimAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    if (Math.abs(diff) > halfAngle) return false;
    // Line of sight: cast toward the target and see if a wall stops us short.
    const nx = dx / dist;
    const ny = dy / dist;
    for (const rect of wallRects) {
        if (!rect || rect.width <= 0 || rect.height <= 0) continue;
        const hit = rayRectDistance(ox, oy, nx, ny, rect, dist);
        if (hit < dist - 0.5) return false;
    }
    return true;
}

/** Mix two 0xRRGGBB colors by t (0..1). */
export function mixColor(a, b, t) {
    const k = Math.max(0, Math.min(1, t));
    const ar = (a >> 16) & 0xff, ag = (a >> 8) & 0xff, ab = a & 0xff;
    const br = (b >> 16) & 0xff, bg = (b >> 8) & 0xff, bb = b & 0xff;
    const r = Math.round(ar + (br - ar) * k);
    const g = Math.round(ag + (bg - ag) * k);
    const bl = Math.round(ab + (bb - ab) * k);
    return (r << 16) | (g << 8) | bl;
}

/**
 * Proximity sound-flag profile for an unseen enemy at `dist` (<= radius).
 * Closer enemies pulse faster and drift from amber to crimson.
 */
export function acousticProfile(dist, radius) {
    const r = Math.max(1, radius);
    const clamped = Math.max(0, Math.min(dist, r));
    const intensity = 1 - clamped / r;
    const curved = Math.pow(intensity, 0.8);
    const periodMs = Math.max(
        DUSK_VISION.MIN_CADENCE_MS,
        Math.min(DUSK_VISION.BASE_CADENCE_MS,
            DUSK_VISION.BASE_CADENCE_MS - (DUSK_VISION.BASE_CADENCE_MS - DUSK_VISION.MIN_CADENCE_MS) * curved)
    );
    const colorMix = Math.max(0, Math.min(1, (intensity - 0.25) / 0.55));
    const color = mixColor(DUSK_VISION.AMBER, DUSK_VISION.CRIMSON, colorMix);
    return { intensity, periodMs: Math.round(periodMs), color };
}

/**
 * Crisp acoustic label shown when the player has a headset equipped.
 * Only labels the four cues in the Suburban Dusk sound language.
 */
export function acousticLabelFor({ type, state = 'PATROL', moving = false, recentFire = false } = {}) {
    if (recentFire) return 'GUNFIRE';
    const t = (type || '').toLowerCase();
    if (t === 'bandit') return moving ? 'STEP' : null;
    if (t === 'walker') {
        if (state === 'HUNT') return 'GROAN';
        return moving ? 'SHAMBLE' : 'GROAN';
    }
    if (t === 'leaper') return moving ? 'STEP' : 'GROAN';
    if (t === 'spitter' || t === 'exploder' || t === 'boss' || t === 'necromancer') return 'GROAN';
    return moving ? 'SHAMBLE' : null;
}
