/**
 * Awaiting action filtered by its tags (spec 180 K2.1–K2.3): several sections at once ("or"), Place × Phase
 * ("and" between them, "or" within), a group with one value alone not offered, the sections kept on the device in
 * the old shape (one value) and the new one (a list), "Letters" in four languages, the place and the phase lasting
 * through the overview's redraws for their bridge and ending with the overview. Invented items only (rod Fíškovi).
 */

import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import type { LiveWaiting } from '../../research-link.js';
import {
    effectiveWaitingSections, filterWaiting, narrowWaiting, waitingGroupOpenByDefault, waitingPhaseTags, waitingPhases, waitingPlaceTags,
} from '../../research-waiting.js';
import { urgentBooksShown } from '../../research-books.js';
import { searchIndex, searchSection } from '../../section-search-filter.js';
import { getStringsForLang, setLanguage, strings } from '../../strings.js';
import { installMiniDom } from '../../__tests__/helpers/mini-dom.js';

const BASE = 'http://127.0.0.1:7777/fis123';
const session = (base = BASE) => ({ bridge: { base } });

type WaitingUi = typeof import('../waiting-filter-ui.js');
type QueueUi = typeof import('../queue-filter-ui.js');
let ui: WaitingUi;
let qui: QueueUi;
beforeAll(async () => {
    ui = await import('../waiting-filter-ui.js');
    qui = await import('../queue-filter-ui.js');
}, 60000);
afterEach(() => {
    ui.resetWaitingFilter();
    setLanguage('en');
});

const FS = { key: 'repo:R0001', name: 'FamilySearch', kind: 'archive' as const };
const MEU = { key: 'repo:R0002', name: 'MěÚ Vzorov', kind: 'office' as const };
const item = (id: string, o: Partial<LiveWaiting>): LiveWaiting => ({ id, what: `Fíškovi ${id}`, kind: 'other', ...o } as LiveWaiting);
const items: LiveWaiting[] = [
    item('T0001', { kind: 'letter', section: 'letter', group: MEU, order: 1 }),
    item('T0002', { kind: 'images', section: 'images', group: FS, order: 2 }),
    item('T0003', { kind: 'images', section: 'images', group: FS, order: 3 }),
    item('T0004', { kind: 'family', section: 'family', order: 4 }),
    item('T0005', { kind: 'letter', section: 'letter', group: MEU, phase: 'sent', order: 5 }),
];
const ids = (list: readonly LiveWaiting[]) => list.map(w => w.id);

describe('several sections at once: "or"', () => {
    it('filters by every section picked; none is all', () => {
        expect(ids(filterWaiting(items, ['images', 'family']))).toEqual(['T0002', 'T0003', 'T0004']);
        expect(ids(filterWaiting(items, []))).toEqual(ids(items));
        // One section, as before.
        expect(ids(filterWaiting(items, 'letter'))).toEqual(['T0001', 'T0005']);
    });

    it('a section whose last item went drops out; the rest stay', () => {
        expect(effectiveWaitingSections(items, ['family', 'images'])).toEqual(['images', 'family']);
        expect(effectiveWaitingSections(items.filter(w => w.section !== 'family'), ['family', 'images'])).toEqual(['images']);
    });

    it('the section\'s search counts by kind and shows the sections picked', () => {
        const index = searchIndex(null, items, [], w => ({ hay: w.what.toLowerCase() }));
        const res = searchSection(index, [], (w: LiveWaiting) => w.section!, ['images', 'letter']);
        expect(ids(res.shown)).toEqual(['T0001', 'T0002', 'T0003', 'T0005']);
        expect(res.total).toBe(4);
        expect(searchSection(index, [], (w: LiveWaiting) => w.section!, []).total).toBe(5);
    });

    it('"Faster by downloading" stands while Images is one of the sections picked', () => {
        const books = { list: [{ id: 'B0001', title: 'Matrika Smrkov', offer: true, waiting: 0, tasks: 0 }], more: 0 } as never;
        expect(urgentBooksShown(books, 'all')).toHaveLength(1);
        expect(urgentBooksShown(books, ['images', 'letter'])).toHaveLength(1);
        expect(urgentBooksShown(books, ['letter'])).toEqual([]);
        expect(urgentBooksShown(books, [])).toEqual(urgentBooksShown(books, 'all'));
    });

    it('a narrowing unfolds the groups', () => {
        const two = items.slice(1, 3);
        expect(waitingGroupOpenByDefault(two, [], new Set())).toBe(false);
        expect(waitingGroupOpenByDefault(two, ['images'], new Set())).toBe(true);
        expect(waitingGroupOpenByDefault(two, true, new Set())).toBe(true);
    });
});

