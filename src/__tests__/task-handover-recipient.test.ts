/** What the recipient of a task sees, told from the bridge's data (spec 201 A2). Invented data only. */
import { readFileSync } from 'node:fs';
import {
    fillReturnRows, recipientNextMany, recipientTasks, recipientTaskWord, returnBlockedMany, returnLetterMany, returnRestText, returnRows,
} from '../task-handover-view';
import { describe, expect, it } from 'vitest';
import {
    fileTaskWords, handoverFileText, handoverRefusedText, HANDOVER_STROM, queueTaskFrom, recipientNext, returnBlocked, returnLetterText, returnLines, returnStateChanged, returnTotal,
} from '../task-handover-view.js';
import {
    handoverRefused, sanitizeHandoverFile, sanitizeHandoverJob, sanitizeHandoverRecipient, sanitizeHandoverReturnPreview, sanitizeLiveHandover,
} from '../task-handover.js';
import many from './fixtures/task-handover-many.json';
import type { HandoverFileSaid } from '../task-handover-file.js';
import type { Language } from '../strings.js';

type Rec = Record<string, unknown>;
const samples = JSON.parse(readFileSync(new URL('./fixtures/task-handover.json', import.meta.url), 'utf8')) as Rec & { features: string[]; recipient: { handover: { from: Rec } } };
/** What a research with the handover really answered. */
const answers = JSON.parse(readFileSync(new URL('./fixtures/task-handover-return.json', import.meta.url), 'utf8')) as Record<'return-preview' | 'return-preview-second' | 'return-preview-same' | 'return-preview-nothing' | 'return-moved-409' | 'status-from-returned' | 'status-from-finished', Rec>;
const LANGS: Language[] = ['cs', 'en', 'de', 'pl'];
const from = (over: Rec = {}) => sanitizeHandoverRecipient({ ...structuredClone(samples.recipient.handover.from), returned: undefined, changedSince: false, ...over })!;
const preview = (over: Rec = {}) => sanitizeHandoverReturnPreview({ ...structuredClone(samples.returnPreview as Rec), ...over })!;

describe('what a task from another research needs next', () => {
    it('archives, the agent, its work, the result', () => {
        expect(recipientNext(from())).toBe('archives');
        expect(recipientNext(from({ archives: 2 }))).toBe('run');
        expect(recipientNext(from({ archives: 2, started: true, working: true }))).toBe('working');
        expect(recipientNext(from({ archives: 2 }), true)).toBe('working');
        expect(recipientNext(from({ archives: 2, started: true, found: { sources: 1 } }))).toBe('return');
        expect(recipientNext(from({ archives: 2, started: true }))).toBe('return');
    });
    it('after a result: only what was added since asks for another', () => {
        const returned = { n: 1, at: '2026-12-26T18:04:00Z' };
        expect(recipientNext(from({ archives: 2, started: true, found: { sources: 1 }, returned, changedSince: false }))).toBe('returned');
        expect(recipientNext(from({ archives: 2, started: true, found: { sources: 1 }, returned, changedSince: true }))).toBe('return');
    });
    it('the queue says from whom, only at the tasks that came', () => {
        const h = sanitizeLiveHandover({ handover: samples.recipient.handover, features: samples.features })!;
        expect(queueTaskFrom(h, 'T0042', 'cs')).toBe('· od: Vzorní');
        expect(queueTaskFrom(h, 'T0043', 'cs')).toBe('');
        expect(queueTaskFrom(undefined, 'T0042', 'cs')).toBe('');
    });
});

describe('a file that is no task', () => {
    const kinds: HandoverFileSaid[] = [{ kind: 'newer' }, { kind: 'gift' }, { kind: 'broken' }, { kind: 'foreign' }, { kind: 'too-big', is: 2_147_483_648, max: 1_073_741_824 }];
    it.each(LANGS)('has its own sentence, never the same one twice (%s)', (l) => {
        const said = kinds.map(k => handoverFileText(k, l));
        expect(said.every(Boolean)).toBe(true);
        expect(new Set(said).size).toBe(kinds.length);
        expect(handoverFileText({ kind: 'task' }, l)).toBeNull();
        expect(handoverFileText({ kind: 'result' }, l)).toBeNull();
        expect(said[4]).toMatch(/2 GB.*1 GB/);
    });
    it('refusals of the recipient have sentences of their own', () => {
        for (const l of LANGS) {
            const unknown = handoverRefusedText(handoverRefused(409, { code: 'something.new' }), l);
            for (const code of ['handover.broken', 'handover.newer', 'handover.own', 'handover.other-research', 'task.return-session', 'handover.nothing', 'task.return-commit']) {
                expect(handoverRefusedText(handoverRefused(409, { code }), l), `${l} ${code}`).not.toBe(unknown);
            }
        }
        expect(handoverRefusedText({ code: 'unsupported', status: 404, bridgeCode: '', params: {} }, 'en')).toContain(HANDOVER_STROM);
    });
    it('the task reads by its name always, with the words of its sender beside it', () => {
        const f = sanitizeHandoverFile(samples.file)!;
        expect(fileTaskWords(f.tasks[0])).toEqual({ name: f.tasks[0].what, words: { text: 'Křest má být ve Lhotce kolem roku 1843.' } });
        expect(fileTaskWords({ id: 'T0001', what: 'Find it' })).toEqual({ name: 'Find it' });
        // Words that name nothing ("missing") never stand instead of the task; the same words are not said twice.
        expect(fileTaskWords({ id: 'T0001', what: 'Find it', words: { text: 'missing' } }).name).toBe('Find it');
        expect(fileTaskWords({ id: 'T0001', what: 'Find it', words: { text: 'Find it' } })).toEqual({ name: 'Find it' });
        expect(fileTaskWords({ id: 'T0001', what: '' }).name).toBe('T0001');
    });
});

