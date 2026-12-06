/**
 * A gift's protected living person carries no mark anywhere (spec 167 §4, finding 1 of the check of
 * 1205-app-167-opravy): the package protects them before it builds its parts, so their data name them with
 * nothing a mark is read from; in a tree without the origin that has sources the pages would then mark their
 * facts "No source". The pages, the book and "Start here" take the package's protected living as `shielded`
 * marks options, and the app's envelope lists them (EmbeddedReliability.shielded) for its cards, bubbles and
 * pages. A living person shown in full (an exception, or the others shown in full) keeps the marks.
 * The fictional Jilmovi family without the origin (helpers/jilmovi-167.ts) with a living granddaughter.
 */

import { describe, it, expect } from 'vitest';
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';
import { defaultGiftFan, defaultGiftOthersSensitive, defaultGiftParts, defaultGiftPrivacy, giftSourcesTakenIds, type GiftPrivacy, type GiftSettings } from '../gift-tree.js';
import { buildGiftPackage, type GiftPackageEnv } from '../gift-package.js';
import { markShielded, outputFactMark, personOriginSummary } from '../reliability.js';
import { buildPageSet } from '../family-pages.js';
import { pageSetRenderedPages, renderPage } from '../family-pages-html.js';
import { buildPersonPageDocument, PERSON_PAGE_ALL_GROUPS, preparePersonPageData, type PersonPageOptions } from '../person-page.js';
import { JILMOVI_IDS, JILMOVI_PLAIN_OPTS, JILMOVI_UNION, jilmoviPlainTree } from './helpers/jilmovi-167.js';
import { blobBytes, zipFiles } from './helpers/zip-read.js';

const NOW = new Date(2026, 11, 5, 12, 0, 0);
const JIRINA = 'p_jilm_jirina' as PersonId;
const { matej, josef, vaclav } = JILMOVI_IDS;

/** The plain Jilmovi tree with Václav's living daughter Jiřina, her birth cited. */
function plainWithLiving(): StromData {
    const d = jilmoviPlainTree();
    d.persons[vaclav].childIds = [JIRINA];
    d.persons[JIRINA] = {
        id: JIRINA, firstName: 'Jiřina', lastName: 'Kedlubnová', gender: 'female', birthDate: '1950-04-02', birthPlace: 'Lipnovice',
        birthSourceIds: ['S1'], parentIds: [vaclav], childIds: [], partnerships: [],
    } as unknown as Person;
    return d;
}

function settings(privacy: Partial<GiftPrivacy> = {}): GiftSettings {
    return {
        cut: { recipients: [matej], depth: 2, branches: {} },
        privacy: { ...defaultGiftPrivacy(), ...privacy },
        parts: defaultGiftParts(),
        photos: true,
        fan: defaultGiftFan(),
        cards: 'detailed',
        letter: { lang: 'cs', motif: 'none', salutation: 'Milý Matěji', message: '', signature: 'Božena', date: '2026-12-05' },
        reliability: true,
    };
}

interface Made { files: Map<string, string>; app: StromData; appOpts: Record<string, unknown> }

async function make(privacy: Partial<GiftPrivacy> = {}): Promise<Made> {
    const out: Partial<Made> = {};
    const env: GiftPackageEnv = {
        now: NOW,
        researchTree: false,
        app: async (data, opts) => {
            out.app = data;
            out.appOpts = opts as unknown as Record<string, unknown>;
            return new Blob(['<html></html>']);
        },
    };
    const r = await buildGiftPackage({ data: plainWithLiving(), settings: settings(privacy), treeName: 'Jilmovi', env });
    const dec = new TextDecoder();
    const files = new Map([...zipFiles(await blobBytes(r.blob))].map(([p, b]) => [p.slice(r.folder.length + 1), dec.decode(b)]));
    return { ...(out as Made), files };
}

/** Jiřina's person page of the set: `osoby/j-k-1950.html` protected, `osoby/jirina-kedlubnova-1950.html` in full. */
function jirinaPage(m: Made): string {
    const hers = [...m.files].filter(([p]) => /^Stránky rodiny\/osoby\/(j-k|jirina-kedlubnova)-1950\.html$/.test(p));
    expect(hers).toHaveLength(1);
    return hers[0][1];
}

