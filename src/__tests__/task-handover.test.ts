/**
 * What the research says of a task handed over (spec 201 A0), read: every answer whole, with fields missing, as
 * nonsense and from a newer research; another person's text as data only; the refusals; the status of an older
 * research unchanged. The samples: fixtures/task-handover.json.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import fx from './fixtures/task-handover.json';
import * as H from '../task-handover.js';
import { sanitizeLiveStatus } from '../research-link.js';
import { dropResearchWaitingItem, noteResearchWaiting, storedResearchWaiting } from '../research-device.js';
import { STATUS_PARTS_FEATURE, completeStatus, forgetStatusParts } from '../status-parts.js';

type Rec = Record<string, unknown>;
const TREE = '5d0e8a52-6c1b-4a0e-9a3c-7b1f2e4d6c80';
const status = (over: Rec = {}): Rec => ({ tree: { id: TREE, name: 'Vzorní' }, head: 'h1', links: ['open'], features: fx.features, ...fx.status, ...over });

/** Every answer: its reader, its sample, and the fields without which it says nothing. */
const ANSWERS: [string, (v: unknown) => unknown, unknown, string[]][] = [
    ['preview', H.sanitizeHandoverPreview, fx.preview, ['task', 'bytes', 'for']],
    ['preview of several', H.sanitizeHandoverPreview, fx.previewMany, ['tasks', 'bytes', 'for']],
    ['texts', H.sanitizeHandoverTexts, fx.texts, ['texts']],
    ['texts read', H.sanitizeHandoverUnread, { unread: 3 }, ['unread']],
    ['started', H.sanitizeHandoverStarted, { job: 'ho-7f3c9a105be2d841' }, ['job']],
    ['job', H.sanitizeHandoverJob, fx.job, ['id', 'state']],
    ['job of opening', H.sanitizeHandoverJob, fx.jobOpen, ['id', 'state']],
    ['take-back', H.sanitizeHandoverMoved, fx.takeBack, ['task']],
    ['snooze', H.sanitizeHandoverMoved, fx.snooze, ['task']],
    ['file', H.sanitizeHandoverFile, fx.file, ['file']],
    ['file of a result', H.sanitizeHandoverFile, fx.fileResult, ['file']],
    ['return preview', H.sanitizeHandoverReturnPreview, fx.returnPreview, ['n']],
    ['plan', H.sanitizeHandoverPlan, fx.plan, ['base', 'result']],
    ['plan more', H.sanitizeHandoverPlanMore, fx.planMore, ['new']],
    ['accepted', H.sanitizeHandoverAccepted, fx.accepted, ['result', 'written']],
    ['result', H.sanitizeHandoverResultState, fx.resultState, ['result', 'state']],
    ['undo preview', H.sanitizeHandoverUndoPreview, fx.undoPreview, ['task', 'result']],
    ['undone', H.sanitizeHandoverUndone, fx.undone, ['undone']],
    ['review', H.sanitizeHandoverReview, fx.review, ['state']],
    ['log', H.sanitizeHandoverLogAccept, fx.log.accept, ['result']],
    ['decide', H.sanitizeHandoverDecideReply, fx.decide, ['decide']],
    ['recipient', H.sanitizeHandoverRecipient, fx.recipient.handover.from, ['task']],
    ['waiting: same', H.sanitizeHandoverAsk, fx.asks[0], ['id', 'kind', 'hypothesis', 'person', 'other']],
    ['waiting: result left', H.sanitizeHandoverAsk, fx.asks[1], ['id', 'kind', 'result', 'items']],
];

const JUNK: unknown[] = [null, undefined, 5, '', 'text', true, [], [null], {}, { a: 1 }, -1, 1.5, NaN, '<img src=x onerror=alert(1)>', { id: {} }, [[[]]]];

/** The same value with every field of every object replaced in turn by `junk`. */
function* spoiled(v: unknown, junk: unknown): Generator<unknown> {
    if (!v || typeof v !== 'object') return;
    for (const k of Object.keys(v)) {
        const put = (x: unknown): unknown => (Array.isArray(v) ? v.map((o, i) => (String(i) === k ? x : o)) : { ...v, [k]: x });
        yield put(junk);
        for (const inner of spoiled((v as Rec)[k], junk)) yield put(inner);
    }
}

