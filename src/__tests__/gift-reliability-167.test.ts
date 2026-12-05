/**
 * The gift's "Fact reliability" (spec 167 §4): one choice for the whole package, by default as Settings ›
 * Outputs say (remembered per recipient, a batch's shared by every row). On: the app's file carries the
 * envelope's reliability, the pages and the book mark each fact, "Start here" explains the marks the
 * package has; a living person the package protects carries no mark anywhere (151). Off: the app's data
 * leave out all a mark is read from, the pages, the book and "Start here" have no mark; the GEDCOM is as
 * it was. The fictional Jilmovi family (helpers/jilmovi-167.ts) with a living granddaughter.
 */

import { describe, it, expect } from 'vitest';
import type { Person, PersonId, StromData } from '../types.js';
import { defaultGiftFan, defaultGiftParts, defaultGiftPrivacy, type GiftSettings } from '../gift-tree.js';
import { defaultGiftSettings, giftMemoryKey, giftPersonKey, parseGiftMemory } from '../gift-memory.js';
import { giftGuideStart } from '../gift-guide.js';
import { giftMergeOwn, giftOwnDiff } from '../gift-batch.js';
import { buildGiftPackage, giftPackageMarks, type GiftCoverInfo, type GiftPackageEnv } from '../gift-package.js';
import { buildGiftCover } from '../gift-cover.js';
import { JILMOVI_IDS, JILMOVI_RESEARCH_OPTS, JILMOVI_UNION, jilmoviResearchTree } from './helpers/jilmovi-167.js';
import { blobBytes, zipFiles } from './helpers/zip-read.js';

const NOW = new Date(2026, 11, 5, 12, 0, 0);
const JIRINA = 'p_jilm_jirina' as PersonId;
const { matej, josef, bozena, vaclav } = JILMOVI_IDS;

/** Jilmovi with Václav's living daughter Jiřina, her name from the family tree (a mark the package must not show). */
function jilmoviWithLiving(): StromData {
    const d = jilmoviResearchTree();
    d.persons[vaclav].childIds = [JIRINA];
    d.persons[JIRINA] = {
        id: JIRINA, firstName: 'Jiřina', lastName: 'Kedlubnová', gender: 'female', birthDate: '1950-04-02',
        parentIds: [vaclav], childIds: [], partnerships: [], nameStatus: 'probable',
        researchOrigins: { name: { kind: 'import', importId: 'I1' } },
    } as unknown as Person;
    return d;
}

function settings(reliability?: boolean): GiftSettings {
    return {
        cut: { recipients: [matej], depth: 2, branches: {} },
        privacy: defaultGiftPrivacy(),
        parts: defaultGiftParts(),
        photos: true,
        fan: defaultGiftFan(),
        cards: 'detailed',
        letter: { lang: 'cs', motif: 'none', salutation: 'Milý Matěji', message: '', signature: 'Božena', date: '2026-12-05' },
        ...(reliability !== undefined ? { reliability } : {}),
    };
}

interface Made {
    files: Map<string, string>;
    folder: string;
    app: StromData;
    appOpts: Record<string, unknown>;
    cover: { data: StromData; info: GiftCoverInfo; html: string };
}

async function make(reliability: boolean | undefined, researchTree = true): Promise<Made> {
    const out: Partial<Made> = {};
    const env: GiftPackageEnv = {
        now: NOW,
        researchTree,
        app: async (data, opts) => {
            out.app = data;
            out.appOpts = opts as unknown as Record<string, unknown>;
            return new Blob(['<html></html>']);
        },
        cover: (data, info) => {
            const html = buildGiftCover(data, info);
            out.cover = { data, info, html };
            return html;
        },
    };
    const r = await buildGiftPackage({ data: jilmoviWithLiving(), settings: settings(reliability), treeName: 'Jilmovi', env });
    const dec = new TextDecoder();
    const files = new Map([...zipFiles(await blobBytes(r.blob))].map(([p, b]) => [p.slice(r.folder.length + 1), dec.decode(b)]));
    return { ...(out as Made), files, folder: r.folder };
}

const pagesOf = (m: Made): string => [...m.files].filter(([p]) => p.startsWith('Stránky rodiny/') && p.endsWith('.html')).map(([, t]) => t).join('\n');

