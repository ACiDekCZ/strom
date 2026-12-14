/**
 * A partner chain M–Z–B where the middle partner Z also has a child of her
 * own (a "?" family, the father unknown; invented family, 1214).
 *
 * The hidden "?" slot stood at the chain's far end, after B: Z's child stood
 * right of the children of Z+B, Z's line ran from her card across the whole
 * row 8 px above the bus of M+Z, the line of Z+B crossed it and was left
 * out, and the bus of M+W on the same height read as one line with it.
 * Now the slot stands beside Z (before B), the lines of two families one
 * above the other keep minEdgeClearance apart, and no line is left out.
 */

import { describe, it, expect } from 'vitest';
import { runLayoutPipeline } from '../pipeline/index.js';
import { auditGeometry } from './helpers/geometryAudit.js';
import { Person, PersonId, PartnershipId, StromData } from '../../types.js';
import { DEFAULT_LAYOUT_CONFIG, layoutConfigFor } from '../../layout-config.js';
import { normalizeSingleParents } from '../../single-parent.js';

function tree(): StromData {
    const d = { persons: {}, partnerships: {} } as unknown as StromData;
    const person = (id: string, gender: 'male' | 'female', birth?: string): PersonId => {
        d.persons[id as PersonId] = { id: id as PersonId, firstName: id, lastName: '', gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...(birth ? { birthDate: birth } : {}) } as Person;
        return id as PersonId;
    };
    const family = (id: string, a: PersonId, b: PersonId, children: PersonId[]): void => {
        d.partnerships[id as PartnershipId] = { id: id as PartnershipId, person1Id: a, person2Id: b, childIds: [...children], status: 'married' };
        d.persons[a].partnerships.push(id as PartnershipId);
        d.persons[b].partnerships.push(id as PartnershipId);
        for (const c of children) {
            d.persons[c].parentIds.push(a, b);
            d.persons[a].childIds.push(c);
            d.persons[b].childIds.push(c);
        }
    };
    const mp1 = person('mp1', 'male'), mp2 = person('mp2', 'female');
    const s1 = person('s1', 'male', '1858'), s2 = person('s2', 'female', '1861');
    const m = person('m', 'male', '1860'), w = person('w', 'female', '1862');
    const z = person('z', 'female', '1870'), b = person('b', 'male', '1868');
    const bp1 = person('bp1', 'male'), bp2 = person('bp2', 'female');
    const c1 = person('c1', 'male', '1887'), c2 = person('c2', 'female', '1892'), c3 = person('c3', 'male', '1907');
    const il = person('il', 'female', '1890'), zb = person('zb', 'male', '1901');
    const k5 = person('k5', 'male', '1905'), f8 = person('f8', 'male', '1908');
    const k10 = person('k10', 'female', '1910'), k11 = person('k11', 'male', '1911');
    family('u_mp', mp1, mp2, [s1, m, s2]);
    family('u_bp', bp1, bp2, [b]);
    family('u_mw', m, w, [c1, c2, c3]);
    family('u_zb', b, z, [zb]);
    family('u_mz', m, z, [k5, f8, k10, k11]);
    d.persons[il].parentIds.push(z);
    d.persons[z].childIds.push(il);
    normalizeSingleParents(d);
    return d;
}

function run(focus: string, dense: boolean, mode: 'standard' | 'expanded') {
    const config = dense ? layoutConfigFor('dense') : DEFAULT_LAYOUT_CONFIG;
    const result = runLayoutPipeline({
        data: tree(), focusPersonId: focus as PersonId, config,
        ancestorDepth: 5, descendantDepth: 5,
        includeSpouseAncestors: true, includeParentSiblings: true, includeParentSiblingDescendants: true,
        displayPolicy: { mode, autoExpand: true },
    });
    return { result, config };
}

describe('a child of the middle partner of a chain alone (the father unknown)', () => {
    for (const dense of [false, true]) {
        for (const mode of ['standard', 'expanded'] as const) {
            for (const focus of ['f8', 'z', 'm', 'il', 'zb']) {
                it(`${dense ? 'dense' : 'normal'} ${mode}, focus ${focus}`, () => {
                    const { result, config } = run(focus, dense, mode);
                    const x = (id: string) => result.positions.get(id as PersonId)!.x;
                    // The child stands between the children of M+Z and of Z+B
                    // (the chain is mirrored for some focuses; with the
                    // child itself as the focus, Z's partners stand on one side
                    // of her, the marriages in their order, and the child on
                    // her other side)
                    const mz = ['k5', 'f8', 'k10', 'k11'].map(x);
                    if (focus === 'il') {
                        expect(x('il')).toBeGreaterThan(Math.max(...mz, x('zb')));
                    } else if (x('zb') > Math.max(...mz)) {
                        expect(x('il')).toBeGreaterThan(Math.max(...mz));
                        expect(x('il')).toBeLessThan(x('zb'));
                    } else {
                        expect(x('il')).toBeLessThan(Math.min(...mz));
                        expect(x('il')).toBeGreaterThan(x('zb'));
                    }
                    // (a) Z's own line passes over no other family's child
                    // line closer than minEdgeClearance above where it starts
                    const own = result.connections.find(c => c.drops.some(d => d.personId === 'il'))!;
                    expect(own.stemPersonId).toBe('z');
                    const runY = own.connectorY;
                    const left = Math.min(own.connectorFromX, own.connectorToX, own.branchLeftX);
                    const right = Math.max(own.connectorFromX, own.connectorToX, own.branchRightX);
                    for (const conn of result.connections) {
                        if (conn === own) continue;
                        for (const drop of conn.drops) {
                            if (drop.x <= left || drop.x >= right) continue;
                            expect(drop.topY - runY, `${conn.unionId} → ${drop.personId}`).toBeGreaterThanOrEqual(config.minEdgeClearance);
                        }
                    }
                    // (b) no crossing, merge or touch; runs of two families
                    // one above the other keep minEdgeClearance apart
                    expect(auditGeometry(result, config).map(v => `${v.type}: ${v.detail}`)).toEqual([]);
                    // (c) the line of Z+B is drawn
                    expect(result.omittedEdges ?? []).toEqual([]);
                });
            }
        }
    }

    it('the bus of M+W does not stand on the height of Z\'s line with the bus of M+Z between them', () => {
        const { result } = run('f8', false, 'standard');
        const bus = (u: string) => result.connections.find(c => c.unionId === u)!.branchY;
        const own = result.connections.find(c => c.drops.some(d => d.personId === 'il'))!;
        expect(bus('union_m_w')).not.toBe(own.branchY);
    });
});