describe('every answer', () => {
    for (const [name, read, sample, needed] of ANSWERS) {
        it(`${name}: whole, a field missing, nonsense, unknown fields`, () => {
            const whole = read(sample);
            expect(whole).not.toBeNull();
            // Fields and kinds of a newer research change nothing.
            expect(read({ ...sample as Rec, newer: { x: 1 }, zz: [1] })).toEqual(whole);
            for (const k of Object.keys(sample as Rec)) {
                const { [k]: _gone, ...rest } = sample as Rec;
                if (needed.includes(k)) expect(read(rest), `without ${k}`).toBeNull();
                else expect(read(rest), `without ${k}`).not.toBeNull();
            }
            for (const j of JUNK) {
                expect(read(j)).toBeNull();
                for (const s of spoiled(sample, j)) expect(() => read(s)).not.toThrow();
            }
        });
    }
});

describe('what was read', () => {
    it('an acceptance undone since is said so and is not undone again', () => {
        expect(H.sanitizeHandoverLogAccept({ ...fx.log.accept, undo: true, undone: true })).toMatchObject({ undone: true, undo: false });
        expect(H.sanitizeHandoverLogAccept(fx.log.accept)).not.toHaveProperty('undone');
        expect(H.sanitizeHandoverLogAccept({ ...fx.log.accept, undone: 'yes' })).not.toHaveProperty('undone');
    });
    it('the preview: scans, why they stay, whom it is about', () => {
        const p = H.sanitizeHandoverPreview(fx.preview)!;
        expect(p).toMatchObject({ seq: 7, for: 'person', can: true, bytes: 11534336, limitBytes: H.HANDOVER_FILE_MAX, tasks: [{ id: 'T0042', can: true }],
            counts: { full: 6, livingBare: 3 }, texts: { total: 14, unread: 8 }, about: [{ id: 'P0021', name: 'Alena Vzorná', born: '1938' }] });
        expect(p.scans.map(s => [s.id, s.in, s.why, s.locked])).toEqual([
            ['M0012', true, undefined, false], ['M0031', false, 'family', false], ['M0033', false, 'living', false], ['M0040', false, 'archive', true]]);
    });

    it('nothing unknown is a permission', () => {
        const p = H.sanitizeHandoverPreview({ ...fx.preview, scans: [{ id: 'M1', title: 'x', in: 'yes', why: 'secret' }], about: [{ note: 'new shape' }], texts: { total: 4 }, can: 'yes' })!;
        expect(p.scans[0]).toMatchObject({ in: false, why: 'other', locked: true });
        // Somebody who may be living and could not be read still asks for the confirmation.
        expect(p.about).toEqual([{ id: null, name: '' }]);
        expect(p.texts).toEqual({ total: 4, unread: 4 });
        expect(p.can).toBe(false);
        expect(H.sanitizeHandoverDecides({ own: 'AGENT', other: true })).toEqual({ own: 'human', other: 'human' });
        expect(H.sanitizeHandoverPlan({ ...fx.plan, result: { ...fx.plan.result, from: { name: 'x', kind: 'mine' } } })!.result.from.kind).toBe('person');
        expect(H.sanitizeHandoverReview({ ...fx.review, proposals: [{ key: 'c3e18a5f7d02', choice: 'take', valid: true }, { key: 'c-02', choice: 'grab', reason: 'x' }, { key: 'c-03', choice: 'take', reason: 'x' }] })!.proposals)
            .toEqual([{ key: 'c-03', choice: 'take', reason: { text: 'x' }, valid: false }]);
    });

    it('several tasks: one that cannot go says why', () => {
        const p = H.sanitizeHandoverPreview(fx.previewMany)!;
        expect(p.can).toBe(true);
        expect(p.tasks.map(t => [t.id, t.can, t.refusal?.code])).toEqual([['T0042', true, undefined], ['T0045', true, undefined], ['T0047', false, 'task.hand-state']]);
        expect(p.tasks[2]!.refusal!.params.state).toBe('doing');
        expect(p.shared).toEqual({ people: 4, sources: 2, scans: 1 });
    });

    it('the texts exactly as they leave, the marks on their place', () => {
        const { texts, bad } = H.sanitizeHandoverTexts(fx.texts)!;
        const t = texts[1]!;
        const m = t.marks[0]!;
        expect(t.text.slice(m.from, m.to)).toBe(fx.texts.texts[1]!.text.slice(m.from, m.to));
        expect(bad).toBe(0);
        const odd = H.sanitizeHandoverTexts({ texts: [{ key: 'a', text: '  x\u202e\u0000y\n ', marks: [{ from: 0, to: 99 }, { from: 2, to: 5, why: 'nick' }] }, { key: 'b' }] })!;
        expect(odd.texts[0]).toMatchObject({ text: '  x  y\n ', marks: [{ from: 2, to: 5, why: 'other' }], read: false, drop: false });
        expect(odd.bad).toBe(1);
    });

    it('a work: how far it is, whether it can be cancelled, what came of it', () => {
        expect(H.sanitizeHandoverJob(fx.job)).toMatchObject({ kind: 'hand', state: 'done', cancel: false, file: { folder: 'Plocha', here: true }, handover: '9d1c02aa-5e47-4b1c-8f0a-2c6d7e913b54' });
        expect(H.sanitizeHandoverJob(fx.jobOpen)).toMatchObject({ kind: 'open', research: { name: 'T0042 Josef Vzorný', already: false } });
        const run = { id: 'ho-1', kind: 'hand', tasks: ['T0042'], state: 'running' };
        expect(H.sanitizeHandoverJob({ ...run, phase: 'scans', done: 9, total: 5 })).toMatchObject({ cancel: true, done: 5, total: 5 });
        expect(H.sanitizeHandoverJob({ ...run, phase: 'saving' })!.cancel).toBe(false);
        expect(H.sanitizeHandoverJob({ ...run, cancel: false })!.cancel).toBe(false);
        expect(H.sanitizeHandoverJob({ ...run, kind: 'accept' })!.cancel).toBe(false);
        expect(H.sanitizeHandoverJob({ ...run, state: 'failed', code: 'disk.full', params: { need: 10, free: 3 } })!.refusal).toMatchObject({ code: 'disk.full', params: { needBytes: 10, freeBytes: 3 } });
        // A path never shows, were one to come.
        expect(H.sanitizeHandoverJob({ ...run, file: { name: '/Users/x/a.zip', folder: 'C:\\Users\\x\\Desktop' } })!.file).toMatchObject({ name: 'a.zip', folder: 'Desktop', here: false });
    });

    it('the plan: each section, an item that cannot be read is counted', () => {
        const p = H.sanitizeHandoverPlan(fx.plan)!;
        expect([p.new.length, p.changes.length, p.same.length, p.conflicts.length, p.leads.length, p.notes.length, p.bad]).toEqual([2, 1, 1, 1, 1, 1, 0]);
        expect(p.changes[0]).toMatchObject({ key: 'c3e18a5f7d02', sort: 'change', field: 'birth.date', now: { text: 'asi 1843' }, proposed: { text: '12. 3. 1843' }, source: { page: '88' }, scan: 'M-1' });
        expect(p.same[0]).toMatchObject({ tree: { id: 'P0030' }, result: { id: null, name: 'Marie Ukázková' }, brings: { facts: 2, sources: 1 } });
        expect(p.again).toBeUndefined();
        const odd = H.sanitizeHandoverPlan({ ...fx.plan, changes: [...fx.plan.changes, fx.plan.changes[0], { sort: 'gone' }, { key: 'c-9', sort: 'swap' }] })!;
        expect(odd.changes.map(c => [c.key, c.sort])).toEqual([['c3e18a5f7d02', 'change'], ['c-9', 'other']]);
        expect(odd.bad).toBe(2);
        // The research says a text is not whole.
        expect(H.sanitizeHandoverPlan({ ...fx.plan, notes: [{ ...fx.plan.notes[0], cut: true }] })!.notes[0]!.text.cut).toBe(true);
    });

    it('undoing: what stands in the way', () => {
        const u = H.sanitizeHandoverUndoPreview(fx.undoPreview)!;
        expect(u).toMatchObject({ can: false, refusal: { code: 'task.undo.blocked' }, counts: { back: 2, out: 7, tasks: 1 }, blocked: [{ id: 'P0007', by: { user: true, via: 'app' }, head: '91ac77e0' }] });
        // A plain task's undo is not a result's.
        expect(H.sanitizeHandoverUndoPreview({ task: 'T0042', can: true, counts: {} })).toBeNull();
    });
});

