/**
 * Step 7 keeps the violations between the lines up to date while it leaves
 * lines out (line-conflicts.ts). It must leave out exactly the lines, in the
 * same order and with the same remaining lines, as finding everything anew
 * after each one (helpers/omitReference.ts), and stay fast where a wide tree
 * leaves out hundreds of them: a recount per line took minutes there.
 */

import { describe, it, expect } from 'vitest';
import { runLayoutPipeline } from '../pipeline/index.js';
import { omitUnroutableDrops } from '../pipeline/7-route-edges.js';
import { Connection, LayoutModel, SpouseLine, UnionId, UnionNode } from '../pipeline/types.js';
import { omitByFullRecount } from './helpers/omitReference.js';
import { loadFixture } from './helpers/loadFixture.js';
import { measureAgainstBudget, budgetReport } from '../../__tests__/helpers/perf-budget.js';
import { PersonId } from '../../types.js';
import { DEFAULT_LAYOUT_CONFIG } from '../../layout-config.js';

/** Deterministic pseudo-random numbers in 0 … 1. */
function random(seed: number): () => number {
    let s = seed;
    return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
}

function connection(unionId: string, stemX: number, top: number, laneY: number, stemLane: number, drops: Array<{ id: string; x: number }>): Connection {
    const left = Math.min(...drops.map(d => d.x)), right = Math.max(...drops.map(d => d.x));
    return {
        unionId: unionId as UnionId, stemX, stemTopY: top, stemBottomY: stemLane, branchY: laneY,
        branchLeftX: left, branchRightX: right, connectorFromX: stemX,
        connectorToX: stemX < left ? left : stemX > right ? right : stemX, connectorY: stemLane,
        drops: drops.map(d => ({ personId: d.id as PersonId, x: d.x, topY: laneY, bottomY: top + 120 })),
    };
}

interface Lines { connections: Connection[]; spouseLines: SpouseLine[]; model: LayoutModel; focus: PersonId }

/** Families of one to five children on `rows` rows, their stems and children scattered: many lines in each other's way. */
function tangled(seed: number, families: number, rows: number, width: number): Lines {
    const rnd = random(seed);
    const connections: Connection[] = [], spouseLines: SpouseLine[] = [];
    const unions = new Map<UnionId, UnionNode>(), childToParentUnion = new Map<PersonId, UnionId>(), persons = new Map<PersonId, unknown>();
    const born: PersonId[][] = Array.from({ length: rows + 1 }, () => []);
    for (let i = 0; i < families; i++) {
        const row = Math.floor(i * rows / families), id = `u${i}`, at = rnd() * width;
        const kids = Array.from({ length: 1 + Math.floor(rnd() * 5) }, (_, k) => ({
            // On a grid of 10 px: runs that only touch, equal ends
            id: `${id}_k${k}`, x: Math.round((at + (rnd() - 0.5) * 900) / 10) * 10,
        }));
        const top = row * 200, lane = top + 40 + Math.floor(rnd() * 5) * 8;
        const c = connection(id, Math.round(at / 10) * 10, top, lane, rnd() < 0.8 ? lane : lane + 8, kids);
        connections.push(c);
        const parent = born[row].length ? born[row][Math.floor(rnd() * born[row].length)] : `${id}_p` as PersonId;
        unions.set(c.unionId, { id: c.unionId, partnerA: parent, partnerB: null, childIds: kids.map(k => k.id) } as unknown as UnionNode);
        persons.set(parent, {});
        for (const k of kids) { born[row + 1].push(k.id as PersonId); childToParentUnion.set(k.id as PersonId, c.unionId); persons.set(k.id as PersonId, {}); }
        if (rnd() < 0.3) {
            // Partner lines apart from each other: two of them in each other's way cannot be left out
            const x = i * 40;
            spouseLines.push({ unionId: c.unionId, person1Id: parent, person2Id: `${id}_q` as PersonId, partnershipId: null,
                y: row * 200 + 60, xMin: x, xMax: x + 30 });
        }
    }
    return { connections, spouseLines, model: { persons, unions, childToParentUnion } as unknown as LayoutModel, focus: 'u0_k0' as PersonId };
}

const cloned = (lines: Lines): Connection[] => structuredClone(lines.connections);