describe('a result given back', () => {
    it('lists what was added since the one before, with an example', () => {
        expect(returnLines(preview(), 'cs')).toEqual([
            { text: '1 pramen', example: 'Matrika narozených Lhotka 1841–1850, s. 88' }, { text: '1 sken', example: '' }, { text: '1 nový údaj', example: '' },
            { text: 'a další záznamy: 1', example: '' },
        ]);
        expect(returnLines(preview({ prev: undefined, sincePrev: undefined }), 'cs').map(x => x.text)).toEqual(['1 pramen', '1 sken', '1 nový údaj', '1 hledání s nálezem', '2 hledání bez nálezu', 'a další záznamy: 4']);
    });
    it('the same state with nothing added is held, another state is a new result', () => {
        const p = preview({ nothing: true });
        expect(returnBlocked(p, true, '', 'cs')).toBe('Od výsledku 1 nic nepřibylo.');
        expect(returnBlocked(p, false, 'Chybí matrika oddaných.', 'cs')).toBe('');
        expect(returnBlocked(p, false, '  \n', 'cs')).toBe('Chybí, co zbývá.');
        const u = preview({ nothing: true, done: false, left: 'Chybí matrika.' });
        expect(returnStateChanged(u, false, ' Chybí  matrika. ')).toBe(false);
        expect(returnStateChanged(u, false, 'Chybí jiná matrika.')).toBe(true);
        expect(returnBlocked(preview({ can: false, code: 'task.return-session' }), true, '', 'cs')).toBe('Vrátit jde, až agent skončí, nebo po jeho zastavení v Teď.');
    });
    it('the first result may carry nothing but how the task stands', () => {
        expect(returnBlocked(preview({ n: 1, prev: undefined, nothing: true, done: false }), false, 'Archiv nebyl dostupný.', 'cs')).toBe('');
    });
    it('the text for the sender', () => {
        expect(returnLetterText(2, 'Najít křest osoby Josef Vzorný.', false, 'cs')).toContain('výsledek 2 k úkolu Najít křest osoby Josef Vzorný: nedokončený.');
        expect(returnLetterText(1, 'x', true, 'pl')).toContain(': gotowe.');
    });
    it('what the research really answers: every record of the file is counted, what is living and the summary are known', () => {
        const read = (name: 'return-preview' | 'return-preview-second' | 'return-preview-same' | 'return-preview-nothing') => {
            const raw = answers[name].answer as Rec;
            const p = sanitizeHandoverReturnPreview(raw)!;
            expect(p.state, name).toBe(raw.state);
            expect(p.living, name).toBe(raw.living);
            expect(p.summary?.text ?? null, name).toBe(raw.summary || null);
            expect(returnTotal(p.counts), name).toBe(Object.values(raw.counts as Record<string, number>).reduce((a, b) => a + b, 0));
            return p;
        };
        expect(returnTotal(read('return-preview').counts)).toBe(4);
        expect(returnTotal(read('return-preview-second').counts)).toBe(6);
        expect(returnLines(read('return-preview-second'), 'cs').map(x => x.text)).toEqual(['1 pramen', '1 sken']);
        expect(read('return-preview-same').nothing).toBe(true);
        expect(returnTotal(read('return-preview-nothing').counts)).toBe(0);
    });
    it('no record is left out of the lines, each kind once', () => {
        const counts = { sources: 1, scans: 1, people: 1, factsAdded: 1, factsChanged: 1, found: 1, notFound: 1, otherNew: 1, otherChanged: 1, removed: 1, notes: 1 };
        const said = returnLines(preview({ prev: undefined, sincePrev: undefined, counts }), 'en').map(x => x.text);
        expect(said.reduce((n, x) => n + Number(/\d+/.exec(x)![0]), 0)).toBe(11);
    });
    it('the research changed meanwhile: the preview in the refusal is the one of a result', () => {
        const moved = handoverRefused(409, answers['return-moved-409'].answer);
        expect(moved.code).toBe('handover.moved');
        expect(moved.params.preview).toBeUndefined();
        expect(moved.params.returnPreview).toMatchObject({ n: 1, state: (answers['return-preview'].answer as Rec).state, living: 0 });
        const handing = handoverRefused(409, { code: 'handover.moved', params: { preview: samples.preview } });
        expect(handing.params.returnPreview).toBeUndefined();
        expect(handing.params.preview!.bytes).toBe(11534336);
    });
    it('returned unfinished is known, a research that does not say it leaves it open', () => {
        const back = (name: 'status-from-returned' | 'status-from-finished') => sanitizeHandoverRecipient((answers[name].handover as Rec).from)!.returned!;
        expect(back('status-from-returned')).toMatchObject({ n: 1, finished: false });
        expect(back('status-from-finished').finished).toBe(true);
        expect(from({ returned: { n: 1, at: '2026-12-26T18:04:00Z' } }).returned!.finished).toBeUndefined();
    });
    it('a finished work names its result for showing the file', () => {
        expect(sanitizeHandoverJob({ id: 'ho-1', kind: 'return', tasks: ['T0042'], state: 'done', result: '51aa7c3e-08d2-4f6b-9b17-e4c0a2d85f63' })!.result).toBe('51aa7c3e-08d2-4f6b-9b17-e4c0a2d85f63');
        expect(sanitizeHandoverJob({ id: 'ho-1', kind: 'return', tasks: ['T0042'], state: 'done', result: '../x' })!.result).toBeUndefined();
    });
});