describe('another person\'s text', () => {
    const plan = (text: unknown): H.ForeignText => H.sanitizeHandoverPlan({ ...fx.plan, notes: [{ key: 'q', text }] })!.notes[0]!.text;

    it('stays text: no control nor direction characters, line ends kept', () => {
        expect(plan('a\u0000b\u202ec\r\nd\u2067e')).toEqual({ text: 'a b c\nd e' });
        expect(plan('<b>x</b> & <script>')).toEqual({ text: '<b>x</b> & <script>' });
        expect(H.sanitizeHandoverPlan({ ...fx.plan, leads: [{ key: 'l', title: ' a\n\u200fb ' }] })!.leads[0]!.title).toBe('a b');
    });

    it('is cut at the bound and says so', () => {
        expect(plan('x'.repeat(4000))).toEqual({ text: 'x'.repeat(4000) });
        const long = plan('x'.repeat(4001));
        expect([long.text.length, long.cut]).toEqual([4000, true]);
    });

    it('a cut never tears a character (fuzz): the piece and the rest are the whole text', () => {
        const chars = ['a', 'ž', 'e\u0301', '漢', '字', '𠮷', '😀', '👨‍👩‍👧‍👦', '🇨🇿', '👍🏽', 'ก็', ' '];
        let seed = 7;
        const next = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
        for (let round = 0; round < 400; round++) {
            const parts = Array.from({ length: 4 + next(20) }, () => chars[next(chars.length)]!);
            const text = parts.join('');
            const ends = new Set<number>([0]);
            parts.reduce((at, c) => { ends.add(at + c.length); return at + c.length; }, 0);
            for (let max = 12; max <= text.length + 1; max++) {
                const cut = H.clipForeign(text, max);
                expect(cut + text.slice(cut.length)).toBe(text);
                expect(cut.length).toBeLessThanOrEqual(max);
                expect(ends.has(cut.length), `${JSON.stringify(text)} at ${max}`).toBe(true);
                // Not needlessly short: the next character would not have fitted.
                const after = [...ends].filter(e => e > cut.length).sort((a, b) => a - b)[0];
                if (after !== undefined) expect(after).toBeGreaterThan(max);
            }
        }
        // A single one longer than the room: never half of a pair.
        expect(H.clipForeign('😀😀', 1)).toBe('');
        expect(H.clipForeign('👨‍👩‍👧‍👦', 4)).not.toMatch(/\p{Surrogate}/u);
    });
});

