/**
 * The living of the whole tree in the research's rows of a house (1222, spec 093 K6.2, 030 §10): a holder or a
 * resident who is a living person of the tree — by the research's id (P…) or by the row taken into the tree
 * (HouseUserData.links) — is not named in any output that protects them, dated or not, inside a gift's cut or
 * outside it; the links on them do not go out; a gift's app carries no working fields of a row. Read from the real
 * files of a gift's package. Fictional people (helpers/house-book-fixture.ts and three more).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HouseId, HouseUserData, Person, PersonId, StromData } from '../types.js';
import type { HouseResearch } from '../house-bridge.js';
import { defaultGiftFan, defaultGiftParts, defaultGiftPrivacy, type GiftPrivacy, type GiftSettings } from '../gift-tree.js';
import { buildGiftPackage } from '../gift-package.js';
import type { GiftResearchEnvelope } from '../gift-house-research.js';
import { buildFamilyBook, defaultBookOptions } from '../book.js';
import { defaultBookParts } from '../book-options.js';
import { buildPageSet } from '../family-pages.js';
import { buildPageSetHtml } from '../family-pages-html.js';
import { collectHouses } from '../houses.js';
import { buildHousePageDocument } from '../house-page.js';
import { houseOutputFilter, housePrivacyContext } from '../house-privacy.js';
import { protectForOutput } from '../output-privacy.js';
import { extractSubtree } from '../subtree.js';
import { applyPacketOntoData, buildProtectedChangePacket } from '../share-diff.js';
import { blobBytes, readZipEntries } from './helpers/zip-read.js';
import { HOUSE_ID, HOUSE_NOW, houseResearch, houseTree } from './helpers/house-book-fixture.js';

const HID = HOUSE_ID as HouseId;
const id = (s: string): PersonId => s as PersonId;
/** Never in a protected output: the living cousins' names and research ids, a row's working fields, the story naming one. */
const NEVER = ['Zorislava', 'Zbyhněv', 'Zlatoslav', 'P0050', 'P0051', 'T0777', 'H0042', 'Zpověď'];

/** Bohuslava's cousin Zorislava (living, P0050) and Zorislava's sons (living: P0051, and one not sent to the research). */
function tree(): StromData {
    const d = houseTree();
    const add = (pid: string, firstName: string, o: Partial<Person>): void => {
        d.persons[id(pid)] = {
            id: id(pid), firstName, lastName: 'Lipnohrádek', gender: 'male', isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...o,
        };
    };
    add('radomil', 'Radomil', { lastName: 'Prouzal', birthDate: '1927', deathDate: '1999', parentIds: [id('lubor'), id('belomira')], childIds: [id('zorislava')] });
    add('zorislava', 'Zorislava', { gender: 'female', birthDate: '1962', refn: 'P0050', parentIds: [id('radomil')], childIds: [id('zbyhnev'), id('zlatoslav')] });
    add('zbyhnev', 'Zbyhněv', { birthDate: '1988', refn: 'P0051', parentIds: [id('zorislava')] });
    add('zlatoslav', 'Zlatoslav', { birthDate: '1995', parentIds: [id('zorislava')] });
    for (const p of ['lubor', 'belomira']) d.persons[id(p)]!.childIds.push(id('radomil'));
    Object.values(d.partnerships).find(u => u.id === 'u3')!.childIds.push(id('radomil'));
    d.houses![HID] = {
        ...d.houses![HID],
        links: { r6: { person: id('zlatoslav'), relation: 'child' }, r1: { person: id('radegunda'), relation: 'none' } },
    };
    return d;
}

