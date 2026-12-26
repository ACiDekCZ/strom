/**
 * Several tasks of the Queue picked at once (spec 180 K1.1–K1.6): a Shift range in the order shown, "Select all the
 * filter shows" only over what is shown, those outside the filter kept and counted, a task gone from the queue out of
 * the selection once the queue's counts change, the bar's actions with how many of the picked each changes and why
 * some are left out, an older research without `queue.state` (no Park, Drop, Back to the queue). Invented tasks only
 * (rod Fíškovi).
 */

import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import type { LiveQueueItem } from '../../research-link.js';
import { setLanguage, strings } from '../../strings.js';

type PickUi = typeof import('../queue-pick-ui.js');
let ui: PickUi;
beforeAll(async () => {
    ui = await import('../queue-pick-ui.js');
}, 60000);
afterEach(() => {
    ui.resetQueuePick();
    setLanguage('en');
});

const BASE = 'http://127.0.0.1:7777/fis123';
const s = { bridge: { base: BASE } };
const task = (id: string, o: Partial<LiveQueueItem> = {}): LiveQueueItem => ({ id, text: `Úkol Fíškových ${id}`, state: 'next', ...o } as LiveQueueItem);
const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `T${String(i + 1).padStart(4, '0')}`);
const picked = (): string[] => [...ui.queuePicked(s)].sort();

describe('the selection', () => {
    it('is on only after Select, for its bridge, and off with Done', () => {
        expect(ui.queuePickOn(s)).toBe(false);
        ui.startQueuePick(s);
        expect(ui.queuePickOn(s)).toBe(true);
        expect(ui.queuePickOn({ bridge: { base: 'http://127.0.0.1:7777/other' } })).toBe(false);
        expect(ui.queuePickOn({ ...s, ended: true })).toBe(false);
        ui.endQueuePick();
        expect(ui.queuePickOn(s)).toBe(false);
    });

    it('Shift picks the range in the order shown, then unpicks it the same way', () => {
        ui.startQueuePick(s);
        // Shown in another order than their numbers (a filter's or the research's order).
        const shown = ['T0005', 'T0002', 'T0009', 'T0001', 'T0007', 'T0003'];
        ui.toggleQueuePick(s, 'T0002', false, shown);
        ui.toggleQueuePick(s, 'T0007', true, shown);
        expect(ui.queuePickOrdered(s, shown)).toEqual(['T0002', 'T0009', 'T0001', 'T0007']);
        // A Shift click on a picked one takes its new state (unpicked) over the range from the last clicked.
        ui.toggleQueuePick(s, 'T0009', true, shown);
        expect(ui.queuePickOrdered(s, shown)).toEqual(['T0002']);
    });

    it('a task at work is never picked, not even in a range', () => {
        ui.startQueuePick(s);
        const shown = ids(5);
        const atWork = (id: string): boolean => id === 'T0003';
        ui.toggleQueuePick(s, 'T0003', false, shown, atWork);
        expect(picked()).toEqual([]);
        ui.toggleQueuePick(s, 'T0001', false, shown, atWork);
        ui.toggleQueuePick(s, 'T0005', true, shown, atWork);
        expect(picked()).toEqual(['T0001', 'T0002', 'T0004', 'T0005']);
    });

    it('select all takes only what is shown; those outside the filter stay, counted, and can be let go', () => {
        ui.startQueuePick(s);
        const all = ids(10);
        ui.toggleQueuePick(s, 'T0010', false, all);
        // Another filter shows the first four.
        const shown = all.slice(0, 4);
        ui.toggleQueuePickAll(s, shown);
        expect(picked()).toEqual(['T0001', 'T0002', 'T0003', 'T0004', 'T0010']);
        expect(ui.queuePickOutside(s, shown)).toEqual(['T0010']);
        // All shown picked: the box unpicks them, the one outside stays.
        ui.toggleQueuePickAll(s, shown);
        expect(picked()).toEqual(['T0010']);
        ui.toggleQueuePickAll(s, shown);
        ui.clearQueuePickOutside(s, shown);
        expect(picked()).toEqual(['T0001', 'T0002', 'T0003', 'T0004']);
        // The order of a run: the list shown, those outside after them.
        ui.toggleQueuePick(s, 'T0008', false, all);
        expect(ui.queuePickOrdered(s, ['T0003', 'T0001', 'T0002', 'T0004'])).toEqual(['T0003', 'T0001', 'T0002', 'T0004', 'T0008']);
        ui.clearQueuePick(s);
        expect(picked()).toEqual([]);
        expect(ui.queuePickOn(s)).toBe(true);
    });

    it('a task gone from the queue drops out once the counts change; a task only off the page stays', () => {
        ui.startQueuePick(s);
        ui.toggleQueuePickAll(s, ids(4));
        const known = new Set(['T0001', 'T0002', 'T0004']);
        ui.pruneQueuePick(s, id => known.has(id), '{"next":4}');
        // The same counts: nothing is known to be gone (a page not read yet), all stay.
        ui.pruneQueuePick(s, id => known.has(id), '{"next":4}');
        expect(picked()).toEqual(['T0001', 'T0002', 'T0003', 'T0004']);
        // The queue changed (T0003 done elsewhere): out of the selection.
        ui.pruneQueuePick(s, id => known.has(id), '{"next":3}');
        expect(picked()).toEqual(['T0001', 'T0002', 'T0004']);
    });

    it('a redraw keeps it: the selection lives outside the drawing', () => {
        ui.startQueuePick(s);
        ui.toggleQueuePickAll(s, ids(3));
        ui.noteQueuePickShown(s, ids(3).map(id => task(id)));
        ui.noteQueuePickShown(s, ids(3).map(id => task(id)));
        expect(picked()).toEqual(ids(3));
        expect(ui.queuePickShown()).toEqual(ids(3));
    });
});