describe('refusals', () => {
    it('each code of the agreement is known, with what it says', () => {
        for (const code of H.HANDOVER_CODES) expect(H.handoverRefused(409, { code }).code).toBe(code);
        expect(H.handoverRefused(409, { code: 'task.handed', params: { task: 'T0042', to: 'Karel Ukázkový', since: '2026-12-24' } }))
            .toMatchObject({ code: 'task.handed', status: 409, params: { task: 'T0042', to: 'Karel Ukázkový', since: '2026-12-24' } });
        expect(H.handoverRefused(409, { code: 'task.hand-state.doing' })).toMatchObject({ code: 'task.hand-state', params: { state: 'doing' }, bridgeCode: 'task.hand-state.doing' });
        expect(H.handoverRefused(409, { code: 'task.undo.later' }).code).toBe('task.undo');
        expect(H.handoverRefused(413, { code: 'handover.too-big', params: { is: 5, max: 3, omit: [{ scan: 'M0012', bytes: 2 }, { task: 'T0042', bytes: 1 }, 5] } }).params)
            .toEqual({ is: 5, max: 3, omit: [{ scan: 'M0012', bytes: 2 }, { task: 'T0042', bytes: 1 }] });
        expect(H.handoverRefused(409, { code: 'handover.moved', preview: fx.preview }).params.preview!.bytes).toBe(11534336);
        expect(H.handoverRefused(409, { code: 'result.moved', plan: fx.plan }).params.plan!.base).toBe('c81f02d9');
        expect(H.handoverRefused(409, { code: 'handover.busy', plan: fx.plan, params: { job: 'ho-1' } }).params).toEqual({ job: 'ho-1' });
    });

    it('an unknown code, no code, an older research', () => {
        expect(H.handoverRefused(409, { code: 'handover.brand-new' })).toMatchObject({ code: 'unknown', bridgeCode: 'handover.brand-new' });
        expect(H.handoverRefused(500, 'oops').code).toBe('unknown');
        expect(H.handoverRefused(404, { error: 'Not found.' }).code).toBe('unsupported');
        expect(H.handoverRefused(404, { code: 'route.unknown' }).code).toBe('unsupported');
        expect(H.handoverRefused(404, { code: 'handover.file-gone' }).code).toBe('handover.file-gone');
        expect(H.handoverRefused(503, null, '7')).toMatchObject({ code: 'research.busy', retryAfter: 7 });
        expect(H.handoverRefused(503, { code: 'research.busy', retry: 9999 }).retryAfter).toBe(60);
        expect(H.handoverRefused(503, null).retryAfter).toBeUndefined();
    });

    it('the link to confirm "the agent decides": only that one', () => {
        const link = fx.decideLink.link;
        expect(H.handoverRefused(403, fx.decideLink).params.link).toBe(link);
        for (const bad of ['https://x.example/?decide=agent&source=own', link.replace('handover', 'send'), link.replace('decide=agent', 'decide=all'), link.replace('source=own', 'source=x'), 'javascript:alert(1)', `${link} x`, 5]) {
            expect(H.handoverDecideLink(bad)).toBe('');
        }
    });
});

