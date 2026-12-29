/** The archives' list and detail as HTML (spec 206 §1, §2, §8): who decided, why, the choices, the states without the research. */
import { afterEach, describe, expect, it } from 'vitest';
import fixture from './fixtures/research-archives.json';
import { sanitizeArchiveItem, sanitizeArchivesList, type ArchiveItem } from '../research-archives.js';
import { setLanguage, strings, type Language } from '../strings.js';
import {
    archiveDetailHtml, archiveRouteText, archiveWho, archiveWhyText, archivesGroupHtml, archivesListHtml, archivesRowsHtml, type ArchivesView,
} from '../ui/archives-settings-view.js';

const AT = new Date(2026, 11, 26, 18, 5).getTime();
const all = [...fixture.list.items, ...fixture.extra] as Record<string, unknown>[];
const item = (key: string, over: Record<string, unknown> = {}): ArchiveItem => sanitizeArchiveItem({ ...structuredClone(all.find(i => i.key === key)!), ...over })!;
const view = (over: Partial<ArchivesView> = {}, lang: Language = 'cs'): ArchivesView => ({
    list: sanitizeArchivesList(fixture.list), at: AT, up: true, failed: null, lang, write: false, ...over,
});
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
const detail = (i: ArchiveItem, over: Partial<ArchivesView> = {}): string => text(archiveDetailHtml(i, view(over)));

afterEach(() => setLanguage('en'));

describe('the list', () => {
    it('who decided each way', () => {
        setLanguage('cs');
        const who = (key: string, over = {}): string => `${archiveRouteText(item(key, over))} / ${archiveWho(item(key, over), 'auto', 'cs')}`;
        expect(who('vzorov')).toBe('Snímky přímo / výchozí cesta');
        expect(who('dfg-viewer')).toBe('Snímky jen ručně / výchozí cesta');
        expect(who('horni-lhotka')).toBe('Snímky jen ručně / rozhodnuto 3. 12. 2026');
        expect(who('familysearch')).toBe('Bez automatického přístupu / podmínky archivu');
        expect(who('podlesi')).toBe('Snímky jen ručně / podmínky zatím neznámé');
        expect(who('vzorov', { route: 'turbo' })).toBe('Cesta v této verzi aplikace neznámá / ');
        expect(archiveWho(item('lhotka', { route: 'manual' }), 'manual', 'cs')).toBe('volba pro archivy bez rozhodnutí');
        expect(archiveWho(item('dfg-viewer'), 'manual', 'cs')).toBe('výchozí cesta');
    });

    it('two groups with counts, the empty one hidden; a search without a result', () => {
        setLanguage('cs');
        const html = archivesRowsHtml(view(), '');
        expect(text(html)).toContain('Používá tento výzkum · 5');
        expect(text(html)).toContain('Ostatní archivy · 3');
        const one = text(archivesRowsHtml(view(), 'horni'));
        expect(one).toContain('Ostatní archivy · 1');
        expect(one).not.toContain('Používá tento výzkum');
        expect(text(archivesRowsHtml(view(), 'zzz'))).toContain('Žádný archiv neodpovídá „zzz“. Archivy přibývají');
        expect(archivesRowsHtml(view(), '<img>')).toContain('&lt;img&gt;');
    });

    it('none used: said on top, one list of all', () => {
        setLanguage('cs');
        const l = sanitizeArchivesList({ ...fixture.list, items: fixture.list.items.map(i => ({ ...i, used: false })) });
        const t = text(archivesListHtml(view({ list: l }), ''));
        expect(t.indexOf('zatím žádný archiv nepoužil')).toBeLessThan(t.indexOf('Archivy bez rozhodnutí'));
        expect(t).toContain('Všechny archivy · 8');
        expect(t).not.toContain('Ostatní archivy');
    });

    it('the research does not run, is busy, is being read', () => {
        setLanguage('cs');
        const down = archivesListHtml(view({ up: false }), '');
        expect(text(down)).toContain('Výzkum neběží. Naposledy známý stav z 26. 12. 2026 v 18:05;');
        expect(down.match(/data-common="[a-z]+"[^>]* disabled/g)).toHaveLength(3);
        expect(text(archivesListHtml(view({ up: false, list: null, at: null }), ''))).toBe('Výzkum neběží. Archivy se ukážou, až výzkum poběží.');
        const busy = text(archivesListHtml(view({ failed: 'busy' }), ''));
        expect(busy).toContain('zaneprázdněný');
        expect(busy).not.toContain('neběží');
        expect(busy).toContain('Ostatní archivy · 3');
        expect(text(archivesListHtml(view({ list: null, at: null }), ''))).toBe(strings.busy.generic);
    });

    it('a common choice this version does not know: none marked', () => {
        expect(archivesListHtml(view({ list: { ...view().list!, common: null } }), '')).not.toContain('aria-checked="true"');
        expect(text(archivesGroupHtml({ used: 5, common: null, open: false }))).toContain('–');
    });
});

