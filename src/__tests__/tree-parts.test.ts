/**
 * A big tree stored in parts (spec 160 U3a, src/tree-parts.ts): split into a
 * body and parts and put together again it is the same tree, byte for byte
 * as JSON and in the order of its people and couples ("whole = parts", K1.4),
 * at 20 000 and 50 000 people; an edit changes one or two parts; the limits
 * keep a tree at the edge in one form. All data are invented (bigTree).
 * The big trees take seconds under a full parallel run: their own timeouts.
 */
import { describe, it, expect, afterEach } from 'vitest';
import {
    planParts, updatePlan, planFromParts, splitTree, assembleTree, parsePart, partHash, wantsParts,
    partLimits, DEFAULT_PART_LIMITS, isTreePartKey, treeIdOfHeadKey, partsHeadKey, partKey, partsBodyKey, viewStateKey,
    bodyText, splitBodyText,
} from '../tree-parts.js';
import { contentFingerprint } from '../research-link.js';
import { exportToGedcom } from '../ged-exporter.js';
import type { StromData } from '../types.js';
import { bigTree } from './helpers/big-tree.js';

function roundTrip(data: StromData, partSize = 2000): { whole: StromData; parts: string[]; plan: ReturnType<typeof planParts> } {
    const plan = planParts(data, partSize);
    const split = splitTree(data, plan);
    const whole = assembleTree(split.head, split.order, split.parts.map(parsePart));
    return { whole, parts: split.parts, plan };
}

describe('whole = parts', () => {
    for (const size of [20_000, 50_000]) {
        it(`a tree of ${size} people put together from its parts is the same tree`, () => {
            const data = bigTree(size);
            expect(Object.keys(data.persons).length).toBe(size);
            const { whole, parts, plan } = roundTrip(data);
            expect(parts.length).toBe(Math.ceil(size / 2000));
            expect(Math.max(...plan.sizes)).toBeLessThanOrEqual(2000);
            // Byte for byte, in the same order: an export, a backup and the research's fingerprint are what they were.
            expect(JSON.stringify(whole)).toBe(JSON.stringify(data));
            expect(Object.keys(whole.persons)).toEqual(Object.keys(data.persons));
            expect(Object.keys(whole.partnerships)).toEqual(Object.keys(data.partnerships));
            expect(Object.keys(whole)).toEqual(Object.keys(data));
            expect(contentFingerprint(whole)).toBe(contentFingerprint(data));
        }, 60_000);
    }

    it('the GEDCOM for the research is the same from the parts', () => {
        const data = bigTree(4000);
        const { whole } = roundTrip(data, 300);
        expect(exportToGedcom(whole, 'Tree').content).toBe(exportToGedcom(data, 'Tree').content);
    }, 60_000);

    it('a part holds people who are family of each other (a walk through the family)', () => {
        const data = bigTree(20_000);
        const plan = planParts(data, 2000);
        // Most parents share the part of their child.
        let same = 0, all = 0;
        for (const p of Object.values(data.persons)) {
            for (const parent of p.parentIds ?? []) {
                all++;
                if (plan.of.get(parent) === plan.of.get(p.id)) same++;
            }
        }
        expect(same / all).toBeGreaterThan(0.7);
    }, 60_000);

    it('a couple goes with its first partner, the order of a tree without people is kept too', () => {
        const empty = { version: 29, persons: {}, partnerships: {}, places: { x: 1 } } as unknown as StromData;
        const { whole } = roundTrip(empty);
        expect(JSON.stringify(whole)).toBe(JSON.stringify(empty));
        const data = bigTree(500);
        const plan = planParts(data, 100);
        const split = splitTree(data, plan);
        const parsed = split.parts.map(parsePart);
        for (const [uid, u] of Object.entries(data.partnerships)) {
            expect(parsed[plan.of.get(u.person1Id)!].partnerships[uid]).toBeDefined();
        }
    });

    it('nothing the order does not account for is lost', () => {
        const data = bigTree(300);
        const plan = planParts(data, 100);
        const split = splitTree(data, plan);
        const whole = assembleTree(split.head, '', split.parts.map(parsePart));
        expect(Object.keys(whole.persons).sort()).toEqual(Object.keys(data.persons).sort());
        expect(Object.keys(whole.partnerships).sort()).toEqual(Object.keys(data.partnerships).sort());
    });
});

