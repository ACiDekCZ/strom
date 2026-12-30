/**
 * Material of a house (spec 030 §7): the body of `POST /houses/material` from the dialog's fields (the witness's
 * name only with consent, else "family memory" without a name; the name after the farm only when changed), the
 * sentences of a refused write and the rows of the house's materials.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import type { HouseMaterial } from '../house-bridge.js';

// The shared queue of previews and the device state, as the test sets them (spec 145 T15: a photo's preview).
const fake = vi.hoisted(() => ({
    device: false,
    ready: new Map<string, string>(),
    failed: new Set<string>(),
    deliver: null as string | null,
    wants: [] as { sha: string; px: number; mime?: string; name?: string }[],
    env: null as unknown,
}));
vi.mock('../material-thumbs.js', () => ({
    materialThumbs: () => ({
        setEnv: (e: unknown) => { fake.env = e; },
        urlOf: (sha: string) => fake.ready.get(sha) ?? null,
        hasFailed: (sha: string) => fake.failed.has(sha),
        want: (t: { sha: string; px: number; mime?: string; name?: string }, deliver: (u: string | null) => void, wanted: () => boolean) => {
            fake.wants.push(t);
            if (wanted()) deliver(fake.deliver);
        },
    }),
}));
vi.mock('../research-link.js', async importOriginal => ({
    ...await importOriginal<typeof import('../research-link.js')>(),
    researchDeviceState: () => (fake.device ? { kind: 'device' } : null),
}));

const { houseMaterialError, houseMaterialRequest, houseMaterialRowHtml, houseMaterialMethods, HOUSE_MAT_THUMB_PX } = await import('../ui/house-material-ui.js');
import { sendHouseMaterial } from '../house-bridge.js';
import { setLanguage, strings } from '../strings.js';

afterEach(() => {
    setLanguage('cs'); vi.unstubAllGlobals();
    fake.device = false; fake.ready.clear(); fake.failed.clear(); fake.deliver = null; fake.wants = []; fake.env = null;
});

const KEY = 'belokamen|16';
const fields = (f: Partial<Parameters<typeof houseMaterialRequest>[1]> = {}) =>
    ({ memory: '', witness: '', consent: false, name: '', nameWas: '', ...f });
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('houseMaterialRequest', () => {
    it('a memory without consent: no witness, witnessConsent false', () => {
        expect(houseMaterialRequest(KEY, fields({ memory: ' Podle starého hospodáře ', witness: 'Libuše Kvitelková' })))
            .toEqual({ house: KEY, memory: { text: 'Podle starého hospodáře', witnessConsent: false } });
    });

    it('a memory with consent carries the witness', () => {
        expect(houseMaterialRequest(KEY, fields({ memory: 'U Prouzalů', witness: 'Libuše Kvitelková', consent: true })))
            .toEqual({ house: KEY, memory: { text: 'U Prouzalů', witness: 'Libuše Kvitelková', witnessConsent: true } });
        // Consent without a name says nothing more.
        expect(houseMaterialRequest(KEY, fields({ memory: 'U Prouzalů', consent: true })))
            .toEqual({ house: KEY, memory: { text: 'U Prouzalů', witnessConsent: false } });
    });

    it('the name after the farm only when changed; nothing to send: null', () => {
        expect(houseMaterialRequest(KEY, fields({ name: 'U Prouzalů', nameWas: 'U Prouzalů' }))).toBeNull();
        expect(houseMaterialRequest(KEY, fields({ name: 'U Kvitelků', nameWas: 'U Prouzalů' }))).toEqual({ house: KEY, name: 'U Kvitelků' });
        expect(houseMaterialRequest(KEY, fields({ witness: 'Libuše', consent: true }))).toBeNull();
    });

    it('goes to POST /houses/material as it is', async () => {
        const calls: { url: string; body: unknown }[] = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
            calls.push({ url, body: JSON.parse(String(init.body)) });
            return new Response(JSON.stringify({ house: null, materials: [{ id: 'I0007' }], head: 'a'.repeat(12), parent: 'b'.repeat(12) }), { status: 200 });
        }));
        const body = houseMaterialRequest(KEY, fields({ memory: 'U Prouzalů', witness: 'Libuše Kvitelková' }))!;
        const r = await sendHouseMaterial('http://127.0.0.1:5998/tok', body, ['house', 'house.material']);
        expect(r.ok).toBe(true);
        expect(calls[0].url).toMatch(/^http:\/\/127\.0\.0\.1:5998\/tok\/houses\/material/);
        expect(calls[0].body).toEqual({ house: KEY, memory: { text: 'U Prouzalů', witnessConsent: false } });
    });
});

describe('houseMaterialError', () => {
    const refusal = (code: string, reason = '') => ({ ok: false as const, code: code as never, status: 400, reason, bridgeCode: '' });

    it('the town without a place in the research, an archive, the usual ones', () => {
        setLanguage('en');
        expect(houseMaterialError(refusal('town'), () => '')).toBe('The research has no record of this town yet; material can be attached once the town is among its places.');
        expect(houseMaterialError(refusal('archive'), () => '')).toBe('An archive does not take material.');
        expect(houseMaterialError(refusal('locked'), () => '')).toBe('Not recorded: another session holds the tree in the research.');
        expect(houseMaterialError(refusal('busy'), () => '')).toBe('The research is busy right now; not recorded. It works again in a moment.');
        expect(houseMaterialError(refusal('held'), () => 'held')).toBe('held');
        expect(houseMaterialError(refusal('unknown', 'why'), () => '')).toBe('why');
    });

    it('a house or town outside the research never in the bridge\'s English sentence (spec 145 T31 §3.4)', () => {
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            setLanguage(lang);
            expect(houseMaterialError(refusal('unknown-house', 'House not found.'), () => '')).toBe(strings.houses.req.unknownToast);
            expect(houseMaterialError(refusal('town-same', 'Ambiguous town.'), () => '', 'Bělokamen')).toBe(strings.houses.req.townSame('Bělokamen'));
            expect(houseMaterialError(refusal('town-same', 'Ambiguous town.'), () => '')).not.toBe('Ambiguous town.');
        }
    });

    it('impersonal in every language', () => {
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            setLanguage(lang);
            for (const c of ['town', 'archive']) expect(houseMaterialError(refusal(c), () => '')).not.toMatch(/\b(you|your|vy|váš|vaše|Sie|Ihr|du|ty)\b/i);
        }
    });
});

describe('houseMaterialRowHtml', () => {
    it('a memory: family memory with the witness or without a name; a photo; own research', () => {
        setLanguage('cs');
        expect(text(houseMaterialRowHtml({ id: 'I1', kind: 'memory', title: 'Podle hospodáře', at: '2026-11-26' }, 'cs')))
            .toBe('✎ Vzpomínka: Podle hospodáře · 26. 11. 2026 rodinná paměť · pamětník neuveden text');
        expect(text(houseMaterialRowHtml({ id: 'I2', kind: 'memory', witness: 'Libuše Kvitelková' }, 'cs')))
            .toBe('✎ Vzpomínka rodinná paměť · vyprávění: Libuše Kvitelková text');
        expect(text(houseMaterialRowHtml({ id: 'I3', kind: 'file', title: 'Dům kolem 1930', file: 'dum-1930.jpg', at: '2026-11-20' }, 'cs')))
            .toBe('▣ Dům kolem 1930 · 20. 11. 2026 dum-1930.jpg foto');
        expect(text(houseMaterialRowHtml({ id: 'I4', kind: 'own-research', file: 'reserse-cp16.md' }, 'cs')))
            .toBe('▤ Vlastní rešerše reserse-cp16.md soubor');
    });
});

describe('a photo among the house materials: its preview instead of ▣ (spec 145 T15, 1214)', () => {
    const SHA = 'a'.repeat(64);
    const photo: HouseMaterial = { id: 'I7', kind: 'file', title: 'Pohled na dům z mapy', file: 'inputs/I7-ortho-dum.jpg', at: '2026-12-10', sha: SHA, mime: 'image/jpeg' };

    it('a preview ready: the picture in the square, lazily, no ▣', () => {
        const html = houseMaterialRowHtml(photo, 'cs', { url: 'blob:nahled-1', wanted: true });
        expect(html).toContain('<span class="ic ic--img" aria-hidden="true"><img src="blob:nahled-1" alt="" loading="lazy" decoding="async"></span>');
        expect(html).not.toContain('▣');
    });

    it('a preview still to come: ▣ with the file for the queue; none to be had (no file, no research, failed): ▣ alone', () => {
        const waits = houseMaterialRowHtml(photo, 'cs', { url: null, wanted: true });
        expect(waits).toContain(`<span class="ic" aria-hidden="true" data-sha="${SHA}" data-mime="image/jpeg" data-name="inputs/I7-ortho-dum.jpg">▣</span>`);
        expect(waits).not.toContain('<img');
        for (const html of [
            houseMaterialRowHtml(photo, 'cs'),
            houseMaterialRowHtml(photo, 'cs', { url: null, wanted: false }),
            houseMaterialRowHtml({ ...photo, sha: undefined }, 'cs', { url: 'blob:x', wanted: true }),
        ]) {
            expect(html).toContain('<span class="ic" aria-hidden="true">▣</span>');
            expect(html).not.toContain('<img');
        }
        // A file that is not a photo keeps its icon, its hash or not.
        expect(houseMaterialRowHtml({ id: 'I8', kind: 'file', file: 'zapis.pdf', sha: SHA, mime: 'application/pdf' }, 'cs', { url: 'blob:x', wanted: true }))
            .toContain('<span class="ic" aria-hidden="true">▤</span>');
    });

    /** The detail's materials drawn by the window's method, with the research on a computer (or not). */
    const detail = (mc: unknown) => houseMaterialMethods.renderHouseMaterialsHtml.call({
        houseResearchBridge: () => ({ base: 'http://127.0.0.1:7777', features: [] }),
        houseMaterialsOf: () => [photo, { id: 'I9', kind: 'memory', title: 'Od souseda' }],
        materialsContext: () => mc,
        houseMaterialThumbsOn: houseMaterialMethods.houseMaterialThumbsOn,
        houseMaterialThumbsWant: () => {},
        houseMaterialFrame: () => null,
    } as never, { id: 'h1' } as never);
    const MC = { treeId: 't1', base: 'http://127.0.0.1:7777', caps: { thumb: true, bridgeUp: true } };

    it('the window: a preview the queue has is drawn at once, with the research and its tree told to the queue', () => {
        fake.ready.set(SHA, 'blob:nahled-2');
        const html = detail(MC);
        expect(html).toContain('<img src="blob:nahled-2"');
        expect(html).toContain('✎');
        expect(fake.env).toEqual({ treeId: 't1', base: 'http://127.0.0.1:7777', thumb: true, thumbKinds: false, bridgeUp: true });
    });

    it('the window: the research not running, no research, a preview that failed: ▣ and nothing asked', () => {
        fake.ready.set(SHA, 'blob:nahled-3');
        for (const mc of [{ ...MC, caps: { thumb: true, bridgeUp: false } }, null]) {
            const html = detail(mc);
            expect(html).toContain('<span class="ic" aria-hidden="true">▣</span>');
            expect(html).not.toContain('<img');
        }
        fake.ready.clear();
        fake.failed.add(SHA);
        expect(detail(MC)).toContain('<span class="ic" aria-hidden="true">▣</span>');
    });

    it('the window on a device of the home network: the photo\'s preview as on the computer, through the gateway (spec 157 K3.4)', () => {
        fake.device = true;
        fake.ready.set(SHA, 'blob:nahled-4');
        expect(detail(MC)).toContain('blob:nahled-4');
    });

    it('the ▣ waiting: the queue asked once for its file (128 px); the picture put in its place, ▣ kept when none comes', () => {
        const el = (connected = true) => {
            const classes = new Set<string>();
            return {
                dataset: { sha: SHA, mime: 'image/jpeg', name: 'inputs/I7-ortho-dum.jpg' } as Record<string, string | undefined>,
                innerHTML: '▣', isConnected: connected, classList: { add: (c: string) => classes.add(c) }, classes,
            };
        };
        const a = el();
        const gone = el(false);
        vi.stubGlobal('document', { querySelectorAll: (q: string) => (q === '#houses-modal .house-mat .ic[data-sha]' ? [a, gone] : []) });
        fake.deliver = 'blob:nahled-4';
        houseMaterialMethods.houseMaterialThumbsWant.call({} as never);
        expect(fake.wants).toEqual([
            { sha: SHA, px: HOUSE_MAT_THUMB_PX, mime: 'image/jpeg', name: 'inputs/I7-ortho-dum.jpg' },
            { sha: SHA, px: HOUSE_MAT_THUMB_PX, mime: 'image/jpeg', name: 'inputs/I7-ortho-dum.jpg' },
        ]);
        expect(a.innerHTML).toBe('<img src="blob:nahled-4" alt="" loading="lazy" decoding="async">');
        expect(a.classes.has('ic--img')).toBe(true);
        expect(a.dataset.sha).toBeUndefined();
        expect(gone.innerHTML).toBe('▣');
        // None come (no file, the research could not): the ▣ stays.
        const b = el();
        vi.stubGlobal('document', { querySelectorAll: () => [b] });
        fake.deliver = null;
        houseMaterialMethods.houseMaterialThumbsWant.call({} as never);
        expect(b.innerHTML).toBe('▣');
    });
});
