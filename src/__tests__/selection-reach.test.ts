/**
 * The people who connect a selection to the focus (spec 189 K1.13 §1.2,
 * src/selection-reach.ts): the invented Tylšar / Ostruha tree, its list of
 * eleven soldiers with three of them drawn.
 */

import { describe, it, expect } from 'vitest';
import { NO_REACH, selectionReach, sameReach } from '../selection-reach.js';
import { drawnPersonIds } from '../layout/pipeline/index.js';
import { DEFAULT_LAYOUT_CONFIG } from '../layout-config.js';
import type { PersonId, StromData } from '../types.js';
import { CHILDLESS_HUSBANDS, SOLDIERS, SOLDIERS_CONNECTORS, SOLDIERS_DRAWN, childlessMarriagesTree, selectionReachTree } from './helpers/selection-reach-tree.js';

const ids = (xs: readonly string[]): PersonId[] => xs as PersonId[];
const sorted = (xs: readonly string[]): string[] => [...xs].sort();

function tree(): StromData {
    return selectionReachTree() as unknown as StromData;
}

/** What the Family view of `focus` draws at `up` ancestor generations (the standard display). */
function drawnOf(data: StromData, focus: string, up = 4, down = 2): Set<PersonId> {
    return drawnPersonIds({
        data, focusPersonId: focus as PersonId, config: DEFAULT_LAYOUT_CONFIG, ancestorDepth: up, descendantDepth: down,
        includeSpouseAncestors: false, includeParentSiblings: true, includeParentSiblingDescendants: true,
        displayPolicy: { mode: 'standard', autoExpand: false },
    });
}

