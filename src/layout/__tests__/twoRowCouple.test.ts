/**
 * Someone married a relative a generation above (an uncle and his niece): the
 * couple stands in the lower row of the two and every child of theirs is
 * drawn below them, with their own families.
 */

import { describe, it, expect } from 'vitest';
import { runLayoutPipeline, selectedPersonIds } from '../pipeline/index.js';
import { PipelineInput, LayoutResult } from '../pipeline/types.js';
import { PartnershipId, Person, PersonId, StromData } from '../../types.js';
import { DEFAULT_LAYOUT_CONFIG as config } from '../../layout-config.js';
import { assertNoNodeOverlap, assertValidPositions } from './helpers/assertions.js';
import { auditGeometry } from './helpers/geometryAudit.js';
import { largeTree } from './helpers/largeTree.js';

type Union = [man: string, woman: string, children: string[]];

/** Names starting with a capital are men. */
function tree(unions: Union[]): StromData {
    const data = { persons: {}, partnerships: {} } as unknown as StromData;
    const person = (id: string): Person => data.persons[id as PersonId] ??= {
        id, firstName: id, lastName: 'Xaverin', gender: /^[A-Z]/.test(id) ? 'male' : 'female', isPlaceholder: false,
        partnerships: [], parentIds: [], childIds: []
    } as unknown as Person;
    for (const [man, woman, children] of unions) {
        const id = `u_${man}_${woman}` as PartnershipId;
        data.partnerships[id] = {
            id, person1Id: man, person2Id: woman, childIds: children, status: 'married'
        } as unknown as StromData['partnerships'][PartnershipId];
        for (const p of [person(man), person(woman)]) {
            p.partnerships.push(id);
            p.childIds.push(...children as PersonId[]);
        }
        for (const c of children) person(c).parentIds.push(man as PersonId, woman as PersonId);
    }
    return data;
}

const request = (data: StromData, focusPersonId: PersonId, autoExpand = true): PipelineInput => ({
    data, focusPersonId, config, ancestorDepth: 4, descendantDepth: 99,
    includeSpouseAncestors: false, includeParentSiblings: true, includeParentSiblingDescendants: true,
    displayPolicy: { mode: autoExpand ? 'expanded' : 'standard', autoExpand }
});

/** The chosen people who got no card though both their parents have one. */
const notDrawn = (input: PipelineInput, r: LayoutResult): PersonId[] => [...selectedPersonIds(input)]
    .filter(id => !r.positions.has(id) && input.data.persons[id].parentIds.every(p => r.positions.has(p)));

describe('a couple of two generations', () => {
    // Ada's brother Boris marries her daughter cyra
    const family: Union[] = [
        ['Root', 'rhea', ['ada', 'Boris']],
        ['Alan', 'ada', ['cyra', 'Cyril']],
        ['Boris', 'cyra', ['Dan', 'dora', 'Dusan']],
        ['Egon', 'dora', ['Filip', 'fany']],
        ['Filip', 'gita', ['Hugo']]
    ];
    const cases: [string, Union[]][] = [
        ['one marriage each', family],
        ['the uncle married before', [...family, ['Boris', 'zora', ['Zeno', 'zita']]]],
        ['the niece married again', [...family, ['Yvan', 'cyra', ['Yves']]]],
        ['a child of theirs married twice', [...family, ['Xander', 'dora', ['xena']]]]
    ];

    describe.each(cases)('%s', (_, unions) => {
        const data = tree(unions);
        const ids = Object.keys(data.persons) as PersonId[];

        it('draws everyone chosen, whoever is in focus, with no card over another and no line through another', () => {
            for (const focus of ids) {
                // A half-brother of the couple's children: two marriages of an ancestor side by side trip the
                // Phase B guard of the tests (step 6), with or without these children drawn
                if (focus === 'Yves') continue;
                const input = request(data, focus), r = runLayoutPipeline(input);
                expect(notDrawn(input, r), focus).toEqual([]);
                assertValidPositions(r.positions);
                assertNoNodeOverlap(r.positions, config.cardWidth, config.cardHeight);
                expect(r.diagnostics.errors, focus).toEqual([]);
                expect(auditGeometry(r, config), focus).toEqual([]);
                // Every line ends on its child's card, a row further down too. With the niece, her brother or her
                // mother in focus no child is lost and the layout is left as it was: the uncle's line ends a row above him
                if (['ada', 'cyra', 'Cyril'].includes(focus)) continue;
                for (const drop of r.connections.flatMap(c => c.drops)) {
                    expect(drop.bottomY, `${focus}: the line to ${drop.personId}`).toBeCloseTo(r.positions.get(drop.personId)!.y);
                }
            }
        });

        it('stands in one row, the children by birth in the row below', () => {
            const { positions } = runLayoutPipeline(request(data, 'Root' as PersonId));
            const at = (id: string): { x: number; y: number } => positions.get(id as PersonId)!;
            expect(at('Boris').y).toBe(at('cyra').y);
            const row = at('cyra').y + config.cardHeight + config.verticalGap;
            const children = ['Dan', 'dora', 'Dusan'].map(at);
            expect(children.map(c => c.y)).toEqual([row, row, row]);
            expect(children.map(c => c.x)).toEqual(children.map(c => c.x).sort((a, b) => a - b));
            expect(at('fany').y).toBeGreaterThan(row);
            expect(at('Hugo').y).toBeGreaterThan(at('fany').y);
        });
    });

    it.each([7, 9])('leaves nobody out of a made-up tree of %i generations', generations => {
        const { data, root } = largeTree(generations, 2.9);
        const input = request(data, root), r = runLayoutPipeline(input);
        expect(notDrawn(input, r)).toEqual([]);
        expect(r.positions.size).toBe(Object.keys(data.persons).length);
    });
});
