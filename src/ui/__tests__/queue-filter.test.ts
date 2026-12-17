/**
 * The Queue's filter by tags (spec 180 K2.1–K2.3): kinds, lines and a state, "or" within a group and "and"
 * between them; several values at once only with `queue.kinds` (else one kind and one line, as before); the
 * state always one; "Up next" sent as `own=next` only with `queue.ownNext`; the chips' counts from the list's
 * `counts`; a row's tag says the word of its chip in four languages; the filter lasts through the overview's
 * redraws for its bridge and ends with the overview. Invented tasks only (rod Fíškovi).
 */

import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { QUEUE_TASK_KINDS, type LiveQueueItem } from '../../research-link.js';
import { fetchQueuePage, queueFilterKey, queuePageQuery, readQueuePage, sanitizeQueuePageCounts } from '../../research-queue-pages.js';
import { setLanguage, strings } from '../../strings.js';
import { installMiniDom } from '../../__tests__/helpers/mini-dom.js';

const BASE = 'http://127.0.0.1:7777/fis123';
const OLD = ['queue.page', 'queue.kind', 'queue.next'];
const NEW = [...OLD, 'queue.kinds', 'queue.ownNext'];
const session = (features: string[], base = BASE) => ({ features, bridge: { base } });

type FilterUi = typeof import('../queue-filter-ui.js');
type ResearchUi = typeof import('../research-ui.js');
let ui: FilterUi;
let rui: ResearchUi;
beforeAll(async () => {
    ui = await import('../queue-filter-ui.js');
    rui = await import('../research-ui.js');
}, 60000);
afterEach(() => {
    ui.resetQueueFilter();
    setLanguage('en');
    vi.unstubAllGlobals();
});

const task = (id: string, o: Partial<LiveQueueItem>): LiveQueueItem => ({ id, text: `Úkol Fíškových ${id}`, state: 'next', ...o } as LiveQueueItem);

describe('the groups: "or" within, "and" between', () => {
    const tasks = [
        task('T0001', { taskKind: 'records', research: 'G0001' }),
        task('T0002', { taskKind: 'census', research: 'G0002' }),
        task('T0003', { taskKind: 'verify', research: 'G0001' }),
        task('T0004', { taskKind: 'records', research: 'G0003' }),
        task('T0005', { taskKind: 'records', research: 'G0002', state: 'parked' }),
        task('T0006', { taskKind: 'census', research: 'G0001', own: 'next' }),
    ];
    const shown = (n: Parameters<FilterUi['queueItemNarrowed']>[1]) => tasks.filter(q => ui.queueItemNarrowed(q, n)).map(q => q.id);

    it('two kinds and two lines: either kind on either line', () => {
        expect(shown({ branch: null, lines: ['G0001', 'G0002'], kinds: ['records', 'census'], state: null }))
            .toEqual(['T0001', 'T0002', 'T0005', 'T0006']);
        expect(shown({ branch: null, lines: [], kinds: ['records'], state: null })).toEqual(['T0001', 'T0004', 'T0005']);
    });

    it('the state with them: the parked ones, or those put up next', () => {
        expect(shown({ branch: null, lines: [], kinds: ['records'], state: 'parked' })).toEqual(['T0005']);
        expect(shown({ branch: null, lines: ['G0001'], kinds: [], state: 'next-own' })).toEqual(['T0006']);
    });

    it('the list read: one value as before, more as lists, the state and own', () => {
        const n = (o: Partial<Parameters<FilterUi['queueFilterFor']>[0]>) => ({ branch: null, lines: [], kinds: [], state: null, ...o });
        expect(ui.queueFilterFor(n({}), true)).toBeNull();
        expect(ui.queueFilterFor(n({ lines: ['G0001'], kinds: ['verify'] }), true)).toEqual({ research: 'G0001', kind: 'verify' });
        const f = ui.queueFilterFor(n({ lines: ['G0002', 'G0001'], kinds: ['census', 'records'], state: 'parked' }), true)!;
        expect(f).toEqual({ researches: ['G0002', 'G0001'], kinds: ['records', 'census'], state: 'parked' });
        expect(queueFilterKey(f)).toBe('research=G0001,G0002&state=parked&kind=records,census');
        // A branch replaces the lines.
        expect(ui.queueFilterFor(n({ branch: 'B-P0031', lines: ['G0001'] }), true)).toEqual({ branch: 'B-P0031' });
        // "Up next": own=next only to a research that takes it.
        expect(ui.queueFilterFor(n({ state: 'next-own' }), true)).toEqual({ own: 'next' });
        expect(ui.queueFilterFor(n({ state: 'next-own' }), false)).toBeNull();
    });
});