describe('the bar: how many each action changes, and why', () => {
    const items = [
        task('T0001', { own: 'next' }),
        task('T0002'),
        task('T0003', { own: 'last' }),
        task('T0004', { state: 'parked' }),
        task('T0005', { heldBy: { session: 'S1', who: 'Agent' } } as unknown as Partial<LiveQueueItem>),
        task('T0006'),
    ];
    const atWork = (q: LiveQueueItem): boolean => q.id === 'T0005';
    const k = (plan: ReturnType<PickUi['queueBulkPlan']>) => Object.fromEntries(plan.acts.map(a => [a.do, a.k]));

    it('counts each action in its fixed order, the tasks in the list order', () => {
        const plan = ui.queueBulkPlan(items, { next: true, order: true, state: true }, atWork);
        expect(plan.acts.map(a => a.do)).toEqual(['next', 'last', 'default', 'wake', 'park', 'drop']);
        expect(k(plan)).toEqual({ next: 3, last: 4, default: 2, wake: 1, park: 4, drop: 5 });
        expect(plan.acts.find(a => a.do === 'next')?.tasks).toEqual(['T0002', 'T0003', 'T0006']);
        expect(plan.acts.find(a => a.do === 'default')?.tasks).toEqual(['T0001', 'T0003']);
        expect(plan.why).toEqual({ next: 1, default: 2, parked: 1, doing: 1 });
        expect(plan.partial).toBe(true);
        expect(ui.queueBulkWhy(plan)).toBe(`${strings.live.bulkWhyLead(6)} ${strings.live.bulkWhyNext(1)}, ${strings.live.bulkWhyDefault(2)}, `
            + `${strings.live.bulkWhyParked(1)}, ${strings.live.bulkWhyDoing(1)}.`);
    });

    it('a phone\'s bar keeps one action: Do next, else the first that changes some, else the first', () => {
        const act = (d: string, n: number) => ({ do: d, tasks: ids(n), k: n }) as ReturnType<PickUi['queueBulkPlan']>['acts'][number];
        expect(ui.queueBulkPrimary([act('next', 0), act('last', 2)])?.do).toBe('next');
        expect(ui.queueBulkPrimary([act('last', 0), act('default', 0), act('park', 3)])?.do).toBe('park');
        expect(ui.queueBulkPrimary([act('last', 0), act('park', 0)])?.do).toBe('last');
        expect(ui.queueBulkPrimary([])).toBeNull();
        expect(ui.QUEUE_PICK_PRESS_MS).toBe(500);
    });

    it('Back to the queue only with a parked task picked; all of them taking every action: no reasons', () => {
        const open = [task('T0002', { own: 'last' }), task('T0006', { own: 'last' })];
        const plan = ui.queueBulkPlan(open, { next: true, order: true, state: true }, () => false);
        expect(plan.acts.map(a => a.do)).toEqual(['next', 'last', 'default', 'park', 'drop']);
        expect(plan.partial).toBe(false);
        expect(ui.queueBulkWhy(plan)).toBe('');
    });

    it('an older research without queue.state: only the places, said so', () => {
        const plan = ui.queueBulkPlan(items, { next: true, order: true, state: false }, atWork);
        expect(plan.acts.map(a => a.do)).toEqual(['next', 'last', 'default']);
        expect(plan.why.parked).toBe(1);
        // Only Do next (`queue.next` without `queue.own`).
        expect(ui.queueBulkPlan(items, { next: true, order: false, state: false }, atWork).acts.map(a => a.do)).toEqual(['next']);
        expect(strings.live.bulkNoState.length).toBeGreaterThan(0);
    });

    it('a task at work is counted only as left out', () => {
        const plan = ui.queueBulkPlan([task('T0005')], { next: true, order: true, state: true }, () => true);
        expect(k(plan)).toEqual({ next: 0, last: 0, default: 0, park: 0, drop: 0 });
        expect(ui.queueBulkWhy(plan)).toBe(`${strings.live.bulkWhyLead(1)} ${strings.live.bulkWhyDoing(1)}.`);
    });

    it('the end in one message: done, left out, at work, failed', () => {
        const done = [{ task: 'T0002', state: 'open' as const, was: null }, { task: 'T0003', state: 'open' as const, was: null }];
        const skipped = [{ task: 'T0006', code: 'queue.doing' }, { task: 'T0007', code: 'queue.state' }];
        const text = ui.queueBulkDoneText('next', { done, skipped, failed: [] }, 1);
        expect(text).toBe([strings.live.bulkDone.next(2), strings.live.bulkSkipped(1), strings.live.bulkSkippedDoing(1), strings.live.bulkFailed(1)].join(' · '));
        expect(ui.queueBulkDoneText('park', { done, skipped: [], failed: [] }, 0)).toBe(strings.live.bulkDone.park(2));
    });

    it('one task that was not saved is said in the singular', () => {
        const said = (k: number): string[] => {
            const L = strings.live;
            return [L.bulkFailed(k), L.bulkPartial(8, k), L.bulkPartialGone(8, k), L.bulkRevertedPart(3, 10, k), L.bulkSkippedDoing(k)];
        };
        setLanguage('cs');
        expect(said(1)).toEqual(['1 nešel', '8 hotovo, 1 se nezapsal – důvod je u řádku. Výběr drží jen jej.', '8 hotovo, 1 se nezapsal:', 'Vráceno 3 z 10 · 1 nešel', '1 přeskočeno: agent na něm pracuje']);
        expect(said(2)).toEqual(['2 nešly', '8 hotovo, 2 se nezapsaly – důvod je u řádku. Výběr drží jen je.', '8 hotovo, 2 se nezapsaly:', 'Vráceno 3 z 10 · 2 nešly', '2 přeskočeno: agent na nich pracuje']);
        expect(said(5).slice(0, 3)).toEqual(['5 nešlo', '8 hotovo, 5 se nezapsalo – důvod je u řádku. Výběr drží jen je.', '8 hotovo, 5 se nezapsalo:']);
        setLanguage('en');
        expect([said(1)[1], said(2)[1], said(1)[4], said(2)[4]]).toEqual([
            '8 done, 1 not saved – the reason is in the row. Only that one stays selected.', '8 done, 2 not saved – the reason is in the row. Only those stay selected.',
            '1 skipped: an agent is working on it', '2 skipped: an agent is working on them']);
        setLanguage('de');
        expect([said(1)[1], said(2)[1]]).toEqual([
            '8 erledigt, 1 nicht gespeichert – der Grund steht in der Zeile. Nur diese bleibt ausgewählt.', '8 erledigt, 2 nicht gespeichert – der Grund steht in der Zeile. Nur diese bleiben ausgewählt.']);
        setLanguage('pl');
        expect([said(1)[1], said(5)[1], said(1)[4], said(5)[4]]).toEqual([
            '8 gotowe, 1 niezapisane – powód jest w wierszu. Zaznaczone zostaje tylko ono.', '8 gotowe, 5 niezapisane – powód jest w wierszu. Zaznaczone zostają tylko one.',
            'Pominięto 1: agent nad nim pracuje', 'Pominięto 5: agent nad nimi pracuje']);
        setLanguage('en');
    });

    it('says it in four languages, without addressing anyone', () => {
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            setLanguage(lang);
            const L = strings.live;
            const texts = [L.bulkRegion, L.bulkWhyLead(10), L.bulkWhyNext(1), L.bulkSaving(3, 10), L.bulkDone.next(10), L.bulkPartial(8, 2), L.bulkPartialGone(8, 2),
                L.bulkBridgeLost(4, 10), L.bulkNoState, L.bulkDropTitle(3), L.bulkDropText, L.bulkReverted, L.bulkRevertedPart(3, 10, 7),
                L.queuePickAll(240), L.queuePickOutside(2), L.bulkNone, L.bulkResetNone, L.bulkStop];
            for (const t of texts) {
                expect(t.length).toBeGreaterThan(0);
                expect(t).not.toMatch(/\b(you|your)\b/i);
                expect(t).not.toMatch(/(^|[^\p{L}])(Sie|Ihr|Ihre|Ihnen|du|dein|vy|váš|vaše|twój|twoje)(?![\p{L}])/u);
            }
        }
    });
});

describe('a task handed over (spec 201)', () => {
    it('left out of the change says why at its row, not that it moved', () => {
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            setLanguage(lang);
            expect(ui.skippedText('task.handed', 'next'), lang).toBe(strings.live.taskHanded('', ''));
            expect(ui.skippedText('queue.state', 'next'), lang).toBe(strings.live.taskStateWas);
        }
    });
});
