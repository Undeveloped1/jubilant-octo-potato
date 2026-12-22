/**
 * src/levels/floorPlans.js
 *
 * Reusable house-interior schema + authentic Allen Edwin Homes tract-home
 * floor plans for Level 01 (The Suburbs Cul-de-Sac).
 *
 * PURE ARCHITECTURE DATA — rooms, walls, doorways, exterior doors and
 * 1F <-> 2F stairwell portals. NO enemies, NO loot, NO spawn tables.
 *
 * Coordinate system
 * -----------------
 * Units are FEET (1 unit = 1 ft, scaled by the renderer at draw time).
 * Origin is the top-left of the plan's shared footprint:
 *   +x = east (right)   +y = south (down, i.e. toward the street/front)
 * "North" is the back of the house (y = 0).
 *
 * Every floor in a plan shares the plan's `width`/`height` bounds so that
 * mirroring lines up 1F and 2F (and the attached garage) as one footprint.
 *
 * Schema
 * ------
 * Plan {
 *   id, label, model, sqft, style, garage: '2-car' | null,
 *   width, height, floorCount, mirrored: false,
 *   floors: FloorPlan[]
 * }
 *
 * FloorPlan {
 *   floor: 1 | 2, label, width, height,
 *   rooms: Room[], doors: Door[], portals: Portal[]
 * }
 *
 * Room {
 *   id, label, type, x, y, w, h,
 *   parts?: [x, y, w, h][]   // optional rect decomposition for L-shaped rooms
 * }                          // (x,y,w,h is always the overall bounding box)
 *
 * Door {                     // intra-floor connection between two rooms
 *   id, kind: 'door'|'arch'|'opening'|'slider'|'garage-entry',
 *   x, y, width, from: roomId, to: roomId
 * }
 *
 * Portal {                   // stairwell or exterior threshold
 *   id, kind: 'stairs' | 'exterior',
 *   x, y, width, from: roomId,
 *   to?: roomId,             // porch room on the same floor (exterior doors only)
 *   exit?: 'front'|'back'|'garage',   // exterior portals only
 *   direction?: 'up'|'down',          // stairs only
 *   stand: { x, y },         // point inside `from` room to interact / arrive on
 *   target:                  // stairs: interior target; exterior: overworld anchor
 *     { scope: 'interior', floor, portalId, x, y } |
 *     { scope: 'overworld', anchor: 'front'|'back'|'garage' }
 * }
 */

export const LEVEL_SCHEMA_VERSION = 1;
export const ROOM_TYPES = Object.freeze([
    'porch',
    'foyer',
    'hall',
    'living',
    'kitchen',
    'nook',
    'dining',
    'bedroom',
    'bathroom',
    'closet',
    'pantry',
    'utility',
    'storage',
    'garage',
    'stairs',
]);
export const EXTERIOR_EXITS = Object.freeze(['front', 'back', 'garage']);

const eps = 1e-6;

function rectsOf(room) {
    return room.parts && room.parts.length ? room.parts : [[room.x, room.y, room.w, room.h]];
}

/** True if (x, y) lies inside the room's actual geometry (parts, else bbox). */
export function pointInRoom(room, x, y, slack = 0.05) {
    for (const [rx, ry, rw, rh] of rectsOf(room)) {
        if (x >= rx - slack && x <= rx + rw + slack && y >= ry - slack && y <= ry + rh + slack) {
            return true;
        }
    }
    return false;
}

/** True if (x, y) lies inside (or on the edge of) the room's bounding box. */
export function pointInRoomBounds(room, x, y, slack = 0.05) {
    return (
        x >= room.x - slack &&
        x <= room.x + room.w + slack &&
        y >= room.y - slack &&
        y <= room.y + room.h + slack
    );
}

function roomsOverlap(a, b) {
    for (const [ax, ay, aw, ah] of rectsOf(a)) {
        for (const [bx, by, bw, bh] of rectsOf(b)) {
            const ox = Math.min(ax + aw, bx + bw) - Math.max(ax, bx);
            const oy = Math.min(ay + ah, by + bh) - Math.max(ay, by);
            if (ox > eps && oy > eps) return true;
        }
    }
    return false;
}

/**
 * Validate a floor plan's internal consistency.
 * Returns an array of human-readable error strings (empty = valid).
 */
