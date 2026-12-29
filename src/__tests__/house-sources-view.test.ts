import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage, setLanguage } from '../strings.js';
import { SOURCE_FIELD_ERRORS, type HouseSourcesList, type RegionSourceRow } from '../house-sources-bridge.js';
import {
    houseSourceFieldErrors, sourceErrorField, sourceFacts, sourceFieldErrorText, sourceGroups, sourceKindLabel, sourceLinkLabel, sourceMeta, sourceName, sourcesNotes, type SourceFields,
} from '../ui/house-sources-view.js';

/** What the list of a region's sources says (spec 210 §1, §2), with invented data. */

const NOW = new Date(2026, 10, 20, 10, 30);
const CAN = { text: false, url: true, years: true, who: false, kind: false, drop: true, delete: false };
const src = (id: string, more: Partial<RegionSourceRow> = {}): RegionSourceRow =>
    ({ id, kind: 'topography', text: `Source ${id}`, who: 'research', origin: 'supplied', can: CAN, ...more });
const list = (sources: RegionSourceRow[], more: Partial<HouseSourcesList> = {}): HouseSourcesList => ({
    rev: '0123456789abcdef', region: { key: 'cz-bohemia', name: 'Bohemia', houses: 14, towns: 6, state: 'found', base: 'list' },
    searched: [], missing: [], sources, ...more,
});
const state = (s: 'found' | 'none' | 'queued' | 'running', base: 'list' | 'guide' = 'list') => ({ region: { key: 'k', name: 'Bohemia', houses: 1, towns: 1, state: s, base } });

beforeEach(() => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    vi.stubGlobal('navigator', { language: 'en' });
    initLanguage('en');
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the groups of the sources', () => {
    it('every kind in its order, the others after them, what does not apply apart', () => {
        const { groups, off } = sourceGroups(list([
            src('a', { kind: undefined }), src('b', { kind: 'numbering' }), src('c', { kind: 'address' }),
            src('d', { dropped: { at: '2026-11-02' } }), src('e', { kind: undefined, invalid: { since: '2026-11-01', why: '' } }),
        ]));
        expect(groups.map(g => g.kind)).toEqual(['address', 'topography', 'cadastre', 'land-registers', 'field-names', 'aerial', 'pictures', 'numbering', undefined]);
        expect(groups[groups.length - 1]!.rows.map(r => r.id)).toEqual(['a']);
        expect(off.map(r => r.id)).toEqual(['d', 'e']);
        expect(sourceKindLabel(undefined)).toBe('Other');
    });

    it('a kind without a source says why: looked for in vain, not looked for yet, only excluded ones', () => {
        const none = (l: HouseSourcesList, kind: string) => sourceGroups(l).groups.find(g => g.kind === kind)!.none;
        const l = list([src('d', { dropped: { at: '2026-11-02' } })], { searched: ['topography', 'pictures'], missing: [{ kind: 'aerial', where: 'the state archive' }] });
        expect(none(l, 'aerial')).toEqual({ text: 'not found: the state archive', add: true });
        expect(none(l, 'pictures')).toEqual({ text: 'not found', add: true });
        expect(none(l, 'cadastre')).toEqual({ text: 'not searched yet', add: false });
        expect(none(l, 'topography')!.text).toBe('the only source is excluded (below)');
        expect(none(list([src('d', { dropped: { at: '2026-11-02' } }), src('e', { dropped: { at: '' } })]), 'topography')!.text).toBe('all sources are excluded (below)');
        // One that stopped answering was excluded by nobody.
        expect(none(list([src('e', { invalid: { since: '2026-11-01', why: '' } })]), 'topography')!.text).toBe('no source applies (the excluded and invalid ones are below)');
    });

    it('none, eight and forty of them: none lost', () => {
        const kinds = ['address', 'topography', 'cadastre', 'land-registers', 'field-names', 'aerial', 'pictures', 'numbering'] as const;
        for (const n of [0, 8, 40]) {
            const { groups, off } = sourceGroups(list(Array.from({ length: n }, (_, i) => src(`s${i}`, { kind: kinds[i % 8] }))));
            expect(groups.reduce((sum, g) => sum + g.rows.length, 0) + off.length).toBe(n);
        }
    });
});