describe('the default and the memory (spec 167 §4)', () => {
    it('a new package takes Settings › Outputs; a remembered choice wins; none remembered: Settings again', () => {
        const data = jilmoviWithLiving();
        const base = { data, treeId: 'T1', mode: 'single' as const, recipients: [matej], lang: 'cs' as const, signature: '', now: NOW };
        expect(giftGuideStart({ ...base, storage: null, reliabilityDefault: false }).settings.reliability).toBe(false);
        expect(giftGuideStart({ ...base, storage: null, reliabilityDefault: true }).settings.reliability).toBe(true);
        // Without a default (a caller with no Settings): absent, which the package takes as on.
        expect(defaultGiftSettings([matej], settings().letter).reliability).toBeUndefined();

        const stored = (s: GiftSettings): Pick<Storage, 'getItem' | 'setItem'> => {
            const all = { [giftPersonKey([matej])]: { lastAt: '2026-12-01T10:00:00Z', settings: s, cutSize: 5 } };
            return { getItem: (k: string) => (k === giftMemoryKey('T1') ? JSON.stringify(all) : null), setItem: () => undefined };
        };
        expect(giftGuideStart({ ...base, storage: stored(settings(false)), reliabilityDefault: true }).settings.reliability).toBe(false);
        expect(giftGuideStart({ ...base, storage: stored(settings()), reliabilityDefault: false }).settings.reliability).toBe(false);
        expect(giftGuideStart({ ...base, storage: stored(settings()), reliabilityDefault: true }).settings.reliability).toBe(true);
        expect(parseGiftMemory({ lastAt: 'x', settings: settings(true) }, [matej])!.settings.reliability).toBe(true);
        expect(parseGiftMemory({ lastAt: 'x', settings: { ...settings(), reliability: 'yes' } }, [matej])!.settings.reliability).toBeUndefined();
    });

    it('a batch: the common choice goes to every row, never a row\'s own', () => {
        const common = settings(false);
        expect(giftMergeOwn(common, { photos: false }, [josef], 'Milý Josefe').reliability).toBe(false);
        expect(giftOwnDiff(common, { ...common, reliability: true })).toBeNull();
    });
});