describe('/status', () => {
    it('says the handovers, the results and what waits', () => {
        const s = sanitizeLiveStatus(status())!;
        expect(s.handover).toMatchObject({
            strom: '1.47.0', installUrl: 'https://stromapp.info/research/', decides: { own: 'human', other: 'human' }, jobs: [{ id: 'ho-7f3c9a105be2d841', state: 'running', done: 3, cancel: true }],
            handed: { T0042: { to: 'Karel Ukázkový', kind: 'person', remind: true, results: 0, handover: '9d1c02aa-5e47-4b1c-8f0a-2c6d7e913b54' } },
            results: { T0045: { n: 1, left: { text: 'Chybí matrika oddaných 1861–1870.' } } },
        });
        expect(sanitizeLiveStatus(status({ waiting: fx.asks }))!.handover!.asks.map(a => a.kind)).toEqual(['same', 'result-left']);
        const from = sanitizeLiveStatus(status(fx.recipient))!.handover!.from!;
        expect(from).toMatchObject({ name: 'Vzorní', tasks: [{ id: 'T0042' }], returned: { n: 1 }, changedSince: true, started: false });
    });

    it('an address of an install page elsewhere is not taken', () => {
        for (const installUrl of ['http://stromapp.info/', 'https://stromapp.info.evil.example/', 'https://x@stromapp.info/', 'javascript:1', 'https://notstromapp.info/']) {
            expect(sanitizeLiveStatus(status({ handover: { installUrl } }))!.handover!.installUrl).toBe('');
        }
        expect(sanitizeLiveStatus(status({ handover: { installUrl: 'https://beta.stromapp.info/research/' } }))!.handover!.installUrl).toBe('https://beta.stromapp.info/research/');
    });

    it('without the feature everything is as before; with it nothing else changes', () => {
        const old = sanitizeLiveStatus(status({ features: ['task.handed'] }))!;
        expect('handover' in old).toBe(false);
        const { handover: _h, features: _f, ...now } = sanitizeLiveStatus(status())!;
        const { features: _g, ...before } = sanitizeLiveStatus(status({ features: [] }))!;
        expect(now).toEqual(before);
        expect(H.handoverCan(['task.handover.many', 'task.handover.review'])).toEqual({ one: false, many: false, review: false, decide: false });
        expect(H.handoverCan(null).one).toBe(false);
        expect(H.handoverCan(fx.features)).toEqual({ one: true, many: true, review: true, decide: true });
        expect(H.handoverCan(['task.handover'], true).one).toBe(false);
        expect(H.handoverCan(['task.handover', 'task.handover.device'], true).one).toBe(true);
        // The feature alone, nothing said yet.
        expect(sanitizeLiveStatus(status({ handover: 'x', waiting: null, queue: 5 }))!.handover).toEqual({ strom: '', installUrl: '', decides: { own: 'human', other: 'human' }, jobs: [], handed: {}, results: {}, asks: [] });
    });

    it('the light status: its part read when announced, the rest kept when it cannot be read', async () => {
        const URL_ = 'http://127.0.0.1:5/tok/status';
        const light = (parts: Rec): Rec => ({ ...status(), features: [...fx.features, STATUS_PARTS_FEATURE], handover: undefined, parts });
        const asked: string[] = [];
        const read = async (u: string): Promise<unknown> => { asked.push(u); return { part: 'handover', rev: 'r1', handover: fx.status.handover }; };
        forgetStatusParts();
        expect(sanitizeLiveStatus(await completeStatus(URL_, light({}), read))!.handover!.strom).toBe('');
        expect(asked).toEqual([]);
        expect(sanitizeLiveStatus(await completeStatus(URL_, light({ handover: 'r1' }), read))!.handover!.strom).toBe('1.47.0');
        expect(asked).toEqual(['http://127.0.0.1:5/tok/status/handover']);
        forgetStatusParts();
        const s = await completeStatus(URL_, light({ handover: 'r2' }), async () => { throw new Error('gone'); });
        expect(sanitizeLiveStatus(s)!.head).toBe('h1');
        forgetStatusParts();
    });
});

