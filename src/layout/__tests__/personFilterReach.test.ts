/**
 * "Hide others" with the paths that join a selection to the focus
 * (PipelineInput.filterReach, spec 189 K1.13 §1.2): the invented Tylšar /
 * Ostruha tree, its list of eleven soldiers with three of them drawn.
 *
 * - Everyone of the list and the connecting people are drawn, nobody else
 *   but the focus; the layout passes the built-in validation, the strict
 *   checks of the harness and the geometry audit.
 * - Arnošt Mlynařík (no line to anyone) stands in a group of his own right of
 *   everyone, in the row whose people were born nearest his year.
 * - Without filterReach the filtered layout is what it was.
 * - A list the view draws whole (K = 0, §1.5): Hide others lays it out as
 *   before K1.13, no connecting people, the same places.
 */

import { describe, it, expect } from 'vitest';
import { runLayoutPipeline, drawnPersonIds } from '../pipeline/index.js';
import { DEFAULT_LAYOUT_CONFIG } from '../../layout-config.js';
import { assertNoNodeOverlap, assertValidPositions } from './helpers/assertions.js';
import { auditGeometry } from './helpers/geometryAudit.js';
import type { LayoutResult, PipelineInput } from '../pipeline/types.js';
import type { PersonId, StromData } from '../../types.js';
import { selectionReach } from '../../selection-reach.js';
import { CHILDLESS_HUSBANDS, SOLDIERS, SOLDIERS_CONNECTORS, SOLDIERS_DRAWN, childlessMarriagesTree, selectionReachTree } from '../../__tests__/helpers/selection-reach-tree.js';

const config = DEFAULT_LAYOUT_CONFIG;

function input(data: StromData, focus = 'tobias'): PipelineInput {
    return {
        data, focusPersonId: focus as PersonId, config, ancestorDepth: 4, descendantDepth: 2,
        includeSpouseAncestors: false, includeParentSiblings: true, includeParentSiblingDescendants: true,
        displayPolicy: { mode: 'standard', autoExpand: false },
    };
}

function strict(r: LayoutResult): void {
    assertValidPositions(r.positions);
    assertNoNodeOverlap(r.positions, config.cardWidth, config.cardHeight);
    expect(r.diagnostics.errors).toEqual([]);
    expect(r.diagnostics.validationPassed).toBe(true);
    expect(auditGeometry(r, config)).toEqual([]);
}

/** The band (generation) a drawn card stands in. */
function genOf(r: LayoutResult, id: string): number | undefined {
    const y = r.positions.get(id as PersonId)?.y;
    return y === undefined ? undefined : (r.bands ?? []).find(b => y >= b.top - 1 && y < b.top + b.height + 1)?.generation;
}

