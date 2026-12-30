/**
 * The house page (spec 030 §3, K3.1, K3.2, K7.1): only the sections with
 * content, the origin tags of the timeline, holders and residents as tables,
 * and the saved file (mode 'file') without the facts of people of the last
 * ~100 years, the living's own name and the sensitive event (K1.4a, K3.3).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersonId, StromData } from '../types.js';
import type { HouseResearch } from '../house-bridge.js';
import { collectHouses, type TreeHouse } from '../houses.js';
import {
    buildHousePage, buildHousePageDocument, housePageFileName, housePageSections, houseTreeRows, mapHtml,
} from '../house-page.js';
import { HOUSE_ID, HOUSE_NOW, LIVING_NAME, OLD_HOUSE_ID, SENSITIVE_TEXT, houseResearch, houseTree } from './helpers/house-book-fixture.js';
import { getStringsForLang, setLanguage, type Language } from '../strings.js';

const houseOf = (data: StromData, id: string): TreeHouse => collectHouses(data).find(h => h.id === id)!;
const opts = { lang: 'en' as const, now: HOUSE_NOW };

/** The research's result with a source record, an import, a conjecture, a renumbering, questions and materials. */
function fullResearch(): HouseResearch {
    const r = houseResearch();
    r.timeline.push(
        { id: 'e20', kind: 'other', date: '1871', text: 'Nový krov podle pamětníků', origin: 'import', sources: [] },
        { id: 'e21', kind: 'other', date: '1810', text: 'Snad starší chalupa na místě', certainty: 'guess', sources: [] },
    );
    r.numbers = [
        { id: 'n1', number: '16', from: '1836', sources: [{ source: 'S0001', page: 'f. 12' }] },
        { id: 'n2', number: '9', to: '1835', proposed: true, sources: [] },
    ];
    r.unknown = [{ id: 'u1', text: 'Kdo dům držel 1912–1913?', question: 'Q0001' }];
    r.passed = [{ id: 'p1', what: 'Indikační skica 1840', found: false, at: '2026-10-02' }];
    r.archiveOnly = [{ id: 'a1', archive: 'Oblastní archiv Brodek', fond: 'Velkostatek Brodek', what: 'Gruntovní kniha 1790' }];
    r.materials = [{ id: 'm1', kind: 'memory', title: 'Vzpomínka na kůlnu', witness: 'Kvido Stranný', text: 'Kůlna stála za domem.', at: '2026-11-01' }];
    r.look = { text: 'Zděné přízemní stavení se dvěma okny do návsi.', images: [] };
    return r;
}

function dataWithSources(): StromData {
    const data = houseTree();
    data.sources = {
        s1: { id: 's1', title: 'Matrika Bělokamen 1820–1860', refn: 'S0001' },
        s3: { id: 's3', title: 'Pozemková kniha Bělokamen', refn: 'S0003', url: 'https://example.org/pk' },
    } as unknown as StromData['sources'];
    return data;
}

describe('house page — the sources not gone through yet (spec 210 §5)', () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ text: `Pramen <${i + 1}>`, ...(i ? {} : { lang: 'cs' }), meta: '1833 · new' }));
    const page = (unpassed: object, mode: 'app' | 'file' = 'app', research: HouseResearch = fullResearch()): string => {
        const data = dataWithSources();
        const app = { unpassed: { region: 'Hanácko', rows, open: false, running: false, actionHtml: '<button class="house-req">Again</button>', ...unpassed } };
        return buildHousePage(data, houseOf(data, HOUSE_ID), research, mode, { ...opts, app: { stateHtml: '', materialActionsHtml: '', canEdit: true, ...app } as never });
    };

    it('the first three after what was searched, the rest on request, the house\'s action under them', () => {
        const html = page({});
        const at = html.indexOf('hp-unpassed');
        expect(at).toBeGreaterThan(html.indexOf('Indikační skica 1840'));
        expect(at).toBeLessThan(html.indexOf('Oblastní archiv Brodek'));
        expect(html).toContain('Sources of Hanácko not gone through yet');
        expect(html.match(/class="hpp-t"/g)).toHaveLength(3);
        expect(html).toContain('<span class="hpp-t" lang="cs">Pramen &lt;1&gt;</span>');
        expect(html).toContain('data-hp-act="unpassed-more"');
        expect(html).toContain('<div class="hp-acts"><button class="house-req">');
        const all = page({ open: true });
        expect(all.match(/class="hpp-t"/g)).toHaveLength(5);
        expect(all).not.toContain('unpassed-more');
    });

    it('while the house is researched a sentence, no action', () => {
        const html = page({ running: true });
        expect(html).toContain('The house is being researched;');
        expect(html).not.toContain('class="house-req"');
    });

    it('shown also when nothing was searched yet; none left, or a saved file: as before', () => {
        const r = fullResearch();
        r.passed = [];
        r.archiveOnly = [];
        expect(page({}, 'app', r)).toContain('hp-unpassed');
        expect(page({ rows: [] }, 'app', r)).not.toContain('hp-sec-passed');
        expect(page({}, 'file')).not.toContain('hp-unpassed');
    });
});

describe('house page — app', () => {
    it('shows the sections with content, in order, and leaves out the empty ones', () => {
        const data = dataWithSources();
        const html = buildHousePage(data, houseOf(data, HOUSE_ID), fullResearch(), 'app', opts);
        const keys = housePageSections(html, 'en').map(s => s.key);
        expect(keys).toEqual(['sum', 'numbers', 'timeline', 'people', 'look', 'map', 'unknown', 'passed', 'sources']);
        // The map of the point placed by hand (§4); no tree-only residents beside the research's.
        expect(html).toContain('id="hp-sec-map"');
        expect(html).not.toContain('id="hp-sec-treeResidents"');
        expect(html).toContain('told by Kvido Stranný');
        expect(mapHtml({ mode: 'app', lang: 'en', house: houseOf(data, HOUSE_ID), research: null, location: null, layers: [] })).toBe('');
    });

    it('the empty research leaves only the header, the numbers and the tree', () => {
        const data = houseTree();
        const r = houseResearch();
        Object.assign(r, { holders: [], residents: [], timeline: [], location: undefined });
        const html = buildHousePage(data, houseOf(data, HOUSE_ID), r, 'app', { ...opts, research: true, state: 'queued' });
        const keys = housePageSections(html, 'en').map(s => s.key);
        expect(keys).toEqual(['sum', 'numbers', 'timeline', 'treeResidents', 'map']);
        expect(html).toContain('The house history is in the research queue');
        expect(html).not.toContain('id="hp-sec-people"');
        expect(html).not.toContain('id="hp-sec-sources"');
    });

    it('tags the timeline by origin: research, own research, conjecture, the tree untagged', () => {
        const data = dataWithSources();
        const html = buildHousePage(data, houseOf(data, HOUSE_ID), fullResearch(), 'app', opts);
        const row = (text: string): string => {
            const at = html.indexOf(text);
            const start = html.lastIndexOf('<div class="hp-tl-r', at);
            return html.slice(start, html.indexOf('</div></div>', at));
        };
        expect(row('Stavení postaveno')).toContain('hp-otag--res');
        expect(row('Stavení postaveno')).toContain('Matrika Bělokamen 1820–1860');
        expect(row('Nový krov')).toContain('hp-otag--own');
        expect(row('Nový krov')).toContain('from own research');
        expect(row('Snad starší chalupa')).toContain('hp-otag--guess');
        expect(row('Snad starší chalupa')).not.toContain('hp-otag--res');
        // A tree's record: no origin tag; the married-in wife's wedding carries her tag.
        const tree = html.slice(html.indexOf('hp-tl-r--tree'));
        expect(tree.slice(0, tree.indexOf('</div></div>'))).not.toContain('hp-otag--res');
        expect(html).toContain('hp-otag--mar');
        // The app marks the sensitive event, with its reveal.
        expect(row(SENSITIVE_TEXT)).toContain('hidden in outputs');
    });

    it('holders and residents are tables, with a gap "not known" and a stranger outside the tree', () => {
        const data = dataWithSources();
        const html = buildHousePage(data, houseOf(data, HOUSE_ID), fullResearch(), 'app', opts);
        expect((html.match(/<table class="hp-table">/g) ?? []).length).toBe(2);
        expect(html).toContain('<th>How the house was acquired</th>');
        expect(html).toContain('inheritance');
        expect(html).toContain('not known');
        expect(html).toContain('Kvido Stranný <span class="hp-ext-rl">· outside the tree');
        expect(html).toContain('A resident is not the same as an owner.');
        // A holder of the tree is a link to the person.
        expect(html).toContain('data-person-id="svatobor"');
    });

    it('the proposal of a renumbering carries Confirm and Not the same house only when it may be confirmed', () => {
        const data = dataWithSources();
        const house = houseOf(data, HOUSE_ID);
        const off = buildHousePage(data, house, fullResearch(), 'app', opts);
        expect(off).toContain('hp-num--prop');
        expect(off).not.toContain('data-hp-act="renumber"');
        const on = buildHousePage(data, house, fullResearch(), 'app', { ...opts, app: { canConfirm: true } });
        expect(on).toContain('data-hp-act="renumber" data-number="n2"');
        expect(on).toContain('data-hp-act="not-same" data-number="n2"');
        expect(on).toContain('čp.\u00a09');
    });

    it('in brief: one family N years, the numbers, the generations, the oldest record (K3.2)', () => {
        const data = houseTree();
        const house = houseOf(data, HOUSE_ID);
        const html = buildHousePage(data, house, null, 'app', opts);
        const sum = html.slice(html.indexOf('id="hp-sec-sum"'), html.indexOf('</section>', html.indexOf('id="hp-sec-sum"')));
        expect(sum).toContain('generations');
        expect(sum).toContain('oldest record');
        expect(sum).toContain(`>${Math.min(...house.facts.map(f => f.year ?? 9999))}<`);
        if (house.familyYears) expect(sum).toContain('one family');
    });

    it('a tree without a research: the tree residents and the quiet sentence', () => {
        const data = houseTree();
        const html = buildHousePage(data, houseOf(data, HOUSE_ID), null, 'app', opts);
        expect(html).toContain('id="hp-sec-treeResidents"');
        expect(html).toContain('This page is built from the records in the tree.');
        const research = buildHousePage(data, houseOf(data, HOUSE_ID), null, 'app', { ...opts, research: true });
        expect(research).toContain('There is no history from sources yet');
    });

    it('the tree rows join a wedding of both partners into one', () => {
        const data = houseTree();
        const house = houseOf(data, HOUSE_ID);
        const rows = houseTreeRows(house, house.facts, data, 'en');
        const wedding = rows.find(r => r.kind === 'marriage' && r.year === 1878)!;
        expect(wedding.persons.sort()).toEqual(['hostivit', 'kunhuta']);
        expect(wedding.marriedIn).toBe('f');
    });

    it('the timeline says nothing twice: birth and baptism, a person\'s or a couple\'s residences of one year (fictional names)', () => {
        const data = houseTree();
        const at = { place: 'Bělokamen', address: 'čp. 16' };
        const P = data.persons as Record<string, StromData['persons'][PersonId]>;
        // Svatobor born 1820 and baptized the same year: one row, "born".
        P.svatobor.events = [{ id: 'e-svat-chr', type: 'baptism', ...at, date: '1820-03-03' },
            // Three residences of one year (his son's baptisms say "the house of the child"): one row.
            { id: 'e-svat-r1', type: 'residence', ...at, date: '1855' }, { id: 'e-svat-r2', type: 'residence', ...at, date: '1855-08-01' }];
        // His wife's residence that year joins it: "residence Svatobor and Radegunda", as a wedding.
        P.radegunda.events = [{ id: 'e-rade-r', type: 'residence', ...at, date: '1855' }];
        // Their son's residence of that year is his own row.
        P.hostivit.events = [{ id: 'e-host-r', type: 'residence', ...at, date: '1855' },
            // A baptism of another year than the birth stays a row of its own.
            { id: 'e-host-chr', type: 'baptism', ...at, date: '1851-01-02' }];
        // A daughter baptized at the house, born elsewhere: "baptized".
        P.ctiboja = {
            id: 'ctiboja' as PersonId, firstName: 'Ctiboja', lastName: 'Prouzalová', gender: 'female', isPlaceholder: false,
            parentIds: ['hostivit', 'kunhuta'] as PersonId[], childIds: [], partnerships: [],
            events: [{ id: 'e-cti-chr', type: 'baptism', ...at, date: '1881' }],
        };
        const house = houseOf(data, HOUSE_ID);
        const rows = houseTreeRows(house, house.facts, data, 'en');
        const of = (kind: string, year: number) => rows.filter(r => r.kind === kind && r.year === year).map(r => `${r.label}: ${[...r.persons].sort().join(' ')}`);
        expect(of('birth', 1820)).toEqual(['born: svatobor']);
        expect(of('birth', 1850)).toEqual(['born: hostivit']);
        expect(of('birth', 1851)).toEqual(['baptized: hostivit']);
        expect(of('birth', 1881)).toEqual(['baptized: ctiboja']);
        expect(of('residence', 1855).sort()).toEqual(['residence: hostivit', 'residence: radegunda svatobor']);
        // Deaths and the wedding as before.
        expect(of('death', 1890)).toEqual(['died: svatobor']);
        expect(of('marriage', 1878)).toEqual(['marriage: hostivit kunhuta']);
        // In Czech, the daughter's baptism by her sex.
        const cs = houseTreeRows(house, house.facts, data, 'cs');
        expect(cs.find(r => r.persons.includes('ctiboja' as PersonId))!.label).toBe('pokřtěna');
        // The page shows it so.
        const html = buildHousePage(data, house, null, 'app', opts);
        expect(html.match(/Born <[^>]*>[^<]*Svatobor/g) ?? []).toHaveLength(1);
    });

    it('all four languages build', () => {
        const data = dataWithSources();
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            const html = buildHousePage(data, houseOf(data, HOUSE_ID), fullResearch(), 'app', { ...opts, lang });
            expect(html).toContain('class="pp hp"');
            expect(housePageSections(html, lang).length).toBeGreaterThan(5);
        }
    });
});