describe('selectionReach', () => {
    it('the view draws three of the eleven soldiers', () => {
        const drawn = drawnOf(tree(), 'tobias');
        expect(SOLDIERS.filter(id => drawn.has(id as PersonId)).sort()).toEqual(sorted(SOLDIERS_DRAWN));
        expect(drawn.has('jan' as PersonId)).toBe(true);
    });

    it('joins the soldiers to the focus: the connecting people, where the paths leave the view, the one without a line', () => {
        const data = tree();
        const drawn = drawnOf(data, 'tobias');
        const r = selectionReach(data, ids(SOLDIERS), 'tobias' as PersonId, drawn);
        expect(sorted(r.connectors)).toEqual(sorted(SOLDIERS_CONNECTORS));
        expect(sorted(r.expandChildrenOf)).toEqual(sorted(['jan', 'krystof', 'ludmila', 'jeronym', 'leopold']));
        expect(r.extraDepthFor).toEqual([]);
        expect(r.loose).toEqual(['arnost']);
        // Added: the eight not drawn (Arnošt too) and the connectors not drawn (Ludmila)
        const notDrawn = SOLDIERS.filter(id => !drawn.has(id as PersonId));
        expect(sorted(r.added.filter(id => !r.connectors.includes(id)))).toEqual(sorted(notDrawn));
        expect(sorted(r.addedConnectors)).toEqual(sorted(SOLDIERS_CONNECTORS.filter(id => !drawn.has(id as PersonId))));
        expect(r.addedConnectors).toContain('ludmila');
    });

    it('"Next person ›" on a person not drawn: the path from the nearest drawn person, shown in place by the layout', () => {
        const data = tree();
        const drawn = drawnOf(data, 'tobias');
        // Kryštof: Jan's children (the great-grandfather's siblings), Jan drawn
        const one = selectionReach(data, ids(['krystof']), 'tobias' as PersonId, drawn);
        expect(one.expandChildrenOf).toEqual(['jan']);
        expect(one.extraDepthFor).toEqual([]);
        expect(one.loose).toEqual([]);
        const shown = drawnPersonIds({
            data, focusPersonId: 'tobias' as PersonId, config: DEFAULT_LAYOUT_CONFIG, ancestorDepth: 4, descendantDepth: 2,
            includeSpouseAncestors: false, includeParentSiblings: true, includeParentSiblingDescendants: true,
            displayPolicy: { mode: 'standard', autoExpand: false }, expandChildrenOf: ids(one.expandChildrenOf),
        });
        expect(shown.has('krystof' as PersonId)).toBe(true);
        for (const id of drawn) expect(shown.has(id)).toBe(true);
        // Vojtěch: two steps down, from Jan and then from Kryštof
        expect(selectionReach(data, ids(['vojtech']), 'tobias' as PersonId, drawn).expandChildrenOf).toEqual(['jan', 'krystof']);
        // Arnošt has no line: nothing to show in place (the view is laid out anew round him)
        const none = selectionReach(data, ids(['arnost']), 'tobias' as PersonId, drawn);
        expect(none.loose).toEqual(['arnost']);
        expect(none.expandChildrenOf).toEqual([]);
    });

    it('a selection all drawn needs nobody', () => {
        const data = tree();
        const drawn = drawnOf(data, 'tobias');
        const r = selectionReach(data, ids(SOLDIERS_DRAWN), 'tobias' as PersonId, drawn);
        expect(r.added).toEqual([]);
        expect(r.expandChildrenOf).toEqual([]);
        expect(r.extraDepthFor).toEqual([]);
        expect(r.loose).toEqual([]);
        // Nor the people between them and the focus: "Hide others" lays the selection out as it always did (K = 0, §1.5)
        expect(r.connectors).toEqual([]);
        expect(r).toEqual(NO_REACH);
    });

    it('ancestors above the depth: their line goes up from the edge, no connecting people', () => {
        const data = tree();
        // Two ancestor generations: Florián and Rozálie stand at the edge
        const drawn = drawnOf(data, 'tobias', 2);
        expect(drawn.has('kaspar' as PersonId)).toBe(false);
        const line = ['bohumil', 'marie', 'florian', 'bozena', 'karel', 'rozalie', 'kaspar', 'anna', 'jan', 'katerina'];
        const r = selectionReach(data, ids(line), 'tobias' as PersonId, drawn);
        expect(r.connectors).toEqual([]);
        expect(r.loose).toEqual([]);
        expect(sorted(r.extraDepthFor)).toEqual(sorted(['florian', 'kaspar']));
        expect(r.expandChildrenOf).toEqual([]);
    });

    it('of two paths as long, the one through blood relatives wins', () => {
        // Eda's mother Dana is the daughter of Bára; Eda's father Adam married Bára later.
        // To Bára: Eda → Adam → Bára (his partner) and Eda → Dana → Bára (her mother): both two steps.
        const persons: Record<string, unknown> = {};
        const partnerships: Record<string, unknown> = {};
        const add = (id: string, gender: string): void => {
            persons[id] = { id, firstName: id, lastName: 'Lánský', gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] };
        };
        const union = (uid: string, a: string, b: string, children: string[]): void => {
            partnerships[uid] = { id: uid, person1Id: a, person2Id: b, childIds: children, status: 'married' };
            for (const x of [a, b]) (persons[x] as { partnerships: string[] }).partnerships.push(uid);
            for (const c of children) for (const x of [a, b]) {
                (persons[c] as { parentIds: string[] }).parentIds.push(x);
                (persons[x] as { childIds: string[] }).childIds.push(c);
            }
        };
        for (const [id, g] of [['gustav', 'male'], ['bara', 'female'], ['adam', 'male'], ['dana', 'female'], ['eda', 'male'], ['filip', 'male']]) add(id, g);
        union('u0', 'gustav', 'bara', ['dana']);
        union('u1', 'adam', 'dana', ['eda']);
        union('u2', 'adam', 'bara', ['filip']);
        const data = { persons, partnerships } as unknown as StromData;
        // Bára and Gustav beyond the depth (a member drawn needs no path, §1.5): up from Dana at the edge, or to Adam's partner
        const drawn = new Set(['eda', 'adam', 'dana', 'filip'] as PersonId[]);
        const r = selectionReach(data, ['bara' as PersonId], 'eda' as PersonId, drawn);
        // Through Dana (blood), though Adam comes first in Eda's parents
        expect(r.connectors).toEqual(['dana']);
        expect(r.extraDepthFor).toEqual(['dana']);
        expect(r.added).toEqual(['bara']);
    });

    it('the partners of a child a step down brings come with it, also of a marriage without children', () => {
        const data = childlessMarriagesTree() as unknown as StromData;
        const drawn = drawnOf(data, 'tobias');
        expect(drawn.has('veronika' as PersonId)).toBe(false);
        // The expanded display (every partner of a shown child comes): through Veronika, Jan's children shown
        const r = selectionReach(data, ids(CHILDLESS_HUSBANDS), 'tobias' as PersonId, drawn);
        expect(r.loose).toEqual([]);
        expect(r.connectors).toContain('veronika');
        expect(r.expandChildrenOf).toEqual(['jan']);
        expect(r.extraDepthFor).toEqual([]);
        expect(sorted(r.added)).toEqual(sorted(['veronika', ...CHILDLESS_HUSBANDS]));
        // The standard display brings one partner of a child married twice: no path to either husband, as before
        const std = selectionReach(data, ids(CHILDLESS_HUSBANDS), 'tobias' as PersonId, drawn, { allPartners: false });
        expect(sorted(std.loose)).toEqual(sorted(CHILDLESS_HUSBANDS));
        // A child married once brings that partner in the standard display too
        const once = childlessMarriagesTree() as unknown as StromData;
        once.persons['veronika' as PersonId].partnerships = once.persons['veronika' as PersonId].partnerships.slice(0, 1);
        const one = selectionReach(once, ids(['dominik']), 'tobias' as PersonId, drawn, { allPartners: false });
        expect(one.loose).toEqual([]);
        expect(one.connectors).toContain('veronika');
    });

    it('nobody in focus: every member not drawn is loose', () => {
        const data = tree();
        const r = selectionReach(data, ids(['kaspar', 'arnost']), null, new Set(['kaspar'] as PersonId[]));
        expect(r.loose).toEqual(['arnost']);
        expect(r.connectors).toEqual([]);
    });

    it('sameReach compares the lists', () => {
        const data = tree();
        const drawn = drawnOf(data, 'tobias');
        const a = selectionReach(data, ids(SOLDIERS), 'tobias' as PersonId, drawn);
        const b = selectionReach(data, ids(SOLDIERS), 'tobias' as PersonId, drawn);
        expect(sameReach(a, b)).toBe(true);
        expect(sameReach(a, selectionReach(data, ids(SOLDIERS_DRAWN), 'tobias' as PersonId, drawn))).toBe(false);
        expect(sameReach(null, null)).toBe(true);
        expect(sameReach(a, null)).toBe(false);
    });
});
