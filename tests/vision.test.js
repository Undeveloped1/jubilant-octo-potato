import { describe, it, expect } from 'vitest';
import {
    DUSK_VISION,
    isOutdoorTheme,
    getDuskAlpha,
    hasHeadset,
    getHearingRadius,
    rayRectDistance,
    castVisionRay,
    computeVisionPolygon,
    isPointInVision,
    mixColor,
    acousticProfile,
    acousticLabelFor,
} from '../src/vision.js';

describe('Suburban Dusk theme alpha', () => {
    it('classifies outdoor themes and interior themes', () => {
        expect(isOutdoorTheme('STREET')).toBe(true);
        expect(isOutdoorTheme('ROOFTOP')).toBe(true);
        expect(isOutdoorTheme('CEMETERY')).toBe(true);
        expect(isOutdoorTheme('APARTMENT')).toBe(false);
        expect(isOutdoorTheme('SEWERS')).toBe(false);
        expect(isOutdoorTheme('HOSPITAL')).toBe(false);
        expect(isOutdoorTheme('MALL')).toBe(false);
    });

    it('uses 0.58 outdoors and 0.82 for dark interiors', () => {
        expect(getDuskAlpha('STREET')).toBeCloseTo(0.58, 5);
        expect(getDuskAlpha('ROOFTOP')).toBeCloseTo(0.58, 5);
        expect(getDuskAlpha('APARTMENT')).toBeCloseTo(0.82, 5);
        expect(getDuskAlpha('SEWERS')).toBeCloseTo(0.82, 5);
        expect(getDuskAlpha('HOSPITAL')).toBeCloseTo(0.82, 5);
        expect(getDuskAlpha('MALL')).toBeCloseTo(0.82, 5);
    });

    it('overlay color is twilight indigo #141b29', () => {
        expect(DUSK_VISION.OVERLAY_COLOR).toBe(0x141b29);
    });
});

describe('headset hearing radius', () => {
    it('detects a headset in the ears slot', () => {
        expect(hasHeadset({ armor: { ears: { itemId: 'headset' } } })).toBe(true);
        expect(getHearingRadius({ armor: { ears: { itemId: 'headset' } } })).toBe(DUSK_VISION.HEADSET_HEARING_RADIUS);
    });

    it('detects a headset in the legacy head slot too', () => {
        expect(hasHeadset({ armor: { head: { itemId: 'headset' } } })).toBe(true);
    });

    it('base hearing radius applies without headset', () => {
        expect(hasHeadset({ armor: {} })).toBe(false);
        expect(hasHeadset(null)).toBe(false);
        expect(getHearingRadius({ armor: { ears: null } })).toBe(DUSK_VISION.HEARING_RADIUS);
    });

    it('headset widens hearing radius', () => {
        expect(DUSK_VISION.HEADSET_HEARING_RADIUS).toBeGreaterThan(DUSK_VISION.HEARING_RADIUS);
    });
});

describe('raycast vision cone', () => {
    const rect = { x: 100, y: -10, width: 20, height: 40 };

    it('rayRectDistance hits a wall ahead', () => {
        const d = rayRectDistance(0, 0, 1, 0, rect, 500);
        expect(d).toBeCloseTo(100, 5);
    });

    it('rayRectDistance misses a wall off-axis', () => {
        const d = rayRectDistance(0, 100, 1, 0, rect, 500);
        expect(d).toBe(Infinity);
    });

    it('castVisionRay stops at a wall', () => {
        const hit = castVisionRay(0, 0, 0, 300, [rect]);
        expect(hit.x).toBeCloseTo(100, 5);
        expect(hit.dist).toBeCloseTo(100, 5);
    });

    it('computeVisionPolygon retracts rays behind walls and keeps open rays full-length', () => {
        const pts = computeVisionPolygon(0, 0, 0, Math.PI / 4, 200, [rect], 32);
        const blocked = pts.filter(p => p.x <= 100.01 && Math.abs(p.y) < 20);
        expect(blocked.length).toBeGreaterThan(0);
        const open = pts[pts.length - 1];
        expect(open.dist).toBeCloseTo(200, 5);
        for (const p of pts) expect(p.dist).toBeLessThanOrEqual(200.0001);
    });

    it('isPointInVision respects angle, range, and wall occlusion', () => {
        const walls = [rect];
        expect(isPointInVision(50, 0, 0, 0, 0, 0.6, 300, walls)).toBe(true);
        expect(isPointInVision(150, 0, 0, 0, 0, 0.6, 300, walls)).toBe(false); // behind wall
        expect(isPointInVision(-50, 0, 0, 0, 0, 0.6, 300, walls)).toBe(false); // behind player
        expect(isPointInVision(400, 0, 0, 0, 0, 0.6, 300, walls)).toBe(false); // out of range
        expect(isPointInVision(50, 10, 0, 0, 0, 0.6, 300, [])).toBe(true); // ~11 deg inside cone
    });
});

describe('acoustic proximity profiles', () => {
    it('tightens pulse cadence as enemies get closer', () => {
        const far = acousticProfile(240, 250);
        const mid = acousticProfile(120, 250);
        const near = acousticProfile(10, 250);
        expect(near.periodMs).toBeLessThan(mid.periodMs);
        expect(mid.periodMs).toBeLessThan(far.periodMs);
        expect(near.periodMs).toBeGreaterThanOrEqual(DUSK_VISION.MIN_CADENCE_MS);
        expect(far.periodMs).toBeLessThanOrEqual(DUSK_VISION.BASE_CADENCE_MS);
    });

    it('shifts amber at range to crimson up close', () => {
        const far = acousticProfile(245, 250);
        const near = acousticProfile(5, 250);
        expect(far.color).toBe(mixColor(DUSK_VISION.AMBER, DUSK_VISION.CRIMSON, 0));
        expect(near.color).toBe(mixColor(DUSK_VISION.AMBER, DUSK_VISION.CRIMSON, 1));
        expect(near.intensity).toBeGreaterThan(far.intensity);
    });

    it('emits crisp acoustic labels for headset cues', () => {
        expect(acousticLabelFor({ type: 'walker', state: 'PATROL', moving: true })).toBe('SHAMBLE');
        expect(acousticLabelFor({ type: 'walker', state: 'HUNT', moving: true })).toBe('GROAN');
        expect(acousticLabelFor({ type: 'bandit', moving: true })).toBe('STEP');
        expect(acousticLabelFor({ type: 'bandit', moving: true, recentFire: true })).toBe('GUNFIRE');
        expect(acousticLabelFor({ type: 'leaper', moving: true })).toBe('STEP');
        expect(acousticLabelFor({ type: 'leaper', moving: false })).toBe('GROAN');
        expect(acousticLabelFor({ type: 'bandit', moving: false })).toBeNull();
    });
});