describe('the detail', () => {
    it('one reason for each kind', () => {
        setLanguage('cs');
        const w = strings.treeSettings.archives.why;
        expect(archiveWhyText(item('vzorov'))).toBe(w.allowed);
        expect(archiveWhyText(item('lhotka'))).toBe(w.limited);
        expect(archiveWhyText(item('dfg-viewer'))).toBe(w.ai);
        expect(archiveWhyText(item('ahmp'))).toBe(w.slowLetter);
        expect(archiveWhyText(item('trebon'))).toBe(w.selectedOnly);
        expect(archiveWhyText(item('litomerice'))).toBe(`${w.all} ${strings.treeSettings.archives.humanCheck}`);
        expect(archiveWhyText(item('familysearch'))).toBe(w.none);
        expect(archiveWhyText(item('horni-lhotka'))).toBe('Nejmírnější cesta, kterou archiv dovoluje: pomalu, lidským tempem. Jen ručně je to podle rozhodnutí.');
        // AI tools in general: never "by name".
        expect(archiveWhyText(item('dfg-viewer', { reason: { kind: 'robots', refuses: { ai: [] } } }))).toBe(strings.treeSettings.archives.whyAiAny);
        // Open to programs only through a browser: not said to allow a slow pace.
        expect(archiveWhyText(item('lhotka', { archiveAllows: ['browser', 'manual'] }))).toBe(w.terms);
    });

    it('the archive\'s words, source, day and link; a letter without a link', () => {
        setLanguage('cs');
        const lhotka = archiveDetailHtml(item('lhotka'), view());
        expect(text(lhotka)).toContain('„Snímky slouží ke studiu.“ Podmínky užití · ověřeno 20. 12. 2026 · Podmínky archivu ↗');
        expect(lhotka).toContain('target="_blank" rel="noopener noreferrer"');
        expect(archiveDetailHtml(item('ahmp'), view())).not.toContain('<a ');
        expect(detail(item('ahmp'))).toContain('podle odpovědi archivu ze 7. 12. 2026');
        const two = detail(item('dve-vety'));
        expect(two.indexOf('GPTBot')).toBeLessThan(two.indexOf('„Snímky slouží jen k vlastnímu studiu.“'));
        expect(archiveDetailHtml(item('podlesi'), view())).not.toContain('blockquote');
    });

    it('the choices: as Strom chooses or the decision; none by hand only, under a ban, unknown', () => {
        setLanguage('cs');
        const ways = (i: ArchiveItem): string[] => [...archiveDetailHtml(i, view()).matchAll(/name="archives-route" value="(\w+)"( checked)?/g)].map(m => m[1] + (m[2] ? '*' : ''));
        expect(ways(item('vzorov'))).toEqual(['default*', 'direct', 'slow', 'browser', 'manual']);
        expect(ways(item('horni-lhotka'))).toEqual(['default', 'slow', 'browser', 'manual*']);
        for (const key of ['dfg-viewer', 'ahmp', 'trebon', 'litomerice', 'familysearch', 'podlesi', 'dve-vety']) expect(ways(item(key)), key).toEqual([]);
        expect(ways(item('vzorov', { route: 'turbo' }))).toEqual([]);
        expect(detail(item('horni-lhotka'))).toContain('Zapomene rozhodnutí z 3. 12. 2026; strom zvolí pomalu, lidským tempem.');
        expect(detail(item('dfg-viewer'))).toContain('Teď tam čekají 2 úkoly: T0051 Najít oddací zápis');
    });

    it('the browser: not connected under its tile, an agent without one only where the archive allows it', () => {
        setLanguage('cs');
        expect(detail(item('lhotka', { browser: 'not-connected' }))).toContain('Prohlížeč teď není připojený');
        expect(detail(item('lhotka', { browser: 'agent-cannot', agent: 'Codex', allowed: ['slow', 'manual'] }))).toContain('s agentem Codex nejde');
        expect(detail(item('dfg-viewer', { browser: 'agent-cannot', agent: 'Codex' }))).not.toContain('Codex');
    });

    it('the research does not run: the last known state; "can be changed" only where there is something to choose', () => {
        setLanguage('cs');
        const down = strings.treeSettings.archives.downDetail;
        const lhotka = archiveDetailHtml(item('lhotka'), view({ up: false }));
        expect(text(lhotka)).toContain('Výchozí cesta stromu · naposledy známý stav z 26. 12. 2026 v 18:05');
        expect(text(lhotka)).toContain(down);
        expect(lhotka.match(/<input[^>]* disabled/g)).toHaveLength(4);
        for (const key of ['dfg-viewer', 'familysearch', 'podlesi']) expect(detail(item(key), { up: false }), key).not.toContain(down);
    });

    it('an archive that refused access: when and what it answered', () => {
        setLanguage('cs');
        const at = new Date(2026, 11, 24, 9, 30).toISOString();
        const html = detail(item('lhotka', { route: 'manual', refused: { at, answer: '403' } }));
        expect(html).toContain('Archiv přístup odmítl 24. 12. 2026 v 9:30 (web odpověděl „403“).');
        expect(html).not.toContain('Cesta snímků');
        expect(detail(item('lhotka', { route: 'manual', refused: { at, answer: '' } }))).not.toContain('„“');
    });
});