describe('the package (spec 167 §4)', () => {
    it('on: the app\'s envelope, the pages\' and the book\'s marks, "Start here" explains those the package has', { timeout: 30_000 }, async () => {
        const m = await make(undefined);
        // Jiřina is protected: the app's file lists her, her facts carry no mark there (finding 1 of 1205-app-167-opravy).
        expect(m.appOpts.reliability).toEqual({ researchTree: true, shielded: [JIRINA] });
        // The app keeps what its marks are read from.
        expect(m.app.persons[josef].birthStatus).toBe('proven');
        expect(m.app.persons[josef].researchOrigins).toBeDefined();
        expect(m.app.partnerships[JILMOVI_UNION].researchOrigins).toBeDefined();
        expect(m.app.imports).toHaveLength(1);
        // D4: the app and the cover page the very same data.
        expect(m.cover.data).toBe(m.app);

        const pages = pagesOf(m);
        expect(pages).toContain('data-fact-status="proven"');
        expect(pages).toContain('data-fact-status="import"');
        expect(pages).toContain('--co-znacky-znamenaji');
        const book = m.files.get('Kniha rodu.html')!;
        expect(book).toContain('data-fact-status="proven"');

        // "Start here": after "What is in the package", before "The family tree in numbers"; only the package's marks,
        // read as the app's file will (no word `tree` in Jilmovi, so the marriage's `user` is the family tree's).
        const keys = m.cover.info.marks!.map(x => (x.step === 'proven' ? `proven${x.dots}` : x.step));
        expect(keys).toEqual(['proven2', 'probable', 'import']);
        expect(m.cover.info.marks).toEqual(giftPackageMarks(m.app, { researchTree: true, originFeature: true, treeHasSources: true, shielded: new Set([JIRINA]) }));
        const html = m.cover.html;
        const at = html.indexOf('id="znacky"');
        expect(at).toBeGreaterThan(html.indexOf('Co je v balíčku'));
        expect(at).toBeLessThan(html.indexOf('Rodokmen v číslech'));
        const section = html.slice(at, html.indexOf('</section>', at));
        expect(section).toContain('<h2 class="sp-h2">Co značky znamenají</h2>');
        expect(section).toContain('U údajů v aplikaci, na stránkách i v knize stojí malá značka: říká, kdo za hodnotou stojí.');
        expect([...section.matchAll(/data-fact-status="(\w+)"/g)].map(x => x[1])).toEqual(['proven', 'probable', 'import']);
        expect(section).not.toContain('<button');
        // The pills' rules and the key's go with the cover page.
        expect(html).toContain('.fact-status--out');
        expect(html).toContain('.pp .pp-marks-items');
    });

    it('a living person the package protects carries no mark in any part (151)', { timeout: 30_000 }, async () => {
        const m = await make(true);
        for (const d of [m.app, m.cover.data]) {
            const jirina = d.persons[JIRINA];
            expect(jirina.firstName).toBe('J.');
            expect(jirina.researchOrigins).toBeUndefined();
            expect((jirina as unknown as Record<string, unknown>).nameStatus).toBeUndefined();
            // The deceased keep theirs.
            expect(d.persons[vaclav].researchOrigins).toBeDefined();
        }
        // Her page (if the set has one) and the book name no mark of her.
        expect(m.files.get('Kniha rodu.html')!).not.toMatch(/J\. K\.[^<]{0,40}<span class="fact-status/);
    });

    it('off: no mark in any part, the app\'s data without statuses, origins and imports; values, citations and the GEDCOM stay', { timeout: 30_000 }, async () => {
        const on = await make(true);
        const m = await make(false);
        expect(m.appOpts.reliability).toBeUndefined();
        const josefApp = m.app.persons[josef] as unknown as Record<string, unknown>;
        expect(josefApp.birthStatus).toBeUndefined();
        expect(josefApp.researchOrigins).toBeUndefined();
        expect(josefApp.researchVerify).toBeUndefined();
        expect(m.app.persons[bozena].birthStatus).toBeUndefined();
        expect(m.app.partnerships[JILMOVI_UNION].researchOrigins).toBeUndefined();
        expect(m.app.imports).toBeUndefined();
        expect(m.app.persons[josef]).toMatchObject({ birthDate: '1878-05-02', birthPlace: 'Bělokamen čp. 16', birthSourceIds: ['S1'] });
        expect(m.app.partnerships[JILMOVI_UNION]).toMatchObject({ startDate: '1903-02-10', sourceIds: ['S2'] });
        expect(m.app.sources?.S1).toBeDefined();

        expect(pagesOf(m)).not.toContain('fact-status');
        expect(pagesOf(m)).not.toContain('co-znacky-znamenaji');
        expect(m.files.get('Kniha rodu.html')!).not.toContain('data-fact-status');
        expect(m.cover.info.marks).toBeUndefined();
        expect(m.cover.html).not.toContain('id="znacky"');
        expect(m.cover.html).not.toContain('.fact-status');
        // The GEDCOM as it was.
        expect(m.files.get('Pro jiné programy/Rodokmen.ged')).toBe(on.files.get('Pro jiné programy/Rodokmen.ged'));
    });

    it('not a research\'s tree: the envelope says so and the marks read the tree as the app\'s file will', { timeout: 30_000 }, async () => {
        const m = await make(true, false);
        expect(m.appOpts.reliability).toEqual({ researchTree: false, shielded: [JIRINA] });
        expect(m.cover.info.marks).toEqual(giftPackageMarks(m.app, { researchTree: false, originFeature: false, treeHasSources: true, shielded: new Set([JIRINA]) }));
    });

    it('"Start here" without a mark in the package: no section, no pill rules', { timeout: 30_000 }, async () => {
        const m = await make(true);
        expect(giftPackageMarks({ persons: {}, partnerships: {} } as StromData, JILMOVI_RESEARCH_OPTS)).toEqual([]);
        const html = buildGiftCover(m.cover.data, { ...m.cover.info, marks: [] });
        expect(html).not.toContain('id="znacky"');
        expect(html).not.toContain('.fact-status--out');
    });
});