export function validateFloorPlan(plan) {
    const errors = [];
    if (!plan || typeof plan !== 'object') return ['plan is not an object'];
    const { width, height } = plan;
    if (!(width > 0) || !(height > 0)) errors.push('plan width/height must be positive');
    if (!Array.isArray(plan.floors) || plan.floors.length === 0) {
        errors.push('plan has no floors');
        return errors;
    }
    if (plan.floorCount !== plan.floors.length) {
        errors.push(`floorCount ${plan.floorCount} != floors.length ${plan.floors.length}`);
    }
    const floorByNum = new Map();
    plan.floors.forEach((f, i) => {
        const expected = i + 1;
        if (f.floor !== expected) errors.push(`floor[${i}] expected floor number ${expected}, got ${f.floor}`);
        if (floorByNum.has(f.floor)) errors.push(`duplicate floor number ${f.floor}`);
        floorByNum.set(f.floor, f);
    });

    for (const floor of plan.floors) {
        const tag = `${plan.id} f${floor.floor}`;
        if (!(floor.width > 0) || floor.width > width + eps) errors.push(`${tag}: floor width out of plan bounds`);
        if (!(floor.height > 0) || floor.height > height + eps) errors.push(`${tag}: floor height out of plan bounds`);
        if (!Array.isArray(floor.rooms) || floor.rooms.length === 0) {
            errors.push(`${tag}: no rooms`);
            continue;
        }
        const roomById = new Map();
        for (const room of floor.rooms) {
            if (!room.id) errors.push(`${tag}: room missing id`);
            if (roomById.has(room.id)) errors.push(`${tag}: duplicate room id ${room.id}`);
            roomById.set(room.id, room);
            if (!ROOM_TYPES.includes(room.type)) errors.push(`${tag}: room ${room.id} unknown type ${room.type}`);
            if (!room.label) errors.push(`${tag}: room ${room.id} missing label`);
            if (!(room.w > 0) || !(room.h > 0)) errors.push(`${tag}: room ${room.id} non-positive size`);
            const bboxPts = [
                [room.x, room.y],
                [room.x + room.w, room.y + room.h],
            ];
            for (const [px, py] of bboxPts) {
                if (px < -eps || py < -eps || px > width + eps || py > height + eps) {
                    errors.push(`${tag}: room ${room.id} outside plan bounds`);
                }
            }
            for (const [rx, ry, rw, rh] of rectsOf(room)) {
                if (!(rw > 0) || !(rh > 0)) errors.push(`${tag}: room ${room.id} part non-positive size`);
                if (rx < -eps || ry < -eps || rx + rw > width + eps || ry + rh > height + eps) {
                    errors.push(`${tag}: room ${room.id} part outside plan bounds`);
                }
                if (
                    rx < room.x - eps ||
                    ry < room.y - eps ||
                    rx + rw > room.x + room.w + eps ||
                    ry + rh > room.y + room.h + eps
                ) {
                    errors.push(`${tag}: room ${room.id} part outside its bounding box`);
                }
            }
        }
        // Non-overlap between distinct rooms.
        for (let i = 0; i < floor.rooms.length; i++) {
            for (let j = i + 1; j < floor.rooms.length; j++) {
                if (roomsOverlap(floor.rooms[i], floor.rooms[j])) {
                    errors.push(`${tag}: rooms ${floor.rooms[i].id} and ${floor.rooms[j].id} overlap`);
                }
            }
        }
        // Doors.
        for (const d of floor.doors || []) {
            if (!roomById.has(d.from)) errors.push(`${tag}: door ${d.id} unknown from room ${d.from}`);
            if (!roomById.has(d.to)) errors.push(`${tag}: door ${d.id} unknown to room ${d.to}`);
            if (d.from === d.to) errors.push(`${tag}: door ${d.id} connects room to itself`);
            if (!(d.width > 0)) errors.push(`${tag}: door ${d.id} non-positive width`);
            const from = roomById.get(d.from);
            const to = roomById.get(d.to);
            if (from && !pointInRoomBounds(from, d.x, d.y)) {
                errors.push(`${tag}: door ${d.id} not on from room ${d.from}`);
            }
            if (to && !pointInRoomBounds(to, d.x, d.y)) {
                errors.push(`${tag}: door ${d.id} not on to room ${d.to}`);
            }
        }
        // Portals.
        const exitsSeen = new Set();
        for (const p of floor.portals || []) {
            const from = roomById.get(p.from);
            if (!from) {
                errors.push(`${tag}: portal ${p.id} unknown from room ${p.from}`);
                continue;
            }
            if (!(p.width > 0)) errors.push(`${tag}: portal ${p.id} non-positive width`);
            if (!pointInRoomBounds(from, p.x, p.y)) {
                errors.push(`${tag}: portal ${p.id} not on room ${p.from}`);
            }
            if (!p.stand || !pointInRoom(from, p.stand.x, p.stand.y)) {
                errors.push(`${tag}: portal ${p.id} stand point not inside room ${p.from}`);
            }
            if (p.to && !roomById.has(p.to)) errors.push(`${tag}: portal ${p.id} unknown to room ${p.to}`);
            if (!p.target || typeof p.target !== 'object') {
                errors.push(`${tag}: portal ${p.id} missing target`);
                continue;
            }
            if (p.kind === 'stairs') {
                if (p.target.scope !== 'interior') {
                    errors.push(`${tag}: stairs ${p.id} target must be scope interior`);
                } else {
                    if (p.target.floor === floor.floor) {
                        errors.push(`${tag}: stairs ${p.id} target floor must differ from own floor`);
                    }
                    const tf = floorByNum.get(p.target.floor);
                    if (!tf) {
                        errors.push(`${tag}: stairs ${p.id} targets missing floor ${p.target.floor}`);
                    } else {
                        if (!(p.target.x >= 0 && p.target.x <= width && p.target.y >= 0 && p.target.y <= height)) {
                            errors.push(`${tag}: stairs ${p.id} target coordinate out of plan bounds`);
                        }
                        const destRoom = tf.rooms.find((r) => pointInRoom(r, p.target.x, p.target.y));
                        if (!destRoom) errors.push(`${tag}: stairs ${p.id} target point not inside any room on floor ${tf.floor}`);
                        const back = (tf.portals || []).find((q) => q.id === p.target.portalId);
                        if (!back) {
                            errors.push(`${tag}: stairs ${p.id} target portal ${p.target.portalId} missing on floor ${tf.floor}`);
                        } else {
                            if (back.kind !== 'stairs' || back.target.scope !== 'interior') {
                                errors.push(`${tag}: stairs ${p.id} target portal is not a stairwell`);
                            } else {
                                if (back.target.floor !== floor.floor) {
                                    errors.push(`${tag}: stairs ${p.id} / ${back.id} floor mismatch`);
                                }
                                if (back.target.portalId !== p.id) {
                                    errors.push(`${tag}: stairs ${p.id} / ${back.id} portalId mismatch`);
                                }
                                if (!pointInRoom(from, back.target.x, back.target.y)) {
                                    errors.push(`${tag}: stairs ${p.id} return target not inside ${p.from}`);
                                }
                                if (!pointInRoom(destRoom, p.target.x, p.target.y)) {
                                    errors.push(`${tag}: stairs ${p.id} target not in destination room`);
                                }
                            }
                        }
                    }
                }
            } else if (p.kind === 'exterior') {
                if (!EXTERIOR_EXITS.includes(p.exit)) {
                    errors.push(`${tag}: exterior portal ${p.id} invalid exit ${p.exit}`);
                }
                if (exitsSeen.has(p.exit)) errors.push(`${tag}: duplicate exterior exit ${p.exit}`);
                exitsSeen.add(p.exit);
                if (p.target.scope !== 'overworld') {
                    errors.push(`${tag}: exterior portal ${p.id} target must be scope overworld`);
                } else if (p.target.anchor !== p.exit) {
                    errors.push(`${tag}: exterior portal ${p.id} target anchor ${p.target.anchor} != exit ${p.exit}`);
                }
            } else {
                errors.push(`${tag}: portal ${p.id} unknown kind ${p.kind}`);
            }
        }
    }
    return errors;
}