function research(story: 'people' | 'text' | 'title' | 'deceased' = 'people'): HouseResearch {
    const r = houseResearch();
    r.state = 'done';
    r.holders.push(
        { id: 'h5', name: 'Zorislava Lipnohrádek', person: 'P0050', sources: [{ source: 'S0001' }] },
        { id: 'h6', name: 'Zorislava Lipnohrádek', person: 'P0050', from: '1995', sources: [{ source: 'S0001' }] },
    );
    r.residents = [
        r.residents[0]!,
        { id: 'r2', name: 'Bohuslava Prouzalová', person: 'P0005', role: 'other', sources: [] },
        { id: 'r5', name: 'Zbyhněv Lipnohrádek', person: 'P0051', role: 'other', sources: [], link: { by: 'user', why: ['name'] } },
        { id: 'r6', name: 'Zlatoslav Lipnohrádek', role: 'other', sources: [] },
        {
            id: 'r7', name: 'Matouš Hrbek', role: 'lodger', sources: [], candidates: [{ person: 'P0050', why: ['name'] }],
            family: {
                hypothesis: 'H0042', to: 'P0050', relation: 'relative', text: 'Snad strýc Zorislavy', sources: [], status: 'open',
                check: { status: 'queued', task: 'T0777' },
            },
        },
    ];
    r.story = { status: 'final', text: 'Zpověď domu na návsi.', facts: [], sources: [], people: [{ id: 'P0001', died: true }, { id: 'P0050', died: false }] };
    // The research says only the deceased are in it; the living one is named by the words alone.
    if (story !== 'people') {
        r.story = {
            ...r.story, people: [{ id: 'P0001', died: true }],
            ...(story === 'title' ? { title: 'Lipnohrádek Zbyhněv a jeho dům' } : {}),
            text: story === 'text' ? 'Zpověď domu na návsi. Klíče má dnes u Zlatoslava Lipnohrádka.' : 'Zpověď domu na návsi, kde žil Radomil Prouzal.',
        };
    }
    return r;
}

interface Gift { files: { path: string; text: string }[]; app: { data: StromData; research?: GiftResearchEnvelope } }

/** A gift with every part, read back from its ZIP. */
async function gift(depth: 0 | 'all', privacy: Partial<GiftPrivacy>, extra: Partial<GiftSettings> = {}, story?: Parameters<typeof research>[0]): Promise<Gift> {
    let app: Gift['app'] | null = null;
    const result = await buildGiftPackage({
        data: tree(), treeName: 'Prouzal',
        settings: {
            cut: { recipients: [id('bohuslava')], depth, branches: {} }, privacy: { ...defaultGiftPrivacy(), ...privacy },
            parts: { ...defaultGiftParts(), app: true, pages: true, book: true, fan: false, gedcom: true }, photos: true,
            fan: defaultGiftFan(), cards: 'detailed',
            letter: { lang: 'en', motif: 'none', salutation: 'Dear', message: 'For [name].', signature: 'Aunt', date: '2026-12-20' },
            ...extra,
        },
        env: {
            now: HOUSE_NOW, pause: async () => {}, book: { parts: { houses: true, houseIndex: true } },
            app: async (data, o) => {
                app = { data, ...(o.giftResearch ? { research: o.giftResearch } : {}) };
                return new Blob([JSON.stringify(app)], { type: 'text/html' });
            },
            houseResearch: async () => new Map([[HID, research(story)]]),
        },
    });
    const files = readZipEntries(await blobBytes(result.blob)).map(e => ({ path: e.path, text: new TextDecoder().decode(e.data) }));
    return { files, app: app! };
}

const leaks = (text: string): string[] => NEVER.filter(n => text.includes(n));
const linksOf = (d: Pick<StromData, 'houses'>): HouseUserData['links'] => d.houses?.[HID]?.links;

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(HOUSE_NOW); });
afterEach(() => { vi.useRealTimers(); });

