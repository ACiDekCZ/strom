/**
 * Parents of a person in a pedigree collapse shown in place (spec 176 K1.1,
 * K1.3; K068): a person whose parents are selected (within the depth) but
 * got no place — the person's branch was built as the descendants of shared
 * ancestors, the partners married into it stand without their parents
 * (LayoutResult.parentsNotBuilt) — gets them built above their own card by
 * the same "▸ parents" an ancestor at the edge of the depth has
 * (PipelineInput.extraDepthFor, MeasureInput.parentsInPlaceFor).
 *
 * A synthetic tree pins the reported case (two lines of one couple of
 * ancestors, the second one married into twice). Then every fixture, every
 * person as focus, ancestor depths 2 to 5, the standard and expanded modes,
 * cards of one height and of their own heights: every person the layout
 * reports gets their parents shown. The strict checks of allPersonsFull hold
 * (valid positions, no card overlap, the built-in validation, the geometry
 * audit, the bands), no tolerance widened; the parents are drawn in the row
 * above, nobody drawn before leaves, the person is no longer reported and the
 * layout names them in extraDepthDrawn; with the parents' children shown in
 * the same step (the person's "▸ siblings") the promised siblings come too.
 * Closing (the input without the person) gives the view before back.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync } from 'fs';
import { join } from 'path';
import { loadFixture } from './helpers/loadFixture.js';
import { runLayoutPipeline, planShownChildrenFolding } from '../pipeline/index.js';
import { assertNoNodeOverlap, assertValidPositions } from './helpers/assertions.js';
import { auditGeometry } from './helpers/geometryAudit.js';
import { auditBands, syntheticPersonHeights } from './helpers/bandAudit.js';
import { PersonId, PartnershipId, Person, LayoutConfig, StromData } from '../../types.js';
import { DEFAULT_LAYOUT_CONFIG } from '../../layout-config.js';
import type { LayoutResult } from '../pipeline/types.js';
import { normalizeSingleParents } from '../../single-parent.js';
import { hiddenChildIds } from '../../marriage-order.js';

const DEPTHS = [2, 3, 4, 5];

const MODES = [
    { name: 'standard', heights: false, autoExpand: false },
    { name: 'expanded', heights: false, autoExpand: true },
    { name: 'standard-v3', heights: true, autoExpand: false },
    { name: 'expanded-v3', heights: true, autoExpand: true },
];

const FIXTURES = readdirSync(join(process.cwd(), 'test'))
    .filter(n => /^(comprehensive|edge-.*|etalon-.*|real-large)\.json$/.test(n))
    .map(n => n.replace(/\.json$/, ''))
    .filter(f => existsSync(join(process.cwd(), 'test', `${f}.json`)))
    .sort()
    // Shared ancestors with a second and a third line married into (K068),
    // kept out of the other sweeps: their own views of it are not clean yet
    // (a card overlap with the focus on the second line, lines left out)
    .concat(['implex-inlaws']);

function layout(data: StromData, focus: PersonId, config: LayoutConfig, depth: number, autoExpand: boolean,
    extraDepthFor: PersonId[] = [], shown: PersonId[] = []): LayoutResult {
    const input = {
        data, focusPersonId: focus, config, ancestorDepth: depth, descendantDepth: depth,
        includeSpouseAncestors: false, includeParentSiblings: true, includeParentSiblingDescendants: true,
        displayPolicy: { mode: autoExpand ? 'expanded' as const : 'standard' as const, autoExpand },
        ...(extraDepthFor.length ? { extraDepthFor } : {}),
        ...(shown.length ? { expandChildrenOf: shown } : {}),
    };
    return shown.length ? planShownChildrenFolding(input).result : runLayoutPipeline(input);
}

function strict(r: LayoutResult, config: LayoutConfig, heights: boolean, where: string, failures: string[]): void {
    try { assertValidPositions(r.positions); } catch (e) { failures.push(`${where} Positions: ${(e as Error).message.split('\n')[0]}`); }
    try { assertNoNodeOverlap(r.positions, config.cardWidth, config.cardHeight); } catch (e) { failures.push(`${where} Overlap: ${(e as Error).message.split('\n')[0]}`); }
    if (!r.diagnostics.validationPassed) for (const err of r.diagnostics.errors.slice(0, 3)) failures.push(`${where} Validation: ${err}`);
    for (const v of auditGeometry(r, config).slice(0, 3)) failures.push(`${where} Geometry: [${v.type}] ${v.detail}`);
    if (heights) for (const v of auditBands(r, config).slice(0, 3)) failures.push(`${where} Bands: ${v}`);
}

function genOf(r: LayoutResult, id: PersonId): number | undefined {
    const y = r.positions.get(id)?.y;
    return y === undefined ? undefined : (r.bands ?? []).find(b => y >= b.top - 1 && y < b.top + b.height + 1)?.generation;
}

/**
 * The reported shape (K068): a couple of ancestors with a son on the
 * father's line and a daughter whose husband (w_husband) married in; their son
 * married gm_wife, another in-law, and their daughter is the focus's mother.
 */