/* ------------------------------------------------------------------------- *
 * Floor plan templates — real Allen Edwin Homes models
 * ------------------------------------------------------------------------- */

const integrity1250 = {
    id: 'integrity_1250',
    label: 'Integrity 1250 — Starter Ranch',
    model: 'Allen Edwin Homes Integrity 1250',
    sqft: 1252,
    style: 'ranch',
    description:
        'Single-story starter ranch: front porch into foyer, open great room / kitchen / nook with a back sliding door, attached 2-car garage through the mudroom, and an L-hallway serving Bed 2, the hall bath, and the primary suite with walk-in closet.',
    garage: '2-car',
    width: 66,
    height: 38,
    floorCount: 1,
    mirrored: false,
    floors: [
        {
            floor: 1,
            label: 'Floor 1',
            width: 66,
            height: 38,
            rooms: [
                { id: 'porch', label: 'Front Porch', type: 'porch', x: 18, y: 32, w: 18, h: 6 },
                { id: 'foyer', label: 'Foyer', type: 'foyer', x: 21, y: 24, w: 14, h: 8 },
                { id: 'great-room', label: 'Great Room', type: 'living', x: 21, y: 12, w: 14, h: 12 },
                { id: 'kitchen', label: 'Kitchen', type: 'kitchen', x: 21, y: 0, w: 14, h: 12 },
                { id: 'nook', label: 'Nook', type: 'nook', x: 35, y: 0, w: 9, h: 12 },
                { id: 'mudroom', label: 'Mudroom', type: 'utility', x: 35, y: 12, w: 9, h: 10 },
                { id: 'laundry', label: 'Laundry Closet', type: 'utility', x: 35, y: 22, w: 9, h: 10 },
                { id: 'garage', label: '2-Car Garage', type: 'garage', x: 44, y: 8, w: 22, h: 24 },
                { id: 'hall', label: 'L-Hallway', type: 'hall', x: 9, y: 7, w: 12, h: 25, parts: [[15, 7, 6, 25], [9, 13, 6, 9]] },
                { id: 'primary-bed', label: 'Primary Bedroom', type: 'bedroom', x: 0, y: 0, w: 15, h: 13 },
                { id: 'wic', label: 'Walk-In Closet', type: 'closet', x: 15, y: 0, w: 6, h: 7 },
                { id: 'bath', label: 'Bath', type: 'bathroom', x: 0, y: 13, w: 9, h: 9 },
                { id: 'bed-2', label: 'Bed 2', type: 'bedroom', x: 0, y: 22, w: 15, h: 10 },
            ],
            doors: [
                { id: 'd-primary-hall', kind: 'door', x: 15, y: 10, width: 3, from: 'primary-bed', to: 'hall' },
                { id: 'd-primary-wic', kind: 'door', x: 15, y: 3.5, width: 2.5, from: 'primary-bed', to: 'wic' },
                { id: 'd-bath-hall', kind: 'door', x: 9, y: 17, width: 2.5, from: 'bath', to: 'hall' },
                { id: 'd-bed2-hall', kind: 'door', x: 15, y: 27, width: 3, from: 'bed-2', to: 'hall' },
                { id: 'o-hall-foyer', kind: 'opening', x: 21, y: 28, width: 4, from: 'hall', to: 'foyer' },
                { id: 'o-hall-great', kind: 'arch', x: 21, y: 18, width: 5, from: 'hall', to: 'great-room' },
                { id: 'o-great-kitchen', kind: 'arch', x: 28, y: 12, width: 8, from: 'great-room', to: 'kitchen' },
                { id: 'o-great-foyer', kind: 'arch', x: 28, y: 24, width: 6, from: 'great-room', to: 'foyer' },
                { id: 'o-kitchen-nook', kind: 'arch', x: 35, y: 6, width: 6, from: 'kitchen', to: 'nook' },
                { id: 'd-nook-mudroom', kind: 'door', x: 39.5, y: 12, width: 3, from: 'nook', to: 'mudroom' },
                { id: 'o-mudroom-great', kind: 'arch', x: 35, y: 17, width: 3.5, from: 'mudroom', to: 'great-room' },
                { id: 'd-mudroom-laundry', kind: 'door', x: 39.5, y: 22, width: 3, from: 'mudroom', to: 'laundry' },
                { id: 'd-mudroom-garage', kind: 'garage-entry', x: 44, y: 17, width: 3, from: 'mudroom', to: 'garage' },
            ],
            portals: [
                {
                    id: 'front-door',
                    kind: 'exterior',
                    exit: 'front',
                    label: 'Front Door',
                    x: 28,
                    y: 32,
                    width: 3,
                    from: 'foyer',
                    to: 'porch',
                    stand: { x: 28, y: 29 },
                    target: { scope: 'overworld', anchor: 'front' },
                },
                {
                    id: 'back-slider',
                    kind: 'exterior',
                    exit: 'back',
                    label: 'Back Sliding Door',
                    x: 39.5,
                    y: 0,
                    width: 6,
                    from: 'nook',
                    stand: { x: 39.5, y: 2.5 },
                    target: { scope: 'overworld', anchor: 'back' },
                },
                {
                    id: 'garage-door',
                    kind: 'exterior',
                    exit: 'garage',
                    label: 'Garage Vehicle Door',
                    x: 55,
                    y: 32,
                    width: 16,
                    from: 'garage',
                    stand: { x: 55, y: 29 },
                    target: { scope: 'overworld', anchor: 'garage' },
                },
            ],
        },
    ],
};