describe('house page — the saved file (K7.1, K3.3)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(HOUSE_NOW);
    });
    afterEach(() => vi.useRealTimers());

    it('leaves out people of the last ~100 years, the living name, the sensitive event, actions and the hidden line', () => {
        const data = dataWithSources();
        const file = buildHousePageDocument(data, houseOf(data, HOUSE_ID), fullResearch(), opts);
        const doc = file.slice(file.indexOf('<body'));
        expect(file).not.toContain(LIVING_NAME);
        expect(file).not.toContain(SENSITIVE_TEXT);
        expect(doc).not.toContain(SENSITIVE_TEXT);
        // The facts of the last ~100 years: Vratislav's birth (1925) and death (2001), the residence of 2015.
        for (const year of ['1925', '2001', '2015', '1948', '1962', '1951']) expect(doc, year).not.toContain(year);
        // Nor by a sum: one family's years stop at the last record the file shows (1820–1920).
        expect(doc).not.toContain('195 years');
        expect(doc).toContain('100 years');
        // Today's owner and a stranger of the last ~100 years are not named by years.
        expect(doc).not.toMatch(/Kvido Stranný[^<]*(<\/span>)+<\/td><td class="hp-y">from 1951/);
        // No actions and no line about what is hidden.
        expect(doc).not.toContain('data-hp-act');
        expect(doc).not.toContain('hp-out');
        expect(doc).not.toContain('hidden in outputs');
        // A witness of a material is not named in the file.
        expect(doc).not.toContain('Kvido Stranný · ');
        expect(doc).not.toContain('told by');
        // The house of living people keeps no name after the farm.
        expect(doc).not.toContain('U Prouzalů');
        // Old facts stay.
        expect(doc).toContain('Stavení postaveno po rozdělení gruntu');
        expect(doc).toContain('Svatobor');
    });

    it('is self-contained: no script source, no stylesheet link, no frame; a remote image only of a picture under a free licence (T8)', () => {
        const data = dataWithSources();
        const r = fullResearch();
        r.look = { text: 'Stavení', images: [{ url: 'https://example.org/dum.jpg', license: 'CC BY 4.0', credit: 'Archiv Brodek' },
            { url: 'https://example.org/bez-licence.jpg', credit: 'Bez licence' }, { url: 'javascript:alert(1)', license: 'CC0' }] };
        const doc = buildHousePageDocument(data, houseOf(data, HOUSE_ID), r, opts);
        expect(doc.startsWith('<!doctype html>')).toBe(true);
        expect(doc).not.toMatch(/<script[^>]+src=/i);
        // No handler on the page's elements (no onerror on a picture): the inline scripts are the page's own.
        const article = doc.slice(doc.indexOf('<article'), doc.lastIndexOf('</article>'));
        expect(article).not.toMatch(/\son[a-z]+=/i);
        expect(doc).not.toMatch(/<iframe|<object|<embed/i);
        expect(doc).not.toMatch(/<link[^>]+stylesheet/);
        expect(doc).not.toMatch(/@import|url\(\s*["']?https?:/i);
        // The only network address the file loads: the licensed picture, without the referrer.
        expect([...doc.matchAll(/<img[^>]+src="(https?:[^"]+)"/g)].map(m => m[1])).toEqual(['https://example.org/dum.jpg']);
        expect(doc).toContain('<img class="hp-img hp-img--web" src="https://example.org/dum.jpg" alt="" loading="lazy" referrerpolicy="no-referrer">');
        expect(doc).not.toContain('bez-licence.jpg');
        expect(doc).not.toContain('javascript:');
        expect(doc).toContain('CC BY 4.0');
        expect(doc).toContain('class="pp-toc"');
    });

    it('a house of the 19th century only keeps its name and full history', () => {
        const data = houseTree();
        const doc = buildHousePageDocument(data, houseOf(data, OLD_HOUSE_ID), null, opts);
        expect(doc).toContain('1795');
        expect(doc).toContain('Drahobud');
        expect(buildHousePage(data, houseOf(data, OLD_HOUSE_ID), null, 'file', opts)).toContain('Na Mlýnku');
    });

    it('names the file after the town and the house', () => {
        const data = houseTree();
        expect(housePageFileName(houseOf(data, HOUSE_ID))).toBe('belokamen-cp-16.html');
    });
});

describe('house page — the building (spec 145 T1)', () => {
    const TOWN = { id: 'A0002', place: { id: 'L0001', name: 'Bělokamen' }, text: '', passed: [], manual: [], archiveOnly: [], maps: [], unknown: [] };
    const section = (html: string): string => {
        const at = html.indexOf('id="hp-sec-look"');
        return at < 0 ? '' : html.slice(at, html.indexOf('</section>', at));
    };
    const count = (html: string, text: string): number => html.split(text).length - 1;

    /** The full look: its text, a picture of the house, the town's pictures and field names, the check: a source. */
    function fullLook(): HouseResearch {
        const r = fullResearch();
        r.look = {
            text: 'Zděné přízemní stavení se dvěma okny do návsi.', certainty: 'probable', origin: 'research',
            images: [{ url: 'https://example.org/dum.jpg', license: 'CC BY 4.0', credit: 'Archiv Brodek' }],
        };
        r.lookCheck = { next: 'source', text: 'pozemková kniha popisuje stavení podrobněji', task: 'T0002', at: '2026-11-27', origin: 'research' };
        r.lookTask = true;
        r.state = 'queued';
        r.town = {
            ...TOWN,
            pictures: [{ id: 'i1', url: 'https://commons.example.org/naves.jpg', license: 'CC BY-SA 4.0', credit: 'Jan Brodský', shows: 'Náves od kaple, 1912' }],
            fieldNames: [
                { id: 'f1', name: 'Na Skále', kind: 'samota' },
                { id: 'f2', name: 'Prouzalův mlýn', kind: 'mlýn', house: '16', url: 'https://example.org/mlyn' },
            ],
        };
        return r;
    }

    it('the full look: text with its tag, the house\'s picture, the town\'s pictures under their heading, field names, still researched', () => {
        const data = dataWithSources();
        const html = buildHousePage(data, houseOf(data, HOUSE_ID), fullLook(), 'app', { ...opts, look: true });
        const look = section(html);
        expect(look).toContain('Zděné přízemní stavení');
        expect(look).toMatch(/hp-look">[^<]*<span class="hp-otag hp-otag--guess">probable</);
        expect(look).toContain('<img class="hp-img" src="https://example.org/dum.jpg"');
        // The town's pictures: what they show, author and licence, a link out, a lazy picture with no referrer.
        expect(look).toContain('<h3 class="hp-h3">Pictures of the town</h3>');
        expect(look).toMatch(/<img class="hp-img" src="https:\/\/commons\.example\.org\/naves\.jpg" alt="Náves od kaple, 1912" loading="lazy" referrerpolicy="no-referrer">/);
        expect(look).toContain('Jan Brodský · CC BY-SA 4.0 · <a href="https://commons.example.org/naves.jpg" target="_blank" rel="noopener noreferrer">commons.example.org ↗</a>');
        // The field names: this house's first and marked, its number, a link where there is one.
        expect(look).toContain('<h3 class="hp-h3">Field names</h3>');
        expect(look.indexOf('Prouzalův mlýn')).toBeLessThan(look.indexOf('Na Skále'));
        expect(look).toMatch(/hp-fn--this"><span class="hp-fn"><a href="https:\/\/example\.org\/mlyn"[^>]*>Prouzalův mlýn ↗<\/a><\/span><span class="hp-ql-s">mlýn · at no\. 16</);
        // The rest of the town's (1211): under their own heading with their count, on one line, no kind.
        expect(look).toContain('<h3 class="hp-h3">Field names of the town (1)</h3><p class="hp-fns-town"><span class="hp-fn">Na Skále</span></p>');
        expect(look).not.toContain('samota');
        // The check: still researched, its task in the queue; no "not known".
        expect(look).toContain('The look of the house is still being researched: pozemková kniha popisuje stavení podrobněji. Its task is in the research queue.');
        expect(look).not.toContain('not known');
        expect(look).not.toContain('house-attach');
    });

    it('the field names (1211): those at this house as rows first in their order, the rest of the town on one muted line in theirs, in four languages', () => {
        const data = dataWithSources();
        const r = fullLook();
        r.town = { ...r.town!, fieldNames: [
            { id: 'f1', name: 'Na Skále', kind: 'samota' },
            { id: 'f2', name: 'Prouzalův mlýn', kind: 'mlýn', house: '16', url: 'https://example.org/mlyn' },
            { id: 'f3', name: 'Za Humny', kind: 'pole' },
            { id: 'f4', name: 'Horní louka', kind: 'louka', house: '16' },
            { id: 'f5', name: 'U Kříže', kind: 'trať', house: '7', url: 'https://example.org/kriz' },
        ] };
        const at = (lang: Language) => {
            setLanguage(lang);
            return section(buildHousePage(data, houseOf(data, HOUSE_ID), r, 'app', { ...opts, lang, look: true }));
        };
        const look = at('en');
        const rows = look.slice(look.indexOf('hp-fns"'), look.indexOf('hp-fns-town'));
        expect(rows.match(/hp-fn--this/g)).toHaveLength(2);
        expect(rows.indexOf('Prouzalův mlýn')).toBeLessThan(rows.indexOf('Horní louka'));
        expect(rows).toContain('louka · at no. 16');
        expect(look.indexOf('<h3 class="hp-h3">Field names</h3>')).toBeLessThan(look.indexOf('Field names of the town (3)'));
        const line = look.slice(look.indexOf('<p class="hp-fns-town">'));
        expect(line).toMatch(/^<p class="hp-fns-town"><span class="hp-fn">Na Skále<\/span> · <span class="hp-fn">Za Humny<\/span> · <span class="hp-fn"><a href="https:\/\/example\.org\/kriz"[^>]*>U Kříže ↗<\/a><\/span><\/p>/);
        for (const kind of ['samota', 'pole', 'trať', 'at no. 7']) expect(look).not.toContain(kind);
        // Nothing at this house: the town's line alone.
        r.town = { ...r.town!, fieldNames: r.town!.fieldNames!.filter(f => f.house !== '16') };
        const only = at('en');
        expect(only).not.toContain('hp-fn--this');
        expect(only).not.toContain('<h3 class="hp-h3">Field names</h3>');
        expect(only).toContain('Field names of the town (3)');
        expect(at('cs')).toContain('Pomístní jména obce (3)');
        expect(at('de')).toContain('Flurnamen des Ortes (3)');
        expect(at('pl')).toContain('Nazwy terenowe miejscowości (3)');
        setLanguage('en');
    });

    it('the task of the look done: no more "still researched"', () => {
        const data = dataWithSources();
        const r = fullLook();
        r.state = 'done';
        const look = section(buildHousePage(data, houseOf(data, HOUSE_ID), r, 'app', { ...opts, look: true }));
        expect(look).toContain('Zděné přízemní stavení');
        expect(look).not.toContain('still being researched');
    });

    it('none: only the one item of what is not known (not the check\'s text), once on the page, Attach material… and the steps by hand', () => {
        const data = dataWithSources();
        const r = fullResearch();
        r.look = undefined;
        r.lookCheck = { next: 'none', text: 'žádný volný obrázek ani popis', at: '2026-11-27', origin: 'research' };
        r.unknown.push({ id: 'u9', text: 'podoba: víc automaticky nejde – žádný volný obrázek ani popis (ruční krok o1)', question: null, about: 'look' });
        r.manual = [{ id: 'o1', what: 'Indikační skica k. ú. Bělokamen, list 2', url: 'https://archiv.example.org/skica', why: 'stáhnout a přiložit k domu' }];
        const attach = '<button type="button" class="hp-mini house-attach">Attach material…</button>';
        const html = buildHousePage(data, houseOf(data, HOUSE_ID), r, 'app', { ...opts, look: true, app: { lookAttachHtml: attach } });
        const look = section(html);
        // A sentence for a person in the section's note style (1214): no working label, no id of a step by hand.
        expect(count(html, 'automaticky nejde')).toBe(1);
        expect(look).toContain('<span class="hp-look-unk-t">Víc automaticky nejde – žádný volný obrázek ani popis</span>');
        expect(look).not.toContain('hp-qt');
        expect(look).not.toContain('o1');
        expect(look).not.toContain('What the house looked like is not known.');
        expect(count(look, 'žádný volný obrázek ani popis')).toBe(1);
        // The other unknown stays in What is not known.
        expect(html.slice(html.indexOf('id="hp-sec-unknown"'))).toContain('Kdo dům držel 1912–1913?');
        expect(look).toContain(attach);
        expect(look).toContain('<a href="https://archiv.example.org/skica" target="_blank" rel="noopener noreferrer">Indikační skica k. ú. Bělokamen, list 2 ↗</a>');
        expect(look).toContain('stáhnout a přiložit k domu');
    });

    it('a researched house without a look: the general sentence with house.look; nothing without it, nothing without a research', () => {
        const data = dataWithSources();
        const r = fullResearch();
        r.look = undefined;
        const attach = '<button type="button" class="hp-mini house-attach">Attach material…</button>';
        const look = section(buildHousePage(data, houseOf(data, HOUSE_ID), r, 'app', { ...opts, look: true, app: { lookAttachHtml: attach } }));
        expect(look).toContain('<p class="hp-note hp-look-unk">What the house looked like is not known.</p>');
        expect(look).toContain(attach);
        // Without the feature the section stays out; a house still at work says nothing either.
        expect(section(buildHousePage(data, houseOf(data, HOUSE_ID), r, 'app', { ...opts, app: { lookAttachHtml: attach } }))).toBe('');
        expect(section(buildHousePage(data, houseOf(data, HOUSE_ID), { ...r, state: 'running' }, 'app', { ...opts, look: true }))).toBe('');
        expect(section(buildHousePage(data, houseOf(data, HOUSE_ID), null, 'app', { ...opts, look: true }))).toBe('');
        // An older research's look shows without the feature.
        expect(section(buildHousePage(data, houseOf(data, HOUSE_ID), fullResearch(), 'app', opts))).toContain('Zděné přízemní stavení');
    });

    it('the saved file: pictures from the web by default with their captions, no buttons, no names of people (T8)', () => {
        vi.useFakeTimers();
        vi.setSystemTime(HOUSE_NOW);
        try {
            const data = dataWithSources();
            const look = section(buildHousePageDocument(data, houseOf(data, HOUSE_ID), fullLook(), { ...opts, look: true }));
            expect(look).toContain('<img class="hp-img hp-img--web" src="https://example.org/dum.jpg" alt=""');
            expect(look).toContain('<img class="hp-img hp-img--web" src="https://commons.example.org/naves.jpg" alt=""');
            expect(look).toContain('hp-figs--img');
            // The caption and the link stay beside the picture (without the network they say what it is).
            expect(look).toContain('Archiv Brodek · CC BY 4.0');
            expect(look).toContain('commons.example.org ↗');
            expect(look).not.toContain('<button');
            // The same with webPhotos true.
            expect(section(buildHousePageDocument(data, houseOf(data, HOUSE_ID), fullLook(), { ...opts, look: true, webPhotos: true }))).toBe(look);
        } finally {
            vi.useRealTimers();
        }
    });

    it('the saved file with Link only: links instead of pictures, no buttons, no names of people', () => {
        vi.useFakeTimers();
        vi.setSystemTime(HOUSE_NOW);
        try {
            const data = dataWithSources();
            const r = fullLook();
            const doc = buildHousePageDocument(data, houseOf(data, HOUSE_ID), r, { ...opts, look: true, webPhotos: false, app: { lookAttachHtml: '<button class="house-attach">x</button>' } });
            const look = section(doc);
            expect(look).toContain('Pictures of the town');
            expect(look).toContain('Náves od kaple, 1912');
            expect(look).toContain('commons.example.org ↗');
            expect(look).toContain('Prouzalův mlýn');
            expect(doc).not.toMatch(/<img[^>]+src="https?:/);
            expect(look).not.toContain('hp-figs--img');
            expect(look).toContain('Archiv Brodek · CC BY 4.0');
            expect(look).not.toContain('<button');
            expect(doc).not.toContain(LIVING_NAME);
            // The not known state in the file: its sentence, no button.
            const none = fullResearch();
            none.look = undefined;
            const noneLook = section(buildHousePageDocument(data, houseOf(data, HOUSE_ID), none, { ...opts, look: true }));
            expect(noneLook).toContain('What the house looked like is not known.');
            expect(noneLook).not.toContain('<button');
        } finally {
            vi.useRealTimers();
        }
    });

    it('all four languages name the pictures and field names of the town', () => {
        const data = dataWithSources();
        const want = { cs: ['Obrázky obce', 'Pomístní jména', 'u čp. 16'], en: ['Pictures of the town', 'Field names', 'at no. 16'],
            de: ['Bilder des Ortes', 'Flurnamen', 'bei Nr. 16'], pl: ['Obrazy miejscowości', 'Nazwy terenowe', 'przy nr 16'] } as const;
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            const look = section(buildHousePage(data, houseOf(data, HOUSE_ID), fullLook(), 'app', { ...opts, lang, look: true }));
            for (const w of want[lang]) expect(look, `${lang}: ${w}`).toContain(w);
        }
    });
});

describe('house page — the house\'s portrait (spec 145 T14 §1, §6, §9)', () => {
    const SHA = 'a'.repeat(64);
    const PORTRAIT = 'data:image/jpeg;base64,QUJD';
    const hero = (html: string): string => {
        const at = html.indexOf('id="hp-sec-facts"');
        return at < 0 ? '' : html.slice(html.lastIndexOf('<header', at), html.indexOf('</header>', at));
    };
    const look = (html: string): string => {
        const at = html.indexOf('id="hp-sec-look"');
        return at < 0 ? '' : html.slice(at, html.indexOf('</section>', at));
    };
    const withPortrait = (source?: NonNullable<StromData['houses']>[string]['portraitSource']): StromData => {
        const data = houseTree();
        data.houses = { ...(data.houses ?? {}), [HOUSE_ID]: { ...(data.houses?.[HOUSE_ID] ?? {}), portrait: PORTRAIT, ...(source ? { portraitSource: source } : {}) } };
        return data;
    };
    const researchSource = {
        by: 'auto' as const, from: { kind: 'research' as const, file: 'I0007', sha: SHA }, region: { x: 0.1, y: 0, w: 0.8, h: 1 },
        credit: 'Archiv Brodek', license: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Dum.jpg',
    };
    const app = (extra: Record<string, unknown> = {}) => ({ stateHtml: '', materialActionsHtml: '', canEdit: true, ...extra });

    it('state 1: the portrait with its zoom, the automatic one titled, the line of its source opening a new window', () => {
        const data = withPortrait(researchSource);
        const h = hero(buildHousePage(data, houseOf(data, HOUSE_ID), houseResearch(), 'app', { ...opts, app: app() }));
        expect(h).toContain('pp-hero--photo');
        expect(h).toMatch(/<button type="button" class="pp-portrait" data-pp-zoom aria-label="[^"]+" title="[^"]+">/);
        expect(h).toContain('pp-portrait-zoom');
        expect(h).toContain('<p class="hp-portrait-by">Archiv Brodek · CC BY-SA 4.0<br><a href="https://commons.wikimedia.org/wiki/File:Dum.jpg" target="_blank" rel="noopener noreferrer">');
        expect(h).toContain('commons.wikimedia.org ↗');
        expect(h).toContain('<div class="pp-hero-main">');
    });

    it('a photo of one\'s own has no line of the source; a chosen one no automatic title; without author and licence the link alone', () => {
        const own = withPortrait({ by: 'user', from: { kind: 'own' }, region: { x: 0, y: 0, w: 1, h: 1 } });
        const hOwn = hero(buildHousePage(own, houseOf(own, HOUSE_ID), null, 'app', { ...opts, app: app() }));
        expect(hOwn).toContain('data-pp-zoom');
        expect(hOwn).not.toContain('hp-portrait-by');
        expect(hOwn).not.toMatch(/data-pp-zoom[^>]+title=/);
        const web = withPortrait({ by: 'user', from: { kind: 'web', url: 'https://example.org/dum.jpg' }, region: { x: 0, y: 0, w: 1, h: 1 } });
        const hWeb = hero(buildHousePage(web, houseOf(web, HOUSE_ID), null, 'app', { ...opts, app: app() }));
        expect(hWeb).toMatch(/<p class="hp-portrait-by"><a href="https:\/\/example\.org\/dum\.jpg"[^>]*>[^<]*example\.org ↗<\/a><\/p>/);
    });

    it('state 2: the little house and "Add house portrait…" only with pictures to cut from and a tree that can change; state 3 the header as before', () => {
        const data = houseTree();
        const pick = hero(buildHousePage(data, houseOf(data, HOUSE_ID), null, 'app', { ...opts, app: app({ portraitPick: true }) }));
        expect(pick).toContain('pp-portrait-col--pick');
        expect(pick.match(/data-hp-act="portrait-pick"/g)?.length).toBe(2);
        expect(pick).toContain('aria-haspopup="dialog"');
        expect(pick).toContain('Add house portrait');
        expect(pick).toContain('<svg viewBox="0 0 16 16" width="44" height="44"');
        for (const a of [app(), app({ portraitPick: true, canEdit: false })]) {
            const h = hero(buildHousePage(data, houseOf(data, HOUSE_ID), null, 'app', { ...opts, app: a }));
            expect(h).toMatch(/^<header class="pp-sec hp-hero" id="hp-sec-facts">/);
            expect(h).not.toContain('pp-portrait');
        }
    });

    it('state 4: a tree that cannot change shows the portrait and its zoom as state 1', () => {
        const data = withPortrait(researchSource);
        const h = hero(buildHousePage(data, houseOf(data, HOUSE_ID), null, 'app', { ...opts, app: app({ canEdit: false }) }));
        expect(h).toContain('data-pp-zoom');
        expect(h).toContain('hp-portrait-by');
        expect(h).not.toContain('data-hp-act');
    });

    it('state 5: the file links the portrait to its light box #obr-hp with the source; a portrait only by its pool address is left out', () => {
        const data = withPortrait(researchSource);
        const doc = buildHousePageDocument(data, houseOf(data, HOUSE_ID), null, opts);
        const h = hero(doc);
        expect(h).toContain('<a class="pp-portrait" href="#obr-hp"');
        expect(h).toContain(`<img class="pp-photo" src="${PORTRAIT}" alt="">`);
        expect(h).not.toContain('data-pp-zoom');
        expect(doc).toContain('<div class="pp-lb hp-lb" id="obr-hp" role="dialog"');
        expect(doc).toMatch(/id="obr-hp"[\s\S]*class="pp-lb-img" src="data:image\/jpeg;base64,QUJD"[\s\S]*Archiv Brodek · CC BY-SA 4\.0 · <a href="https:\/\/commons\.wikimedia\.org/);
        const pooled = houseTree();
        pooled.houses = { [HOUSE_ID]: { portrait: '\u0000sm:p:' + 'b'.repeat(40) } };
        const docPool = buildHousePageDocument(pooled, houseOf(pooled, HOUSE_ID), null, opts);
        expect(docPool).not.toContain('obr-hp');
        expect(hero(docPool)).not.toContain('pp-portrait');
    });

    it('§6: the stored picture is drawn once, from the page\'s preview, with its source; without a preview its caption alone', () => {
        const data = houseTree();
        const r = houseResearch();
        r.look = {
            text: 'Stavení',
            images: [
                { url: 'https://commons.wikimedia.org/wiki/File:Dum.jpg', license: 'CC BY-SA 4.0', credit: 'Archiv Brodek', file: 'I0007', sha: SHA, house: true, taken: true },
                { url: 'https://commons.wikimedia.org/wiki/File:Dum.jpg', license: 'CC BY-SA 4.0', credit: 'Archiv Brodek', house: true },
                { url: 'https://picryl.com/naves.jpg', license: 'CC0', credit: 'Picryl', house: false },
            ],
        };
        const withThumb = look(buildHousePage(data, houseOf(data, HOUSE_ID), r, 'app', {
            ...opts, look: true, app: app(), storedPicture: sha => (sha === SHA ? 'blob:thumb-1' : null),
        }));
        expect(withThumb).toContain('<figure class="hp-fig hp-fig--stored"><img class="hp-img" src="blob:thumb-1" alt="Archiv Brodek">');
        expect(withThumb.split('commons.wikimedia.org ↗').length - 1).toBe(1);
        expect(withThumb).toContain('picryl.com');
        const down = look(buildHousePage(data, houseOf(data, HOUSE_ID), r, 'app', { ...opts, look: true, app: app() }));
        expect(down).toMatch(/<figure class="hp-fig hp-fig--stored"><figcaption>Archiv Brodek · CC BY-SA 4\.0 · <a [^>]+>/);
        const file = look(buildHousePageDocument(data, houseOf(data, HOUSE_ID), r, { ...opts, look: true, storedPicture: () => 'data:image/jpeg;base64,WFla' }));
        expect(file).toContain('src="data:image/jpeg;base64,WFla"');
    });

    it('§8 (D6): the file\'s stored picture by "Web photos in outputs" (off: its caption with the link); its portrait always, false leaves it out', () => {
        const data = withPortrait(researchSource);
        const r = houseResearch();
        r.look = { text: 'Stavení', images: [{ url: 'https://commons.wikimedia.org/wiki/File:Dum.jpg', license: 'CC BY-SA 4.0', credit: 'Archiv Brodek', file: 'I0007', sha: SHA, house: true, taken: true }] };
        const stored = () => 'data:image/jpeg;base64,WFla';
        const on = buildHousePageDocument(data, houseOf(data, HOUSE_ID), r, { ...opts, look: true, storedPicture: stored });
        expect(look(on)).toContain('src="data:image/jpeg;base64,WFla"');
        expect(hero(on)).toContain('href="#obr-hp"');
        const off = buildHousePageDocument(data, houseOf(data, HOUSE_ID), r, { ...opts, look: true, webPhotos: false, storedPicture: stored });
        expect(look(off)).not.toContain('WFla');
        expect(look(off)).toMatch(/<figure class="hp-fig hp-fig--stored"><figcaption>Archiv Brodek · CC BY-SA 4\.0 · <a href="https:\/\/commons\.wikimedia\.org\/wiki\/File:Dum\.jpg" target="_blank" rel="noopener noreferrer">/);
        // The portrait is not a web photo: the saved page keeps it with the switch off.
        expect(hero(off)).toContain('href="#obr-hp"');
        const none = buildHousePageDocument(data, houseOf(data, HOUSE_ID), r, { ...opts, look: true, portrait: false });
        expect(hero(none)).not.toContain('pp-portrait');
        expect(none).not.toContain('obr-hp');
    });

    it('§9: the take-over button only with an address to take; its task instead of it; still with a look check that ended with none (13. 12., A0079)', () => {
        const data = houseTree();
        const r = houseResearch();
        r.look = { text: 'Stavení', images: [{ url: 'https://example.org/dum.jpg', license: 'CC BY 4.0', credit: 'Archiv Brodek', house: true }] };
        const btn = '<button type="button" class="hp-mini" data-hp-act="take-picture">Take</button>';
        const html = (take: unknown, res = r) => look(buildHousePage(data, houseOf(data, HOUSE_ID), res, 'app', { ...opts, look: true, app: app({ lookTake: take }) }));
        expect(html({ button: btn })).toContain(`<div class="hp-acts">${btn}</div>`);
        expect(html(undefined)).not.toContain('take-picture');
        expect(html({ state: 'queued' })).toMatch(/<p class="hp-note hp-look-take">[^<]+<\/p>/);
        expect(html({ state: 'queued' })).not.toContain('take-picture');
        expect(html({ state: 'running' })).not.toBe(html({ state: 'queued' }));
        const refused = houseResearch();
        refused.look = r.look;
        refused.lookCheck = { next: 'none', text: 'the licence does not allow it.', at: '2026-11-27', origin: 'research' };
        // Regression (13. 12.): a check of the look with nothing more to look for (`next: 'none'`) is not a refusal to
        // take a picture over; the button stays while there is a picture to take, no sentence of one not taken.
        const nt = html({ button: btn }, refused);
        expect(nt).toContain(`<div class="hp-acts">${btn}</div>`);
        expect(nt).not.toContain('did not take the picture over');
        // A picture already stored: nothing to take.
        const stored = houseResearch();
        stored.look = { text: 'Stavení', images: [...r.look.images, { file: 'I0007', sha: SHA, house: true, taken: true }] };
        expect(html({ button: btn }, stored)).not.toContain('take-picture');
    });
});

describe('house page — looking up the portrait, private pictures, views from the map (spec 145 T15)', () => {
    const SHA = 'b'.repeat(64);
    const PORTRAIT = 'data:image/jpeg;base64,QUJD';
    const hero = (html: string): string => {
        const at = html.indexOf('id="hp-sec-facts"');
        return at < 0 ? '' : html.slice(html.lastIndexOf('<header', at), html.indexOf('</header>', at));
    };
    const look = (html: string): string => {
        const at = html.indexOf('id="hp-sec-look"');
        return at < 0 ? '' : html.slice(at, html.indexOf('</section>', at));
    };
    const app = (extra: Record<string, unknown> = {}) => ({ stateHtml: '', materialActionsHtml: '', canEdit: true, ...extra });
    const privateSource = {
        by: 'auto' as const, from: { kind: 'research' as const, file: 'I0009', sha: SHA }, region: { x: 0, y: 0, w: 1, h: 1 },
        credit: 'Foto Novák', source: 'https://example.org/stavení', private: true as const,
    };
    const withPortrait = (source: NonNullable<StromData['houses']>[string]['portraitSource'], portrait: string | null = PORTRAIT): StromData => {
        const data = houseTree();
        data.houses = { ...(data.houses ?? {}), [HOUSE_ID]: { ...(data.houses?.[HOUSE_ID] ?? {}), ...(portrait ? { portrait } : {}), portraitSource: source } };
        return data;
    };

    it('a portrait for private use: its mark instead of a licence in the app and an own file; only its link in an output for others', () => {
        const data = withPortrait(privateSource);
        const inApp = hero(buildHousePage(data, houseOf(data, HOUSE_ID), houseResearch(), 'app', { ...opts, app: app() }));
        expect(inApp).toContain('Foto Novák · licence unknown · private use');
        const own = hero(buildHousePageDocument(data, houseOf(data, HOUSE_ID), houseResearch(), { ...opts }));
        expect(own).toContain(PORTRAIT);
        expect(own).toContain('licence unknown · private use');
        const out = hero(buildHousePageDocument(data, houseOf(data, HOUSE_ID), houseResearch(), { ...opts, privatePictures: false }));
        expect(out).not.toContain(PORTRAIT);
        expect(out).toContain('<p class="hp-portrait-by hp-portrait-private">Picture for private use only · <a href="https://example.org/stav');
        // A tree sent without it (applyPrivatePictures): the source kept, the picture not — the link the same, the app too.
        const sent = withPortrait(privateSource, null);
        expect(hero(buildHousePage(sent, houseOf(sent, HOUSE_ID), null, 'app', { ...opts, app: app() }))).toContain('hp-portrait-private');
    });

    it('a view from above says so first; a snapshot of a panorama keeps its source link', () => {
        const map = withPortrait({ ...privateSource, private: undefined, view: 'map', credit: 'ČÚZK', license: 'CC BY 4.0' } as never);
        expect(hero(buildHousePage(map, houseOf(map, HOUSE_ID), null, 'app', { ...opts, app: app() }))).toContain('View from above · ČÚZK · CC BY 4.0');
        const snap = withPortrait({ by: 'user', from: { kind: 'own' }, region: { x: 0, y: 0, w: 1, h: 1 }, private: true, source: 'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=50,14', credit: 'Google Street View' });
        const h = hero(buildHousePage(snap, houseOf(snap, HOUSE_ID), null, 'app', { ...opts, app: app() }));
        expect(h).toContain('Google Street View · licence unknown · private use');
        expect(h).toContain('Source: google.com ↗');
    });

    it('a stored picture for private use in an output for others: its caption with the link, no picture', () => {
        const data = houseTree();
        const r = houseResearch();
        r.look = { text: 'Stavení', images: [{ url: 'https://example.org/dum.jpg', credit: 'Foto Novák', file: 'I0009', sha: SHA, house: true, taken: true, private: true }] };
        const stored = () => 'data:image/jpeg;base64,WFla';
        const own = look(buildHousePageDocument(data, houseOf(data, HOUSE_ID), r, { ...opts, look: true, storedPicture: stored }));
        expect(own).toContain('WFla');
        expect(own).toContain('licence unknown · private use');
        const out = look(buildHousePageDocument(data, houseOf(data, HOUSE_ID), r, { ...opts, look: true, storedPicture: stored, privatePictures: false }));
        expect(out).not.toContain('WFla');
        expect(out).toContain('Picture for private use only');
        expect(out).toContain('href="https://example.org/dum.jpg"');
    });

    it('"Portrait not found": the reason alone (the street view is under the header, T28 §2); the search queued or running instead', () => {
        const data = houseTree();
        data.houses = { ...(data.houses ?? {}), [HOUSE_ID]: { ...(data.houses?.[HOUSE_ID] ?? {}), location: { lat: 50.1, lng: 14.2, how: 'manual' } } };
        const r = houseResearch();
        r.pictureSearch = { at: '2026-12-14', found: false, text: 'no free picture' };
        const html = (find: unknown, res = r) => hero(buildHousePage(data, houseOf(data, HOUSE_ID), res, 'app', { ...opts, app: app({ portraitFind: find }) }))
            + look(buildHousePage(data, houseOf(data, HOUSE_ID), res, 'app', { ...opts, look: true, app: app({ portraitFind: find }) }));
        const nf = html({});
        expect(nf).toContain('hp-look-nf');
        expect(nf).toContain('no free picture');
        expect(nf).toContain('Portrait not found: no free picture.');
        expect(nf).not.toContain('data-pano');
        expect(nf).not.toContain('paste-panorama');
        expect(html({ state: 'queued' })).toContain('hp-look-find');
        expect(html({ state: 'queued' })).not.toContain('hp-look-nf');
        // Found, or a portrait already in the tree: nothing of it.
        const found = houseResearch();
        found.pictureSearch = { at: '2026-12-14', found: true };
        expect(html({}, found)).not.toContain('hp-look-nf');
        // Never in a file.
        expect(buildHousePageDocument(data, houseOf(data, HOUSE_ID), r, { ...opts, look: true })).not.toContain('class="hp-look-nf"');
    });

    it('"Portrait not found" and the live search also for a house the research has nothing else of yet', () => {
        const data = houseTree();
        data.houses = { ...(data.houses ?? {}), [HOUSE_ID]: { ...(data.houses?.[HOUSE_ID] ?? {}), location: { lat: 50.1, lng: 14.2, how: 'manual' } } };
        const bare = houseResearch();
        Object.assign(bare, { timeline: [], holders: [], residents: [], passed: [], unknown: [], archiveOnly: [], materials: [], numbers: [] });
        delete bare.look;
        delete bare.location;
        bare.pictureSearch = { at: '2026-12-14', found: false };
        const page = (find: unknown) => buildHousePage(data, houseOf(data, HOUSE_ID), bare, 'app', { ...opts, look: true, app: app({ portraitFind: find }) });
        expect(look(page({}))).toContain('Portrait not found');
        expect(look(page({ state: 'running' }))).toContain('hp-look-find');
        expect(page({})).toContain('hp-look-nf');
        // No look-up said: no section of the building.
        delete bare.pictureSearch;
        expect(page({})).not.toContain('id="hp-sec-look"');
    });

    it('a photo among the materials shows its thumbnail (by its sha), other materials not', () => {
        const data = houseTree();
        const r = houseResearch();
        r.materials = [
            { id: 'M1', kind: 'photo', file: 'dum.jpg', title: 'Stavení 1930', sha: SHA, mime: 'image/jpeg' },
            { id: 'M2', kind: 'document', file: 'smlouva.pdf', title: 'Smlouva', sha: 'c'.repeat(64), mime: 'application/pdf' },
        ];
        const html = buildHousePage(data, houseOf(data, HOUSE_ID), r, 'app', { ...opts, app: app({ materialThumb: (sha: string) => sha === SHA ? 'blob:m1' : 'blob:m2' }) });
        expect(html).toContain('<img class="hp-mat-img" src="blob:m1"');
        expect(html).not.toContain('blob:m2');
    });
});

describe('house page — holders and residents in time, the numbers in brief (1220)', () => {
    /** Residents and holders as the research found them, not in time (1900, 1910, 1921, 1830…). */
    function unordered(): HouseResearch {
        const r = houseResearch();
        r.holders = [
            { id: 'h3', name: 'Lubor Prouzal', from: '1912', to: '1920', sources: [] },
            { id: 'h1', name: 'Svatobor Prouzal', from: '1845', to: '1890', sources: [] },
            { id: 'h2', name: 'Hostivít Prouzal', from: '1890', to: '1912', sources: [] },
        ];
        r.residents = [
            { id: 'r1', name: 'Ctirad Nájemný', from: '1900', sources: [] },
            { id: 'r2', name: 'Dobroslav Podruh', from: '1910', to: '1915', sources: [] },
            { id: 'r3', name: 'Bez Roku', sources: [] },
            { id: 'r4', name: 'Eliška Čeledná', from: '1921', sources: [] },
            { id: 'r5', name: 'Bořivoj Starý', from: '1830', to: '1860', sources: [] },
            { id: 'r6', name: 'Bořena Stará', from: '1830', to: '1850', sources: [] },
            { id: 'r7', name: 'Hořec Druhý', from: '1910', to: '1915', sources: [] },
        ];
        return r;
    }
    const order = (html: string, names: string[]): number[] => names.map(n => html.indexOf(n));
    const increasing = (xs: number[]): boolean => xs.every((x, i) => x >= 0 && (i === 0 || x > xs[i - 1]));
    const residents = ['Bořena Stará', 'Bořivoj Starý', 'Ctirad Nájemný', 'Dobroslav Podruh', 'Hořec Druhý', 'Eliška Čeledná', 'Bez Roku'];
    const holders = ['Svatobor Prouzal', 'Hostivít Prouzal', 'Lubor Prouzal'];

    it('the app and an output list them by "from", on a tie by "to", else as written, those without a year last', () => {
        const data = houseTree();
        const house = houseOf(data, HOUSE_ID);
        for (const mode of ['app', 'file'] as const) {
            const html = buildHousePage(data, house, unordered(), mode, opts);
            const people = html.slice(html.indexOf('id="hp-sec-people"'));
            expect(increasing(order(people, residents)), mode).toBe(true);
            expect(increasing(order(people, holders)), mode).toBe(true);
            // In time, the holders leave no false gap "not known" (1890 follows 1890, 1912 follows 1912).
            expect(people.slice(0, people.indexOf('Lubor Prouzal'))).not.toContain('hp-gap');
        }
    });

    it('a holder within another\'s years leaves no false gap "not known"; a real gap after the latest end stays (1221)', () => {
        const data = houseTree();
        const house = houseOf(data, HOUSE_ID);
        const r = houseResearch();
        r.holders = [
            { id: 'h1', name: 'Svatobor Prouzal', from: '1845', to: '1890', sources: [] },
            { id: 'h2', name: 'Hostivít Prouzal', from: '1870', to: '1880', sources: [] },
            { id: 'h3', name: 'Lubor Prouzal', from: '1890', sources: [] },
            { id: 'h4', name: 'Kvido Stranný', from: '1900', to: '1910', sources: [] },
        ];
        for (const mode of ['app', 'file'] as const) {
            const html = buildHousePage(data, house, r, mode, opts);
            const people = html.slice(html.indexOf('id="hp-sec-people"'));
            expect(people, mode).not.toContain('1880–1890');
        }
        // One without an end held at least from its start: from 1890 to 1900 not known, the only gap.
        const app = buildHousePage(data, house, r, 'app', opts);
        expect(app.match(/class="hp-gap"/g)).toHaveLength(1);
        expect(app).toContain('<tr class="hp-gap"><td class="hp-unk">not known</td><td class="hp-y">1890–1900</td>');
    });

    it('one house number says nothing in brief; two or more do', () => {
        const data = houseTree();
        const house = houseOf(data, HOUSE_ID);
        const sum = (r: HouseResearch): string => {
            const html = buildHousePage(data, house, r, 'app', opts);
            const at = html.indexOf('id="hp-sec-sum"');
            return at < 0 ? '' : html.slice(at, html.indexOf('</section>', at));
        };
        const one = houseResearch();
        one.numbers = [{ id: 'n1', number: '16', sources: [] }];
        expect(sum(one)).not.toMatch(/house numbers?</);
        const two = houseResearch();
        two.numbers = [{ id: 'n1', number: '16', from: '1836', sources: [] }, { id: 'n2', number: '9', to: '1835', sources: [] }];
        expect(sum(two)).toContain('>2<');
        expect(sum(two)).toContain('house numbers<');
    });
});

describe('house page — a row\'s sources by their numbers (spec 145 T33) and the names off the tree in an output (T34 §5)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(HOUSE_NOW);
    });
    afterEach(() => vi.useRealTimers());

    /** Four sources: S0001 (numbers, timeline, Svatobor), S0003 (Lubor), S0005 (Kvido of today), S0006 (Radegunda). */
    function cited(): { data: StromData; r: HouseResearch } {
        const data = dataWithSources();
        data.sources = {
            ...data.sources,
            s5: { id: 's5', title: 'Kniha trhová Bělokamen', refn: 'S0005' },
            s6: { id: 's6', title: 'Soupis duší 1857', refn: 'S0006' },
        } as unknown as StromData['sources'];
        const r = fullResearch();
        r.holders = r.holders.map(h => (h.id === 'h4' ? { ...h, sources: [{ source: 'S0005' }] } : h));
        r.residents = r.residents.map(x => (x.id === 'r1' ? { ...x, sources: [{ source: 'S0006', page: 'f. 3' }] } : x));
        return { data, r };
    }
    const rowOf = (html: string, id: string): string => {
        const at = html.indexOf(`<tr id="hp-row-${id}">`);
        expect(at, id).toBeGreaterThan(0);
        return html.slice(at, html.indexOf('</tr>', at));
    };
    const numberOf = (html: string, title: string): number => {
        const m = html.match(new RegExp(`<div class="hp-sr" id="hp-src-(\\d+)"><b><span class="hp-sr-n">(\\d+)</span>${title}`));
        expect(m, title).not.toBeNull();
        expect(m![1]).toBe(m![2]);
        return Number(m![1]);
    };

    it('the app: each row\'s number links its source in the list, every source of the list numbered in its order', () => {
        const { data, r } = cited();
        const html = buildHousePage(data, houseOf(data, HOUSE_ID), r, 'app', opts);
        expect([numberOf(html, 'Matrika'), numberOf(html, 'Pozemková'), numberOf(html, 'Kniha trhová'), numberOf(html, 'Soupis duší')]).toEqual([1, 2, 3, 4]);
        expect(rowOf(html, 'h1')).toContain('<span class="hp-cites"><a class="hp-cite" href="#hp-src-1" title="Matrika Bělokamen 1820–1860"'
            + ' aria-label="Source 1: Matrika Bělokamen 1820–1860">1</a></span>');
        expect(rowOf(html, 'h3')).toContain('href="#hp-src-2"');
        expect(rowOf(html, 'h4')).toContain('href="#hp-src-3"');
        expect(rowOf(html, 'r1')).toContain('title="Soupis duší 1857, f. 3" aria-label="Source 4: Soupis duší 1857, f. 3">4</a>');
        // A row without a source, or with one the list does not know, carries no number.
        expect(rowOf(html, 'h2')).not.toContain('hp-cite');
        // The app keeps the label of a name off the tree.
        expect(html).toContain('Kvido Stranný <span class="hp-ext-rl">· outside the tree</span></span><span class="hp-cites">');
        expect(html).not.toContain('pp-legend');
    });

    it('one source with two pages is one number, its title naming both; two sources two numbers', () => {
        const { data, r } = cited();
        r.holders = r.holders.map(h => (h.id === 'h1'
            ? { ...h, sources: [{ source: 'S0001', page: 'f. 12' }, { source: 'S0001', page: 'f. 14' }, { source: 'S0006' }] } : h));
        const html = buildHousePage(data, houseOf(data, HOUSE_ID), r, 'app', opts);
        const row = rowOf(html, 'h1');
        expect(row.match(/class="hp-cite"/g)).toHaveLength(2);
        expect(row).toContain('title="Matrika Bělokamen 1820–1860, f. 12, f. 14"');
        expect(row).toContain(`href="#hp-src-${numberOf(html, 'Soupis duší')}"`);
    });

    it('an output counts after its filter: the row it leaves out shifts no number and its source is not listed', () => {
        const { data, r } = cited();
        const html = buildHousePage(data, houseOf(data, HOUSE_ID), r, 'file', opts);
        expect(html).not.toContain('Kvido Stranný');
        expect(html).not.toContain('Kniha trhová');
        expect(html).not.toContain('hp-row-h4');
        expect([numberOf(html, 'Matrika'), numberOf(html, 'Pozemková'), numberOf(html, 'Soupis duší')]).toEqual([1, 2, 3]);
        expect(rowOf(html, 'r1')).toContain('<a class="hp-cite" href="#hp-src-3"');
        expect(html).not.toContain('hp-sr-back');
    });

    it('an output writes a name off the tree in italics, with one legend only over tables of both kinds', () => {
        const { data, r } = cited();
        const house = houseOf(data, HOUSE_ID);
        const html = buildHousePage(data, house, r, 'file', opts);
        expect(rowOf(html, 'r1')).toContain('<span class="hp-ext hp-ext--out">Radegunda Prouzalová</span>');
        expect(html).not.toContain('outside the tree');
        expect(html).not.toContain('hp-ext-rl');
        expect(html).not.toContain('hp-ext-btn');
        const people = html.slice(html.indexOf('id="hp-sec-people"'));
        expect(people.match(/class="pp-legend"/g)).toHaveLength(1);
        expect(people.indexOf('pp-legend')).toBeLessThan(people.indexOf('<table'));
        expect(html).toContain('Names in italics: people from the house&#39;s sources who are not in the family tree.');
        // Only the tree's people, or only others: no legend.
        const tree = cited().r;
        tree.residents = tree.residents.filter(x => x.person);
        expect(buildHousePage(data, house, tree, 'file', opts)).not.toContain('pp-legend');
        const others = cited().r;
        others.holders = [];
        others.residents = others.residents.filter(x => !x.person);
        const only = buildHousePage(data, house, others, 'file', opts);
        expect(only).toContain('hp-ext--out');
        expect(only).not.toContain('pp-legend');
    });

    it('cs, de, pl: the number\'s label and the legend in the language', () => {
        const { data, r } = cited();
        const house = houseOf(data, HOUSE_ID);
        for (const [lang, aria, legend] of [['cs', 'Pramen 1: Matrika', 'Jména kurzívou'], ['de', 'Quelle 1: Matrika', 'Namen kursiv'],
            ['pl', 'Źródło 1: Matrika', 'Imiona kursywą']] as const) {
            const html = buildHousePage(data, house, r, 'file', { ...opts, lang });
            expect(html, lang).toContain(`aria-label="${aria}`);
            expect(html, lang).toContain(legend);
        }
    });
});

describe('house page — "maybe family" and the detail of a row off the tree (spec 145 T34 §2), "Researched from–to" (T35 §6)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(HOUSE_NOW);
    });
    afterEach(() => vi.useRealTimers());

    type Fam = NonNullable<HouseResearch['residents'][number]['family']>;
    /** Radegunda (r1, off the tree) maybe Svatobor's sibling; Kvido (h4) off the tree without a hypothesis. */
    function withFamily(change: Partial<Fam> = {}): { data: StromData; house: TreeHouse; r: HouseResearch } {
        const data = dataWithSources();
        const r = fullResearch();
        const family: Fam = {
            hypothesis: 'H0012', to: 'P0001', relation: 'sibling', certainty: 'medium', text: 'Same surname in the house in 1845.',
            sources: [{ source: 'S0003' }], status: 'open', check: { status: 'none' }, ...change,
        };
        r.residents = r.residents.map(x => (x.id === 'r1' ? { ...x, sources: [{ source: 'S0001', page: 'f. 14' }], family } : x));
        return { data, house: houseOf(data, HOUSE_ID), r };
    }
    const app = (fam: Partial<NonNullable<NonNullable<typeof opts & { app?: unknown }>['app']>> = {}, more: Record<string, unknown> = {}) => ({
        ...opts, app: { family: { canAct: true, agent: true, link: true, ...fam }, ...more },
    });
    const detailOf = (html: string, id: string): string => {
        const at = html.indexOf(`<div class="hp-dt-box" id="hp-dt-${id}">`);
        expect(at, id).toBeGreaterThan(0);
        return html.slice(at, html.indexOf('</td></tr>', at));
    };
    const rowOf = (html: string, id: string): string => {
        const at = html.search(new RegExp(`<tr id="hp-row-${id}"`));
        expect(at, id).toBeGreaterThan(0);
        return html.slice(at, html.indexOf('</tr>', at));
    };

    it('the label by the hypothesis: open "maybe family", rejected, proposed to reject or refuted "outside the tree"; the summary counts the open ones', () => {
        const { data, house, r } = withFamily();
        const html = buildHousePage(data, house, r, 'app', app());
        expect(rowOf(html, 'r1')).toContain('<button type="button" class="hp-ext-btn" aria-expanded="false" aria-controls="hp-dt-r1" data-hp-row="r1">'
            + '<span class="hp-ext-nm">Radegunda Prouzalová</span></button><span class="hp-cites">');
        expect(rowOf(html, 'r1')).toContain('<span class="hp-ext-rl hp-ext-rl--fam">· maybe family <span class="hp-ext-chev" aria-hidden="true">›</span>');
        // A row without a hypothesis opens its detail too, labelled "outside the tree".
        expect(rowOf(html, 'h4')).toContain('data-hp-row="h4"');
        expect(rowOf(html, 'h4')).toContain('<span class="hp-ext-rl">· outside the tree');
        expect(html).toContain('<span class="hp-sec-note">A resident is not the same as an owner. · 1 possible relative outside the tree</span>');
        for (const change of [{ status: 'abandoned' as const }, { proposal: 'abandon' as const }, { check: { status: 'done' as const, outcome: 'refuted' as const } }]) {
            const off = withFamily(change);
            const page = buildHousePage(off.data, off.house, off.r, 'app', app());
            expect(rowOf(page, 'r1'), JSON.stringify(change)).toContain('<span class="hp-ext-rl">· outside the tree');
            expect(page, JSON.stringify(change)).not.toContain('possible relative');
        }
        // Rejected here, its Undo not gone yet: the same.
        const here = buildHousePage(data, house, r, 'app', app({ rejected: new Set(['H0012']) }));
        expect(rowOf(here, 'r1')).not.toContain('maybe family');
    });

    it('the open row: its detail under it with the sources, the research\'s sentence, the follow-up and the actions', () => {
        const { data, house, r } = withFamily();
        const html = buildHousePage(data, house, r, 'app', app({}, { openRow: 'r1' }));
        expect(html).toContain('<tr id="hp-row-r1" class="is-open">');
        expect(rowOf(html, 'r1')).toContain('aria-expanded="true"');
        expect(html).toContain('<tr class="hp-dt"><td colspan="3"><div class="hp-dt-box" id="hp-dt-r1">');
        expect(html.match(/class="hp-dt"/g)).toHaveLength(1);
        const dt = detailOf(html, 'r1');
        expect(dt).toContain('<dt>Sources</dt><dd><span class="hp-src">Matrika Bělokamen 1820–1860, f. 14</span><span class="hp-cites">');
        expect(dt).toContain('<dt>Research</dt><dd>sister · certainty medium<span class="hp-dt-m">to <button type="button" class="pp-link hp-person" data-person-id="svatobor">');
        expect(dt).toContain('based on: <a class="hp-src" href="https://example.org/pk"');
        expect(dt).toContain('<span class="hp-dt-m">Same surname in the house in 1845.</span>');
        expect(dt).toContain('<dt>Follow-up</dt><dd><span class="hp-state"><span class="hs is-text" data-state="none">not done</span>');
        expect(dt).toMatch(/data-hp-act="family-check" data-hp-row="r1" data-hypothesis="H0012">.*research-ai-badge/);
        expect(dt).toContain('data-hp-act="family-add" data-hp-row="r1"');
        expect(dt).toContain('data-hp-act="family-reject" data-hp-row="r1" data-hypothesis="H0012">Reject</button>');
        // The research's card only where it has the hypothesis.
        expect(dt).not.toContain('family-card');
        const card = buildHousePage(data, house, r, 'app', app({ inResearchCard: (p: PersonId, h: string) => p === 'svatobor' && h === 'H0012' }, { openRow: 'r1' }));
        expect(detailOf(card, 'r1')).toContain('data-hp-act="family-card" data-hp-person="svatobor" data-hypothesis="H0012">Show in What the research knows ›</button>');
        // A row without a hypothesis: its sources and Add to the tree… only.
        const h4 = detailOf(buildHousePage(data, house, r, 'app', app({}, { openRow: 'h4' })), 'h4');
        expect(h4).not.toContain('<dt>Research</dt>');
        expect(h4).toContain('family-add');
        expect(h4).not.toContain('family-reject');
    });

    it('Reject only where the research takes the decision from the app; a pairing it waits for in its place (1221)', () => {
        const { data, house, r } = withFamily();
        const none = detailOf(buildHousePage(data, house, r, 'app', app({ reject: false }, { openRow: 'r1' })), 'r1');
        expect(none).not.toContain('family-reject');
        expect(none).toContain('family-add');
        const pairHtml = (h: string) => (h === 'H0012' ? '<div class="prc-foot hp-dt-pair">PAIR</div>' : '');
        const pair = detailOf(buildHousePage(data, house, r, 'app', app({ reject: true, pairHtml }, { openRow: 'r1' })), 'r1');
        expect(pair).toContain('<div class="prc-foot hp-dt-pair">PAIR</div>');
        expect(pair).not.toContain('family-reject');
        // The saved page: neither.
        expect(buildHousePage(data, house, r, 'file', opts)).not.toContain('hp-dt-pair');
    });

    it('the relation in the word of the row\'s sex, the general one when the name says none (1221)', () => {
        const word = (name: string, relation: Fam['relation'], lang: 'en' | 'cs' = 'en'): string => {
            const { data, house, r } = withFamily({ relation });
            r.residents = r.residents.map(x => (x.id === 'r1' ? { ...x, name } : x));
            const dt = detailOf(buildHousePage(data, house, r, 'app', { ...app({}, { openRow: 'r1' }), lang }), 'r1');
            return dt.slice(dt.indexOf('<dt>') + 4).match(/<dd>([^<·]*?) ·/)?.[1] ?? '';
        };
        expect(word('Radegunda Prouzalová', 'sibling')).toBe('sister');
        expect(word('Prouzal Hostivít', 'sibling')).toBe('brother');
        expect(word('Ctibora Prouzalová', 'parent', 'cs')).toBe('matka');
        expect(word('Hostivít Prouzal', 'child', 'cs')).toBe('syn');
        expect(word('Bořena Stará', 'sibling', 'cs')).toBe('sourozenec');
        expect(word('Bořena Stará', 'partner', 'cs')).toBe('partner nebo partnerka');
        expect(word('Ludmila Prouzalová', 'relative', 'cs')).toBe('příbuzný');
    });

    it('the research\'s "why" names its source by the number in the list, never by the research\'s ids (1221)', () => {
        const why = (text: string): string => {
            const { data, house, r } = withFamily({ text });
            const dt = detailOf(buildHousePage(data, house, r, 'app', app({}, { openRow: 'r1' })), 'r1');
            const all = dt.match(/<span class="hp-dt-m">/g) ?? [];
            expect(all.length).toBe(2);
            const at = dt.lastIndexOf('<span class="hp-dt-m">');
            return dt.slice(at, dt.indexOf('</dd>', at));
        };
        // S0001 is source 1 of the list: its number (a link to it) after the sentence; the person's id left out.
        const one = why('S0001 The same surname as Svatobor Prouzal (P0001), in the house in the family\'s time: Radegunda Prouzalová');
        expect(one).toMatch(/^<span class="hp-dt-m">The same surname as Svatobor Prouzal, in the house in the family&#39;s time: Radegunda Prouzalová<span class="hp-cites"><a class="hp-cite" href="#hp-src-\d+"/);
        expect(one).not.toMatch(/S0001|P0001/);
        // A source not in the list: its title; one the tree does not know: nothing.
        const { data } = withFamily();
        data.sources = { ...data.sources, s9: { id: 's9', title: 'Soupis duší 1871', refn: 'S0009' } } as unknown as StromData['sources'];
        const r = withFamily({ text: 'Named in (S0009) and S0042.' }).r;
        const dt = detailOf(buildHousePage(data, houseOf(data, HOUSE_ID), r, 'app', app({}, { openRow: 'r1' })), 'r1');
        expect(dt).toContain('<span class="hp-dt-m">Named in and. (Soupis duší 1871)</span>');
        expect(dt).not.toMatch(/S0009|S0042/);
    });

    it('a tree that cannot be changed (read only, View mode): the detail without actions', () => {
        const { data, house, r } = withFamily();
        const dt = detailOf(buildHousePage(data, house, r, 'app', app({ canAct: false }, { openRow: 'r1' })), 'r1');
        expect(dt).toContain('<dt>Follow-up</dt>');
        expect(dt).not.toContain('hp-dt-acts');
        expect(dt).not.toContain('data-hp-act');
    });

    it('Follow up only for a check not done and with the agent; its states in the words of a house\'s state', () => {
        const page = (change: Partial<Fam>, fam = {}): string => {
            const { data, house, r } = withFamily(change);
            return detailOf(buildHousePage(data, house, r, 'app', app(fam, { openRow: 'r1' })), 'r1');
        };
        expect(page({}, { agent: false })).not.toContain('family-check');
        const queued = page({ check: { status: 'queued', task: 'T0042' } });
        expect(queued).not.toContain('family-check');
        expect(queued).toContain('<span class="hs" data-state="queued">queued</span><span class="hs-code task-code">T0042</span>');
        expect(page({ check: { status: 'running', task: 'T0042' } })).toContain('<span class="hs-pulse" aria-hidden="true"></span>being researched');
        const waiting = page({ check: { status: 'waiting', task: 'T0042' } });
        expect(waiting).toContain('<span class="hs is-wait" data-state="waiting">waiting for an answer</span>'
            + '<button type="button" class="hs-act house-answer" data-question="T0042">Answer</button>');
        const done = page({ check: { status: 'done', at: '2026-12-19', outcome: 'up' } });
        expect(done).toContain('✓</span>done 19 Dec 2026</span><span class="hs-note">certainty raised</span>');
        expect(done).not.toContain('family-check');
        // Refuted: the research proposes to reject it, Reject stays.
        const refuted = page({ proposal: 'abandon', check: { status: 'done', outcome: 'refuted' } });
        expect(refuted).toContain('<span class="hs-note">refuted</span>');
        expect(refuted).toContain('<span class="hp-dt-m">the research proposes to reject it</span>');
        expect(refuted).toContain('family-reject');
        // Rejected: one quiet line in place of the research's block (1221), no follow-up, no Reject.
        const rejected = page({ status: 'abandoned' });
        expect(rejected).toContain('<p class="hp-dt-note">maybe family rejected</p>');
        expect(rejected).not.toContain('<dt>Research</dt>');
        expect(rejected).not.toContain('Same surname');
        expect(rejected).not.toContain('<dt>Follow-up</dt>');
        expect(rejected).not.toContain('family-reject');
        expect(rejected).toContain('family-add');
    });

    it('the person of the hypothesis no longer in the tree says so, without a link', () => {
        const dt = (() => {
            const { data, house, r } = withFamily({ to: 'P0999' });
            return detailOf(buildHousePage(data, house, r, 'app', app({ inResearchCard: () => true }, { openRow: 'r1' })), 'r1');
        })();
        expect(dt).toContain('<span class="hp-dt-m">the person the hypothesis is about is no longer in the tree</span>');
        expect(dt).not.toContain('hp-person');
        expect(dt).not.toContain('family-card');
    });

    it('spec 145 T36: "It is a person of the tree…" on every row off the tree, only with house.residentSame on a tree that can be changed', () => {
        const { data, house, r } = withFamily();
        const act = 'data-hp-act="family-same" data-hp-row="r1">It is a person of the tree…</button>';
        const page = (fam: Record<string, unknown>): string => detailOf(buildHousePage(data, house, r, 'app', app(fam, { openRow: 'r1' })), 'r1');
        expect(page({ same: true })).toContain(act);
        expect(page({})).not.toContain('family-same');
        expect(page({ same: true, canAct: false })).not.toContain('family-same');
        // Without a hypothesis of the family too.
        delete r.residents.find(x => x.id === 'r1')!.family;
        expect(page({ same: true })).toContain(act);
    });

    it('spec 145 T36: a linked row is the person with "linked ›"; its detail says who linked it and why, with Unlink alone', () => {
        const { data, house, r } = withFamily();
        const row = r.residents.find(x => x.id === 'r1')!;
        const person = r.holders.find(h => h.person)!.person!;
        delete row.family;
        row.person = person;
        row.link = { by: 'research', at: '2026-12-21', why: ['name', 'house'] };
        const html = buildHousePage(data, house, r, 'app', app({ same: true }, { openRow: 'r1' }));
        expect(rowOf(html, 'r1')).toContain('hp-person');
        expect(rowOf(html, 'r1')).toContain('· linked <span class="hp-ext-chev"');
        expect(rowOf(html, 'r1')).not.toContain('outside the tree');
        const dt = detailOf(html, 'r1');
        expect(dt).toContain('linked by the research');
        expect(dt).toContain('match: name, a record in this house');
        expect(dt).toContain(`in the record: ${row.name}`);
        expect(dt.match(/data-hp-act="[^"]+"/g)).toEqual(['data-hp-act="family-unlink"']);
        // Linked by hand the same; by the agent (no link said) without its line.
        row.link = { by: 'user', why: [] };
        expect(detailOf(buildHousePage(data, house, r, 'app', app({ same: true }, { openRow: 'r1' })), 'r1')).toContain('linked by hand');
        delete row.link;
        const agent = detailOf(buildHousePage(data, house, r, 'app', app({ same: true }, { openRow: 'r1' })), 'r1');
        expect(agent).not.toContain('linked by');
        expect(agent).toContain('family-unlink');
        // An older research, a tree not to be changed, an output: the person alone, as before.
        for (const h of [buildHousePage(data, house, r, 'app', app({}, { openRow: 'r1' })),
            buildHousePage(data, house, r, 'file', app({ same: true }, { openRow: 'r1' }))]) {
            for (const no of ['hp-lk', 'family-unlink', 'hp-dt-r1']) expect(h, no).not.toContain(no);
        }
        expect(buildHousePage(data, house, r, 'app', app({ same: true, canAct: false }, { openRow: 'r1' }))).not.toContain('family-unlink');
    });

    it('without house.family the page is as before; an output never has the button, the detail, the summary or the window', () => {
        const { data, house, r } = withFamily();
        r.window = { from: 1840, to: 1955, past: 'more', future: 'more' };
        const plain = buildHousePage(data, house, r, 'app', { ...opts, app: { openRow: 'r1' } });
        expect(plain).toContain('Radegunda Prouzalová <span class="hp-ext-rl">· outside the tree</span></span>');
        for (const no of ['hp-ext-btn', 'hp-dt', 'maybe family', 'possible relative', 'hp-win']) expect(plain, no).not.toContain(no);
        const file = buildHousePage(data, house, r, 'file', app({}, { openRow: 'r1', window: { canExtend: true } }));
        for (const no of ['hp-ext-btn', 'hp-dt', 'maybe family', 'possible relative', 'hp-win', 'Researched']) expect(file, no).not.toContain(no);
    });

    it('"Researched 1840–1955" under Holders only with the window; an edge hides its link, a live extension both', () => {
        const page = (w: HouseResearch['window'], win: { canExtend: boolean } | null = { canExtend: true }): string => {
            const { data, house, r } = withFamily();
            if (w) r.window = w;
            return buildHousePage(data, house, r, 'app', { ...opts, app: win ? { window: win } : {} });
        };
        const w = { from: 1840, to: 1955, past: 'more' as const, future: 'more' as const };
        const html = page(w);
        const win = html.slice(html.indexOf('<p class="hp-win">'), html.indexOf('</p>', html.indexOf('<p class="hp-win">')));
        expect(win).toContain('<span>Researched 1840–1955</span>');
        expect(win).toMatch(/data-hp-act="extend" data-dir="past">.*Further.*research-ai-badge/);
        expect(win).toContain('data-dir="future"');
        // Right under the Holders' table, before Residents.
        expect(html.indexOf('<p class="hp-win">')).toBeGreaterThan(html.indexOf('hp-row-h4'));
        expect(html.indexOf('<p class="hp-win">')).toBeLessThan(html.indexOf('hp-row-r1'));
        // No row "not known" before the first holder: outside the window nothing was looked for.
        const holders = html.slice(html.indexOf('<tbody>'));
        expect(holders.indexOf('<tr id="hp-row-h1"')).toBe('<tbody>'.length);
        expect(page(undefined)).not.toContain('hp-win');
        expect(page(w, null)).not.toContain('hp-win');
        expect(page(w, { canExtend: false })).not.toContain('data-hp-act="extend"');
        const past = page({ ...w, past: 'none' });
        expect(past).toContain('Researched 1840–1955 · nothing found earlier');
        expect(past).not.toContain('data-dir="past"');
        expect(past).toContain('data-dir="future"');
        expect(page({ ...w, future: 'none' })).toContain('· nothing found later');
        const both = page({ ...w, past: 'none', future: 'none' });
        expect(both).toContain('· nothing found earlier or later');
        expect(both).not.toContain('data-hp-act="extend"');
        const ext = page({ ...w, extending: { dir: 'past', status: 'running', task: 'T0050' } });
        expect(ext).toContain('Researched 1840–1955 · being extended into the past</span>');
        expect(ext).not.toContain('data-hp-act="extend"');
        expect(page({ ...w, extending: { dir: 'both', status: 'waiting', task: 'T0050' } })).toContain('Researched 1840–1955 · waiting for an answer</span>');
    });

    it('cs, de, pl: the label, the summary by number and the sentence', () => {
        const { data, house, r } = withFamily();
        r.window = { from: 1840, to: 1955, past: 'none', future: 'more' };
        for (const [lang, label, summary, win] of [
            ['cs', '· možná rodina', '1 možný příbuzný mimo strom', 'Zkoumáno 1840–1955 · dřív nic nenalezeno'],
            ['de', '· vielleicht verwandt', '1 möglicher Verwandter außerhalb des Stammbaums', 'Untersucht 1840–1955 · früher nichts gefunden'],
            ['pl', '· może rodzina', '1 możliwy krewny poza drzewem', 'Zbadano 1840–1955 · wcześniej nic nie znaleziono'],
        ] as const) {
            const html = buildHousePage(data, house, r, 'app', { ...app(), lang, app: { ...app().app, window: { canExtend: true } } });
            expect(html, lang).toContain(label);
            expect(html, lang).toContain(summary);
            expect(html, lang).toContain(win);
        }
        const cs = getStringsForLang('cs').houses.page;
        expect([cs.familySummary(3), cs.familySummary(5)]).toEqual(['3 možní příbuzní mimo strom', '5 možných příbuzných mimo strom']);
        const pl = getStringsForLang('pl').houses.page;
        expect([pl.familySummary(3), pl.familySummary(5)]).toEqual(['3 możliwi krewni poza drzewem', '5 możliwych krewnych poza drzewem']);
    });
});

describe('At a glance: the grid as wide as its cells (1221)', () => {
    it('one, two or three cells carry their count, four the plain grid; no empty tinted room', () => {
        const data = dataWithSources();
        // A house of one person (the snapshot of 21. 12.: a house with "1783" and an empty tinted box beside it).
        const base = Object.values(data.persons)[0];
        for (const [id, birthDate] of [['jarohnev', '1783'], ['bezdat', '']] as const) {
            data.persons[id as PersonId] = {
                ...structuredClone(base), id: id as PersonId, firstName: id, parentIds: [], childIds: [], partnerships: [], events: [],
                birthPlace: 'Vranovice', birthAddress: id === 'bezdat' ? 'čp. 45' : 'čp. 44', birthDate, deathPlace: '', deathAddress: '', deathDate: '',
            };
        }
        const seen = new Set<number>();
        for (const h of collectHouses(data)) {
            for (const research of [null, fullResearch()]) {
                const html = buildHousePage(data, h, research, 'app', opts);
                const m = /<div class="(pp-sum[^"]*)">((?:<div class="pp-sum-cell">.*?<\/div>)+)<\/div><\/section>/.exec(html);
                if (!m) continue;
                const n = (m[2].match(/class="pp-sum-cell"/g) ?? []).length;
                seen.add(n);
                expect(m[1], `${h.id}: ${n} cells`).toBe(n < 4 ? `pp-sum pp-sum--${n}` : 'pp-sum');
            }
        }
        expect([...seen].some(n => n < 3), `cells seen: ${[...seen]}`).toBe(true);
    });

    it('the stylesheet has a column count for one and two cells, also on a narrow page', async () => {
        const { PERSON_PAGE_CSS } = await import('../person-page-css.js');
        expect(PERSON_PAGE_CSS).toContain('.pp-sum--2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }');
        expect(PERSON_PAGE_CSS.match(/\.pp-sum--1 \{ grid-template-columns: minmax\(0, 1fr\); \}/g)?.length).toBe(3);
    });
});