/** B096: what is kept stricter at an archive and why, the way back, a downloader not written yet. */
describe('kept stricter, not written yet', () => {
    const KEPT = { host: 'podlesi.example', level: 'manual', normally: 'restricted', unknown: true, by: 'strom', at: '2026-12-01T10:00:00.000Z', holds: [], back: true };
    const kept = (over: Record<string, unknown> = {}, rest: Record<string, unknown> = {}): ArchiveItem => item('podlesi', { kept: { ...KEPT, ...over }, ...rest });
    const GUESS = 'Zachází s ním jako s archivem s omezením';
    const BACK = 'id="archives-kept-back"';

    it('stored by strom, the terms unknown: what holds, since when, why, and the return by the terminal', () => {
        setLanguage('cs');
        const html = archiveDetailHtml(kept(), view({ back: true }));
        expect(text(html)).toContain('Snímky jen ručně Drží to tak strom od 1. 12. 2026');
        expect(text(html)).toContain('Podmínky tohoto archivu strom nezná. Přísnější cestu si strom uložil sám: tak to tehdy uvedl záznam archivu ve výzkumu nebo stahovač.');
        expect(text(html)).toContain('jako u každého archivu, jehož podmínky nejsou známé');
        expect(text(html)).not.toContain(GUESS);
        expect(html).toContain(`${BACK} data-host="podlesi.example"`);
        expect(detail(kept({ connector: 'podlesi' }))).toContain('tak to přečetl stahovač podlesi.');
        expect(archiveWho(kept(), 'auto', 'cs')).toBe('podmínky zatím neznámé');
    });

    it('no way back where it is not said, on a device, without the running research or its link', () => {
        setLanguage('cs');
        const back = (i: ArchiveItem, over: Partial<ArchivesView> = {}): boolean => archiveDetailHtml(i, view({ back: true, ...over })).includes(BACK);
        expect(back(kept())).toBe(true);
        expect(back(kept({ back: undefined }))).toBe(false);
        expect(back(kept(), { back: false })).toBe(false);
        expect(back(kept(), { up: false })).toBe(false);
        expect(back(kept(), { failed: 'failed' })).toBe(false);
        expect(back(kept({}, { refused: { at: '2026-12-24', answer: '403' } }))).toBe(false);
        // Not milder, a level or a website not known: whatever `back` says.
        for (const over of [{ normally: 'forbidden' }, { normally: 'manual' },
            { normally: 'open' }, { level: 'open' }, { host: 'a b' }]) expect(back(kept(over)), JSON.stringify(over)).toBe(false);
        const phone = view({ back: true, device: true, pc: 'Pracovna' });
        expect(archiveDetailHtml(kept(), phone)).not.toContain(BACK);
        expect(text(archiveDetailHtml(kept(), phone))).toContain('Vrátit k běžnému zacházení jde jen na počítači Pracovna.');
        expect(text(archiveDetailHtml(kept({ back: undefined }), phone))).not.toContain('Vrátit');
    });

    it('held only by a book of the research: offered when the research says so, the book still named; without its word only said', () => {
        setLanguage('cs');
        const holds = [{ by: 'tree', repository: 'S0001', name: 'Ústřední archiv Lhota', recordset: 'B0001', site: 'podlesi.example' }];
        const book = 'Drží to záznam archivu „Ústřední archiv Lhota“ ve výzkumu (jeho kniha na podlesi.example)';
        for (const over of [{ holds }, { holds, by: undefined, at: undefined }]) {
            const html = archiveDetailHtml(kept(over), view({ back: true }));
            expect(html).toContain(`${BACK} data-host="podlesi.example"`);
            expect(text(html)).toContain(book);
            const phone = archiveDetailHtml(kept(over), view({ back: true, device: true, pc: 'Pracovna' }));
            expect(phone).not.toContain(BACK);
            expect(text(phone)).toContain('Vrátit k běžnému zacházení jde jen na počítači Pracovna.');
            const none = archiveDetailHtml(kept({ ...over, back: undefined }), view({ back: true }));
            expect(text(none)).toContain(book);
            expect(text(none)).not.toMatch(/[Vv]rátit/);
        }
    });

    it('set by a person or an agent: only said', () => {
        setLanguage('cs');
        const person = detail(kept({ by: 'person', back: undefined }), { back: true });
        expect(person).toContain('Nastavil to tak člověk 1. 12. 2026');
        expect(person).toContain('Přísnější cestu nastavil člověk.');
        expect(person).not.toMatch(/[Vv]rátit/);
        expect(archiveWho(kept({ by: 'person' }), 'auto', 'cs')).toBe('nastavil člověk');
        expect(detail(kept({ by: 'agent', back: undefined }), { back: true })).not.toMatch(/[Vv]rátit/);
    });

    it('nothing stored, only held: what holds it and that it lasts as long', () => {
        setLanguage('cs');
        const holds = [{ by: 'tree', repository: 'S0001', name: 'Ústřední archiv Lhota', recordset: 'B0001', site: 'podlesi.example' }, { by: 'connector', name: 'lhota' }, { by: 'host' }, { by: 'later' }];
        const html = detail(kept({ by: undefined, at: undefined, back: undefined, holds }), { back: true });
        expect(html).toContain('Drží to záznam archivu „Ústřední archiv Lhota“ ve výzkumu (jeho kniha na podlesi.example), stahovač lhota, web archivu sám (jeho odmítnutí nebo robots.txt) a nastavení na počítači s výzkumem; platí to, dokud to tak je.');
        expect(html).not.toMatch(/[Vv]rátit/);
    });

    it('known terms kept stricter: not said that the terms forbid it', () => {
        setLanguage('cs');
        const i = item('lhotka', { route: 'manual', allowed: ['manual'], archiveAllows: ['manual'], defaultRoute: 'manual', kept: { ...KEPT, unknown: undefined, normally: 'allowed' } });
        const html = detail(i, { back: true });
        expect(html).toContain('Strom s tímto archivem zachází přísněji, než odpovídá jeho podmínkám.');
        expect(html).toContain('podle podmínek archivu. Rozhoduje se v okně výzkumu.');
        expect(html).not.toContain(strings.treeSettings.archives.why.terms);
        expect(archiveWho(i, 'auto', 'cs')).toBe('přísněji než podmínky archivu');
        const none = kept({ level: 'forbidden', back: undefined }, { route: 'none' });
        expect(detail(none)).not.toContain('odle podmínek archivu');
        expect(archiveWho(none, 'auto', 'cs')).toBe('podmínky zatím neznámé');
    });

    it('a downloader not written yet: said, and no way shown as if images came from there', () => {
        setLanguage('cs');
        const unfinished = { connector: 'lhotka', title: 'Lhotka – veřejný katalog' };
        const said = 'Stahovač „Lhotka – veřejný katalog“ není dopsaný: stahování odsud strom zatím neumí.';
        for (const route of ['direct', 'slow', 'browser', 'ask']) {
            const i = item('lhotka', { route, unfinished });
            const html = archiveDetailHtml(i, view({ write: true }));
            expect(text(html), route).toContain(`Zatím bez stahování ${said}`);
            expect(html, route).not.toContain('archives-route');
            expect(text(html), route).toContain(strings.treeSettings.archives.dManual);
            expect(`${archiveRouteText(i)} / ${archiveWho(i, 'auto', 'cs')}`).toBe('Zatím bez stahování / stahovač není dopsaný');
        }
        // By hand only as well: both are said.
        const both = detail(kept({}, { unfinished }));
        expect(both).toContain('Snímky jen ručně Drží to tak strom od 1. 12. 2026');
        expect(both).toContain(said);
        const alone = detail(item('podlesi', { route: 'slow', unfinished: { connector: 'podlesi' } }));
        expect(alone).toContain('Stahovač „podlesi“');
        expect(alone).not.toContain(GUESS);
    });

    it('an older research: as before', () => {
        setLanguage('cs');
        const old = item('podlesi');
        expect('kept' in old || 'unfinished' in old).toBe(false);
        expect(detail(old, { back: true })).toContain(GUESS);
        for (const odd of [null, 'x', 7, []]) expect(item('podlesi', { kept: odd, unfinished: odd })).toEqual(old);
    });

    it('the last known state read back the same; the names are escaped', () => {
        const i = kept({ connector: '<b>x</b>' }, { unfinished: { title: '<img src=x>' } });
        const html = archiveDetailHtml(i, view({ back: true }));
        expect(html).not.toMatch(/<b>x|<img src=x/);
        // Stored and read again as the last known state: the same, only the way back is the running research's word.
        const again = sanitizeArchiveItem(JSON.parse(JSON.stringify(i)))!;
        expect(again.unfinished).toEqual(i.unfinished);
        expect(again.kept).toEqual({ ...i.kept, back: undefined });
        expect('back' in again.kept!).toBe(false);
    });
});