const integrity1605 = {
    id: 'integrity_1605',
    label: 'Integrity 1605 — Mid-Suburb Ranch',
    model: 'Allen Edwin Homes Integrity 1605',
    sqft: 1603,
    style: 'ranch',
    description:
        'Wide single-story ranch split by a central vertical Hall 1 spine: left wing holds the primary suite + primary bath + walk-in closet and two secondary bedrooms with a shared bath; right wing holds the great room, kitchen + pantry, mudroom/laundry, and attached 2-car garage.',
    garage: '2-car',
    width: 76,
    height: 39,
    floorCount: 1,
    mirrored: false,
    floors: [
        {
            floor: 1,
            label: 'Floor 1',
            width: 76,
            height: 39,
            rooms: [
                { id: 'porch', label: 'Covered Porch', type: 'porch', x: 32, y: 32, w: 14, h: 7 },
                { id: 'foyer', label: 'Foyer', type: 'foyer', x: 30, y: 20, w: 14, h: 12 },
                { id: 'great-room', label: 'Great Room', type: 'living', x: 30, y: 0, w: 14, h: 20 },
                { id: 'kitchen', label: 'Kitchen', type: 'kitchen', x: 44, y: 0, w: 10, h: 11 },
                { id: 'pantry', label: 'Pantry', type: 'pantry', x: 44, y: 11, w: 10, h: 5 },
                { id: 'mudroom', label: 'Mudroom / Laundry', type: 'utility', x: 44, y: 16, w: 10, h: 16 },
                { id: 'garage', label: '2-Car Garage', type: 'garage', x: 54, y: 8, w: 22, h: 24 },
                { id: 'hall-1', label: 'Hall 1', type: 'hall', x: 18, y: 0, w: 12, h: 32, parts: [[25, 0, 5, 32], [18, 20, 7, 12]] },
                { id: 'primary-bed', label: 'Primary Bedroom', type: 'bedroom', x: 0, y: 0, w: 14, h: 13 },
                { id: 'primary-bath', label: 'Primary Bath', type: 'bathroom', x: 14, y: 0, w: 11, h: 7 },
                { id: 'wic', label: 'Walk-In Closet', type: 'closet', x: 14, y: 7, w: 11, h: 6 },
                { id: 'shared-bath', label: 'Shared Bath', type: 'bathroom', x: 18, y: 13, w: 7, h: 7 },
                { id: 'bed-2', label: 'Bed 2', type: 'bedroom', x: 0, y: 13, w: 18, h: 10 },
                { id: 'bed-3', label: 'Bed 3', type: 'bedroom', x: 0, y: 23, w: 18, h: 9 },
            ],
            doors: [
                { id: 'd-pbath-hall', kind: 'door', x: 25, y: 3.5, width: 3, from: 'hall-1', to: 'primary-bath' },
                { id: 'd-pbath-pbed', kind: 'door', x: 14, y: 3.5, width: 3, from: 'primary-bath', to: 'primary-bed' },
                { id: 'd-pbed-wic', kind: 'door', x: 14, y: 10, width: 3, from: 'primary-bed', to: 'wic' },
                { id: 'd-sbath-hall', kind: 'door', x: 21.5, y: 20, width: 2.5, from: 'shared-bath', to: 'hall-1' },
                { id: 'd-bed2-hall', kind: 'door', x: 18, y: 21.5, width: 3, from: 'bed-2', to: 'hall-1' },
                { id: 'd-bed3-hall', kind: 'door', x: 18, y: 27.5, width: 3, from: 'bed-3', to: 'hall-1' },
                { id: 'o-great-hall', kind: 'arch', x: 30, y: 10, width: 6, from: 'great-room', to: 'hall-1' },
                { id: 'o-kitchen-great', kind: 'arch', x: 44, y: 5.5, width: 6, from: 'kitchen', to: 'great-room' },
                { id: 'd-kitchen-pantry', kind: 'door', x: 49, y: 11, width: 3, from: 'kitchen', to: 'pantry' },
                { id: 'd-pantry-mudroom', kind: 'door', x: 49, y: 16, width: 3, from: 'pantry', to: 'mudroom' },
                { id: 'd-mudroom-great', kind: 'door', x: 44, y: 18, width: 3, from: 'mudroom', to: 'great-room' },
                { id: 'd-mudroom-foyer', kind: 'door', x: 44, y: 26, width: 3, from: 'mudroom', to: 'foyer' },
                { id: 'o-great-foyer', kind: 'arch', x: 37, y: 20, width: 8, from: 'great-room', to: 'foyer' },
                { id: 'o-hall-foyer', kind: 'opening', x: 30, y: 26, width: 4, from: 'hall-1', to: 'foyer' },
                { id: 'd-mudroom-garage', kind: 'garage-entry', x: 54, y: 24, width: 3, from: 'mudroom', to: 'garage' },
            ],
            portals: [
                {
                    id: 'front-door',
                    kind: 'exterior',
                    exit: 'front',
                    label: 'Front Door',
                    x: 37,
                    y: 32,
                    width: 3,
                    from: 'foyer',
                    to: 'porch',
                    stand: { x: 37, y: 29 },
                    target: { scope: 'overworld', anchor: 'front' },
                },
                {
                    id: 'back-door',
                    kind: 'exterior',
                    exit: 'back',
                    label: 'Back Door',
                    x: 37,
                    y: 0,
                    width: 3,
                    from: 'great-room',
                    stand: { x: 37, y: 2.5 },
                    target: { scope: 'overworld', anchor: 'back' },
                },
                {
                    id: 'garage-door',
                    kind: 'exterior',
                    exit: 'garage',
                    label: 'Garage Vehicle Door',
                    x: 65,
                    y: 32,
                    width: 16,
                    from: 'garage',
                    stand: { x: 65, y: 29 },
                    target: { scope: 'overworld', anchor: 'garage' },
                },
            ],
        },
    ],
};

