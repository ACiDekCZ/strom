/** What the screens of handing a task over tell from the bridge's data (spec 201 A1). Invented data only. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    dropAllScans, handedDaysOf, handedOf, handoverAbout, handoverLetter, handoverMaking, handoverOffered, handoverRefusedText, handoverReminder, handoverSize, handoverState,
    leftOutText, markedParts, namesWith, noPicks, picksFor, pickScan, readNames, scanPicked, scansSplit, type HandoverSource,
} from '../task-handover-view.js';
import { HANDOVER_CODES, handoverRefused, sanitizeHandoverJob, sanitizeHandoverPreview, sanitizeLiveHandover, type HandoverScan } from '../task-handover.js';
import type { Language } from '../strings.js';

type Rec = Record<string, unknown>;
const samples = JSON.parse(readFileSync(new URL('./fixtures/task-handover.json', import.meta.url), 'utf8')) as Rec & { features: string[]; status: Rec };
const live = () => sanitizeLiveHandover({ ...structuredClone(samples.status), features: samples.features })!;
const preview = (over: Rec = {}) => sanitizeHandoverPreview({ ...structuredClone(samples.preview as Rec), ...over })!;
const LANGS: Language[] = ['cs', 'en', 'de', 'pl'];
const scan = (id: string, over: Partial<HandoverScan> = {}): HandoverScan => ({ ...preview().scans[0], id, why: undefined, locked: false, ...over }) as HandoverScan;

describe('whether a task can be handed over', () => {
    const s = (over: Partial<HandoverSource> = {}): HandoverSource => ({ features: samples.features, working: [], ...over });
    const q = { id: 'T0045', text: 'Find the marriage' };
    it('only a research that says so; a device needs its own feature', () => {
        expect(handoverOffered(null)).toBe(false);
        expect(handoverOffered({ features: ['queue.state'] })).toBe(false);
        expect(handoverOffered({ features: ['task.handover'] })).toBe(true);
        expect(handoverOffered({ features: ['task.handover'] }, true)).toBe(false);
    });
    it('says what stands in the way', () => {
        expect(handoverState(s(), q)).toBe('ok');
        expect(handoverState(s(), q, true)).toBe('phone');
        expect(handoverState(s({ ended: true }), q)).toBe('offline');
        expect(handoverState(s({ lostSince: 0 }), q)).toBe('offline');
        expect(handoverState(s({ working: [{ task: q.text }] }), q)).toBe('working');
        expect(handoverState(s({ working: [{ task: q.text, paused: {} }] }), q)).toBe('ok');
        expect(handoverState(s(), { ...q, heldBy: 'x' })).toBe('working');
        const h = live();
        expect(handoverMaking(h, 'T0042')?.state).toBe('running');
        expect(handoverState(s({ handover: h }), { id: 'T0042', text: '' })).toBe('making');
        expect(handoverState(s({ handover: { ...h, jobs: [] } }), { id: 'T0042', text: '' })).toBe('handed');
    });
});

describe('the picks of step 2', () => {
    const ahead = scan('M1'), family = scan('M2', { why: 'family' } as never), locked = scan('M3', { why: 'archive', locked: true } as never);
    it('keeps only what differs from the choice in advance; a locked scan never goes', () => {
        let p = pickScan(family, true, noPicks(), 'person');
        expect(p).toEqual({ with: ['M2'], without: [], drop: [] });
        expect(pickScan(family, false, p, 'person')).toEqual(noPicks());
        p = pickScan(ahead, false, noPicks(), 'person');
        expect(p.without).toEqual(['M1']);
        expect(pickScan(ahead, true, p, 'person')).toEqual(noPicks());
        expect(pickScan(locked, true, noPicks(), 'person')).toEqual(noPicks());
        expect([ahead, family, locked].map(x => scanPicked(x, noPicks(), 'person'))).toEqual([true, false, false]);
        expect([ahead, family, locked].map(x => scanPicked(x, noPicks(), 'computer'))).toEqual([true, true, false]);
    });
    it('without any scan, and to an own computer nothing of the texts is left out', () => {
        const all = [ahead, family, locked];
        const p = dropAllScans(all, { with: ['M2'], without: [], drop: ['t1'] }, 'person');
        expect(all.some(x => scanPicked(x, p, 'person'))).toBe(false);
        expect(picksFor(p, 'computer')).toEqual({ with: [], without: ['M1'], drop: [] });
        expect(dropAllScans(all, noPicks(), 'computer').without).toEqual(['M1', 'M2']);
    });
    it('counts what goes and what stays home by its reason', () => {
        const p = preview();
        expect(scansSplit(p.scans).out.length).toBe(p.scans.filter(x => !x.in).length);
        expect(leftOutText(p, 0, 'en')).toContain('1 family photo');
        expect(leftOutText({ scans: [], missing: 0 }, 0, 'en')).toBe('');
    });
    it('says whom the task is about only to the sender and only for another person', () => {
        const about = [{ id: 'P0021', name: 'Alena Vzorná', born: '1938' }];
        expect(handoverAbout(preview({ about }))).toEqual({ name: 'Alena Vzorná', born: '1938' });
        expect(handoverAbout({ ...preview({ about }), for: 'computer' })).toBeNull();
        expect(handoverAbout(preview({ about: [] }))).toBeNull();
    });
});

describe('a text cut by its marks', () => {
    it('joined is the text, whatever the marks and characters (fuzz)', () => {
        const alphabet = ['a', 'ž', ' ', '\n', '👩‍👩‍👧', '🇨🇿', 'e\u0301', 'n\u030c', '王', '小明', '한', '<b>', '𠮷'];
        let seed = 7;
        const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
        for (let i = 0; i < 2000; i++) {
            const text = Array.from({ length: rnd(14) }, () => alphabet[rnd(alphabet.length)]).join('');
            const marks = Array.from({ length: rnd(5) }, () => { const from = rnd(text.length + 2); return { from, to: from + rnd(6) - 1, why: 'name' as never }; });
            const parts = markedParts({ text, marks });
            expect(parts.map(p => p.text).join('')).toBe(text);
            expect(parts.every(p => p.text !== '')).toBe(true);
        }
    });
    it('marks exactly what is marked', () => {
        expect(markedParts({ text: 'od 👩‍👩‍👧 王小明.', marks: [{ from: 12, to: 15, why: 'name' as never }] }))
            .toEqual([{ text: 'od 👩‍👩‍👧 ' }, { text: '王小明', why: 'name' }, { text: '.' }]);
    });
});

describe('handed over', () => {
    it('counts the days from the handing over, or from the last result', () => {
        const m = handedOf(live(), 'T0042')!;
        const now = new Date(2026, 11, 27, 10).getTime();
        expect(handedDaysOf(m, now)).toBe(37);
        expect(handedDaysOf({ ...m, group: { ...m.group, lastResultAt: '2026-12-20T10:00:00Z' } } as never, now)).toBe(7);
        expect(handedOf(live(), 'T0045')).toBeNull();
        expect(handedOf(undefined, 'T0042')).toBeNull();
    });
    it('the letter says the version and the address, never a living person\'s name of its own', () => {
        for (const l of LANGS) {
            const t = handoverLetter({ kind: 'person', to: 'Karel Ukázkový', task: 'T0045', whatOut: 'Find the marriage.', research: 'Vzorní', handover: live() }, l);
            expect(t).toContain(live().strom!); expect(t).toContain(live().installUrl!); expect(t).toContain('Find the marriage'); expect(t).not.toContain('..');
            expect(t).not.toMatch(/undefined|null/);
        }
    });
    it('to another person only the name as it left in the file goes, without it the number; an own computer keeps the queue\'s', () => {
        const own = 'Find the baptism of Alena Vzorná, born 1938.';
        for (const l of LANGS) {
            for (const whatOut of [undefined, 'Find the baptism of a living person.']) {
                for (const t of [handoverLetter({ kind: 'person', to: 'Karel', task: 'T0045', whatOut, research: 'Vzorní', handover: live() }, l),
                    handoverReminder({ kind: 'person', whatOut }, 'T0045', own, l)]) {
                    expect(t).toContain(whatOut?.slice(0, -1) ?? 'T0045');
                    expect(t).not.toMatch(/Alena|Vzorná|1938|\.\.|undefined/);
                }
            }
            expect(handoverReminder({ kind: 'computer' }, 'T0045', own, l)).toContain('Alena Vzorná');
        }
    });
    it('the research\'s name in the letter is the one that left; unknown, the sentence goes without it', () => {
        for (const l of LANGS) {
            const letter = (research: string): string => handoverLetter({ kind: 'person', to: 'Karel', task: 'T0045', whatOut: 'Find it', research, handover: live() }, l);
            expect(letter('Vzorní ze Lhotky')).toContain('Vzorní ze Lhotky: Find it');
            expect(letter('')).toContain(': Find it');
            expect(letter('')).not.toMatch(/  |undefined|\s:/);
        }
        expect(handedOf(live(), 'T0042')!.fromName).toBe('Vzorní');
    });
    it('names typed last, the newest first, one once', () => {
        expect(namesWith(['Laptop', 'karel ukázkový'], ' Karel Ukázkový ')).toEqual(['Karel Ukázkový', 'Laptop']);
        expect(namesWith(['a'], ' ')).toEqual(['a']);
        expect(namesWith(Array.from({ length: 9 }, (_, i) => `n${i}`), 'x')).toHaveLength(8);
        expect(readNames('{')).toEqual([]);
        expect(readNames('[1,"a",""]')).toEqual(['a']);
    });
});

describe('a refusal in the app\'s own words', () => {
    it('every code has a sentence in every language, never the code itself', () => {
        for (const l of LANGS) for (const code of [...HANDOVER_CODES, 'nonsense']) {
            const t = handoverRefusedText(handoverRefused(409, { code, error: 'English of the bridge' }), l);
            expect(t.trim(), `${l} ${code}`).not.toBe('');
            expect(t).not.toMatch(/undefined|English of the bridge|\.\.$/);
        }
    });
    it('says the sizes, and one full stop after a date with its own', () => {
        expect(handoverRefusedText(handoverRefused(507, { code: 'disk.full', params: { free: 1_048_576, need: 13_631_488 } }), 'en')).toBe('The disk has 1 MB free, the file needs 13 MB.');
        const r = handoverRefused(409, { code: 'task.handed', params: { to: 'Karel', since: '2026-11-20' } });
        expect(handoverRefusedText(r, 'de', () => '20.11.')).toBe('Die Aufgabe ist bereits übergeben: Karel, seit 20.11.');
        expect(handoverSize(11_534_336, 'cs')).toBe('11 MB');
    });

    it('an archive, no signing key and a failure of the research have sentences of their own, a job that failed too', () => {
        for (const lang of LANGS) {
            const other = handoverRefusedText(handoverRefused(409, { code: 'something.new' }), lang);
            const said = [['handover.archive', 409], ['handover.no-key', 409], ['handover.failed', 500]].map(([code, status]) =>
                handoverRefusedText(handoverRefused(status as number, { error: 'the bridge says', text: 'the bridge says', code }), lang));
            expect(new Set([...said, other]).size, lang).toBe(4);
            for (const t of said) expect(t).not.toContain('the bridge says');
            // An archive: nothing of an agent.
            expect(said[0]).not.toMatch(/agent|\bAI\b|KI\b/i);
        }
        const job = sanitizeHandoverJob({ id: 'ho-1', kind: 'accept', tasks: ['T0042'], state: 'failed', code: 'handover.failed' })!;
        expect(job.refusal?.code).toBe('handover.failed');
    });
});
