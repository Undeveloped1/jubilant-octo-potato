/**
 * src/levels/noisePulses.js
 *
 * Pure, deterministic noise-pulse model for loud interactions (breaking a car
 * cabin window, forcing a locked door, cracking a safe). Each pulse expands
 * from its origin out to `radius` (world pixels — the exact future enemy alert
 * radius) and fades over `duration` ms.
 *
 * No Phaser / DOM dependency so it can be unit tested and shared by the
 * SuburbsScene dynamic FX layer and future enemy alert logic.
 */

export const NOISE_PULSE_DURATION_MS = 900;

/** Create a noise pulse record. Loud pulses default to crimson; soft to amber. */
export function createNoisePulse(opts = {}) {
    const loud = opts.loud != null ? !!opts.loud : opts.kind !== 'soft';
    const radius = Math.max(24, Number(opts.radius) || 0);
    return {
        x: Number(opts.x) || 0,
        y: Number(opts.y) || 0,
        radius,
        color: opts.color != null ? opts.color : (loud ? 0xd94b4b : 0xe8a245),
        loud,
        start: Number.isFinite(opts.now) ? opts.now : 0,
        duration: Number(opts.duration) > 0 ? Number(opts.duration) : NOISE_PULSE_DURATION_MS,
    };
}

/** Normalized 0..1 progress of a pulse at time `now`. */
export function noisePulseProgress(pulse, now) {
    if (!pulse || !(pulse.duration > 0)) return 1;
    return Math.max(0, Math.min(1, (now - pulse.start) / pulse.duration));
}

/**
 * Current ring radius + progress for a pulse. Ease-out cubic so the ring
 * punches out fast and lingers at the alert edge.
 */
export function noisePulseRadius(pulse, now) {
    const t = noisePulseProgress(pulse, now);
    const eased = 1 - Math.pow(1 - t, 3);
    return { t, r: (pulse ? pulse.radius : 0) * eased };
}

/** Drop expired pulses from `pulses` in place and return the still-active ones. */
export function stepNoisePulses(pulses, now) {
    if (!Array.isArray(pulses)) return [];
    const active = [];
    for (const p of pulses) {
        if (noisePulseProgress(p, now) < 1) active.push(p);
    }
    pulses.length = 0;
    for (const p of active) pulses.push(p);
    return active;
}

export default {
    NOISE_PULSE_DURATION_MS,
    createNoisePulse,
    noisePulseProgress,
    noisePulseRadius,
    stepNoisePulses,
};