const integrity1520 = {
    id: 'integrity_1520',
    label: 'Integrity 1520 — 2-Story Yuppie Colonial',
    model: 'Allen Edwin Homes Integrity 1520',
    sqft: 1516,
    style: 'colonial-2-story',
    description:
        'Two-story colonial: Floor 1 has covered porch/foyer with coat closet, central stairs, open great room → kitchen → nook (back door) on the left, and pantry → mudroom → powder room → huge 2-car garage on the right. Floor 2: east stairs landing → central Hall 1 → Bed 2, laundry alcove, Bed 3 north; shared bath and primary bedroom → walk-in closet south.',
    garage: '2-car',
    width: 56,
    height: 33,
    floorCount: 2,
    mirrored: false,
    floors: [
        {
            floor: 1,
            label: 'Floor 1',
            width: 56,
            height: 33,
            rooms: [
                { id: 'nook', label: 'Nook', type: 'nook', x: 0, y: 0, w: 8, h: 7 },
                { id: 'kitchen', label: 'Kitchen', type: 'kitchen', x: 0, y: 0, w: 16, h: 15, parts: [[0, 7, 16, 8], [8, 0, 8, 7]] },
                { id: 'great-room', label: 'Great Room', type: 'living', x: 0, y: 15, w: 16, h: 13 },
                { id: 'pantry', label: 'Pantry', type: 'pantry', x: 16, y: 0, w: 8, h: 6 },
                { id: 'stairs', label: 'Central Stairs', type: 'stairs', x: 16, y: 6, w: 8, h: 12 },
                { id: 'coat-closet', label: 'Coat Closet', type: 'closet', x: 16, y: 18, w: 4, h: 6 },
                { id: 'foyer', label: 'Foyer', type: 'foyer', x: 16, y: 18, w: 8, h: 10, parts: [[20, 18, 4, 10], [16, 24, 4, 4]] },
                { id: 'powder', label: 'Powder Room', type: 'bathroom', x: 24, y: 0, w: 10, h: 5 },
                { id: 'mudroom', label: 'Mudroom', type: 'utility', x: 24, y: 5, w: 10, h: 13 },
                { id: 'dining', label: 'Dining Room', type: 'dining', x: 24, y: 18, w: 10, h: 10 },
                { id: 'garage', label: '2-Car Garage', type: 'garage', x: 34, y: 6, w: 22, h: 24 },
                { id: 'porch', label: 'Covered Porch', type: 'porch', x: 14, y: 28, w: 12, h: 5 },
            ],
            doors: [
                { id: 'o-kitchen-nook', kind: 'arch', x: 4, y: 7, width: 5, from: 'kitchen', to: 'nook' },
                { id: 'o-kitchen-great', kind: 'arch', x: 8, y: 15, width: 8, from: 'kitchen', to: 'great-room' },
                { id: 'd-kitchen-pantry', kind: 'door', x: 16, y: 3, width: 3, from: 'kitchen', to: 'pantry' },
                { id: 'o-kitchen-stairs', kind: 'opening', x: 16, y: 10, width: 4, from: 'kitchen', to: 'stairs' },
                { id: 'o-stairs-foyer', kind: 'opening', x: 22, y: 18, width: 4, from: 'stairs', to: 'foyer' },
                { id: 'd-foyer-coat', kind: 'door', x: 20, y: 21, width: 2.5, from: 'foyer', to: 'coat-closet' },
                { id: 'o-foyer-dining', kind: 'opening', x: 24, y: 23, width: 4, from: 'foyer', to: 'dining' },
                { id: 'd-dining-mudroom', kind: 'door', x: 29, y: 18, width: 3, from: 'dining', to: 'mudroom' },
                { id: 'd-mudroom-powder', kind: 'door', x: 29, y: 5, width: 2.5, from: 'mudroom', to: 'powder' },
                { id: 'o-mudroom-stairs', kind: 'opening', x: 24, y: 12, width: 4, from: 'mudroom', to: 'stairs' },
                { id: 'd-mudroom-garage', kind: 'garage-entry', x: 34, y: 12, width: 3, from: 'mudroom', to: 'garage' },
            ],
            portals: [
                {
                    id: 'stairs-up',
                    kind: 'stairs',
                    direction: 'up',
                    label: 'Stairs UP',
                    x: 20,
                    y: 12,
                    width: 4,
                    from: 'stairs',
                    stand: { x: 20, y: 14 },
                    target: { scope: 'interior', floor: 2, portalId: 'stairs-down', x: 21, y: 12 },
                },
                {
                    id: 'front-door',
                    kind: 'exterior',
                    exit: 'front',
                    label: 'Front Door',
                    x: 22,
                    y: 28,
                    width: 3,
                    from: 'foyer',
                    to: 'porch',
                    stand: { x: 22, y: 25 },
                    target: { scope: 'overworld', anchor: 'front' },
                },
                {
                    id: 'back-slider',
                    kind: 'exterior',
                    exit: 'back',
                    label: 'Back Door',
                    x: 4,
                    y: 0,
                    width: 6,
                    from: 'nook',
                    stand: { x: 4, y: 2.5 },
                    target: { scope: 'overworld', anchor: 'back' },
                },
                {
                    id: 'garage-door',
                    kind: 'exterior',
                    exit: 'garage',
                    label: 'Garage Vehicle Door',
                    x: 45,
                    y: 30,
                    width: 16,
                    from: 'garage',
                    stand: { x: 45, y: 27 },
                    target: { scope: 'overworld', anchor: 'garage' },
                },
            ],
        },
        {
            floor: 2,
            label: 'Floor 2',
            width: 56,
            height: 33,
            rooms: [
                { id: 'bed-2', label: 'Bed 2', type: 'bedroom', x: 0, y: 0, w: 12, h: 10 },
                { id: 'laundry', label: 'Laundry Alcove', type: 'utility', x: 12, y: 0, w: 6, h: 10 },
                { id: 'linen', label: 'Linen Closet', type: 'closet', x: 18, y: 0, w: 6, h: 5 },
                { id: 'stairs-landing', label: 'Stairs Landing', type: 'stairs', x: 18, y: 5, w: 6, h: 15 },
                { id: 'bed-3', label: 'Bed 3', type: 'bedroom', x: 24, y: 0, w: 10, h: 14 },
                { id: 'attic-access', label: 'Attic Access', type: 'utility', x: 24, y: 14, w: 10, h: 6 },
                { id: 'hall-1', label: 'Hall 1', type: 'hall', x: 0, y: 10, w: 18, h: 10, parts: [[0, 10, 18, 4], [9, 14, 9, 6]] },
                { id: 'bath-2', label: 'Shared Bath 2', type: 'bathroom', x: 0, y: 14, w: 9, h: 6 },
                { id: 'primary-bed', label: 'Primary Bedroom', type: 'bedroom', x: 0, y: 20, w: 16, h: 10 },
                { id: 'dressing', label: 'Dressing Passage', type: 'hall', x: 16, y: 20, w: 8, h: 10 },
                { id: 'wic', label: 'Walk-In Closet', type: 'closet', x: 24, y: 20, w: 10, h: 10 },
            ],
            doors: [
                { id: 'd-linen-landing', kind: 'door', x: 21, y: 5, width: 2.5, from: 'linen', to: 'stairs-landing' },
                { id: 'd-bed3-landing', kind: 'door', x: 24, y: 8, width: 3, from: 'bed-3', to: 'stairs-landing' },
                { id: 'd-attic-landing', kind: 'door', x: 24, y: 17, width: 2.5, from: 'attic-access', to: 'stairs-landing' },
                { id: 'o-landing-hall', kind: 'opening', x: 18, y: 16, width: 4, from: 'stairs-landing', to: 'hall-1' },
                { id: 'd-bed2-hall', kind: 'door', x: 6, y: 10, width: 3, from: 'bed-2', to: 'hall-1' },
                { id: 'd-laundry-hall', kind: 'door', x: 15, y: 10, width: 2.5, from: 'laundry', to: 'hall-1' },
                { id: 'd-bath2-hall', kind: 'door', x: 4.5, y: 14, width: 2.5, from: 'bath-2', to: 'hall-1' },
                { id: 'd-primary-hall', kind: 'door', x: 13, y: 20, width: 3, from: 'primary-bed', to: 'hall-1' },
                { id: 'd-primary-dressing', kind: 'door', x: 16, y: 25, width: 3, from: 'primary-bed', to: 'dressing' },
                { id: 'd-dressing-wic', kind: 'door', x: 24, y: 25, width: 3, from: 'dressing', to: 'wic' },
            ],
            portals: [
                {
                    id: 'stairs-down',
                    kind: 'stairs',
                    direction: 'down',
                    label: 'Stairs DOWN',
                    x: 21,
                    y: 11,
                    width: 4,
                    from: 'stairs-landing',
                    stand: { x: 21, y: 13 },
                    target: { scope: 'interior', floor: 1, portalId: 'stairs-up', x: 20, y: 14 },
                },
            ],
        },
    ],
};

