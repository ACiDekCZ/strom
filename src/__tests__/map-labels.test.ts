import { describe, it, expect } from 'vitest';
import { placeMapLabels, type LabelBox, type MapLabelCandidate } from '../map-labels.js';

/** A point at (x, y): a 26 px dot and a name under it, `w` wide. */
const point = (x: number, y: number, weight: number, w = 80): MapLabelCandidate => {
    const dot: LabelBox = { left: x - 13, top: y - 13, right: x + 13, bottom: y + 13 };
    return { label: { left: x - w / 2, top: y + 15, right: x + w / 2, bottom: y + 30 }, own: [dot], weight };
};

describe('placeMapLabels', () => {
    it('keeps every name of points far apart', () => {
        expect(placeMapLabels([point(0, 0, 1), point(300, 0, 1), point(0, 300, 1)])).toEqual(['below', 'below', 'below']);
    });

    it('two names over each other: the point with more people keeps its name', () => {
        expect(placeMapLabels([point(0, 0, 1), point(20, 4, 5)])).toEqual([null, 'below']);
    });

    it('a name that would cover a nearby dot is left out, the dot\'s own name stays', () => {
        // Lhota's name runs under Lhotínek's dot (just below and to the right).
        const lhota = point(0, 0, 3, 120);
        const lhotinek = point(40, 40, 1);
        expect(placeMapLabels([lhota, lhotinek])).toEqual([null, 'below']);
    });

    it('equal weights keep the first one given', () => {
        expect(placeMapLabels([point(0, 0, 2), point(10, 0, 2)])).toEqual(['below', null]);
    });

    it('a name under a house\'s mark goes above its dot; without room there it is left out', () => {
        const above: LabelBox = { left: -40, top: -30, right: 40, bottom: -15 };
        const town: MapLabelCandidate = { ...point(0, 0, 2), above };
        const house = (x: number, y: number): LabelBox => ({ left: x - 14, top: y - 12, right: x + 14, bottom: y + 12 });
        expect(placeMapLabels([town], [house(200, 0)])).toEqual(['below']);
        expect(placeMapLabels([town], [house(45, 25)])).toEqual(['above']);
        expect(placeMapLabels([town], [house(45, 25), house(-45, -22)])).toEqual([null]);
        expect(placeMapLabels([point(0, 0, 2)], [house(45, 25)])).toEqual([null]);
        // Another place's dot above keeps it from going there.
        expect(placeMapLabels([town, point(20, -25, 1, 0)], [house(45, 25)])).toEqual([null, null]);
        // Between two places nothing changes: the lighter name is left out, never moved.
        expect(placeMapLabels([town, point(20, 4, 5)])).toEqual([null, 'below']);
    });

    it('a hidden name (an empty box) is never kept and hides nothing', () => {
        const hidden: MapLabelCandidate = { ...point(0, 0, 9), label: { left: 0, top: 0, right: 0, bottom: 0 } };
        expect(placeMapLabels([hidden, point(10, 0, 1)])).toEqual([null, 'below']);
    });
});