export function implexTree(): StromData {
    const d = { persons: {}, partnerships: {} } as unknown as StromData;
    const add = (id: string, gender: 'male' | 'female', year: number): PersonId => {
        d.persons[id as PersonId] = {
            id: id as PersonId, firstName: id, lastName: 'Implex', gender, isPlaceholder: false,
            partnerships: [], parentIds: [], childIds: [], birthDate: String(year),
        } as unknown as Person;
        return id as PersonId;
    };
    const fam = (id: string, a: PersonId, b: PersonId, kids: PersonId[]): void => {
        d.partnerships[id as PartnershipId] = { id: id as PartnershipId, person1Id: a, person2Id: b, childIds: kids, status: 'married' } as StromData['partnerships'][PartnershipId];
        for (const p of [a, b]) { d.persons[p].partnerships.push(id as PartnershipId); d.persons[p].childIds.push(...kids); }
        for (const k of kids) d.persons[k].parentIds.push(a, b);
    };
    const ca1 = add('ca1', 'male', 1760), ca2 = add('ca2', 'female', 1762);
    const x = add('x', 'male', 1790), w = add('w', 'female', 1795);
    fam('u_ca', ca1, ca2, [x, w]);
    const xw = add('xw', 'female', 1792), y = add('y', 'male', 1820);
    fam('u_x', x, xw, [y]);
    const yw = add('yw', 'female', 1822), fa = add('fa', 'male', 1870);
    fam('u_y', y, yw, [fa]);
    const tp1 = add('tp1', 'male', 1765), tp2 = add('tp2', 'female', 1767), wHusband = add('w_husband', 'male', 1792);
    fam('u_tp', tp1, tp2, [wHusband]);
    const gm = add('gm', 'male', 1830);
    fam('u_w', wHusband, w, [gm]);
    const kp1 = add('kp1', 'male', 1800), kp2 = add('kp2', 'female', 1802), gmWife = add('gm_wife', 'female', 1835);
    const wifeSister = add('gm_wife_sister', 'female', 1838);
    fam('u_kp', kp1, kp2, [gmWife, wifeSister]);
    const mo = add('mo', 'female', 1875);
    fam('u_gm', gm, gmWife, [mo]);
    const f = add('f', 'male', 1907);
    fam('u_f', fa, mo, [f]);
    return d;
}

describe('Parents in a pedigree collapse shown in place: the reported shape (K068)', () => {
    const data = implexTree();
    const P = (id: string) => id as PersonId;
    for (const autoExpand of [false, true]) for (const depth of [4, 5]) {
        it(`${autoExpand ? 'expanded' : 'standard'}, depth ${depth}`, () => {
            const config = DEFAULT_LAYOUT_CONFIG;
            const base = layout(data, P('f'), config, depth, autoExpand);
            // Both in-laws of the second line stand without their parents, within the depth
            expect(base.parentsNotBuilt).toEqual(expect.arrayContaining([P('gm_wife'), P('w_husband')]));
            expect(base.ancestorDepthEdge ?? []).not.toContain(P('gm_wife'));
            for (const q of ['kp1', 'kp2', 'tp1', 'tp2']) expect(base.positions.has(P(q))).toBe(false);

            const failures: string[] = [];
            const one = layout(data, P('f'), config, depth, autoExpand, [P('gm_wife')]);
            strict(one, config, false, 'gm_wife', failures);
            for (const q of ['kp1', 'kp2']) {
                expect(one.positions.has(P(q))).toBe(true);
                expect(genOf(one, P(q))).toBe(genOf(one, P('gm_wife'))! - 1);
            }
            expect(one.extraDepthDrawn).toEqual([P('gm_wife')]);
            expect(one.parentsNotBuilt).toEqual([P('w_husband')]);
            for (const id of base.positions.keys()) expect(one.positions.has(id)).toBe(true);
            // The parents' line comes down to gm_wife
            expect(one.connections.some(c => c.drops.some(d => d.personId === P('gm_wife')))).toBe(true);

            const both = layout(data, P('f'), config, depth, autoExpand, [P('gm_wife'), P('w_husband')]);
            strict(both, config, false, 'gm_wife+w_husband', failures);
            for (const q of ['kp1', 'kp2', 'tp1', 'tp2']) expect(both.positions.has(P(q))).toBe(true);
            expect(both.parentsNotBuilt).toBeUndefined();

            // With the siblings in the same step (gm_wife's "▸ siblings")
            const sib = layout(data, P('f'), config, depth, autoExpand, [P('gm_wife')], [P('kp1'), P('kp2')]);
            strict(sib, config, false, 'gm_wife with siblings', failures);
            expect(sib.positions.has(P('gm_wife_sister'))).toBe(true);
            expect(failures).toEqual([]);

            // Closing gives the view before back
            const closed = layout(data, P('f'), config, depth, autoExpand);
            for (const [id, p] of base.positions) expect(closed.positions.get(id)).toEqual(p);
        });
    }
});

