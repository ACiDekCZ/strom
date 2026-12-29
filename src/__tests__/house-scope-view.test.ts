/**
 * Which of a house's sources it is researched for (spec 210 §9): the research's `scope` read and checked, the default
 * without a choice, the sentence that follows it, the estimate, what is sent, and the four languages' numbers.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { houseFeature, houseRequestBody, sanitizeHouseScope, type HouseScopeInfo } from '../house-bridge.js';
import { setResearchDeviceState, type HouseFeature } from '../research-link.js';
import { setLanguage } from '../strings.js';
import type { HouseId } from '../types.js';
import {
    houseScopeArea, houseScopeAsked, houseScopeCount, houseScopeCountText, houseScopeDefault, houseScopeEstimate, houseScopeFirst, houseScopeGroups,
    houseScopeHtml, houseScopeLeft, houseScopeReady, houseScopeStateText, houseScopeWhy, type HouseScopeChoice,
} from '../ui/house-scope-view.js';

const NOW = new Date(2027, 2, 20, 12);
const ZERO = { new: 0, partial: 0, failed: 0, left: 0, passed: 0, unknown: 0, person: 0 };

function info(over: Record<string, unknown> = {}): HouseScopeInfo {
    return sanitizeHouseScope({
        region: { key: 'hanacko', name: 'Hanácko' }, default: 'unpassed', counts: { ...ZERO, new: 1, partial: 1, passed: 1, person: 1 },
        sources: [
            { id: 'hanacko:1', kind: 'cadastre', text: 'Indikační skica', years: '1833', who: 'research', state: 'new', unpassed: true },
            { id: 'hanacko:2', kind: 'topography', text: 'Kronika', lang: 'cs', who: 'research', state: 'partial', unpassed: true, at: '2027-02-03' },
            { id: 'hanacko:3', kind: 'cadastre', text: 'Stabilní katastr', who: 'research', state: 'passed', at: '2026-10-02' },
            { id: 'hanacko:4', text: 'Zápisky ze spolku', who: 'person', state: 'new' },
        ],
        estimate: { base: { minutes: 10, usd: 1 }, perSource: { minutes: 5, usd: 0.5 }, measured: true }, ...over,
    })!;
}
const choice = (over: Partial<HouseScopeChoice>): HouseScopeChoice => ({ open: false, which: 'unpassed', what: 'house', picked: new Set(), ...over });

afterEach(() => setLanguage('en'));

describe('scope read from the research', () => {
    it('drops a bad source, not the rest; nothing without a default, counts or an estimate', () => {
        const got = info({
            sources: [{ id: 'a', text: 'A', who: 'research', state: 'new', unpassed: true }, { id: 'a', text: 'again', state: 'new' },
                { id: 'with space', text: 'x', state: 'new' }, { id: 'b', text: 'B', state: 'found' }, null,
                { id: 'c', text: 'C', kind: 'song', who: 'person', state: 'new', unpassed: true }],
        });
        expect(got.sources).toEqual([
            { id: 'a', text: 'A', who: 'research', state: 'new', unpassed: true }, { id: 'c', text: 'C', who: 'person', state: 'new' }]);
        expect(sanitizeHouseScope({ ...info(), default: 'some' })).toBeUndefined();
        expect(sanitizeHouseScope({ ...info(), estimate: null })).toBeUndefined();
        expect(sanitizeHouseScope(null)).toBeUndefined();
        expect(info({ counts: { new: -1 } }).counts).toEqual(ZERO);
    });

    it('a long text on the limit is never cut inside a character', () => {
        const long = '👩‍🌾é漢'.repeat(150);
        expect(info({ sources: [{ id: 'a', text: long, state: 'new' }] }).sources[0]!.text).toBe(long);
    });
});

describe('the default and its sentence', () => {
    it('a first research: everything with the residents, only what is searched for goes', () => {
        const i = info({ default: 'all' });
        const c = houseScopeDefault(i, false);
        expect(houseScopeFirst(i, false)).toBe(true);
        expect(c).toMatchObject({ open: false, what: 'people' });
        expect(houseScopeArea(i, c, true)).toMatch(/^All sources are gone through: the history/);
        expect(houseScopeArea(i, { ...c, what: 'house' }, true)).toMatch(/not parish registers or censuses/);
        expect(houseScopeAsked(i, c, true)).toEqual({ what: 'people' });
    });

    it('new, unfinished, and both: the sentence says which', () => {
        const say = (counts: object): string => { const i = info({ counts: { ...ZERO, ...counts } }); return houseScopeArea(i, houseScopeDefault(i, true), false); };
        expect(say({ new: 3 })).toBe('Only the 3 new sources added since the last research are gone through; only the house is searched for, not its residents.');
        expect(say({ partial: 1, failed: 1, left: 2 })).toMatch(/^Only the 4 unfinished sources are gone through/);
        expect(say({ new: 3, left: 2 })).toMatch(/^Only sources not gone through: 3 new and 2 unfinished;/);
    });

    it('the numbers in cs and pl', () => {
        const say = (n: number, k: 'new' | 'left'): string => { const i = info({ counts: { ...ZERO, [k]: n } }); return houseScopeArea(i, houseScopeDefault(i, true), false); };
        setLanguage('cs');
        expect(say(1, 'new')).toMatch(/^Projde se jen 1 nový pramen, který přibyl/);
        expect(say(3, 'new')).toMatch(/^Projdou se jen 3 nové prameny, které přibyly/);
        expect(say(5, 'new')).toMatch(/^Projde se jen 5 nových pramenů, které přibyly/);
        expect(say(1, 'left')).toMatch(/^Projde se jen 1 nedokončený pramen: přečtený/);
        expect(say(2, 'left')).toMatch(/^Projdou se jen 2 nedokončené prameny: přečtené/);
        setLanguage('pl');
        expect(say(1, 'new')).toMatch(/^Zostanie przejrzane tylko 1 nowe źródło/);
        expect(say(3, 'new')).toMatch(/^Zostaną przejrzane tylko 3 nowe źródła/);
        expect(say(5, 'new')).toMatch(/^Zostanie przejrzanych tylko 5 nowych źródeł/);
    });

    it('everything gone through: nothing chosen by itself, the choice open and not sendable', () => {
        const i = info({ default: 'none', counts: { ...ZERO, passed: 3 }, sources: [{ id: 'a', text: 'A', state: 'passed' }] });
        const c = houseScopeDefault(i, true);
        expect(c).toMatchObject({ open: true, which: null, what: 'house' });
        expect(c.picked.size).toBe(0);
        expect(houseScopeReady(c)).toBe(false);
        expect(houseScopeWhy(c)).toBe('First choose which sources to go through.');
        expect(houseScopeEstimate(i, c)).toBeNull();
        const html = houseScopeHtml({ info: i, choice: c, first: false, touched: false, now: NOW, failed: false, canAdd: false, neighbours: false });
        expect(html).not.toContain('value="unpassed"');
        expect(html).not.toContain('scope-toggle');
        expect(html.match(/ checked/g)).toHaveLength(1);
    });
});

describe('a choice', () => {
    it('the chosen ones: what is left ticked first, a manual one never offered, an empty choice does not go', () => {
        const i = info();
        const c = { ...houseScopeDefault(i, true), which: 'selected' as const, open: true };
        expect([...c.picked]).toEqual(['hanacko:1', 'hanacko:2']);
        expect(houseScopeAsked(i, c, false)).toEqual({ scope: { kind: 'selected', sources: ['hanacko:1', 'hanacko:2'] }, what: 'house' });
        expect(houseScopeCountText(i, c)).toMatch(/^2 of 3 chosen · 20\smin$/);
        const html = houseScopeHtml({ info: i, choice: c, first: false, touched: true, now: NOW, failed: false, canAdd: true, neighbours: false });
        expect(html).not.toContain('Zápisky ze spolku');
        expect(html).toContain('Sources gone through by hand (1)');
        expect(html).toContain('<span class="hrq-src-text" lang="cs">Kronika</span>');
        const none = choice({ which: 'selected' });
        expect(houseScopeReady(none)).toBe(false);
        expect(houseScopeWhy(none)).toMatch(/^Nothing chosen/);
        expect(houseScopeArea(i, none, false)).toMatch(/^No source is chosen yet/);
    });

    it('everything again counts all the agent can go through; the price only once measured', () => {
        const all = choice({ which: 'all' });
        expect(houseScopeCount(info(), all)).toBe(3);
        expect(houseScopeEstimate(info(), all)).toEqual({ minutes: 25, usd: 2.5 });
        const plain = info({ estimate: { base: { minutes: 10, usd: 1 }, perSource: { minutes: 5, usd: 1 }, measured: false } });
        expect(houseScopeEstimate(plain, all)).toEqual({ minutes: 25, usd: null });
        expect(houseScopeAsked(info(), all, false)).toEqual({ scope: { kind: 'all' }, what: 'house' });
    });

    it('a source is plain text; those without a kind come last', () => {
        const i = info({ sources: [{ id: 'x', text: '<img src=x onerror=1>', state: 'new', unpassed: true }, { id: 'y', kind: 'cadastre', text: 'M', state: 'new', unpassed: true }] });
        expect(houseScopeGroups(i).map(g => g.rows[0]!.id)).toEqual(['y', 'x']);
        const html = houseScopeHtml({ info: i, choice: { ...houseScopeDefault(i, true), open: true }, first: false, touched: false, now: NOW, failed: false, canAdd: false, neighbours: false });
        expect(html).toContain('&lt;img');
        expect(html).not.toContain('<img');
    });
});

describe('how a source stands with the house', () => {
    it('with its day, without one, and by hand', () => {
        const st = (state: string, at?: string): string => houseScopeStateText(info({ sources: [{ id: 'a', text: 'A', state, at }] }).sources[0]!, NOW);
        expect(st('left')).toBe('not reached');
        expect(st('partial', '2027-02-03')).toMatch(/^read only in part .*3/);
        expect(st('unknown', '2027-02-03')).toBe('extent unknown: how much was read is not known');
        expect(houseScopeLeft(info()).map(s => s.id)).toEqual(['hanacko:1', 'hanacko:2', 'hanacko:4']);
    });
});

describe('what is sent', () => {
    it('the scope only to a research that knows it', () => {
        const opts = { scope: { kind: 'unpassed' as const }, what: 'house' as const };
        expect(houseRequestBody('belokamen|16', [], ['house.request.scope'], opts)).toEqual({ house: 'belokamen|16', ...opts });
        expect(houseRequestBody('belokamen|16', [], [], opts)).toEqual({ house: 'belokamen|16' });
    });
});

describe('on a phone or another connected device', () => {
    afterEach(() => setResearchDeviceState(null));
    it('the choice of sources is never there, the request itself stays', () => {
        const features = ['house', 'house.request', 'house.sources', 'house.request.scope', 'house.request.scope.link', 'device.houses'];
        const can = () => ['house.request', 'house.sources', 'house.request.scope', 'house.request.scope.link'].map(f => houseFeature(features, f as HouseFeature));
        expect(can()).toEqual([true, true, true, true]);
        setResearchDeviceState({ origin: 'https://device.test', trees: [], computer: 'Desk', actions: ['agent.bridge'], features });
        expect(can()).toEqual([true, false, false, false]);
        const key = 'lhota|9' as HouseId;
        expect(houseRequestBody(key, [], features, { scope: { kind: 'all' }, what: 'house' })).toEqual({ house: key });
    });
});
