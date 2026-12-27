/** What the recipient of a task sees, told from the bridge's data (spec 201 A2). Invented data only. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    fileTaskWords, handoverFileText, handoverRefusedText, HANDOVER_STROM, queueTaskFrom, recipientNext, returnBlocked, returnLetterText, returnLines, returnStateChanged, returnTotal,
} from '../task-handover-view.js';
import {
    handoverRefused, sanitizeHandoverFile, sanitizeHandoverJob, sanitizeHandoverRecipient, sanitizeHandoverReturnPreview, sanitizeLiveHandover,
} from '../task-handover.js';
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
    it('the task reads in the words of its sender, else by its name', () => {
        const f = sanitizeHandoverFile(samples.file)!;
        expect(fileTaskWords(f.tasks[0]).text).toBe('Křest má být ve Lhotce kolem roku 1843.');
        expect(fileTaskWords({ id: 'T0001', what: 'Find it' }).text).toBe('Find it');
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