describe('with queue.kinds and without', () => {
    it('kind=a,b and research=a,b with the feature; the first alone without it', () => {
        const f = { kinds: ['records', 'census'] as const, researches: ['G0001', 'G0002'] };
        expect(queuePageQuery({ ...f, kinds: [...f.kinds] }, 0, 50, [...NEW, 'census']).toString())
            .toBe('count=50&research=G0001%2CG0002&kind=records%2Ccensus');
        expect(queuePageQuery({ ...f, kinds: [...f.kinds] }, 0, 50, [...OLD, 'census']).toString())
            .toBe('count=50&research=G0001&kind=records');
        expect(queuePageQuery({ own: 'next' }, 0, 50, NEW).get('own')).toBe('next');
        expect(queuePageQuery({ own: 'next' }, 0, 50, OLD).has('own')).toBe(false);
    });

    it('asks GET /queue with the lists and reads its counts (a missing key is 0)', async () => {
        const asked: string[] = [];
        vi.stubGlobal('fetch', async (url: string) => {
            asked.push(url);
            return new Response(JSON.stringify({
                items: [{ id: 'T0001', text: 'Matriky Fíškova Lhota', state: 'next', pos: 1, taskKind: 'records', research: 'G0001' }],
                total: 1, from: 0, rev: 'a1b2c3d4e5f60718',
                counts: { kind: { records: 12, census: 3, letters: 2, verify: 0 }, research: { G0001: 40, G0002: 7, 'x y': 1 } },
            }), { status: 200 });
        });
        const r = await fetchQueuePage(BASE, { kinds: ['records', 'census'] }, 0, 50, undefined, [...NEW, 'census']);
        expect(new URL(asked[0]).searchParams.get('kind')).toBe('records,census');
        expect(r.ok && r.counts).toEqual({ kind: { records: 12, census: 3, other: 2 }, research: { G0001: 40, G0002: 7 } });
        // An older research's answer: no counts read (the status's stay).
        const old = await fetchQueuePage(BASE, { kind: 'records' }, 0, 50, undefined, OLD);
        expect(old.ok && old.counts).toBeUndefined();
        // Through the overview's own window too.
        expect(sanitizeQueuePageCounts('x')).toBeUndefined();
        expect(sanitizeQueuePageCounts({ kind: { records: -1 }, research: {} })).toEqual({ kind: {}, research: {} });
        const remote = readQueuePage({ ok: true, items: [], total: 0, from: 0, rev: '', head: '', counts: { kind: { verify: 4 }, research: {} } });
        expect(remote.ok && remote.counts).toEqual({ kind: { verify: 4 }, research: {} });
    });

    it('the kinds: toggles with the feature, one replacing the other without it', () => {
        const many = session(NEW);
        ui.toggleQueueFilterKind(many, 'records');
        ui.toggleQueueFilterKind(many, 'census');
        expect(ui.queueFilterKindsOf(many)).toEqual(['records', 'census']);
        ui.toggleQueueFilterKind(many, 'records');
        expect(ui.queueFilterKindsOf(many)).toEqual(['census']);
        ui.resetQueueFilter();
        const one = session(OLD);
        ui.toggleQueueFilterKind(one, 'records');
        ui.toggleQueueFilterKind(one, 'census');
        expect(ui.queueFilterKindsOf(one)).toEqual(['census']);
        // A row's tag adds (one at a time: replaces).
        ui.addQueueFilterKind(one, 'verify');
        expect(ui.queueFilterKindsOf(one)).toEqual(['verify']);
    });

    it('two or more lines at once only with the feature', () => {
        ui.setQueueFilterLines(session(NEW), ['G0001', 'G0002', 'G0001']);
        expect(ui.queueFilterLinesOf(session(NEW))).toEqual(['G0001', 'G0002']);
        expect(ui.queueFilterLinesOf(session(OLD))).toEqual([]);
        // Another line chosen (the panel, All): the lines at once go.
        ui.clearQueueFilterLines();
        expect(ui.queueFilterLinesOf(session(NEW))).toEqual([]);
        expect(ui.queueLinesNarrowed('G0003', [])).toEqual(['G0003']);
        expect(ui.queueLinesNarrowed('all', [])).toEqual([]);
    });
});