describe('a gift: the living of the whole tree in the rows of a house', () => {
    for (const others of ['initials', 'omit'] as const) {
        for (const depth of [0, 'all'] as const) {
            it(`${others}, the living ${depth === 0 ? 'outside' : 'inside'} the cut: in no file of the ZIP`, async () => {
                const g = await gift(depth, { others });
                expect(!!g.app.data.persons[id('zorislava')]).toBe(depth === 'all' && others !== 'omit');
                expect(g.files.filter(f => f.path.endsWith('.html')).length).toBeGreaterThan(4);
                for (const f of g.files) expect(leaks(f.text), f.path).toEqual([]);
                // The house itself, the deceased and the recipient stay.
                const h = g.app.research!.houses![HOUSE_ID]!;
                expect(h.holders.map(x => x.id)).toEqual(['h1', 'h2', 'h3']);
                expect(h.residents.map(x => x.id)).toEqual(['r1', 'r2', 'r7']);
                expect(h.residents[1]).toMatchObject({ name: 'Bohuslava Prouzalová', person: 'P0005' });
                expect(linksOf(g.app.data)).toEqual({ r1: { person: 'radegunda', relation: 'none' } });
                const book = g.files.find(f => f.text.includes('book-house-ch'))!.text;
                const page = g.files.find(f => /<tr id="[^"]*hp-row-h1"/.test(f.text))!.text;
                for (const t of [book, page]) for (const name of ['Radegunda', 'Bohuslava', 'Matouš Hrbek']) expect(t.includes(name), name).toBe(true);
            });
        }
    }

    for (const others of ['initials', 'omit'] as const) {
        for (const depth of [0, 'all'] as const) {
            it(`${others}, the living ${depth === 0 ? 'outside' : 'inside'} the cut: a story whose words alone name one is in no file of the ZIP`, async () => {
                for (const story of ['text', 'title'] as const) {
                    const g = await gift(depth, { others }, {}, story);
                    for (const f of g.files) expect(leaks(f.text), `${story} ${f.path}`).toEqual([]);
                    expect(g.app.research!.houses![HOUSE_ID]!.story).toBeUndefined();
                }
            });
        }
    }

    it('a story naming only the deceased stays in every part', async () => {
        const g = await gift('all', { others: 'omit' }, {}, 'deceased');
        for (const mark of ['book-house-ch', 'hp-row-h1']) {
            expect(g.files.filter(x => x.text.includes(mark)).some(x => x.text.includes('Zpověď')), mark).toBe(true);
        }
        expect(g.app.research!.houses![HOUSE_ID]!.story).toMatchObject({ text: expect.stringContaining('Radomil Prouzal') });
    });

    it('the others in full: the living of the cut named, those outside it not', async () => {
        const inside = await gift('all', { others: 'full' });
        const rows = inside.app.research!.houses![HOUSE_ID]!;
        expect(rows.residents.map(x => x.id)).toEqual(['r1', 'r2', 'r5', 'r6', 'r7']);
        expect(rows.holders.map(x => x.id)).toEqual(['h1', 'h2', 'h3', 'h6', 'h5']);
        expect(linksOf(inside.app.data)).toHaveProperty('r6');
        const outside = await gift(0, { others: 'full' });
        for (const f of outside.files) expect(leaks(f.text), f.path).toEqual([]);
    });

    it('someone picked to be shown in full stays in the rows, their relatives not', async () => {
        const g = await gift('all', { others: 'omit', fullIds: [id('zlatoslav')] });
        expect(g.app.research!.houses![HOUSE_ID]!.residents.map(x => x.id)).toEqual(['r1', 'r2', 'r6', 'r7']);
        expect(linksOf(g.app.data)).toHaveProperty('r6');
    });

    it('a row in the app\'s file has only what a reader sees', async () => {
        const g = await gift('all', { others: 'full' });
        const allowed = new Set(['id', 'name', 'person', 'from', 'to', 'how', 'certainty', 'role', 'sources', 'origin']);
        const h = g.app.research!.houses![HOUSE_ID]!;
        for (const row of [...h.holders, ...h.residents]) expect(Object.keys(row).filter(k => !allowed.has(k))).toEqual([]);
        expect(JSON.stringify(g.app.research)).not.toMatch(/T0777|H0042/);
    });

    it('the story naming a living person only by "Stories of houses with living people", in every part', async () => {
        const g = await gift('all', { others: 'initials' }, { houseStoriesLiving: true });
        for (const mark of ['book-house-ch', 'hp-row-h1', 'giftResearch']) {
            const f = mark === 'giftResearch' ? JSON.stringify(g.app.research) : g.files.filter(x => x.text.includes(mark)).map(x => x.text).join('');
            expect(f.includes('Zpověď'), mark).toBe(true);
        }
    });
});