/** Raw (unmirrored) floor-plan templates keyed by template id. */
export const FLOOR_PLANS = Object.freeze({
    integrity_1250: integrity1250,
    integrity_1605: integrity1605,
    integrity_1520: integrity1520,
});

export const FLOOR_PLAN_IDS = Object.freeze(Object.keys(FLOOR_PLANS));

/* ------------------------------------------------------------------------- *
 * Mirroring
 * ------------------------------------------------------------------------- */

function mirrorRectX(r, planWidth) {
    return { ...r, x: planWidth - (r.x + r.w) };
}

function mirrorFloor(floor, planWidth) {
    return {
        ...floor,
        rooms: floor.rooms.map((room) => {
            const mirroredRoom = mirrorRectX(room, planWidth);
            if (room.parts) {
                mirroredRoom.parts = room.parts.map(([x, y, w, h]) => [planWidth - (x + w), y, w, h]);
            }
            return mirroredRoom;
        }),
        doors: (floor.doors || []).map((door) => ({ ...door, x: planWidth - door.x })),
        portals: (floor.portals || []).map((portal) => ({
            ...portal,
            x: planWidth - portal.x,
            stand: { ...portal.stand, x: planWidth - portal.stand.x },
            target:
                portal.target && portal.target.scope === 'interior'
                    ? { ...portal.target, x: planWidth - portal.target.x }
                    : { ...portal.target },
        })),
    };
}