describe('personFilter with filterReach', () => {
    const data = selectionReachTree() as unknown as StromData;
    const base = input(data);
    const drawn = drawnPersonIds(base);
    const reach = selectionReach(data, SOLDIERS as PersonId[], 'tobias' as PersonId, drawn);
    const filter = new Set<PersonId>([...SOLDIERS, ...reach.connectors] as PersonId[]);
    const filtered: PipelineInput = { ...base, personFilter: filter, filterReach: reach };

    it('draws the eleven soldiers and the connecting people, nobody else but the focus', () => {
        const r = runLayoutPipeline(filtered);
        const expected = new Set<string>([...SOLDIERS, ...SOLDIERS_CONNECTORS, 'tobias']);
        expect([...r.positions.keys()].sort()).toEqual([...expected].sort());
        // drawnPersonIds counts the same people without laying them out
        expect([...drawnPersonIds(filtered)].sort()).toEqual([...expected].sort());
        strict(r);
    });

    it('stands Arnošt in a group of his own right of everyone, in the row of the people born nearest his year', () => {
        const r = runLayoutPipeline(filtered);
        const arnost = r.positions.get('arnost' as PersonId)!;
        for (const [id, p] of r.positions) {
            if (id === 'arnost') continue;
            expect(arnost.x).toBeGreaterThanOrEqual(p.x + config.cardWidth + 2 * config.horizontalGap);
        }
        // Born 1893: the row of Kašpar (1889), Kryštof (1891), Ludmila (1892), Benedikt (1894), Šimon (1888), Terezie (1890), Leopold (1885)
        expect(genOf(r, 'arnost')).toBe(genOf(r, 'kaspar'));
        // No line reaches him
        for (const c of r.connections) expect(c.drops.map(d => d.personId)).not.toContain('arnost');
        for (const l of r.spouseLines) expect([l.person1Id, l.person2Id]).not.toContain('arnost');
    });

    it('a soldier without a year stands in the row of the focus', () => {
        const copy = structuredClone(selectionReachTree()) as unknown as StromData;
        delete (copy.persons['arnost' as PersonId] as { birthDate?: string }).birthDate;
        const b = input(copy);
        const rch = selectionReach(copy, SOLDIERS as PersonId[], 'tobias' as PersonId, drawnPersonIds(b));
        const r = runLayoutPipeline({ ...b, personFilter: filter, filterReach: rch });
        expect(genOf(r, 'arnost')).toBe(genOf(r, 'tobias'));
        strict(r);
    });

    it('without filterReach the filtered layout is what it was', () => {
        const before = runLayoutPipeline({ ...base, personFilter: filter });
        // Only the people the view draws, as before (the three soldiers and the connectors in view)
        expect([...before.positions.keys()].every(id => drawn.has(id))).toBe(true);
        expect(before.positions.has('arnost' as PersonId)).toBe(false);
        strict(before);
        // An empty reach lays out the same
        const empty = runLayoutPipeline({ ...base, personFilter: filter, filterReach: { expandChildrenOf: [], extraDepthFor: [], loose: [] } });
        expect([...empty.positions.entries()]).toEqual([...before.positions.entries()]);
        // And filterReach without personFilter does nothing
        const whole = runLayoutPipeline(base);
        const reachOnly = runLayoutPipeline({ ...base, filterReach: reach });
        expect([...reachOnly.positions.entries()]).toEqual([...whole.positions.entries()]);
    });

    it('a list the view draws whole (K = 0) is laid out as before: no connecting people, the same places', () => {
        const zero = selectionReach(data, SOLDIERS_DRAWN as PersonId[], 'tobias' as PersonId, drawn);
        expect(zero.connectors).toEqual([]);
        // What the app passes for K = 0 (evidence-ui syncPersonFilter: the members and the connectors, the reach)
        const r = runLayoutPipeline({ ...base, personFilter: new Set<PersonId>([...SOLDIERS_DRAWN, ...zero.connectors] as PersonId[]), filterReach: zero });
        const today = runLayoutPipeline({ ...base, personFilter: new Set<PersonId>(SOLDIERS_DRAWN as PersonId[]) });
        expect([...r.positions.keys()].sort()).toEqual([...SOLDIERS_DRAWN, 'tobias'].sort());
        expect([...r.positions.entries()]).toEqual([...today.positions.entries()]);
        strict(r);
    });

    it('the husbands of a great-aunt married twice without children: in her chain, with her line to Jan (expanded display)', () => {
        const d = childlessMarriagesTree() as unknown as StromData;
        const b: PipelineInput = { ...input(d), displayPolicy: { mode: 'expanded', autoExpand: true } };
        const rch = selectionReach(d, CHILDLESS_HUSBANDS as PersonId[], 'tobias' as PersonId, drawnPersonIds(b));
        expect(rch.loose).toEqual([]);
        const r = runLayoutPipeline({ ...b, personFilter: new Set<PersonId>([...CHILDLESS_HUSBANDS, ...rch.connectors] as PersonId[]), filterReach: rch });
        for (const id of ['veronika', ...CHILDLESS_HUSBANDS]) expect(r.positions.has(id as PersonId)).toBe(true);
        // Each husband on a spouse line with Veronika, Veronika on a line from her parents' union
        for (const h of CHILDLESS_HUSBANDS) {
            expect(r.spouseLines.some(l => [l.person1Id, l.person2Id].includes(h as PersonId) && [l.person1Id, l.person2Id].includes('veronika' as PersonId))).toBe(true);
        }
        expect(r.connections.some(c => c.drops.some(x => x.personId === 'veronika'))).toBe(true);
        expect(genOf(r, 'veronika')).toBe(genOf(r, 'kaspar'));
        strict(r);
    });
});