describe('the list by state (spec 211 K4)', () => {
    const base = (over: Record<string, unknown>): Record<string, unknown> => ({ ...fixture.list.items.find(i => i.key === 'dfg-viewer')!, signable: undefined, ...over });
    const at = '2026-12-27T10:22:00Z';
    const items = sanitizeArchivesList({ ...fixture.list, items: [
        base({ key: 'a1', name: 'A1', route: 'direct' }), base({ key: 'a2', name: 'A2', route: 'slow' }), base({ key: 'b1', name: 'B1', route: 'browser' }),
        base({ key: 's1', name: 'S1', route: 'signed', signed: { at } }), base({ key: 's2', name: 'S2', paused: { at, answer: '403', signedAt: at } }),
        base({ key: 's3', name: 'S3', lapsed: { at, signedAt: at } }), base({ key: 'h1', name: 'H1' }), base({ key: 'h2', name: 'H2', refused: { at, answer: '403' } }),
        base({ key: 'h3', name: 'H3', route: 'slow', unfinished: { connector: 'x', title: 'X' } }), base({ key: 'q1', name: 'Q1', route: 'ask' }),
        base({ key: 'n1', name: 'N1', route: 'none' }), base({ key: 'o1', name: 'O1', route: 'teleport' }),
    ] })!;
    const names = (html: string): string[] => [...html.matchAll(/archives-row-title">([^<]*)</g)].map(m => m[1]);
    const chips = (html: string): string[] => [...html.matchAll(/data-state-filter="[^"]*" aria-pressed="[^"]*">([^<]*)<span class="hd-chip-n">(\d+)/g)].map(m => m[1] + m[2]);

    it('each archive in one state, by what applies now; an unknown way only under All', () => {
        setLanguage('cs');
        const v = view({ list: items });
        expect(chips(archivesListHtml(v, ''))).toEqual(['Vše 12', 'Agent sám 2', 'Přes prohlížeč 1', 'Podepsané 3', 'Ručně 3', 'Čeká na rozhodnutí 1', 'Zakázané 1']);
        const of = Object.fromEntries((['agent', 'browser', 'signed', 'hand', 'ask', 'none'] as const).map(s => [s, names(archivesRowsHtml(v, '', s))]));
        expect(of).toEqual({ agent: ['A1', 'A2'], browser: ['B1'], signed: ['S1', 'S2', 'S3'], hand: ['H1', 'H2', 'H3'], ask: ['Q1'], none: ['N1'] });
        const signed = text(archivesRowsHtml(v, '', 'signed'));
        expect(signed).toContain('podpis pozastaven 27. 12. 2026');
        expect(signed).toContain('podpis neplatí od 27. 12. 2026');
    });

    it('no chip of a state nothing is in: no word of a signature; one state alone has no filter', () => {
        setLanguage('cs');
        const html = archivesListHtml(view(), '');
        expect(chips(html)).toEqual(['Vše 8', 'Agent sám 2', 'Ručně 5', 'Zakázané 1']);
        expect(html).not.toMatch(/podp[ie]s/i);
        const alone = { ...items, items: items.items.filter(i => i.key.startsWith('a')) };
        expect(archivesListHtml(view({ list: alone }), '')).not.toContain('data-state-filter');
        // The picked state emptied: it has no chip, the list says so with the way back.
        const gone = archivesListHtml(view({ list: alone }), '', 'hand');
        expect(chips(gone)).toEqual(['Vše 2', 'Agent sám 2']);
        expect(text(gone)).toContain('Stav „Ručně“: žádný archiv. Zrušit filtr');
    });

    it('the search and the state together; the counts stay of the whole list', () => {
        setLanguage('cs');
        const html = archivesListHtml(view({ list: items }), 's2', 'signed');
        expect(names(html)).toEqual(['S2']);
        expect(chips(html)[3]).toBe('Podepsané 3');
        expect(text(archivesRowsHtml(view({ list: items }), '<b>', 'hand'))).toContain('Stav „Ručně“: „&lt;b&gt;“ neodpovídá žádný archiv. Zrušit filtr');
    });
});