describe('Place × Phase: "and" between, "or" within', () => {
    it('narrows by the place and the phase', () => {
        expect(ids(narrowWaiting(items, { places: ['repo:R0002'], phases: [] }))).toEqual(['T0001', 'T0005']);
        expect(ids(narrowWaiting(items, { places: ['repo:R0002'], phases: ['todo'] }))).toEqual(['T0001']);
        expect(ids(narrowWaiting(items, { places: ['repo:R0002', 'repo:R0001'], phases: ['todo'] }))).toEqual(['T0001', 'T0002', 'T0003']);
        expect(ids(narrowWaiting(items, { places: [], phases: ['sent'] }))).toEqual(['T0005']);
        expect(ids(narrowWaiting(items, { places: [], phases: [] }))).toEqual(ids(items));
        // Images × FamilySearch, as the artboard shows it.
        expect(ids(narrowWaiting(filterWaiting(items, ['images']), { places: ['repo:R0001'], phases: [] }))).toEqual(['T0002', 'T0003']);
    });

    it('the phases drawn are those the place and the phase leave', () => {
        const phases = waitingPhases(narrowWaiting(items, { places: [], phases: ['sent'] }), []);
        expect(phases.todo).toEqual([]);
        expect(phases.sent.flatMap(g => ids(g.items))).toEqual(['T0005']);
    });

    it('the places in the order of their first item, "Other" last, with counts', () => {
        expect(waitingPlaceTags(items)).toEqual([
            { key: 'repo:R0002', name: 'MěÚ Vzorov', count: 2 },
            { key: 'repo:R0001', name: 'FamilySearch', count: 2 },
            { key: 'other', name: null, count: 1 },
        ]);
        expect(waitingPhaseTags(items)).toEqual([{ key: 'todo', name: null, count: 4 }, { key: 'sent', name: null, count: 1 }]);
    });

    it('a group with one value alone is not offered (unless it is picked)', () => {
        const images = filterWaiting(items, ['images']);
        expect(waitingPlaceTags(images)).toEqual([]);
        expect(waitingPhaseTags(images)).toEqual([]);
        expect(waitingPlaceTags(images, ['repo:R0002'])).toEqual([
            { key: 'repo:R0001', name: 'FamilySearch', count: 2 }, { key: 'repo:R0002', name: null, count: 0 },
        ]);
        expect(waitingPhaseTags(images, ['sent'])).toEqual([{ key: 'todo', name: null, count: 2 }, { key: 'sent', name: null, count: 0 }]);
    });
});

describe('the sections kept on the device', () => {
    it('reads the old shape (one section) and the new one (a list); anything else is all', () => {
        expect(ui.parseWaitingSections('family')).toEqual(['family']);
        expect(ui.parseWaitingSections('letter,images')).toEqual(['images', 'letter']);
        expect(ui.parseWaitingSections('letters,bogus')).toEqual([]);
        expect(ui.parseWaitingSections(null)).toEqual([]);
        expect(ui.parseWaitingSections('')).toEqual([]);
    });

    it('keeps one as before, several comma-separated, none as no key', () => {
        const store = new Map<string, string>();
        const prev = globalThis.localStorage;
        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) },
        });
        try {
            ui.storeWaitingSections(['family']);
            expect(store.get(ui.WAITING_FILTER_KEY)).toBe('family');
            ui.storeWaitingSections(['letter', 'decide']);
            expect(store.get(ui.WAITING_FILTER_KEY)).toBe('decide,letter');
            expect(ui.storedWaitingSections()).toEqual(['decide', 'letter']);
            ui.storeWaitingSections([]);
            expect(store.has(ui.WAITING_FILTER_KEY)).toBe(false);
            expect(ui.storedWaitingSections()).toEqual([]);
        } finally {
            Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prev });
        }
    });

    it('a chip pressed toggles beside the others; All drops them', () => {
        expect(ui.toggleWaitingSection([], 'letter')).toEqual(['letter']);
        expect(ui.toggleWaitingSection(['letter'], 'images')).toEqual(['images', 'letter']);
        expect(ui.toggleWaitingSection(['images', 'letter'], 'images')).toEqual(['letter']);
        expect(ui.toggleWaitingSection(['images', 'letter'], 'all')).toEqual([]);
    });
});

