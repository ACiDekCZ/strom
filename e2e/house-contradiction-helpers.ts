import { expect, type Page, type Route } from '@playwright/test';
import { fakeBridge, openResearch, poll, researchGed, BRIDGE, HEAD } from './research-bridge.js';

/**
 * A house whose research holds contradictions (spec 208 K2) behind a fake bridge that answers `POST /houses/reread` as
 * the research does: the preview, a reading queued, settled and that taken back. Invented data (Bělokamen čp. 16).
 */

type Rec = Record<string, unknown>;

export const CONTRA_KEY = 'belokamen|16';
export const CONTRA_FEATURES = ['house', 'house.material', 'house.request', 'house.reread'];
export const CONTRA_SOURCE = 'Pozemková kniha Bělokamen, díl třetí, usedlosti 1–60';
const GED = researchGed(HEAD, ['0 @S0002@ SOUR', `1 TITL ${CONTRA_SOURCE}`, '1 REFN S0002']);

/** A contradiction of p1 (S0002 gone through with nothing found) by another source, S0001. */
export const contradiction = (id: string, text: string, init: Rec = {}): Rec => ({ id, text, against: 'p1', source: 'S0001',
    reread: { offer: true, years: { from: 1790, to: 1810 } }, ...init });

export const READS = [
    { at: '2026-12-20', from: 1790, to: 1800, found: false, text: 'V zápisech těch let se dům nejmenuje.', source: 'S0002', page: 'fol. 1–14' },
    { at: '2026-12-22', from: 1801, to: 1801, found: true, text: 'Zápis o předání domu je na začátku svazku.', task: 'T0099', source: 'S0002', page: 'fol. 15' },
];

export function contradictionHouse(unknown: Rec[]): Rec {
    return {
        id: 'A0001', key: CONTRA_KEY, place: { key: 'belokamen', id: 'L0001', name: 'Bělokamen' }, house: '16', persons: 2,
        years: { from: 1801, to: 1902 }, state: 'done', at: '2026-11-01T09:00:00Z', researched: '2026-11-01',
        summary: { events: 0, holders: 1, residents: 0, unknown: unknown.length, materials: 0, passed: 2 },
        numbers: [], timeline: [],
        holders: [{ id: 'h1', name: 'Kvido Bonifác Melichárek Zbořil', from: '1801', to: '1845', sources: [{ source: 'S0002', page: 'fol. 15' }] }],
        residents: [], unknown,
        passed: [
            { id: 'p1', what: 'Pozemková kniha – read for years 1790–1810; nothing in evidence in what was read', found: false, at: '2026-11-01',
                source: 'S0002', range: { extent: 'targeted', years: '1790–1810' } },
            { id: 'p2', what: 'Indikační skica', found: false, at: '2026-11-01' },
        ],
        maps: [], manual: [], archiveOnly: [], sensitive: [], same: [], materials: [],
    };
}

export interface ContraFake {
    house: Rec;
    posts: Rec[];
    /** An answer instead of the research's own, for the next POST. */
    refuse: { status: number; body: Rec } | null;
}

export async function contradictionPage(page: Page, unknown: Rec[], features = CONTRA_FEATURES): Promise<ContraFake> {
    await fakeBridge(page, { features, links: ['send', 'open', 'live', 'app', 'setup'], treeGed: GED,
        statusExtra: { houses: { on: true, rev: 'r1', counts: { done: 1, running: 0, queued: 0, waiting: 0, held: 0 } } } });
    const fake: ContraFake = { house: contradictionHouse(unknown), posts: [], refuse: null };
    const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    await page.route(u => `${u.origin}${u.pathname}` === `${BRIDGE}/houses`, route => {
        const { numbers: _n, timeline: _t, holders: _h, residents: _r, unknown: _u, passed: _p, maps: _m, manual: _ma, archiveOnly: _a,
            sensitive: _s, same: _sa, materials: _mt, ...row } = fake.house;
        return json(route, 200, { rev: 'r1', houses: [row] });
    });
    await page.route(u => `${u.origin}${u.pathname}`.startsWith(`${BRIDGE}/houses/`), route => {
        const req = route.request();
        if (req.method() !== 'POST') return json(route, 200, fake.house);
        const body = JSON.parse(req.postData() ?? 'null') as Rec;
        fake.posts.push(body);
        if (fake.refuse) { const r = fake.refuse; fake.refuse = null; return json(route, r.status, r.body); }
        const u = (fake.house.unknown as Rec[]).find(x => x.id === body.unknown);
        if (!u) return json(route, 400, { error: 'house.body', code: 'house.body', reasonCode: 'house.reread.none' });
        const re = u.reread as Rec | undefined;
        if (body.preview) return json(route, 200, { preview: true, alive: !!re?.state, estimate: { minutes: 15, usd: 0.6, measured: true } });
        const wrote = { house: fake.house, head: 'a1b2c3d4e5f6', parent: '9b8c7d6e5f40' };
        if (typeof body.settled === 'boolean') {
            const reads = re?.reads ? { reads: re.reads } : {};
            if (body.settled) { u.settled = { at: '2026-12-28', by: 'user' }; u.reread = reads; }
            else { delete u.settled; u.reread = { offer: true, years: { from: 1790, to: 1810 }, ...reads }; }
            return json(route, 200, { ...wrote, settled: body.settled });
        }
        u.reread = { years: { from: body.from, to: body.to }, task: 'T0100', state: 'queued', ...(re?.reads ? { reads: re.reads } : {}) };
        return json(route, 200, { ...wrote, task: 'T0100', made: true });
    });
    await openResearch(page, { ged: GED });
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        for (const p of Object.values(dm.getData().persons) as { id: string; firstName: string }[]) {
            if (p.firstName === 'Josef' || p.firstName === 'Jan') dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1820' } as never);
        }
    });
    await poll(page);
    return fake;
}

export async function openContradictionPage(page: Page): Promise<void> {
    await page.evaluate(k => window.Strom.UI.openHousePage(k), CONTRA_KEY);
    await expect(page.locator('#house-page-modal .hp-contra, #house-page-modal #hp-sec-unknown').first()).toBeVisible();
}