describe('an edit changes one or two parts', () => {
    const hashes = (data: StromData, plan: ReturnType<typeof planParts>): string[] => splitTree(data, plan).parts.map(partHash);

    it('a changed name: one part', () => {
        const data = bigTree(20_000);
        const plan = planParts(data, 2000);
        const before = hashes(data, plan);
        const id = Object.keys(data.persons)[12_345];
        (data.persons as Record<string, { firstName: string }>)[id].firstName = 'Ondrava';
        updatePlan(plan, data, 2000);
        const after = hashes(data, plan);
        expect(after.filter((h, k) => h !== before[k]).length).toBe(1);
    }, 60_000);

    it('a new child of a couple: its part and the parents\' (at most two)', () => {
        const data = bigTree(20_000);
        const plan = planParts(data, 2000);
        const before = hashes(data, plan);
        const [uid, u] = Object.entries(data.partnerships)[777];
        const child = { id: 'pnew', firstName: 'Lubava', lastName: 'Trubancová', gender: 'female', partnerships: [], parentIds: [u.person1Id, u.person2Id], childIds: [] };
        (data.persons as Record<string, unknown>).pnew = child;
        u.childIds.push('pnew' as never);
        data.persons[u.person1Id].childIds.push('pnew' as never);
        data.persons[u.person2Id].childIds.push('pnew' as never);
        updatePlan(plan, data, 2000);
        expect(plan.of.get('pnew')).toBe(plan.of.get(u.person1Id));
        const after = hashes(data, plan);
        expect(after.length).toBe(before.length);
        expect(after.filter((h, k) => h !== before[k]).length).toBeLessThanOrEqual(2);
        expect(uid).toBeTruthy();
    }, 60_000);

    it('a removed person leaves the plan; the plan read from the parts is the plan written', () => {
        const data = bigTree(5000);
        const plan = planParts(data, 1000);
        const split = splitTree(data, plan);
        const read = planFromParts(split.parts.map(parsePart));
        expect(new Map([...read.of].sort())).toEqual(new Map([...plan.of].sort()));
        expect(read.sizes).toEqual(plan.sizes);
        const gone = Object.keys(data.persons)[10];
        delete (data.persons as Record<string, unknown>)[gone];
        updatePlan(read, data, 1000);
        expect(read.of.has(gone)).toBe(false);
        expect(read.sizes.reduce((a, b) => a + b, 0)).toBe(4999);
    });

    it('people without family placed in the tree go to the last part, then to a new one', () => {
        const data = bigTree(250);
        const plan = planParts(data, 100);
        expect(plan.sizes).toEqual([100, 100, 50]);
        for (let i = 0; i < 60; i++) {
            (data.persons as Record<string, unknown>)[`lone${i}`] = { id: `lone${i}`, firstName: 'Kesmar', lastName: 'Hlinovar', gender: 'male', partnerships: [], parentIds: [], childIds: [] };
        }
        updatePlan(plan, data, 100);
        expect(plan.sizes).toEqual([100, 100, 100, 10]);
    });
});

describe('limits', () => {
    afterEach(() => { delete (globalThis as { __STROM_PARTS?: unknown }).__STROM_PARTS; });

    it('in parts above 20 000 people or 40 MB, back only under 15 000 and 30 MB', () => {
        const MB = 1024 * 1024;
        expect(wantsParts(false, 20_000, 10 * MB)).toBe(false);
        expect(wantsParts(false, 20_001, 10 * MB)).toBe(true);
        expect(wantsParts(false, 5000, 41 * MB)).toBe(true);
        // Hysteresis: a tree in parts stays so between the limits.
        expect(wantsParts(true, 18_000, 10 * MB)).toBe(true);
        expect(wantsParts(true, 14_999, 31 * MB)).toBe(true);
        expect(wantsParts(true, 14_999, 29 * MB)).toBe(false);
    });

    it('a test sets its own limits', () => {
        (globalThis as { __STROM_PARTS?: unknown }).__STROM_PARTS = { persons: 10, backPersons: 5, partSize: 4, bytes: 'x' };
        expect(partLimits()).toEqual({ ...DEFAULT_PART_LIMITS, persons: 10, backPersons: 5, partSize: 4 });
    });
});

describe('keys', () => {
    it('the head, body, parts and view state of a tree', () => {
        expect(partsHeadKey('tree_a')).toBe('tree_a~h');
        expect(treeIdOfHeadKey('tree_a~h')).toBe('tree_a');
        expect(treeIdOfHeadKey('tree_a')).toBeNull();
        expect(isTreePartKey(partKey('tree_a', 12))).toBe(true);
        expect(isTreePartKey(partsBodyKey('tree_a'))).toBe(true);
        expect(isTreePartKey(viewStateKey('tree_a'))).toBe(true);
        expect(isTreePartKey(partsHeadKey('tree_a'))).toBe(false);
        expect(isTreePartKey('tree_a')).toBe(false);
        expect(splitBodyText(bodyText('0:3|0:1', '{"a":"x\\ny"}'))).toEqual({ order: '0:3|0:1', head: '{"a":"x\\ny"}' });
    });

    it('the fingerprint of a part tells its JSON apart', () => {
        expect(partHash('{"a":1}')).toBe(partHash('{"a":1}'));
        expect(partHash('{"a":1}')).not.toBe(partHash('{"a":2}'));
        expect(partHash('ab')).not.toBe(partHash('ba'));
    });
});