describe('the state: always one', () => {
    it('Parked replaces Up next, picked again none', () => {
        const s = session(NEW);
        ui.pickQueueFilterState(s, 'next-own');
        ui.pickQueueFilterState(s, 'parked');
        expect(ui.queueStateFilterOf(s)).toBe('parked');
        ui.pickQueueFilterState(s, 'parked');
        expect(ui.queueStateFilterOf(s)).toBeNull();
        // A row's "up next" only sets it.
        ui.pickQueueFilterState(s, 'next-own', false);
        ui.pickQueueFilterState(s, 'next-own', false);
        expect(ui.queueStateFilterOf(s)).toBe('next-own');
    });

    it('Up next without queue.ownNext: counted from the tasks read, "n+" while more follow', () => {
        const items = [task('T0009', { own: 'next' }), task('T0004', { own: 'next' }), task('T0001', {})];
        expect(ui.queueOwnNextCount(items, true)).toEqual({ n: 2, plus: false });
        expect(ui.queueOwnNextCount(items.slice(0, 2), true)).toEqual({ n: 2, plus: true });
        expect(ui.queueOwnNextCount(items.slice(0, 2), false)).toEqual({ n: 2, plus: false });
    });
});

describe('the chips\' counts', () => {
    it('from the list\'s counts when it has them, the picked kind kept at 0, else the status\'s', () => {
        const status = { kind: { records: 171, verify: 12, story: 3 } };
        expect(ui.queueKindChips(status, ['records'], { records: 9, verify: 2 }))
            .toEqual([{ kind: 'verify', n: 2 }, { kind: 'records', n: 9 }, { kind: 'story', n: 0 }]);
        expect(ui.queueKindChips(status, ['census'], null).map(c => `${c.kind} ${c.n}`)).toEqual(['verify 12', 'records 171', 'census 0', 'story 3']);
    });
});

describe('a row\'s tag says the word of its chip', () => {
    it('in four languages, a button "Filter: …" where the Queue filters', () => {
        const dom = installMiniDom();
        try {
            for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
                setLanguage(lang);
                for (const k of QUEUE_TASK_KINDS) {
                    const span = rui.queueKindTag({ taskKind: k })!;
                    expect(span.textContent).toBe(ui.queueKindName(k));
                    expect(span.tagName.toLowerCase()).toBe('span');
                }
                const picked: string[] = [];
                const tag = rui.queueKindTag({ taskKind: 'records', kind: undefined }, { kind: k => picked.push(k), next: () => {}, line: () => {} })!;
                expect(tag.tagName.toLowerCase()).toBe('button');
                expect(tag.title).toBe(strings.live.tagFilter(strings.live.taskKinds.records));
                expect(tag.dataset.taskKind).toBe('records');
                (tag as HTMLButtonElement).click?.() ?? tag.dispatchEvent(new Event('click'));
                expect(picked).toEqual(['records']);
            }
            setLanguage('cs');
            expect(rui.queueKindTag({ taskKind: 'records' })!.textContent).toBe('Matriky');
            expect(rui.queueKindTag({ taskKind: 'instruction' })!.textContent).toBe('Pokyny');
            // Without its kind of work as before; Now and the diary keep "Instruction".
            expect(rui.queueKindTag({ kind: 'story' })!.textContent).toBe('příběh');
            expect(rui.instructionTag().textContent).toBe(strings.agentTask.kind);
            // 1217: the task of the AI tree check (level enrich, origin health:C…) says "Tree check", a plain tag;
            // another enrich task keeps "Beyond the registers" and its filter.
            const check = { id: 'T0042', taskKind: 'enrich' as const };
            const other = { id: 'T0043', taskKind: 'enrich' as const };
            const s = { health: { rev: '1', last: { task: 'T0042' } } } as unknown as Parameters<typeof rui.healthCheckTask>[0];
            expect(rui.healthCheckTask(s)).toBe('T0042');
            expect(rui.healthCheckTask({})).toBeUndefined();
            const words = { en: 'Tree check', cs: 'Kontrola stromu', de: 'Stammbaum-Prüfung', pl: 'Kontrola drzewa' } as const;
            for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
                setLanguage(lang);
                const tag = rui.queueKindTag(check, { kind: () => {}, next: () => {}, line: () => {} }, rui.healthCheckTask(s))!;
                expect(tag.textContent).toBe(words[lang]);
                expect(tag.tagName.toLowerCase()).toBe('span');
                expect(tag.dataset.kind).toBe('check');
                expect(rui.queueKindTag(other, null, rui.healthCheckTask(s))!.textContent).toBe(strings.live.taskKinds.enrich);
                expect(rui.queueKindTag(check)!.textContent).toBe(strings.live.taskKinds.enrich);
            }
        } finally {
            dom.uninstall();
        }
    });
});

