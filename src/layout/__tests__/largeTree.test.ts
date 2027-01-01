/**
 * A tree above LARGE_TREE_CARDS (pack-large.ts): the families stand by their
 * outlines, every tree below it as it always has (allPersonsFull).
 */

import { describe, it, expect } from 'vitest';
import { runLayoutPipeline, runLayoutPipelineSteps, selectedPersonIds } from '../pipeline/index.js';
import { LARGE_TREE_CARDS } from '../pipeline/pack-large.js';
import { PipelineInput, LayoutResult } from '../pipeline/types.js';
import { PersonId, StromData } from '../../types.js';
import { DEFAULT_LAYOUT_CONFIG as config } from '../../layout-config.js';
import { auditGeometry } from './helpers/geometryAudit.js';
import { largeTree } from './helpers/largeTree.js';

const request = (data: StromData, focusPersonId: PersonId): PipelineInput => ({
    data, focusPersonId, config, ancestorDepth: 4, descendantDepth: 99,
    includeSpouseAncestors: false, includeParentSiblings: true, includeParentSiblingDescendants: true,
    displayPolicy: { mode: 'expanded', autoExpand: true }
});
const layout = (data: StromData, focusPersonId: PersonId): LayoutResult => runLayoutPipeline(request(data, focusPersonId));

describe('a large tree', () => {
    const { data, root } = largeTree(9, 2.9);
    const early = largeTree(7, 2.9);
    // The ancestor of all, and a grandchild of theirs: parents, aunts and cousins above and beside
    const child = data.persons[root].childIds.find(id => data.persons[id].childIds.length > 0)!;
    const grandchild = data.persons[child].childIds.find(id => data.persons[id].childIds.length > 0)!;

    describe.each([['the ancestor of all', root], ['a child', child], ['a grandchild', grandchild]])('%s in focus', (_, focus) => {
        const result = layout(data, focus);
        const x = (id: PersonId): number => result.positions.get(id)!.x;
        const omitted = new Set((result.omittedEdges ?? []).map(e => e.childId));
        const families = Object.values(data.partnerships).filter(p => result.positions.has(p.person1Id) && result.positions.has(p.person2Id));
        /** The families whose children all stand under them: none went to the family of a relative they married. */
        const relatives = (id: PersonId): boolean => data.persons[id].partnerships.some(u => {
            const { person1Id, person2Id } = data.partnerships[u];
            return [person1Id, person2Id].every(p => data.persons[p].parentIds.length > 0);
        });
        const whole = families.filter(p => p.childIds.length > 0 && p.childIds.every(id => result.positions.has(id) && !relatives(id)));

        it('is above the threshold, with no card over another and no line through another', () => {
            expect(result.positions.size).toBeGreaterThan(LARGE_TREE_CARDS);
            expect(whole.length).toBeGreaterThan(500);
            expect(result.diagnostics.errors).toEqual([]);
            expect(auditGeometry(result, config)).toEqual([]);
        });

        it('keeps brothers and sisters by birth, partners and the parents\' own row as in an ordinary tree', () => {
            // The same people without their last generations: below the threshold
            const few = layout(early.data, focus);
            expect(few.positions.size).toBeLessThan(LARGE_TREE_CARDS);
            const order = (r: LayoutResult, ids: readonly PersonId[]): PersonId[] =>
                [...ids].sort((a, b) => r.positions.get(a)!.x - r.positions.get(b)!.x);
            const parents = data.persons[focus].parentIds;
            let compared = 0;
            for (const { childIds, person1Id, person2Id } of whole) {
                // The parents' brothers and sisters stand on the outer side of them
                const outer = childIds.some(id => parents.includes(id));
                expect(order(result, childIds)).toEqual(outer ? order(few, childIds) : childIds);
                const couple = [person1Id, person2Id];
                if (couple.some(id => !few.positions.has(id) || relatives(id))) continue;
                compared++;
                expect(order(result, couple)).toEqual(order(few, couple));
            }
            expect(compared).toBeGreaterThan(100);
        });

        it('has every line but those to relatives married to each other', () => {
            const own = [...omitted].filter(id => !relatives(id));
            expect(own.length).toBeLessThan(result.positions.size / 100);
        });

        it('is not much wider than its fullest row', () => {
            const rows = new Map<number, number>();
            for (const { y } of result.positions.values()) rows.set(y, (rows.get(y) ?? 0) + 1);
            const xs = [...result.positions.values()].map(p => p.x);
            expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(2 * Math.max(...rows.values()) * (config.cardWidth + config.horizontalGap));
        });
    });

    it('is laid out in many steps, two of them between each other, with the same result as in one go', () => {
        const one = runLayoutPipelineSteps(request(data, root)), other = runLayoutPipelineSteps(request(data, child));
        let steps = 0, result: LayoutResult | null = null;
        for (let r = one.next(); ; r = one.next()) {
            if (r.done) { result = r.value; break; }
            steps++;
            other.next();
        }
        expect(steps).toBeGreaterThan(10);
        expect(result.positions).toEqual(layout(data, root).positions);
        expect(result.connections).toEqual(layout(data, root).connections);
    });

    it('is known by its people before it is laid out', () => {
        const chosen = selectedPersonIds(request(data, root)), { positions } = layout(data, root);
        expect([...positions.keys()].filter(id => !chosen.has(id))).toEqual([]);
        // Some families of marriages across generations are chosen and not laid out, in a tree of any size
        expect(chosen.size - positions.size).toBeLessThan(chosen.size * 0.05);
    });
});