/** Both ways over the same lines: what is left out and what stays. */
function expectSame(lines: Lines): number {
    const mine = cloned(lines), plain = cloned(lines);
    const children = new Map(lines.connections.map(c => [String(c.unionId), c.drops.map(d => String(d.personId))]));
    const omitted = omitUnroutableDrops(mine, lines.spouseLines, lines.model, new Map(), lines.focus, () => {});
    const picks = omitByFullRecount(plain, lines.spouseLines, lines.model, lines.focus);
    // A whole line stands as each of the children it still had
    const gone = new Set<string>(), expected: string[] = [];
    for (const pick of picks) {
        const [union, child] = pick.split(' -> ');
        for (const id of child === '*' ? children.get(union)! : [child]) {
            if (gone.has(id)) continue;
            gone.add(id);
            expected.push(`${union} -> ${id}`);
        }
    }
    expect(omitted.map(e => `${e.unionId} -> ${e.childId}`)).toEqual(expected);
    expect(mine).toEqual(plain);
    return omitted.length;
}

describe('the lines left out are those of a full recount after each', () => {
    it.each([1, 2, 3, 4, 5, 6, 7, 8])('tangled lines, set %i', (seed) => {
        expect(expectSame(tangled(seed, 60, 4, 6000))).toBeGreaterThan(10);
    });

    it('lines longer than the cells of the grid (a wide tree)', () => {
        const lines = tangled(11, 60, 3, 5000);
        for (const c of lines.connections) {
            for (const k of ['stemX', 'branchLeftX', 'branchRightX', 'connectorFromX', 'connectorToX'] as const) c[k] *= 40;
            for (const d of c.drops) d.x *= 40;
        }
        for (const s of lines.spouseLines) { s.xMin *= 40; s.xMax *= 40; }
        expect(expectSame(lines)).toBeGreaterThan(10);
    });

    it.each(['etalon-stress-all', 'etalon-inlaw-column', 'edge-remarriage-web', 'edge-marriage-cascade', 'implex-inlaws', 'etalon-half-sisters'])(
        'the lines of %s, its families pushed over each other', (name) => {
            const data = loadFixture(name);
            const ids = Object.keys(data.persons) as PersonId[];
            let left = 0;
            for (const focus of ids.filter((_, i) => i % Math.ceil(ids.length / 8) === 0)) {
                const r = runLayoutPipeline({
                    data, focusPersonId: focus, config: DEFAULT_LAYOUT_CONFIG, ancestorDepth: 8, descendantDepth: 8,
                    includeSpouseAncestors: true, includeParentSiblings: true, includeParentSiblingDescendants: true,
                    displayPolicy: { mode: 'expanded', autoExpand: true },
                });
                const rnd = random(5);
                const connections = structuredClone(r.connections);
                for (const c of connections) {
                    const by = Math.round((rnd() - 0.5) * 200) * 10;
                    for (const k of ['stemX', 'branchLeftX', 'branchRightX', 'connectorFromX', 'connectorToX'] as const) c[k] += by;
                    for (const d of c.drops) d.x += by;
                }
                const unions = new Map(connections.map(c => [c.unionId, { id: c.unionId, partnerA: c.stemPersonId ?? null, partnerB: null,
                    childIds: c.drops.map(d => d.personId) } as unknown as UnionNode]));
                const model = { persons: data.persons ? new Map(Object.entries(data.persons)) : new Map(), unions,
                    childToParentUnion: new Map(connections.flatMap(c => c.drops.map(d => [d.personId, c.unionId] as const))) } as unknown as LayoutModel;
                left += expectSame({ connections, spouseLines: r.spouseLines, model, focus });
            }
            expect(left).toBeGreaterThan(0);
        });
});

describe('a wide tree with hundreds of lines in the way', () => {
    it('is untangled within its budget', () => {
        const lines = tangled(21, 1500, 6, 200_000);
        const BUDGET_MS = 400;
        let omitted = 0;
        const m = measureAgainstBudget(() => {
            omitted = omitUnroutableDrops(cloned(lines), lines.spouseLines, lines.model, new Map(), lines.focus, () => {}).length;
        }, { budgetMs: BUDGET_MS, calibrationRounds: 8, referenceMs: 44, minPairs: 3, maxPairs: 8, maxWallMs: 20_000 });
        console.log(budgetReport('omitUnroutableDrops', m, BUDGET_MS));
        expect(omitted).toBeGreaterThan(300);
        if (m.judged) expect(m.ms).toBeLessThan(BUDGET_MS);
    }, 60_000);
});