describe('how long the filter lasts', () => {
    it('through the overview\'s redraws for its bridge; another bridge, the end of following, the overview closed: none', () => {
        const s = session(NEW);
        ui.setQueueFilterKinds(s, ['records']);
        ui.pickQueueFilterState(s, 'parked');
        // A redraw asks again: the same.
        expect(ui.queueFilterKindsOf(s)).toEqual(['records']);
        expect(ui.queueFilterKindsOf(session(NEW))).toEqual(['records']);
        expect(ui.queueFilterKindsOf(session(NEW, 'http://127.0.0.1:7777/jiny9'))).toEqual([]);
        expect(ui.queueStateFilterOf({ ...s, ended: true })).toBeNull();
        // The overview moves to its own window: the filter goes along, read again there.
        const handed = JSON.parse(JSON.stringify(ui.queueFilterHandover(s)));
        ui.resetQueueFilter();
        expect(ui.queueFilterKindsOf(s)).toEqual([]);
        const win = session(NEW, '');
        ui.applyQueueFilterHandover({ ...handed, kinds: [...handed.kinds, 'nonsense'], lines: ['G0001'] }, win);
        expect(ui.queueFilterKindsOf(win)).toEqual(['records']);
        expect(ui.queueStateFilterOf(win)).toBe('parked');
        expect(ui.queueFilterLinesOf(win)).toEqual([]);
        // Another research in that window: forgotten.
        ui.applyQueueFilterHandover(undefined, win);
        expect(ui.queueFilterKindsOf(win)).toEqual([]);
        // "Show in the queue" (History, Verification): that kind alone, no state.
        ui.pickQueueFilterState(s, 'parked');
        ui.setQueueKindFilter(s, 'history');
        expect([ui.queueFilterKindsOf(s), ui.queueStateFilterOf(s)]).toEqual([['history'], null]);
        // Clear filter: the kinds and the state (the lines at once too when asked).
        ui.setQueueFilterLines(s, ['G0001', 'G0002']);
        ui.clearQueueFilter(s);
        expect([ui.queueFilterKindsOf(s), ui.queueFilterLinesOf(s)]).toEqual([[], ['G0001', 'G0002']]);
        ui.clearQueueFilter(s, true);
        expect(ui.queueFilterLinesOf(s)).toEqual([]);
    });
});

describe('the filter\'s row', () => {
    it('a group with "Filter ▾", the tags picked with ×, Clear filter and the row\'s end', () => {
        const dom = installMiniDom();
        try {
            setLanguage('de');
            const cleared: string[] = [];
            const chip = (id: string, label: string, on: boolean) => ({ id, label, count: '3', on, data: { taskKind: id }, pick: () => cleared.push(id) });
            const model = {
                groups: [{ id: 'kinds' as const, title: strings.live.taskKindLabel, one: false, chips: [chip('records', 'Kirchenbücher', true), chip('census', 'Volkszählung', false)] }],
                tags: [{ ...chip('records', 'Kirchenbücher', true), count: undefined }], count: 1, shown: 12, clear: () => cleared.push('all'),
            };
            const select = document.createElement('button');
            const row = ui.queueFilterRow(model, [select as unknown as HTMLElement])!;
            expect(row.getAttribute('role')).toBe('group');
            expect(row.getAttribute('aria-label')).toBe('Filter der Warteschlange');
            const btn = row.querySelector('.queue-filter-btn')!;
            expect(btn.getAttribute('aria-haspopup')).toBe('dialog');
            expect(btn.getAttribute('aria-expanded')).toBe('false');
            expect(row.querySelector('.queue-filter-btn__label')!.textContent).toBe('Filter · 1');
            const tag = row.querySelector('.queue-filter-tag')!;
            expect(tag.getAttribute('aria-pressed')).toBe('true');
            expect(tag.textContent).toBe('Kirchenbücher×');
            expect(row.querySelector('.queue-filter-clear')!.textContent).toBe('Filter aufheben');
            expect(row.querySelector('.queue-filter-row__end')!.childNodes.length).toBe(1);
            // Nothing picked: "Filter", no Clear filter.
            const plain = ui.queueFilterRow({ ...model, tags: [], count: 0 })!;
            expect(plain.querySelector('.queue-filter-btn__label')!.textContent).toBe('Filter');
            expect(plain.querySelector('.queue-filter-clear')).toBeNull();
            // Nothing to filter and no end: no row.
            expect(ui.queueFilterRow({ ...model, groups: [] })).toBeNull();
        } finally {
            dom.uninstall();
        }
    });
});
