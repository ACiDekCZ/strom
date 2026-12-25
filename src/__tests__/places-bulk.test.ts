/**
 * "Look up all" / "Check all" send the very places their preview counts (src/ui/places-identify-ui.ts): "This view"
 * and the whole tree, one text for a place written more ways, one of the places of one record, more than one request
 * takes. Invented places.
 */

import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import type { PlaceIdentity } from '../place-identity.js';
import type { PlacesIdentifyBody } from '../places-bridge.js';
import { placeKey } from '../places.js';

type Ui = Record<string, (...a: unknown[]) => unknown>;
let methods: Record<string, unknown>;
let view: typeof import('../ui/places-identify-ui.js').placesView;
let posted: PlacesIdentifyBody[];

const ident = (state: string, extra: Partial<PlaceIdentity> = {}): PlaceIdentity =>
    ({ state, located: ['placed', 'verified', 'check', 'town'].includes(state), ...extra }) as PlaceIdentity;

/** The tree: 4 places off the map, 3 on it, one queued. The dialog holds only the places of its scope. */
const TREE: [string[], PlaceIdentity][] = [
    [['Horní Lhota', 'Horní Lhota,'], ident('none')], [['Lhoták'], ident('missed')], [['Łotów'], ident('undet')], [['Zálesí'], ident('none')],
    [['Jinov', 'jinov', 'Jinov.'], ident('check', { checks: [{ kind: 'far' }] } as never)], [['Lhota'], ident('placed')], [['Lhotov'], ident('verified')],
    [['Lhotínek'], ident('queued')],
];

function scope(names: string[] | null): void {
    const rows = TREE.filter(([forms]) => !names || names.includes(forms[0]));
    view.ids = new Map(rows.map(([forms, id]) => [placeKey(forms[0]), id]));
    view.usages = new Map(rows.map(([forms]) => [placeKey(forms[0]),
        { key: placeKey(forms[0]), variants: new Map(forms.map((f, i) => [f, 9 - i])) }])) as never;
}

beforeAll(async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
    vi.stubGlobal('document', { getElementById: () => null, querySelector: () => null });
    const mod = await import('../ui/places-identify-ui.js');
    methods = mod.placesIdentifyMethods as unknown as Record<string, unknown>;
    view = mod.placesView;
}, 60_000);

beforeEach(() => {
    posted = [];
    view.same = new Set();
    view.live = null;
    view.queuedLocal = new Set();
});

const ui = (over: Record<string, unknown> = {}): Ui => ({
    ...methods,
    placesResearchContext: () => ({ canResearch: true, base: 'http://127.0.0.1:1/t', features: [], viaMain: false, researchId: 'r1' }),
    placesIdentifyWrite: async (_ctx: unknown, body: PlacesIdentifyBody) => {
        posted.push(body);
        return { ok: true, queued: body.forms!.length, skipped: [] };
    },
    refreshPlacesTop: vi.fn(), redrawPlacesKeepingSearch: vi.fn(), placesLiveChanged: vi.fn(), refreshPlacesLive: vi.fn(), showToast: vi.fn(),
    ...over,
}) as unknown as Ui;

const total = (u: Ui, kind: 'look' | 'check'): number => {
    const takes = kind === 'look' ? ['none', 'missed', 'undet'] : ['placed', 'verified', 'check', 'town'];
    return (u.placesBulkPlaces(kind) as [string, PlaceIdentity][]).filter(([, id]) => takes.includes(id.state)).length;
};

describe('the places of the preview are the places sent', () => {
    for (const [name, names, look, check] of [
        ['This view', ['Horní Lhota', 'Jinov', 'Lhota', 'Lhotínek'], ['Horní Lhota'], ['Jinov', 'Lhota']],
        ['Whole tree', null, ['Horní Lhota', 'Lhoták', 'Łotów', 'Zálesí'], ['Jinov', 'Lhota', 'Lhotov']],
    ] as [string, string[] | null, string[], string[]][]) {
        it(`${name}: Look up all`, async () => {
            scope(names);
            view.bulk = 'look';
            const u = ui();
            const n = total(u, 'look');
            await u.runPlacesBulk();
            expect(posted).toEqual([{ do: 'queue', forms: look }]);
            expect(n).toBe(look.length);
            expect(u.showToast).toHaveBeenCalledWith(expect.stringContaining(String(n)), expect.anything(), expect.anything());
        });

        it(`${name}: Check all, with the app's marks of the places sent`, async () => {
            scope(names);
            view.bulk = 'check';
            const u = ui();
            const n = total(u, 'check');
            await u.runPlacesBulk();
            expect(posted).toEqual([{ do: 'queue', forms: check, check: true, flags: { Jinov: 'far' } }]);
            expect(n).toBe(check.length);
        });
    }

    it('a place written more ways goes once, by the text the research knows it by', async () => {
        scope(['Horní Lhota']);
        view.bulk = 'look';
        view.live = { payload: { forms: { 'Horní Lhota,': { place: 'L0001' } }, places: {} } } as never;
        await ui().runPlacesBulk();
        expect(posted).toEqual([{ do: 'queue', forms: ['Horní Lhota,'] }]);
    });

    it('places of one record of the research count and go once, the one with a finding first', async () => {
        scope(['Jinov', 'Lhota', 'Lhotov']);
        for (const k of ['Lhota', 'Jinov']) view.ids.get(placeKey(k))!.record = 'L0001';
        view.bulk = 'check';
        const u = ui();
        const n = total(u, 'check');
        await u.runPlacesBulk();
        for (const k of ['Lhota', 'Jinov']) delete view.ids.get(placeKey(k))!.record;
        expect(n).toBe(2);
        expect(posted[0].forms).toEqual(['Jinov', 'Lhotov']);
    });

    it('a place shown as another one is not counted and not sent', async () => {
        scope(null);
        view.same = new Set([placeKey('Zálesí')]);
        view.bulk = 'look';
        await ui().runPlacesBulk();
        expect(posted[0].forms).toEqual(['Horní Lhota', 'Lhoták', 'Łotów']);
    });

    it('more places than one request takes: more requests, one count', async () => {
        const forms = Array.from({ length: 5001 }, (_, i) => `Lhota ${i}`);
        const bodies: number[] = [];
        vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
            const n = (JSON.parse(String(init.body)) as { forms: string[] }).forms.length;
            bodies.push(n);
            return new Response(JSON.stringify({ ok: true, queued: n, skipped: [] }), { status: 200 });
        });
        const u = ui({ placesIdentifyWrite: methods.placesIdentifyWrite });
        const ctx = { canResearch: true, base: 'http://127.0.0.1:1/t', features: ['places.identify'], viaMain: false };
        expect(await u.placesIdentifyWrite(ctx, { do: 'queue', forms })).toMatchObject({ ok: true, queued: 5001 });
        expect(bodies).toEqual([5000, 1]);
    });
});
