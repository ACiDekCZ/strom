/**
 * spec 145 T12: the house's story and look in the Houses window's row. `story` / `look` of a row of `GET /houses`
 * ({status, task?}) checked (an unknown value is nothing), and their quiet tags only with `house.storyState`
 * (an older research: nothing new).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { houseStoryLookHtml } from '../ui/house-state-ui.js';
import { sanitizeHouseRow, type HouseListRow } from '../house-bridge.js';
import { setLanguage } from '../strings.js';

afterEach(() => setLanguage('cs'));

const FEATURES = ['house', 'house.storyState'];
const base = { key: 'lhota|14', place: { key: 'lhota', name: 'Lhota' }, house: '14', persons: 2, summary: {} };
const row = (extra: Record<string, unknown>): HouseListRow => sanitizeHouseRow({ ...base, state: 'done', ...extra })!;
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('sanitizeHouseRow: story and look (T12)', () => {
    it('reads status and a live task as the research sends them', () => {
        const r = row({ story: { status: 'draft', task: { state: 'running' } }, look: { status: 'known' } });
        expect(r.storyState).toEqual({ status: 'draft', task: 'running' });
        expect(r.lookState).toEqual({ status: 'known' });
        const q = row({ story: { status: null, task: { state: 'queued' } }, look: { status: 'known', task: { state: 'held' } } });
        expect(q.storyState).toEqual({ status: null, task: 'queued' });
        expect(q.lookState).toEqual({ status: 'known', task: 'held' });
    });

    it('an unknown status or task state is nothing; null on both is nothing', () => {
        const r = row({ story: { status: 'approved', task: { state: 'done' } }, look: { status: 'maybe', task: 'queued' } });
        expect(r.storyState).toBeUndefined();
        expect(r.lookState).toBeUndefined();
        const n = row({ story: { status: null }, look: { status: null } });
        expect(n.storyState).toBeUndefined();
        expect(n.lookState).toBeUndefined();
        expect(row({ story: 'final', look: 7 }).storyState).toBeUndefined();
    });

    it('the task\'s own `look: true` (a look task) is not the row\'s look state', () => {
        const r = sanitizeHouseRow({ ...base, state: 'queued', work: 'house', look: true })!;
        expect(r.look).toBe(true);
        expect(r.lookState).toBeUndefined();
    });

    it('an older research without the fields: no state', () => {
        const r = row({});
        expect(r.storyState).toBeUndefined();
        expect(r.lookState).toBeUndefined();
    });
});

describe('houseStoryLookHtml (T12)', () => {
    it('nothing without `house.storyState` (an older research), even with fields', () => {
        const r = row({ story: { status: 'final' }, look: { status: 'known' } });
        expect(houseStoryLookHtml(r, ['house'])).toBe('');
        expect(houseStoryLookHtml(r, null)).toBe('');
        expect(houseStoryLookHtml(null, FEATURES)).toBe('');
        expect(houseStoryLookHtml(row({}), FEATURES)).toBe('');
    });

    it('maps every situation of the T12 table (cs)', () => {
        setLanguage('cs');
        const cases: [Record<string, unknown>, string][] = [
            [{ story: { status: 'final' } }, 'Vyprávění'],
            [{ story: { status: 'draft' } }, 'Vyprávění – návrh'],
            [{ story: { status: null, task: { state: 'queued' } } }, 'Vyprávění ve frontě'],
            [{ story: { status: 'final', task: { state: 'running' } } }, 'Vyprávění se píše'],
            [{ story: { status: null, task: { state: 'waiting' } } }, 'Vyprávění ve frontě'],
            [{ story: { status: 'draft', task: { state: 'held' } } }, 'Vyprávění ve frontě'],
            [{ look: { status: 'known' } }, 'Podoba'],
            [{ look: { status: 'unknown' } }, 'Podoba – neví se'],
            [{ look: { status: null, task: { state: 'queued' } } }, 'Podoba ve frontě'],
            [{ look: { status: 'unknown', task: { state: 'running' } } }, 'Podoba se hledá'],
            [{ look: { status: 'known', task: { state: 'waiting' } } }, 'Podoba ve frontě'],
            [{ story: { status: 'final' }, look: { status: 'unknown' } }, 'Vyprávění Podoba – neví se'],
        ];
        for (const [extra, want] of cases) expect(text(houseStoryLookHtml(row(extra), FEATURES)), JSON.stringify(extra)).toBe(want);
    });

    it('quiet tags with data for each kind; a running task with its dot', () => {
        const html = houseStoryLookHtml(row({ story: { status: 'draft', task: { state: 'running' } }, look: { status: 'known' } }), FEATURES);
        expect(html).toContain('class="hs-more"');
        expect(html).toContain('class="hs is-muted" data-story="running"><span class="hs-pulse"');
        expect(html).toContain('data-look="known"');
    });

    it('a queued look task the row\'s state already names gives no second tag', () => {
        setLanguage('cs');
        const r = sanitizeHouseRow({ ...base, state: 'queued', work: 'house', look: true })!;
        const withLook: HouseListRow = { ...r, lookState: { status: 'known', task: 'queued' } };
        expect(text(houseStoryLookHtml(withLook, FEATURES))).toBe('Podoba');
        expect(text(houseStoryLookHtml({ ...withLook, lookState: { status: null, task: 'queued' } }, FEATURES))).toBe('');
        expect(text(houseStoryLookHtml({ ...withLook, lookState: { status: null, task: 'running' } }, FEATURES))).toBe('Podoba se hledá');
    });

    it('"Location" for a house with a point: after the story and the look, also with no research row or an older research; none without a point (drobnosti 18. 12.)', () => {
        setLanguage('cs');
        expect(text(houseStoryLookHtml(row({ story: { status: 'draft' }, look: { status: 'known' } }), FEATURES, true))).toBe('Vyprávění – návrh Podoba Poloha');
        expect(text(houseStoryLookHtml(row({}), FEATURES, true))).toBe('Poloha');
        expect(text(houseStoryLookHtml(row({ story: { status: 'final' } }), ['house'], true))).toBe('Poloha');
        expect(houseStoryLookHtml(null, null, true)).toBe('<span class="hs-more"><span class="hs is-muted" data-location="known">Poloha</span></span>');
        expect(houseStoryLookHtml(row({}), FEATURES, false)).toBe('');
        const words: [Parameters<typeof setLanguage>[0], string][] = [['en', 'Location'], ['de', 'Lage'], ['pl', 'Położenie']];
        for (const [lang, want] of words) {
            setLanguage(lang);
            expect(text(houseStoryLookHtml(null, null, true))).toBe(want);
        }
    });

    it('en, de, pl', () => {
        const r = row({ story: { status: 'draft' }, look: { status: null, task: { state: 'running' } } });
        setLanguage('en');
        expect(text(houseStoryLookHtml(r, FEATURES))).toBe('Story – draft Look being researched');
        setLanguage('de');
        expect(text(houseStoryLookHtml(r, FEATURES))).toBe('Erzählung – Entwurf Aussehen wird gesucht');
        setLanguage('pl');
        expect(text(houseStoryLookHtml(r, FEATURES))).toBe('Opowieść – wersja robocza Wygląd w trakcie wyszukiwania');
    });
});