describe('other outputs with houses', () => {
    const house = (d: StromData) => collectHouses(d).find(h => h.id === HOUSE_ID)!;

    it('a row taken into the tree is its living person also when the shown tree has neither the person nor the link', () => {
        const whole = tree();
        const ctx = housePrivacyContext(whole, HOUSE_NOW);
        const shown = protectForOutput(whole, 'omit', 'familyPages', { year: 2026 });
        const out = houseOutputFilter(house(whole), research(), shown, HOUSE_NOW, ctx, { omitLiving: true });
        expect(out.residents.map(x => x.item.id)).toEqual(['r1', 'r7']);
        expect(out.holders.map(x => x.item.id)).toEqual(['h1', 'h2', 'h3']);
        // The house joined into another one: the link found through the join.
        const joined = tree();
        joined.houses!['belokamen|99' as HouseId] = { merged: [HID], links: joined.houses![HID]!.links! };
        delete joined.houses![HID]!.links;
        const viaJoin = houseOutputFilter(house(joined), research(), shown, HOUSE_NOW, housePrivacyContext(joined, HOUSE_NOW), { omitLiving: true });
        expect(viaJoin.residents.map(x => x.item.id)).toEqual(['r1', 'r7']);
    });

    for (const mode of ['initials', 'omit'] as const) for (const story of ['people', 'text', 'title'] as const) {
        it(`the family pages, the book and a saved house page (${mode}, a living person in the story's ${story}): none by name`, () => {
            const names = ['Zorislava', 'Zbyhněv', 'Zlatoslav', 'P0050', 'P0051', 'T0777', 'H0042'];
            const set = buildPageSet(tree(), { kind: 'tree' }, {
                lang: 'en', privacy: mode, now: HOUSE_NOW, houses: 'pages',
                houseResearch: new Map([[HID, research(story)]]), houseStoriesLiving: false,
            }, { treeName: 'Prouzal' });
            const pages = buildPageSetHtml(set);
            expect(/hp-row-h1/.test(pages)).toBe(true);
            expect(pages).not.toContain('Zpověď');
            const base = defaultBookOptions('en');
            const book = buildFamilyBook(tree(), {
                ...base, selection: { kind: 'tree' }, privacy: mode, lang: 'en', houseStoriesLiving: false,
                parts: { ...defaultBookParts(), ...base.parts, houses: true, houseIndex: true },
            }, { treeName: 'Prouzal', dateLabel: '', now: HOUSE_NOW, houseResearch: h => h.id === HID ? research(story) : null });
            expect(book).toContain('book-house-ch');
            expect(book).not.toContain('Zpověď');
            const d = tree();
            const page = buildHousePageDocument(d, house(d), research(story), { lang: 'en', now: HOUSE_NOW, privacyMode: mode, storyLiving: false } as never);
            for (const [what, text] of Object.entries({ pages, book, page })) expect(names.filter(n => text.includes(n)), what).toEqual([]);
        });
    }

    it('a story\'s words: whole names in any case form and order, a namesake too; a name word alone or a longer other name not', () => {
        const ctx = housePrivacyContext(tree(), HOUSE_NOW);
        for (const t of ['u Zbyhněva Lipnohrádka', 'LIPNOHRÁDEK, ZBYHNĚV', 'Zlatoslav Lipnohradek', 'o Zorislavě\nLipnohrádkové']) expect(ctx.namesLiving(t), t).toBe(true);
        for (const t of ['u Zbyhněva', 'rod Lipnohrádků', 'Zbyhněv a Lipnohrádek', 'Radomil Prouzal', '']) expect(ctx.namesLiving(t), t).toBe(false);
    });

    it('a story\'s words: an initial, a middle name the tree lacks, an emphasis inside the name; the deceased\'s and common words stay', () => {
        const d = tree();
        const add = (pid: string, firstName: string, o: Partial<Person>): void => {
            d.persons[id(pid)] = { ...d.persons[id('radomil')]!, id: id(pid), firstName, parentIds: [], childIds: [], refn: undefined, ...o };
        };
        add('radslava', 'Radslava Bohumira', { gender: 'female', lastName: 'Lipnohrádek' });
        add('zbyhnev0', 'Zbyhněv Radomil', { lastName: 'Lipnohrádek' });
        add('ruta', 'Ruta', { gender: 'female', lastName: 'Lipnohrádek', birthDate: '1990', deathDate: undefined });
        const ctx = housePrivacyContext(d, HOUSE_NOW);
        const plain = housePrivacyContext(tree(), HOUSE_NOW);
        for (const t of [
            'Z. Lipnohrádek', 'u Z. Lipnohrádka', 'Z.Lipnohrádek', 'Lipnohrádek Z.', 'Lipnohrádek, Z. M.', 'Z. M. Lipnohrádek',
            'Zbyhněv Oldřich Lipnohrádek', 'Zbyhněva O. Lipnohrádka', 'Zorislava Oldřiška Marie Lipnohrádková',
            '**Zbyhněv** *Lipnohrádek*', '__Zbyhněv__ _Lipnohrádek_', '**Z.** Lipnohrádek', '*Zbyhněv* Oldřich **Lipnohrádek**',
        ]) expect(plain.namesLiving(t), t).toBe(true);
        for (const t of [
            // A deceased Radslava beside a living Ruta; the whole name with the middle one of a deceased.
            'R. Lipnohrádková', 'R. B. Lipnohrádková', 'Lipnohrádková R.',
        ]) expect(ctx.namesLiving(t), t).toBe(false);
        expect(ctx.namesLiving('R. K. Lipnohrádková')).toBe(true);
        for (const t of [
            'R. Prouzal', 'Radomil Karel Prouzal', 'K. Lipnohrádek', 'Z Lipnohrádku', 'Zbyhněv. Oldřich Lipnohrádek', 'Zbyhněv, Oldřich Lipnohrádek',
            'Oldřich Lipnohrádek, Z. Hrbek', '**Zbyhněv** a *Lipnohrádek*', 'Zbyhněv koupil Lipnohrádek', 'z. lipnohrádek',
        ]) expect(plain.namesLiving(t), t).toBe(false);
    });

    it('the links on the living the output protects stay home (HTML, a share, the change packet), the others go', () => {
        for (const step of ['html', 'share', 'sharePacket'] as const) {
            for (const mode of ['initials', 'omit'] as const) {
                expect(linksOf(protectForOutput(tree(), mode, step, { year: 2026 })), `${step} ${mode}`).toEqual({ r1: { person: 'radegunda', relation: 'none' } });
            }
        }
        // Full details: whole.
        expect(Object.keys(linksOf(protectForOutput(tree(), 'full', 'html', { year: 2026 }))!)).toEqual(['r6', 'r1']);
        // A part of the tree: no link to a person left behind.
        expect(linksOf(extractSubtree(tree(), new Set([id('hostivit'), id('svatobor'), id('radegunda')])))).toEqual({ r1: { person: 'radegunda', relation: 'none' } });
        // Nothing but a protected link: no empty house left.
        const only = tree();
        only.houses![HID] = { links: { r6: { person: id('zlatoslav') } } };
        expect(protectForOutput(only, 'initials', 'html', { year: 2026 }).houses?.[HID]).toBeUndefined();
    });

    it('a change sent back never takes the owner\'s link the share left out', () => {
        const own = tree();
        const base = protectForOutput(own, 'initials', 'share', { year: 2026 });
        const theirs = structuredClone(base);
        theirs.houses![HID]!.links = { ...theirs.houses![HID]!.links, h2: { person: id('hostivit') } };
        const packet = buildProtectedChangePacket(base, theirs, 'initials', { baseExportId: 'x1' }, 2026);
        expect(packet.heldBack ?? []).toEqual([]);
        const after = applyPacketOntoData(own, packet, base);
        expect(linksOf(after)).toEqual({ ...linksOf(own), h2: { person: 'hostivit' } });
    });
});