describe('Parents in a pedigree collapse shown in place: full pipeline invariants', () => {
    for (const fixture of FIXTURES) {
        for (const mode of MODES) {
            it(`${fixture} [${mode.name}]`, () => {
                const data = loadFixture(fixture);
                normalizeSingleParents(data);
                const before = JSON.stringify(data);
                const ids = (Object.keys(data.persons) as PersonId[]).filter(id => !data.persons[id].isPlaceholder);
                const config: LayoutConfig = mode.heights
                    ? { ...DEFAULT_LAYOUT_CONFIG, spouseLineY: 25, personHeights: syntheticPersonHeights(ids) }
                    : DEFAULT_LAYOUT_CONFIG;
                const failures: string[] = [];
                let checked = 0, siblings = 0;
                for (const depth of DEPTHS) for (const focus of ids) {
                    const base = layout(data, focus, config, depth, mode.autoExpand);
                    for (const pid of base.parentsNotBuilt ?? []) {
                        const where = `${focus} d${depth} parents of ${pid}`;
                        checked++;
                        const person = data.persons[pid];
                        if (!base.positions.has(pid) || person.parentIds.some(q => base.positions.has(q))) {
                            failures.push(`${where}: reported with a parent in view`);
                            continue;
                        }
                        if ((base.ancestorDepthEdge ?? []).includes(pid)) failures.push(`${where}: reported at the edge too`);
                        const r = layout(data, focus, config, depth, mode.autoExpand, [pid]);
                        strict(r, config, mode.heights, where, failures);
                        if (!r.positions.has(pid)) failures.push(`${where}: the person left the view`);
                        const parents = person.parentIds.filter(q => data.persons[q] && !data.persons[q].isPlaceholder);
                        const missing = parents.filter(q => !r.positions.has(q));
                        if (missing.length) failures.push(`${where}: parents not drawn ${missing.join(',')}`);
                        const g = genOf(r, pid);
                        for (const q of parents) {
                            if (r.positions.has(q) && genOf(r, q) !== (g ?? 0) - 1) failures.push(`${where}: parent ${q} not in the row above`);
                        }
                        if ((r.parentsNotBuilt ?? []).includes(pid)) failures.push(`${where}: still reported`);
                        if (!(r.extraDepthDrawn ?? []).includes(pid)) failures.push(`${where}: not in extraDepthDrawn`);
                        const lost = [...base.positions.keys()].filter(id => !r.positions.has(id));
                        if (lost.length) failures.push(`${where}: left the view ${lost.slice(0, 5).join(',')}`);
                        const line = r.connections.find(c => c.drops.some(d => d.personId === pid));
                        if (parents.length && !line && !(r.omittedEdges ?? []).some(e => e.childId === pid)) failures.push(`${where}: no line to the person`);

                        // "▸ siblings" of the person: the parents and their children, one step
                        const inR = (id: PersonId) => r.positions.has(id);
                        const showable = parents.filter(q => inR(q) && hiddenChildIds(data, q, inR).length > 0);
                        if (showable.length === 0) continue;
                        siblings++;
                        const promised = [...new Set(showable.flatMap(q => hiddenChildIds(data, q, inR)))];
                        const s = layout(data, focus, config, depth, mode.autoExpand, [pid], showable);
                        const sw = `${where} with siblings (${showable.join('+')})`;
                        strict(s, config, mode.heights, sw, failures);
                        if (!s.positions.has(pid)) failures.push(`${sw}: the person left the view`);
                        const notDrawn = promised.filter(c => !s.positions.has(c));
                        if (notDrawn.length) failures.push(`${sw}: siblings not drawn ${notDrawn.join(',')}`);
                    }
                    // Closing gives the view before back
                    if ((base.parentsNotBuilt ?? []).length) {
                        const closed = layout(data, focus, config, depth, mode.autoExpand);
                        for (const [id, p] of base.positions) {
                            const b = closed.positions.get(id);
                            if (!b || b.x !== p.x || b.y !== p.y) { failures.push(`${focus} d${depth}: closed, ${id} moved`); break; }
                        }
                    }
                }
                expect(failures.slice(0, 20), `${fixture} [${mode.name}], ${failures.length} failures of ${checked} (+${siblings} with siblings)`).toEqual([]);
                if (process.env.PARENTS_SHOWN_COUNTS) console.log(`${fixture} [${mode.name}] ${checked} (+${siblings})`);
                // The sweep reaches in-laws of a second line and their siblings
                if (fixture === 'implex-inlaws') expect(checked > 0 && siblings > 0).toBe(true);
                expect(JSON.stringify(data)).toBe(before);
            }, 900_000);
        }
    }
});