/**
 * Return a horizontally mirrored, deep-cloned floor plan (garage flips to the
 * opposite side of the house; rooms, doors, stairs and spawn points all flip).
 * Floors share the plan's `width`, so 1F/2F/garage stay aligned. The input
 * plan is never mutated.
 */
export function mirrorFloorPlan(plan) {
    if (!plan || !Array.isArray(plan.floors)) throw new Error('mirrorFloorPlan: invalid plan');
    return {
        ...plan,
        mirrored: !plan.mirrored,
        floors: plan.floors.map((f) => mirrorFloor(f, plan.width)),
    };
}

/**
 * Look up a template by id, optionally mirrored.
 * Returns the shared frozen template when unmirrored, a fresh mirrored clone
 * when `mirrored` is true. Throws on unknown template id.
 */
export function getFloorPlan(templateId, mirrored = false) {
    const plan = FLOOR_PLANS[templateId];
    if (!plan) throw new Error(`Unknown floor plan template: ${templateId}`);
    return mirrored ? mirrorFloorPlan(plan) : plan;
}

/** All rooms of a plan (flattened, each tagged with its floor number). */
export function collectRooms(plan) {
    const out = [];
    for (const floor of plan.floors) {
        for (const room of floor.rooms) out.push({ ...room, floor: floor.floor });
    }
    return out;
}

export default FLOOR_PLANS;