describe('what a result left to decide, in Awaiting action', () => {
    const live = (features: string[]) => sanitizeLiveStatus({ ...status({ waiting: fx.asks }), features })!.waiting;

    it('is there with the feature, in the section of decisions, with its person', () => {
        const w = live([H.HANDOVER_FEATURE]);
        expect(w.map(x => [x.id, x.kind, x.section])).toEqual([['W-H-H0012', 'same', 'decide'], [`W-R-${fx.asks[1]!.result}`, 'result-left', 'decide']]);
        expect(w[0]!.person).toBe('P0051');
        expect(w[1]!.person).toBeUndefined();
    });

    it('is nowhere without it', () => {
        expect(live([])).toEqual([]);
    });

    afterEach(() => vi.unstubAllGlobals());

    it('is kept for the time the bridge does not answer, the same', () => {
        const store = new Map<string, string>();
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); },
            key: (i: number) => [...store.keys()][i] ?? null, get length() { return store.size; },
        });
        const w = live([H.HANDOVER_FEATURE]);
        noteResearchWaiting(TREE, w, { features: [H.HANDOVER_FEATURE] });
        expect(storedResearchWaiting(TREE)!.items).toEqual(w);
        // Settled here: only that one goes, the rest and the time stay as they were said.
        const { at } = storedResearchWaiting(TREE)!;
        dropResearchWaitingItem(TREE, 'none such');
        expect(storedResearchWaiting(TREE)!.items).toEqual(w);
        dropResearchWaitingItem(TREE, w[0]!.id);
        expect(storedResearchWaiting(TREE)).toMatchObject({ at, items: w.slice(1) });
        expect(storedResearchWaiting(TREE)!.items).toHaveLength(w.length - 1);
    });

    it('the version that joins just these two; none said, none guessed', () => {
        const a = H.sanitizeHandoverAsk(fx.asks[0]) as Extract<H.HandoverAsk, { kind: 'same' }>;
        const h = (links: unknown[]) => ({ id: 'H0012', variants: [{ id: 'A', links: [] }, { id: 'B', links }] }) as never;
        expect(H.samePersonVariant(h([{ kind: 'same', persons: ['P0030', 'P0051'] }]), a)).toBe('B');
        expect(H.samePersonVariant(h([{ kind: 'same', persons: ['P0030', 'P0052'] }]), a)).toBeNull();
        expect(H.samePersonVariant(h([{ kind: 'partners', persons: ['P0030', 'P0051'] }]), a)).toBeNull();
        expect(H.samePersonVariant(undefined, a)).toBeNull();
    });
});