const josefPageMarks = (m: Made): number =>
    [...(m.files.get('Stránky rodiny/osoby/josef-kedlubna-1878-1941.html') ?? '').matchAll(/data-fact-status="/g)].length;

describe('the gift\'s protected living carry no mark (167 §4, finding 1 of 1205-app-167-opravy)', () => {
    it('protected (initials): her page has no mark, the app\'s envelope lists her; the deceased keep theirs', { timeout: 30_000 }, async () => {
        const m = await make();
        expect(m.app.persons[JIRINA].firstName).toBe('J.');
        expect(m.appOpts.reliability).toEqual({ researchTree: false, shielded: [JIRINA] });
        expect(jirinaPage(m)).not.toContain('data-fact-status');
        expect(josefPageMarks(m)).toBeGreaterThan(0);
        // The book names no mark of hers either.
        expect(m.files.get('Kniha rodu.html')!).not.toMatch(/J\. K\.[^<]{0,40}<span class="fact-status/);
    });

    it('shown in full (an exception): her page keeps its marks, nothing listed', { timeout: 30_000 }, async () => {
        const m = await make({ fullIds: [JIRINA] });
        expect(m.app.persons[JIRINA].firstName).toBe('Jiřina');
        expect(m.appOpts.reliability).toEqual({ researchTree: false });
        expect(jirinaPage(m)).toContain('data-fact-status');
    });

    it('the others in full keeping their sources: nobody shielded, her marks', { timeout: 30_000 }, async () => {
        const m = await make({ others: 'full', othersSensitive: { ...defaultGiftOthersSensitive(), sources: true } });
        expect(m.app.persons[JIRINA].birthSourceIds).toEqual(['S1']);
        expect(m.appOpts.reliability).toEqual({ researchTree: false });
        expect(jirinaPage(m)).toContain('data-fact-status');
    });
});

describe('whom the gift took the sources carries no mark (finding 1 of the check 1205-app-167-darek)', () => {
    it('the others in full by default (no sources kept): shielded and listed, no mark on her page; the deceased keep theirs', { timeout: 30_000 }, async () => {
        const m = await make({ others: 'full' });
        expect(m.app.persons[JIRINA].firstName).toBe('Jiřina');
        expect(m.app.persons[JIRINA].birthSourceIds).toBeUndefined();
        expect(m.appOpts.reliability).toEqual({ researchTree: false, shielded: [JIRINA] });
        expect(jirinaPage(m)).not.toContain('data-fact-status');
        expect(josefPageMarks(m)).toBeGreaterThan(0);
    });

    it('an exception whose set keeps no sources, and the deceased when none of theirs are kept', { timeout: 30_000 }, async () => {
        const noSources = { ...defaultGiftPrivacy().sensitive, sources: false };
        const ex = await make({ fullIds: [JIRINA], sensitive: noSources });
        expect(ex.appOpts.reliability).toEqual({ researchTree: false, shielded: [JIRINA] });
        expect(jirinaPage(ex)).not.toContain('data-fact-status');
        const dead = await make({ dead: { causes: true, notes: true, sources: false } });
        expect(josefPageMarks(dead)).toBe(0);
        expect((dead.appOpts.reliability as { shielded: string[] }).shielded).toEqual(expect.arrayContaining([josef, JIRINA]));
    });

    it('giftSourcesTakenIds: the protected, then by each set\'s sources', () => {
        const cut = settings().cut;
        const ids = (privacy: Partial<GiftPrivacy>): string[] => [...giftSourcesTakenIds(plainWithLiving(), cut, { ...defaultGiftPrivacy(), ...privacy }, 2026)].sort();
        expect(ids({})).toEqual([JIRINA]);
        expect(ids({ others: 'full' })).toEqual([JIRINA]);
        expect(ids({ others: 'full', othersSensitive: { ...defaultGiftOthersSensitive(), sources: true } })).toEqual([]);
        expect(ids({ fullIds: [JIRINA] })).toEqual([]);
    });
});

describe('a couple of two living in full whose sources went with the deceased\'s (finding of 1205-app-170-u3)', () => {
    const KAREL = 'p_jilm_karel' as PersonId;
    const UNION = 'u_jilm_jirina_karel' as PartnershipId;
    /** Jiřina married to Karel (living, both in full), the marriage cited. */
    function withCouple(): StromData {
        const d = plainWithLiving();
        d.persons[JIRINA].partnerships = [UNION];
        d.persons[KAREL] = {
            id: KAREL, firstName: 'Karel', lastName: 'Kedlubna', gender: 'male', birthDate: '1948-06-11', birthSourceIds: ['S1'],
            parentIds: [], childIds: [], partnerships: [UNION],
        } as unknown as Person;
        d.partnerships[UNION] = {
            id: UNION, person1Id: KAREL, person2Id: JIRINA, childIds: [], status: 'married', startDate: '1972-05-20', startPlace: 'Lipnovice', sourceIds: ['S1'],
        } as unknown as Partnership;
        return d;
    }
    async function makeCouple(privacy: Partial<GiftPrivacy>): Promise<Made> {
        const out: Partial<Made> = {};
        const env: GiftPackageEnv = {
            now: NOW, researchTree: false,
            app: async (data, opts) => { out.app = data; out.appOpts = opts as unknown as Record<string, unknown>; return new Blob(['<html></html>']); },
        };
        await buildGiftPackage({ data: withCouple(), settings: settings(privacy), treeName: 'Jilmovi', env });
        return out as Made;
    }
    const full = { fullIds: [JIRINA, KAREL], sensitive: { ...defaultGiftPrivacy().sensitive, sources: true } };

    it('the deceased\'s sources off: the couple is listed (no mark), its partners keep theirs; on: nothing listed', { timeout: 30_000 }, async () => {
        const off = await makeCouple({ ...full, dead: { causes: true, notes: true, sources: false } });
        expect(off.app.partnerships[UNION]).toBeDefined();
        expect(off.app.partnerships[UNION].sourceIds).toBeUndefined();
        expect(off.app.persons[JIRINA].birthSourceIds).toEqual(['S1']);
        const listed = (off.appOpts.reliability as { shielded: string[] }).shielded;
        expect(listed).toContain(UNION);
        expect(listed).not.toContain(JIRINA);
        expect(listed).not.toContain(KAREL);
        // Read as the app's file reads it: no mark of the marriage, hers as before.
        const shielded = new Set<string>(listed);
        expect(outputFactMark(off.app, off.app.partnerships[UNION], 'marriage', { ...JILMOVI_PLAIN_OPTS, shielded })).toBeNull();
        expect(outputFactMark(off.app, off.app.persons[JIRINA], 'birth', { ...JILMOVI_PLAIN_OPTS, shielded })).not.toBeNull();

        const on = await makeCouple(full);
        expect(on.app.partnerships[UNION].sourceIds).toEqual(['S1']);
        expect((on.appOpts.reliability as { shielded?: string[] }).shielded ?? []).not.toContain(UNION);
    });
});

describe('the marks\' options shield a person and the couples with one', () => {
    it('outputFactMark and the person card\'s summary: nothing for the shielded, as before for the rest', () => {
        const d = plainWithLiving();
        const shielded = new Set<string>([JIRINA, josef]);
        const jirina = d.persons[JIRINA];
        expect(outputFactMark(d, jirina, 'birth', JILMOVI_PLAIN_OPTS)).not.toBeNull();
        expect(outputFactMark(d, jirina, 'birth', { ...JILMOVI_PLAIN_OPTS, shielded })).toBeNull();
        expect(personOriginSummary(d, jirina, { ...JILMOVI_PLAIN_OPTS, shielded }).facts).toEqual([]);
        const union = d.partnerships[JILMOVI_UNION];
        expect(markShielded(union, shielded)).toBe(true);
        expect(outputFactMark(d, union, 'marriage', { ...JILMOVI_PLAIN_OPTS, shielded })).toBeNull();
        expect(outputFactMark(d, d.persons[matej], 'name', { ...JILMOVI_PLAIN_OPTS, shielded })).toEqual(outputFactMark(d, d.persons[matej], 'name', JILMOVI_PLAIN_OPTS));
        expect(markShielded(jirina, undefined)).toBe(false);
    });
});

describe('the other outputs that protect their living, over a tree without the origin (the same rule)', () => {
    const marksIn = (html: string): number => [...html.matchAll(/data-fact-status="/g)].length;

    it('the family pages\' window with protection: no page of the living (left out), so no mark; "Full details": her marks', () => {
        for (const privacy of ['initials', 'full'] as const) {
            const s = buildPageSet(plainWithLiving(), { kind: 'tree' }, { lang: 'cs', now: NOW, privacy, groups: { reliability: true }, marks: JILMOVI_PLAIN_OPTS });
            const pages = pageSetRenderedPages(s);
            const of = (id: PersonId): string | null => {
                const pg = pages.find(p => p.kind === 'person' && p.id === id);
                return pg ? renderPage(s, pg.slug) : null;
            };
            if (privacy === 'initials') expect(of(JIRINA)).toBeNull();
            else expect(marksIn(of(JIRINA)!)).toBeGreaterThan(0);
            expect(marksIn(of(josef)!)).toBeGreaterThan(0);
        }
    });

    it('the person page saved alone with protection: no mark; "Full details": her marks', () => {
        const doc = (privacy: 'initials' | 'full'): string => {
            const op: PersonPageOptions = {
                personId: JIRINA, lang: 'cs', mode: 'file', links: 'plain', groups: { ...PERSON_PAGE_ALL_GROUPS },
                privacy, toggles: { history: true, childEvents: true }, research: false, now: NOW,
                marks: { options: JILMOVI_PLAIN_OPTS, mode: 'out', legend: true },
            } as PersonPageOptions;
            return buildPersonPageDocument(preparePersonPageData(plainWithLiving(), op), op);
        };
        expect(marksIn(doc('initials'))).toBe(0);
        expect(marksIn(doc('full'))).toBeGreaterThan(0);
    });
});
