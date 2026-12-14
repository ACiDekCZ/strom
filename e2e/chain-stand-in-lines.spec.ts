import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree, SeedPerson, card } from './helpers.js';

/**
 * A partner chain M–Z–B where the middle partner Z also has a child of her
 * own (the father unknown, a "?" family; invented family, 1214). The child
 * stands between the children of M+Z and of Z+B, Z's line keeps
 * minEdgeClearance from the bus of M+Z under it, and the line of Z+B is
 * drawn (it was left out, crossed by Z's line across the whole row).
 */

const people: Record<string, SeedPerson> = {
    mp1: { firstName: 'Orvald', lastName: 'Quenselby', gender: 'male', partners: ['mp2'] },
    mp2: { firstName: 'Ysolde', lastName: 'Quenselby', gender: 'female', partners: ['mp1'] },
    s1: { firstName: 'Brannoc', lastName: 'Quenselby', gender: 'male', birthDate: '1858', parents: ['mp1', 'mp2'] },
    m: { firstName: 'Tavish', lastName: 'Quenselby', gender: 'male', birthDate: '1860', parents: ['mp1', 'mp2'], partners: ['w', 'z'] },
    s2: { firstName: 'Merewyn', lastName: 'Quenselby', gender: 'female', birthDate: '1861', parents: ['mp1', 'mp2'] },
    w: { firstName: 'Ilsabet', lastName: 'Varrowmere', gender: 'female', birthDate: '1862', partners: ['m'] },
    z: { firstName: 'Odalric', lastName: 'Thistlemoor', gender: 'female', birthDate: '1870', partners: ['b', 'm'] },
    b: { firstName: 'Corvin', lastName: 'Ashgrove', gender: 'male', birthDate: '1868', deathDate: '1903', partners: ['z'] },
    c1: { firstName: 'Aldous', lastName: 'Quenselby', gender: 'male', birthDate: '1887', parents: ['m', 'w'] },
    c2: { firstName: 'Rowena', lastName: 'Quenselby', gender: 'female', birthDate: '1892', parents: ['m', 'w'] },
    c3: { firstName: 'Fennick', lastName: 'Quenselby', gender: 'male', birthDate: '1907', parents: ['m', 'w'] },
    il: { firstName: 'Liesl', lastName: 'Thistlemoor', gender: 'female', birthDate: '1890', parents: ['z'] },
    zb: { firstName: 'Torben', lastName: 'Ashgrove', gender: 'male', birthDate: '1901', parents: ['z', 'b'] },
    k5: { firstName: 'Evander', lastName: 'Quenselby', gender: 'male', birthDate: '1905', parents: ['m', 'z'] },
    f8: { firstName: 'Caspian', lastName: 'Quenselby', gender: 'male', birthDate: '1908', parents: ['m', 'z'] },
    k10: { firstName: 'Wilhelmina', lastName: 'Quenselby', gender: 'female', birthDate: '1910', parents: ['m', 'z'] },
    k11: { firstName: 'Ambrose', lastName: 'Quenselby', gender: 'male', birthDate: '1911', parents: ['m', 'z'] },
};

async function lines(page: Page) {
    return page.evaluate(() => {
        const r = window.Strom.TreeRenderer as unknown as {
            positions: Map<string, { x: number; y: number }>;
            config: { minEdgeClearance: number };
            omittedEdges?: unknown[] | null;
            connections: {
                unionId: string; branchY: number; branchLeftX: number; branchRightX: number;
                connectorY: number; connectorFromX: number; connectorToX: number;
                drops: { personId: string; x: number; topY: number }[];
            }[];
        };
        return {
            x: Object.fromEntries([...r.positions].map(([id, p]) => [id, p.x])),
            clearance: r.config.minEdgeClearance,
            omitted: r.omittedEdges ?? [],
            conns: r.connections.map(c => ({
                unionId: c.unionId,
                y: c.branchY,
                left: Math.min(c.branchLeftX, c.connectorFromX, c.connectorToX),
                right: Math.max(c.branchRightX, c.connectorFromX, c.connectorToX),
                drops: c.drops.map(d => ({ id: d.personId, x: d.x, topY: d.topY })),
            })),
        };
    });
}

for (const width of [1440, 2000]) {
    test(`a child of the middle partner of a chain alone: its own short line, all lines drawn (${width} px)`, async ({ page }) => {
        await page.setViewportSize({ width, height: 1000 });
        await openApp(page);
        await seedTree(page, people, 'Quenselby', 'f8');
        await expect(card(page, 'Liesl')).toBeVisible();
        await expect(card(page, 'Torben')).toBeVisible();

        const { x, clearance, omitted, conns } = await lines(page);
        // The child stands between the children of M+Z and of Z+B
        expect(x.il).toBeGreaterThan(Math.max(x.k5, x.f8, x.k10, x.k11));
        expect(x.il).toBeLessThan(x.zb);
        // The line of Z+B is drawn
        expect(omitted).toEqual([]);
        expect(conns.some(c => c.drops.some(d => d.id === 'zb'))).toBe(true);

        // (a) Z's own line passes over no other family's child line closer
        // than minEdgeClearance above where it starts
        const own = conns.find(c => c.drops.some(d => d.id === 'il'))!;
        for (const c of conns) {
            if (c === own) continue;
            for (const d of c.drops) {
                if (d.x > own.left && d.x < own.right) expect(d.topY - own.y, `${c.unionId} → ${d.id}`).toBeGreaterThanOrEqual(clearance);
            }
        }
        // (b) runs of two families that overlap in X keep minEdgeClearance apart
        for (let i = 0; i < conns.length; i++) {
            for (let j = i + 1; j < conns.length; j++) {
                const a = conns[i], b = conns[j];
                if (Math.min(a.right, b.right) - Math.max(a.left, b.left) <= 1.5) continue;
                expect(Math.abs(a.y - b.y), `${a.unionId} / ${b.unionId}`).toBeGreaterThanOrEqual(clearance);
            }
        }
    });
}
