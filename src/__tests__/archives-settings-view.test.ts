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