describe('several tasks of one file (U9)', () => {
    const raw = (tasks: Record<string, unknown>[], more: Record<string, unknown> = {}) => sanitizeHandoverRecipient({ name: 'Vzorní', since: '2026-12-24', archives: 2, started: true, found: { sources: 1 }, tasks, ...more })!;
    const A = { id: 'T0042', what: 'Najít křest osoby Josef Vzorný.' };
    const B = { id: 'T0045', what: 'Najít oddací zápis' };
    const C = { id: 'T0046', what: 'Přečíst sčítání 1880' };
    const day = (iso: string): string => iso.slice(0, 10);
    const preview = (over: Record<string, unknown> = {}) => sanitizeHandoverReturnPreview({ n: 1, to: 'Vzorní', bytes: 10, counts: { sources: 1 }, done: true, ...over })!;

    it('finished ones go back while the agent works on another; one it works on cannot', () => {
        const r = raw([{ ...A, state: 'done' }, { ...B, state: 'working' }, { ...C, state: 'open' }], { working: true });
        const tasks = recipientTasks(r);
        expect(tasks.map(t => t.can)).toEqual([true, false, true]);
        expect(recipientNextMany(r, tasks, true)).toEqual({ next: 'return', done: 1, rest: 2 });
        expect(returnRows(tasks).map(t => t.on)).toEqual([true, false, false]);
        expect(recipientTasks(raw([{ ...A, state: 'open' }, { ...B, state: 'open' }]), [{ task: B.what }]).map(t => t.state)).toEqual(['open', 'working']);
    });

    it('what is next: the rest is still to be run, all back is said, more found goes once more', () => {
        const back = { returnedIn: { n: 1, at: '2026-12-26T18:04:00Z', finished: true }, state: 'returned' };
        const some = raw([{ ...A, ...back }, { ...B, state: 'open' }], { returned: { n: 1, at: '2026-12-26T18:04:00Z' } });
        expect(recipientNextMany(some, recipientTasks(some)).next).toBe('run');
        const all = raw([{ ...A, ...back }, { ...B, ...back }], { returned: { n: 1, at: '2026-12-26T18:04:00Z' } });
        expect(recipientNextMany(all, recipientTasks(all)).next).toBe('returned');
        expect(recipientTasks(all).some(t => t.can)).toBe(false);
        const more = { ...all, changedSince: true };
        expect(recipientNextMany(more, recipientTasks(more)).next).toBe('return');
        expect(recipientTasks(more).every(t => t.can)).toBe(true);
        // A research that says nothing of each task: as one task is.
        const plain = raw([A, B]);
        expect(recipientNextMany(plain, recipientTasks(plain)).next).toBe('return');
    });

    it('begun and left unfinished, nobody at it now: it can go back, and says so', () => {
        const r = raw([{ ...A, state: 'working' }, { ...B, state: 'open' }], { working: false })!;
        const tasks = recipientTasks(r);
        expect(tasks.map(t => [t.state, t.can])).toEqual([['begun', true], ['open', true]]);
        expect(recipientTaskWord(tasks[0]!, 'cs', day)).toBe('rozdělaný');
        expect(recipientNextMany(r, tasks)).toEqual({ next: 'run', done: 0, rest: 2 });
        expect(recipientNextMany({ ...r, archives: 0 }, tasks).next).toBe('return');
        // The agent at it: only once it is done.
        const busy = raw([{ ...A, state: 'working' }, { ...B, state: 'open' }], { working: true })!;
        expect(recipientTasks(busy).map(t => t.can)).toEqual([false, true]);
    });

    it('begun as the research says it, also while the agent is at another task of the file', () => {
        const real = sanitizeLiveHandover({ features: samples.features, ...many['status-from-begun'] })!.from!;
        expect(recipientTasks(real).filter(t => t.state === 'begun').map(t => t.id)).toEqual(['T0004']);
        const r = raw([{ ...A, state: 'working', begun: true }, { ...B, state: 'working' }, { ...C, state: 'open', begun: 'yes' }], { working: true });
        expect(r.tasks[2]).not.toHaveProperty('begun');
        expect(recipientTasks(r).map(t => [t.state, t.can])).toEqual([['begun', true], ['working', false], ['open', true]]);
        // The agent took it up again: what is worked on now goes before what was said of it.
        expect(recipientTasks(r, [{ task: A.what }]).map(t => t.state)).toEqual(['working', 'working', 'open']);
    });

    it('one returned unfinished goes again, one returned done does not', () => {
        const r = raw([{ ...A, state: 'returned', returnedIn: { n: 1, at: '2026-12-26T18:04:00Z' } }, { ...B, state: 'returned', returnedIn: { n: 1, at: '2026-12-26T18:04:00Z', finished: false } }]);
        const tasks = recipientTasks(r);
        expect(tasks.map(t => t.can)).toEqual([false, true]);
        expect(tasks.map(t => recipientTaskWord(t, 'cs', day))).toEqual(['vráceno ve výsledku 1 (2026-12-26)', 'vráceno ve výsledku 1 (2026-12-26) · nedokončený']);
        const rows = returnRows(tasks);
        expect(rows.map(x => x.on)).toEqual([false, true]);
        expect(returnRestText(rows, 2, 'cs')).toBe('Pak bude vráceno vše: 2 ze 2.');
    });

    it('how each stands: filled in by the research, never over the word of the person', () => {
        const rows = returnRows(recipientTasks(raw([{ ...A, state: 'done' }, { ...B, state: 'done' }, { ...C, state: 'open' }])));
        const said = rows.map(r => (r.id === B.id ? { ...r, done: false, left: 'mé slovo', said: true } : r));
        const got = fillReturnRows(said, preview({ tasks: [{ id: 'T0042', done: false, left: 'Kniha 1843' }, { id: 'T0045', done: true }] }));
        expect(got.map(r => [r.done, r.left])).toEqual([[false, 'Kniha 1843'], [false, 'mé slovo'], [false, '']]);
        // One answer for all of several says nothing of each.
        expect(fillReturnRows(rows, preview({ done: false, left: 'zbytek' }))).toEqual(rows);
        expect(fillReturnRows(rows.map(r => ({ ...r, on: r.id === A.id })), preview({ done: false, left: 'zbytek' }))[0]).toMatchObject({ done: false, left: 'zbytek' });
    });

    it('why it cannot be made', () => {
        const rows = returnRows(recipientTasks(raw([{ ...A, state: 'done' }, { ...B, state: 'open' }])));
        const none = rows.map(r => ({ ...r, on: false }));
        expect(returnBlockedMany(preview(), none, 'cs')).toBe('Žádný úkol není zaškrtnutý.');
        expect(returnBlockedMany(preview(), rows, 'cs')).toBe('');
        expect(returnRestText(rows, 1, 'en')).toContain('result 2');
        const both = rows.map(r => ({ ...r, on: true }));
        expect(returnBlockedMany(preview(), both, 'en')).toBe('What is left is missing.');
        const nothing = preview({ n: 2, nothing: true, prev: { n: 1, at: '2026-12-26T18:04:00Z' } });
        // A task that goes for the first time is new by itself; one that only repeats the last result is not.
        expect(returnBlockedMany(nothing, rows, 'en')).toBe('');
        const again = rows.map(r => ({ ...r, returnedIn: { n: 1, at: '' }, on: r.id === A.id }));
        expect(returnBlockedMany(nothing, again, 'en')).toBe('Nothing was added since result 1.');
        expect(returnBlockedMany(nothing, again.map(r => ({ ...r, done: false, left: 'x' })), 'en')).toBe('');
    });

    it('the text sent with it: the names from the file, each with how it stands', () => {
        expect(returnLetterMany(1, [{ ...A, done: true }, { ...B, done: false }], 'cs')).toContain('– Najít křest osoby Josef Vzorný: hotový\n– Najít oddací zápis: nedokončený\n');
    });
});