describe('house page — how much of a source was read (spec 208 K1)', () => {
    it.each(['app', 'file'] as const)('%s: the research\'s text says it once, no second "nothing found"; a source without a range as before', mode => {
        const data = dataWithSources();
        const r = fullResearch();
        r.passed = [
            { id: 'p1', what: 'Pozemková kniha – read for years 1790–1810; nothing in evidence in what was read', found: false, at: '2026-10-02', range: true },
            { id: 'p2', what: 'Indikační skica 1840', found: false },
        ];
        const html = buildHousePage(data, houseOf(data, HOUSE_ID), r, mode, opts);
        const rows = html.slice(html.indexOf('id="hp-sec-passed"')).split('hp-ql-i').slice(1, 3);
        expect(rows[0]).toContain('nothing in evidence in what was read');
        expect(rows[0]).not.toContain('nothing found');
        expect(rows[0]).toContain('searched');
        expect(rows[1]).toContain('nothing found');
    });
});

describe('house page — a contradiction (spec 208 K2)', () => {
    const base = { stateHtml: '', materialActionsHtml: '', canEdit: true };
    const both = { ...base, contradiction: { reread: true, settle: true } };
    const pageOf = (u: Partial<HouseResearch['unknown'][number]>, app?: object, mode: 'app' | 'file' = 'app'): string => {
        const data = dataWithSources();
        const r = fullResearch();
        r.unknown = [{ id: 'u1', text: 'Rozpor o držiteli', question: null, against: 'p1', source: 'S0003', ...u }];
        const html = buildHousePage(data, houseOf(data, HOUSE_ID), r, mode, { ...opts, ...(app ? { app } : {}) } as never);
        const at = html.indexOf('id="hp-sec-unknown"');
        return html.slice(at, html.indexOf('</section>', at));
    };
    const reads = [{ at: '2026-12-20', from: 1790, to: 1800, found: false, text: 'V zápisech dům není.', source: 'S0003', page: 'fol. 1' }];

    it('offered: Read again… with the AI badge and Settled without a mark; only settled where the agent may not be asked', () => {
        const html = pageOf({ reread: { offer: true, reads: [] } }, both);
        expect(html).toMatch(/data-hp-act="reread" data-unknown="u1">.*research-ai-badge/);
        expect(html).toMatch(/data-hp-act="settle" data-unknown="u1">Settled<\/button>/);
        const device = pageOf({ reread: { offer: true, reads: [] } }, { ...base, contradiction: { reread: false, settle: true } });
        expect(device).not.toContain('data-hp-act="reread"');
        expect(device).toContain('data-hp-act="settle"');
    });

    it('a reading alive says its state instead of the offer; the readings done stand under the text', () => {
        for (const state of ['queued', 'running', 'waiting', 'held'] as const) {
            const html = pageOf({ reread: { offer: true, state, reads } }, both);
            expect(html).toContain(getStringsForLang('en').houses.page.rereadState[state]);
            expect(html).not.toContain('data-hp-act="reread"');
            expect(html).toContain('V zápisech dům není.');
            expect(html).toContain('1790–1800 · not found');
            expect(html).toContain('Pozemková kniha Bělokamen, fol. 1');
        }
    });

    it('settled: the text stays, its day is said and it can be taken back; no offer', () => {
        const html = pageOf({ settled: { at: '2026-12-28' }, reread: { offer: true, reads } }, both);
        expect(html).toContain('Rozpor o držiteli');
        expect(html).toContain('data-hp-act="unsettle"');
        expect(html).not.toMatch(/data-hp-act="(settle|reread)"/);
        expect(html).toContain('hp-settled');
    });

    it('without the feature, in an archive and where nothing may be written: shown, with no button', () => {
        const html = pageOf({ settled: { at: '2026-12-28' }, reread: { offer: true, reads } }, base);
        expect(html).toContain('Rozpor o držiteli');
        expect(html).toContain('hp-settled');
        expect(html).not.toContain('<button');
    });

    it('an output prints the text alone: no button, no reading, no state, nothing of settling (K2.6)', () => {
        const html = pageOf({ question: 'Q0001', reread: { offer: true, state: 'running', reads } }, undefined, 'file');
        expect(html).toContain('Rozpor o držiteli');
        expect(html).not.toMatch(/<button|hp-reread|hp-settled|V zápisech|data-unknown|Q0001/);
    });

    it('an output leaves a settled contradiction out, the house\'s and its town\'s, and never says a question waits in Awaiting action', () => {
        const P = getStringsForLang('en').houses.page;
        const data = dataWithSources();
        const settled = { id: 'u1', text: 'Rozpor o držiteli', question: null, against: 'p1', source: 'S0003', settled: { at: '2026-12-28' } };
        const open = { id: 'u2', text: 'Kdo dům postavil', question: 'Q0001' };
        const look = { id: 'u3', text: 'Jak dům vypadal', question: 'Q0002', about: 'look' as const };
        const build = (unknown: unknown[], town: unknown[], mode: 'app' | 'file'): string => {
            const r = fullResearch();
            r.unknown = unknown as never;
            if (r.town) r.town.unknown = town as never;
            return buildHousePage(data, houseOf(data, HOUSE_ID), r, mode, { ...opts, ...(mode === 'app' ? { app: both } : {}) } as never);
        };
        const townToo = [{ ...settled, id: 'u4', text: 'Rozpor o obci' }];
        const file = build([settled, open, look], townToo, 'file');
        expect(file).not.toMatch(/Rozpor o/);
        expect(file).toContain('Kdo dům postavil');
        expect(file).not.toContain(P.questionNote);
        const app = build([settled, open, look], townToo, 'app');
        expect(app).toContain('Rozpor o držiteli');
        expect(app).toContain(P.questionNote);
        // Nothing else unknown: no empty section and no link to it.
        const none = build([settled], townToo, 'file');
        expect(none).not.toContain('hp-sec-unknown');
        expect(none).not.toContain(P.seeUnknown);
    });

    it('the whole saved page and the page of a ZIP or a gift: the text once, nothing of the reading or the task', () => {
        const data = dataWithSources();
        const r = fullResearch();
        r.unknown = [{ id: 'u1', text: 'Rozpor o držiteli', question: null, against: 'p1', source: 'S0003', reread: { offer: true, state: 'queued', reads } }];
        const doc = buildHousePageDocument(data, houseOf(data, HOUSE_ID), r, { ...opts, app: both } as never);
        const html = typeof doc === 'string' ? doc : JSON.stringify(doc);
        expect(html.split('Rozpor o držiteli')).toHaveLength(2);
        expect(html).not.toMatch(/data-hp-act="(reread|settle|unsettle)"|class="hp-reread|V zápisech dům není|T0100/);
    });
});
