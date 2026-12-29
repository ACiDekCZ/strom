/**
 * The wider scope of a signature and the real state of the sources (spec 211, `archives.sign.scope`): what a signature
 * covers in the archive's detail, why a task stays with a person, how a source of houses is gone through and the filter
 * of a region's sources. A research without the feature: the screens as they were. Invented data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/research-archives.json';
import { sanitizeHouseScope } from '../house-bridge.js';
import { sanitizeHouseSource, type HouseSourcesList, type RegionSourceRow } from '../house-sources-bridge.js';
import { archiveSignRowShown, sanitizeArchiveItem, sanitizeArchivesList, sanitizeArchivesStatus, signCovers, signCoversAll, type ArchiveItem } from '../research-archives.js';
import { archiveRevokeReply } from '../research-archives-write.js';
import { sanitizeWaiting } from '../research-link.js';
import { HAND_WHYS, sanitizeByHand, sanitizeSourceRoute, signScopeOn, SOURCE_ROUTES, sourceRouteState, type HandWhy } from '../source-route.js';
import { setLanguage, strings, type Language } from '../strings.js';
import { archiveDetailHtml, type ArchivesView } from '../ui/archives-settings-view.js';
import { archiveSignBodyHtml } from '../ui/archives-sign-view.js';
import { houseScopeStateText } from '../ui/house-scope-view.js';
import { sourceFacts, sourceGroupsIn, sourceMeta, sourcesFilterHtml, sourceState, SOURCE_STATES, sourceStateLabel } from '../ui/house-sources-view.js';
import { byHandText, sourceRouteText } from '../ui/source-route-text.js';

const NOW = new Date(2026, 11, 29, 12, 0);
const LANGS: Language[] = ['en', 'cs', 'de', 'pl'];
const ALL = ['search', 'pages', 'images'];
const KEY = 'dfg-viewer';
const SIGNED = { at: '2026-12-26T09:05:00.000Z' };
const raw = [...fixture.list.items, ...fixture.extra].find(i => i.key === KEY)! as Record<string, unknown>;
const item = (over: Record<string, unknown>): ArchiveItem => sanitizeArchiveItem({ ...structuredClone(raw), ...over })!;
const signed = (over: Record<string, unknown> = {}, more: Record<string, unknown> = {}): ArchiveItem => item({ route: 'signed', by: 'person', signed: { ...SIGNED, ...over }, ...more });
const PAUSED = { at: '2026-12-26T09:05:00.000Z', answer: '403', signedAt: '2026-12-20T08:00:00.000Z' };
const LAPSED = { at: '2026-12-25T09:05:00.000Z', signedAt: '2026-12-20T08:00:00.000Z' };
const view = (over: Partial<ArchivesView> = {}): ArchivesView =>
    ({ list: sanitizeArchivesList(fixture.list), at: NOW.getTime(), up: true, failed: null, lang: 'cs', write: true, scope: true, ...over });
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const detail = (i: ArchiveItem, over: Partial<ArchivesView> = {}): string => text(archiveDetailHtml(i, view(over)));
const A = () => strings.treeSettings.archives;

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); setLanguage('cs'); });
afterEach(() => { vi.useRealTimers(); setLanguage('en'); });

describe('what a signature covers', () => {
    it('read from the research; missing or without a known word: the images alone', () => {
        expect(signCovers(signed({ covers: ALL }).signed)).toEqual(ALL);
        for (const covers of [undefined, [], ['images'], ['letters'], 'search', 7]) {
            const s = signed({ covers }).signed;
            expect(signCovers(s), String(covers)).toEqual(['images']);
            expect(signCoversAll(s)).toBe(false);
        }
        expect(signCoversAll(item({ paused: { ...PAUSED, covers: ALL } }).paused)).toBe(true);
        expect(signCoversAll(item({ lapsed: { ...LAPSED, covers: ALL } }).lapsed)).toBe(true);
    });

    it('new: searching, pages and images; no way to another signature', () => {
        const t = detail(signed({ covers: ALL }), { signable: new Set([KEY]) });
        expect(t).toContain(A().scope.allowed);
        expect(t).not.toContain(A().scope.imagesOnly);
        expect(archiveSignRowShown(signed({ covers: ALL }, { signable: true }), { signable: true, up: true, device: false })).toBe(false);
    });

    it('old: images, the rest by a person; the wider one only where the research offers it, never on a device', () => {
        for (const old of [signed({ covers: ['images'] }, { signable: true }), signed({}, { signable: true })]) {
            const t = detail(old, { signable: new Set([KEY]) });
            expect(t).toContain(A().sAllowed);
            expect(t).toContain(A().scope.imagesOnly);
            expect(archiveDetailHtml(old, view({ signable: new Set([KEY]) }))).toContain('id="archives-own-risk"');
            expect(archiveDetailHtml(old, view({ signable: new Set([KEY]), device: true }))).not.toContain('archives-own-risk');
            expect(archiveDetailHtml(old, view({ signable: new Set([KEY]), up: false }))).not.toContain('archives-own-risk');
        }
        expect(archiveDetailHtml(signed(), view())).not.toContain('archives-own-risk');
    });

    it('paused and lapsed: what it covered', () => {
        for (const over of [{ paused: PAUSED }, { lapsed: LAPSED }]) {
            const [[k, v]] = Object.entries(over);
            expect(detail(item({ [k]: { ...v, covers: ALL } }))).toContain(A().scope.covered);
            expect(detail(item({ [k]: v }))).toContain(A().scope.coveredImages);
        }
    });

    it('a research without the feature: the detail word by word as before', () => {
        for (const i of [signed({ covers: ALL }), signed(), item({ paused: { ...PAUSED, covers: ALL } }), item({ lapsed: LAPSED }), item({})]) {
            const t = detail(i, { scope: undefined });
            for (const s of [A().scope.allowed, A().scope.imagesOnly, A().scope.covered, A().scope.coveredImages]) expect(t).not.toContain(s);
        }
        expect(detail(signed({ covers: ALL }), { scope: undefined })).toContain(A().sAllowed);
        expect(signScopeOn(['archives.app'])).toBe(false);
        expect(signScopeOn(undefined)).toBe(false);
        expect(signScopeOn(['archives.sign.scope'])).toBe(true);
    });

    it('the step and the wait: the wider words with the feature, the signature from before named', () => {
        const step = { page: 'step', checked: false } as const;
        expect(text(archiveSignBodyHtml(item({}), step, 'cs', true))).toContain(A().scope.allowed);
        expect(text(archiveSignBodyHtml(item({}), step, 'cs'))).toContain(A().sAllowed);
        const wait = { page: 'wait', slow: false, before: true } as const;
        expect(text(archiveSignBodyHtml(signed(), wait, 'cs', true))).toContain(A().scope.old.wait);
        expect(text(archiveSignBodyHtml(item({}), wait, 'cs', true))).toContain(A().waitText(item({}).name));
        // Signed for the first time, the tasks still being taken over: no word of a signature from before.
        const first = text(archiveSignBodyHtml(signed({ covers: ALL }), { ...wait, before: false }, 'cs', true));
        expect(first).not.toContain(A().scope.old.wait);
        expect(first).toContain(A().waitTitle);
        expect(text(archiveSignBodyHtml(signed(), { page: 'end', why: 'no-answer' }, 'cs', true))).toContain(A().scope.old.noAnswer);
        expect(text(archiveSignBodyHtml(signed(), { page: 'end', why: 'not-opened' }, 'cs', true))).toContain(A().scope.old.notApplied);
        expect(text(archiveSignBodyHtml(signed(), { page: 'end', why: 'down' }, 'cs', true))).toContain(A().scope.old.down);
    });
});

describe('the tasks a signature moved', () => {
    const sign = (over: Record<string, unknown>) =>
        sanitizeArchivesStatus({ ...fixture.status, sign: { req: 'a1b2c3d4-0001', key: KEY, state: 'signed', at: NOW.toISOString(), ...over } })?.sign;

    it('back to the agent: only at a signature given, only more than none', () => {
        expect(sign({ requeued: 4 })?.requeued).toBe(4);
        for (const bad of [0, -1, '4', null, 1.5]) expect(sign({ requeued: bad })?.requeued, String(bad)).toBeUndefined();
        expect(sign({ state: 'waiting', requeued: 4 })?.requeued).toBeUndefined();
        const note = { key: KEY, kind: 'signed', at: NOW.getTime() } as const;
        expect(detail(signed({ covers: ALL }), { note: { ...note, n: 4 } })).toContain('4 ruční úkoly se vrátily do fronty pro agenta');
    });

    it('back to a person after taking it back: only more than none', () => {
        expect(archiveRevokeReply(200, { item: raw, returned: 2 })).toMatchObject({ ok: true, returned: 2 });
        expect(archiveRevokeReply(200, { item: raw })).toMatchObject({ ok: true, returned: 0 });
        const note = { key: KEY, kind: 'revoked', at: NOW.getTime() } as const;
        expect(detail(item({}), { note: { ...note, n: 2 } })).toContain('2 úkoly se vrátily člověku');
        expect(detail(item({}), { note })).not.toContain('člověku (');
    });
});

describe('why a task stays with a person', () => {
    it('every known word in every language; an unknown one and the choice at a source left out', () => {
        const own = HAND_WHYS.filter(w => w !== 'source');
        for (const lang of LANGS) {
            setLanguage(lang);
            const said = own.map(why => byHandText(sanitizeByHand({ why })!));
            expect(new Set(said).size, lang).toBe(own.length);
            for (const s of said) expect(s).not.toMatch(/undefined|podpis|signature|signed|unterschr|unterzeich/i);
        }
        for (const bad of [{ why: 'moon' }, { why: 'source' }, {}, null, 'terms', ['terms']]) expect(sanitizeByHand(bad)).toBeUndefined();
        expect(sanitizeByHand({ why: 'terms', archive: '<b>' })).toEqual({ why: 'terms' });
    });

    it('kept at the waiting task; an older research says none', () => {
        const task = { id: 'T0001', what: 'Úkol', at: '2026-12-28T08:00:00Z', kind: 'web', section: 'web' };
        expect(sanitizeWaiting([{ ...task, byHand: { why: 'login', archive: 'lhotka' } }], true)[0]!.byHand).toEqual({ why: 'login', archive: 'lhotka' });
        expect(sanitizeWaiting([{ ...task, byHand: { why: 'moon' } }], true)[0]).not.toHaveProperty('byHand');
        expect(sanitizeWaiting([task], true)[0]).not.toHaveProperty('byHand');
    });
});

describe('how a source is gone through', () => {
    const base = { kind: 'topography', text: 'Topografie', who: 'research', origin: 'supplied', can: { text: false, url: true, years: true, who: false, kind: false, drop: true, delete: false } };
    const row = (id: string, more: Record<string, unknown> = {}): RegionSourceRow => sanitizeHouseSource({ ...base, id, ...more })!;
    const list = (sources: RegionSourceRow[]): HouseSourcesList =>
        ({ rev: '0123456789abcdef', region: { key: 'k', name: 'Kraj', houses: 1, towns: 1, state: 'found', base: 'list' }, searched: [], missing: [], sources });
    const off = { dropped: { at: '2026-11-02' } };

    it('each way and each reason has its words, in every language', () => {
        for (const lang of LANGS) {
            setLanguage(lang);
            const ways = SOURCE_ROUTES.map(route => sourceRouteText({ route }));
            // Fast and slow are both the agent.
            expect(new Set(ways).size, lang).toBe(SOURCE_ROUTES.length - 1);
            const whys = HAND_WHYS.map(why => sourceRouteText({ route: 'manual', why }));
            expect(new Set(whys).size, lang).toBe(HAND_WHYS.length);
            for (const why of HAND_WHYS) expect(sourceRouteText({ route: 'none', why })).not.toBe(sourceRouteText({ route: 'manual', why }));
            expect(sourceRouteText({ route: 'manual', sign: 'paused', why: 'terms' })).toBe(A().source.state.paused);
            expect(sourceRouteText({ route: 'manual', sign: 'lapsed', why: 'terms' })).toBe(A().source.state.lapsed);
            expect([...ways, ...whys].join()).not.toContain('undefined');
        }
    });

    it('checked: an unknown way says nothing, a reason only by hand and forbidden', () => {
        expect(sanitizeSourceRoute({ route: 'moon', why: 'terms' })).toEqual({});
        expect(sanitizeSourceRoute({ route: 'browser', why: 'terms', sign: 'paused' })).toEqual({ route: 'browser' });
        expect(sanitizeSourceRoute({ route: 'manual', why: 'moon', sign: 'x', archive: 'lhotka' })).toEqual({ route: 'manual', archive: 'lhotka' });
        expect(sourceRouteText({})).toBe('');
        expect(sanitizeSourceRoute({ route: 'signed', covers: ['pages', 'moon', 'search'] })).toEqual({ route: 'signed', covers: ALL });
        expect(sanitizeSourceRoute({ route: 'signed' })).toEqual({ route: 'signed' });
        expect(sanitizeSourceRoute({ route: 'browser', covers: ['images'] })).toEqual({ route: 'browser' });
    });

    it('signed for images alone: a person goes through it, in every language, still among the signed ones', () => {
        for (const lang of LANGS) {
            setLanguage(lang);
            const by = A().source.state.signedImages;
            expect(by).not.toBe(A().source.state.signed);
            // By what the signature covers, or (a research that does not say it) by who goes through it.
            const said = row('a', { who: 'person', route: 'signed', covers: ['images'] });
            const unsaid = row('b', { who: 'person', route: 'signed' });
            for (const r of [said, unsaid]) {
                expect(sourceMeta(r, NOW)).toContain(by);
                expect(sourceFacts(r, NOW).map(f => f.text)).toContain(by);
                expect(sourceState(r)).toBe('signed');
                expect(houseScopeStateText({ ...r, state: 'new' }, NOW)).toBe(strings.houses.page.unpassedHow(by));
            }
            expect(sourceRouteText({ route: 'signed', covers: ['images'] })).toBe(by);
            for (const r of [row('c', { route: 'signed' }), row('d', { route: 'signed', covers: ALL })]) expect(sourceRouteText(r)).toBe(A().source.state.signed);
        }
    });

    it('the filter: each source in one state, only the states there are, their counts give the whole', () => {
        const rows = [row('a', { route: 'direct' }), row('b', { route: 'slow' }), row('c', { route: 'browser' }), row('d', { route: 'signed' }),
            row('e', { route: 'manual', why: 'login' }), row('f', { route: 'manual', sign: 'paused' }), row('g', { route: 'direct', ...off })];
        const l = list(rows);
        expect(rows.map(sourceState)).toEqual(['agent', 'agent', 'browser', 'signed', 'hand', sourceRouteState({ route: 'manual', sign: 'paused' }), 'dropped']);
        const html = sourcesFilterHtml(l, '');
        const shown = SOURCE_STATES.filter(s => html.includes(`data-state-filter="${s}"`));
        expect(shown).toEqual(SOURCE_STATES.filter(s => rows.some(r => sourceState(r) === s)));
        expect(html).not.toContain(sourceStateLabel('ask'));
        expect(html).not.toContain(sourceStateLabel('none'));
        for (const s of ['ask', 'none'] as const) expect(sourcesFilterHtml(list([...rows, row('x', { route: s })]), '')).toContain(sourceStateLabel(s));
        const seen = shown.flatMap(s => { const g = sourceGroupsIn(l, s); return [...g.groups.flatMap(x => x.rows), ...g.off].map(r => r.id); });
        expect(seen.sort()).toEqual(rows.map(r => r.id).sort());
        // The unfolded one stays in sight.
        expect(sourceGroupsIn(l, 'browser', 'a').groups.flatMap(g => g.rows).map(r => r.id)).toEqual(['a', 'c']);
    });

    it('an older research: no filter, the row and its facts as before', () => {
        const old = row('a');
        expect(sourcesFilterHtml(list([old, row('b', off)]), '')).toBe('');
        const S = strings.houses.regions.src;
        expect(sourceMeta(old, NOW)).toBe([S.who.research, S.origin.supplied].join(' · '));
        expect(sourceFacts(old, NOW).map(f => f.label)).toContain(S.f.who);
        expect(sourceFacts(row('a', { route: 'browser' }), NOW).map(f => f.label)).toContain(A().source.label);
    });

    it('a source of a house: a signed one is chosen and counted, a person\'s one says why', () => {
        const src = (id: string, more: Record<string, unknown>) => ({ id, text: id, who: 'research', state: 'new', unpassed: true, ...more });
        const info = sanitizeHouseScope({
            region: { key: 'k', name: 'Kraj' }, default: 'unpassed', counts: { new: 1, partial: 0, failed: 0, left: 0, passed: 0, unknown: 0, person: 1 },
            sources: [src('kraj:s1', { route: 'signed' }), src('kraj:s2', { who: 'person', unpassed: undefined, route: 'manual', why: 'paid' })],
            estimate: { base: { minutes: 10 }, perSource: { minutes: 5 }, measured: false },
        })!;
        expect(info.sources[0]).toMatchObject({ who: 'research', route: 'signed', unpassed: true });
        expect(houseScopeStateText(info.sources[0]!, NOW)).toBe(strings.houses.req.scope.st.new);
        const why: HandWhy = 'paid';
        expect(houseScopeStateText(info.sources[1]!, NOW)).toBe(strings.houses.page.unpassedHow(sourceRouteText({ route: 'manual', why })));
        expect(houseScopeStateText({ state: 'new', who: 'person' }, NOW)).toBe(strings.houses.page.unpassedPerson);
    });
});