describe('the texts of a source', () => {
    it('the line under it', () => {
        expect(sourceMeta(src('a', { years: '1833–1849' }), NOW)).toBe('1833–1849 · the research goes through it · supplied with the program');
        expect(sourceMeta(src('a', { who: 'person', origin: 'person' }), NOW)).toBe('a person goes through it by hand · added by a person');
        expect(sourceMeta(src('a', { dropped: { at: '2026-11-02', why: 'too broad' } }), NOW)).toBe('excluded by a person on 2 Nov · “too broad”');
        expect(sourceMeta(src('a', { dropped: { at: '' } }), NOW)).toBe('excluded by a person');
        expect(sourceMeta(src('a', { invalid: { since: '2025-11-02', why: 'no answer' } }), NOW)).toMatch(/^invalid since .*2025 · no answer$/);
        // Excluded by a person says more than that it does not answer.
        expect(sourceMeta(src('a', { invalid: { since: '2026-11-02', why: 'x' }, dropped: { at: '2026-11-03' } }), NOW)).toContain('excluded');
    });

    it('its facts: a link only from the address, the language of where it is, why its text stays', () => {
        const facts = sourceFacts(src('a', { url: 'https://example.org/1', openedAt: '2026-11-02' }), NOW);
        expect(facts[0]).toEqual({ label: 'Where', text: 'https://example.org/1', href: 'https://example.org/1' });
        expect(facts.map(f => f.label)).toEqual(['Where', 'Years', 'Gone through by', 'Origin', 'Last opened']);
        expect(facts[1]!.text).toBe('not given');
        expect(facts[3]!.text).toContain('cannot be changed');
        expect(sourceFacts(src('a', { where: 'digitised libraries', lang: 'en' }), NOW)[0]).toEqual({ label: 'Where', text: 'digitised libraries', lang: 'en' });
        expect(sourceFacts(src('a'), NOW).map(f => f.text)).toContain('not opened yet');
        // By hand: the research never opens it, so nothing is said of it.
        const own = sourceFacts(src('a', { who: 'person', origin: 'person', addedAt: '2026-11-02' }), NOW);
        expect(own.map(f => f.text)).toEqual(['not given', 'a person by hand', 'added by a person on 2 Nov']);
    });

    it('the way to the sources: their number when the research says it', () => {
        expect([undefined, 0, 1, 12].map(sourceLinkLabel)).toEqual(['Sources ›', '0 sources ›', '1 source ›', '12 sources ›']);
        setLanguage('cs');
        expect([1, 3, 12].map(sourceLinkLabel)).toEqual(['1 pramen ›', '3 prameny ›', '12 pramenů ›']);
    });
});

it('what is said over the list: the default, an empty one, one being put together', () => {
    expect(sourcesNotes(list([src('a')], state('none')))).toEqual({ building: false, default: true, empty: false, supplied: true });
    expect(sourcesNotes(list([src('a'), src('b', { origin: 'person' })], state('none')))).toMatchObject({ default: false });
    expect(sourcesNotes(list([src('a')]))).toMatchObject({ default: false });
    expect(sourcesNotes(list([], state('none', 'guide')))).toMatchObject({ empty: true });
    expect(sourcesNotes(list([], state('none', 'list')))).toMatchObject({ empty: false });
    expect(sourcesNotes(list([], state('running', 'guide')))).toMatchObject({ building: true, empty: false });
    expect(sourcesNotes(list([src('a')], { building: true }))).toMatchObject({ building: true, default: false });
});

describe('a source written by a person', () => {
    const f = (over: Partial<SourceFields> = {}): SourceFields => ({ kind: 'aerial', text: 'Photos', url: 'https://example.org/a', years: '', who: 'research', ...over });

    it('what is wrong, as the research refuses it', () => {
        expect(houseSourceFieldErrors(f())).toEqual({});
        expect(houseSourceFieldErrors(f({ kind: '', text: ' ' }))).toEqual({ kind: 'kind.missing', text: 'text.empty' });
        const url = (u: string, who: SourceFields['who'] = 'research'): unknown => houseSourceFieldErrors(f({ url: u, who })).url;
        expect(['', 'www.example.org', 'ftp://example.org', 'https://', 'https://jan:x@example.org', 'https://@example.org', `https://example.org/${'a'.repeat(2000)}`].map(u => url(u)))
            .toEqual(['url.missing', 'url.scheme', 'url.scheme', 'url.scheme', 'url.login', 'url.login', 'url.long']);
        expect(url('', 'person')).toBeUndefined();
        expect(url('https://example.org/@name')).toBeUndefined();
        expect(houseSourceFieldErrors(f({ text: 'a'.repeat(1000), years: 'b'.repeat(100) }))).toEqual({});
        expect(houseSourceFieldErrors(f({ text: 'a'.repeat(1001), years: 'b'.repeat(101) }))).toEqual({ text: 'text.long', years: 'years.long' });
    });

    it('the address and years alone: neither the kind, the text nor an address is asked for', () => {
        expect(houseSourceFieldErrors(f({ kind: '', text: '', url: '' }), true)).toEqual({});
        expect(houseSourceFieldErrors(f({ url: 'x' }), true)).toEqual({ url: 'url.scheme' });
    });

    it('each refusal has its field and its words', () => {
        expect(SOURCE_FIELD_ERRORS.map(sourceErrorField)).toEqual(['kind', 'text', 'text', 'url', 'url', 'url', 'url', 'years', null]);
        expect(sourceFieldErrorText('text.long', 'a'.repeat(1001))).toBe('The text is 1 character longer than fits (1000 at most).');
    });

    it('a long text named by its beginning, never cut inside a character', () => {
        expect(sourceName('Short')).toBe('Short');
        const named = sourceName('🏠'.repeat(300));
        expect(named).toBe(`${'🏠'.repeat(117)}…`);
    });
});