describe('the place and the phase picked', () => {
    it('last through the redraws for their bridge, another research forgets them, the overview\'s end ends them', () => {
        const s = session();
        ui.toggleWaitingPlace(s, 'repo:R0001', 'FamilySearch');
        ui.toggleWaitingPhase(s, 'todo');
        // A redraw reads the same.
        expect(ui.waitingPlacePhaseOf(s)).toEqual({ places: ['repo:R0001'], phases: ['todo'] });
        expect(ui.waitingPlacePhaseOf(session())).toEqual({ places: ['repo:R0001'], phases: ['todo'] });
        expect(ui.waitingPlaceNameOf(s, 'repo:R0001')).toBe('FamilySearch');
        // Another research's bridge: nothing picked there.
        expect(ui.waitingPlacePhaseOf(session('http://127.0.0.1:7777/other'))).toEqual({ places: [], phases: [] });
        expect(ui.waitingPlacePhaseOf({ ...s, ended: true })).toEqual({ places: [], phases: [] });
        ui.toggleWaitingPlace(s, 'repo:R0001', 'FamilySearch');
        expect(ui.waitingPlacePhaseOf(s)).toEqual({ places: [], phases: ['todo'] });
        ui.clearWaitingPlacePhase(s);
        expect(ui.waitingPlacePhaseOf(s)).toEqual({ places: [], phases: [] });
        ui.toggleWaitingPhase(s, 'sent');
        ui.resetWaitingFilter();
        expect(ui.waitingPlacePhaseOf(s)).toEqual({ places: [], phases: [] });
    });

    it('goes along to the overview\'s own window, checked', () => {
        const s = session();
        ui.toggleWaitingPlace(s, 'repo:R0002', 'MěÚ Vzorov');
        ui.toggleWaitingPhase(s, 'sent');
        const handed = JSON.parse(JSON.stringify(ui.waitingFilterHandover(s)));
        expect(handed).toEqual({ places: ['repo:R0002'], names: { 'repo:R0002': 'MěÚ Vzorov' }, phases: ['sent'] });
        ui.resetWaitingFilter();
        const w = session('http://127.0.0.1:9999/window');
        ui.applyWaitingFilterHandover(handed, w);
        expect(ui.waitingPlacePhaseOf(w)).toEqual({ places: ['repo:R0002'], phases: ['sent'] });
        ui.applyWaitingFilterHandover({ places: [5, ''], phases: ['later'] }, w);
        expect(ui.waitingPlacePhaseOf(w)).toEqual({ places: [], phases: [] });
        ui.applyWaitingFilterHandover(null, w);
        expect(ui.waitingFilterHandover(w)).toBeNull();
    });
});

describe('the words', () => {
    it('"Letters" in the chip and the row\'s tag alike, in four languages', () => {
        const want = { en: 'Letters', cs: 'Dopisy', de: 'Briefe', pl: 'Listy' } as const;
        for (const [lang, word] of Object.entries(want)) {
            const L = getStringsForLang(lang as never).live;
            expect(L.waitingChips.letter, lang).toBe(word);
            expect(L.waitingKinds.letter, lang).toBe(word);
            expect(L.waitingPlace, lang).toBeTruthy();
            expect(L.waitingPhase, lang).toBeTruthy();
            expect(L.waitingFilterShow(5), lang).toMatch(/5/);
            expect(L.waitingFilterEmpty, lang).toMatch(/\.$/);
        }
    });

    it('the row of Awaiting action: its order on the left, its own name, "Filter ▾" and the tags picked', () => {
        const dom = installMiniDom();
        try {
            setLanguage('de');
            const picked: string[] = [];
            const chip = (id: string, label: string, on: boolean) => ({ id, label, count: '2', on, data: { place: id }, pick: () => picked.push(id) });
            const order = document.createElement('div');
            order.className = 'research-overview__order';
            const row = qui.queueFilterRow({
                groups: [{ id: 'place' as const, title: strings.live.waitingPlace, one: false, chips: [chip('repo:R0001', 'FamilySearch', true), chip('repo:R0002', 'MěÚ Vzorov', false)] }],
                tags: [{ ...chip('repo:R0001', 'FamilySearch', true), count: undefined }], count: 1, shown: 2, clear: () => picked.push('all'),
                showLabel: strings.live.waitingFilterShow,
            }, [], false, { key: 'waiting', label: strings.live.waitingFilterDialog, start: [order as unknown as HTMLElement] })!;
            expect(row.getAttribute('aria-label')).toBe('Filter: Wartet auf Bearbeitung');
            expect(row.getAttribute('data-filter-row')).toBe('waiting');
            expect((row.childNodes[0] as HTMLElement).className).toBe('queue-filter-row__start');
            expect(row.querySelector('.queue-filter-btn__label')!.textContent).toBe('Filter · 1');
            expect(row.querySelector('.queue-filter-tag')!.textContent).toBe('FamilySearch×');
            // Only the order to show: still a row (the order in it).
            expect(qui.queueFilterRow(null, [], false, { key: 'waiting', start: [order as unknown as HTMLElement] })).not.toBeNull();
        } finally {
            dom.uninstall();
        }
    });
});
