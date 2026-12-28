/**
 * What the screens of handing a task over (spec 201, A1) tell from the bridge's data, without the DOM: whether a task
 * can be handed over now, what the picks of step 2 mean, how a task handed over reads, and the app's own sentence of
 * a refusal. The shapes come read from task-handover.ts.
 */

import type { LiveWaiting } from './research-link.js';
import { researchTaskRef } from './research-link.js';
import { calendarDaysBetween, localDayOf } from './research-waiting-write.js';
import { getStringsForLang, type Language } from './strings.js';
import type { HandoverFileSaid } from './task-handover-file.js';
import {
    handoverCan, type ForeignText, type HandedMore, type HandoverFile, type HandoverJob, type HandoverPerson, type HandoverPreview, type HandoverRecipient, type HandoverRefused, type HandoverReturnCounts,
    type HandoverReturnedIn, type HandoverReturnPreview, type HandoverScan, type HandoverText, type HandoverTo, type LiveHandover,
} from './task-handover.js';

/** What of a session the handover is told from. */
export interface HandoverSource {
    ended?: boolean;
    lostSince?: number | null;
    features?: readonly string[] | null;
    working: readonly { task?: string; paused?: unknown }[];
    waiting?: readonly LiveWaiting[];
    handover?: LiveHandover;
}

/** The task itself at the place asked about. */
export interface HandoverQueued { id: string; text: string; heldBy?: unknown }

/** Whether a task can be handed over now; `making`: its file is being made (the dialog shows it). */
export type HandoverState = 'ok' | 'making' | 'working' | 'handed' | 'offline' | 'phone';

/** Whether the research hands tasks over at all (else everything looks as before). */
export function handoverOffered(s: Pick<HandoverSource, 'features'> | null | undefined, device = false): boolean {
    return handoverCan(s?.features ?? null, device).one;
}

/** The work making the file of a task now (the newest one). */
export function handoverMaking(h: LiveHandover | undefined, task: string): HandoverJob | null {
    return h?.jobs.find(j => j.kind === 'hand' && j.state === 'running' && j.tasks.includes(task)) ?? null;
}

export function handoverState(s: HandoverSource, q: HandoverQueued, phone = false): HandoverState {
    if (phone) return 'phone';
    if (s.ended || (s.lostSince ?? null) !== null) return 'offline';
    if (handoverMaking(s.handover, q.id)) return 'making';
    if (s.handover?.handed[q.id]) return 'handed';
    if (q.heldBy || s.working.some(w => !w.paused && !!w.task && w.task === q.text)) return 'working';
    return 'ok';
}

// ==================== SEVERAL TASKS IN ONE FILE (U9) ====================

/** Whether several tasks and a whole line go in one file (`task.handover.many`; an older research draws none of it). */
export function handoverManyOffered(s: Pick<HandoverSource, 'features'> | null | undefined, device = false): boolean {
    const can = handoverCan(s?.features ?? null, device);
    return can.one && can.many;
}

/** Whether the research's agent can look at a result (§2.10); an older research never offers it. */
export function handoverReviewOffered(s: Pick<HandoverSource, 'features'> | null | undefined, device = false): boolean {
    const can = handoverCan(s?.features ?? null, device);
    return can.one && can.review;
}

/** The picked tasks by what can be done with them now; `held`: nothing can be handed over from here at all. */
export interface HandoverPicked { ok: string[]; working: string[]; handed: string[]; held: '' | 'offline' | 'phone' }

export function handoverPick(s: HandoverSource, tasks: readonly HandoverQueued[], phone = false): HandoverPicked {
    const out: HandoverPicked = { ok: [], working: [], handed: [], held: '' };
    for (const q of tasks) {
        const state = handoverState(s, q);
        if (state === 'offline' || state === 'phone') {
            out.held = 'offline';
            out.ok.push(q.id);
        } else (state === 'ok' ? out.ok : state === 'working' ? out.working : out.handed).push(q.id);
    }
    if (phone) out.held = 'phone';
    return out;
}

/** What the last preview that held a task said of it. */
export interface GiveKnown {
    can: boolean;
    bytes?: number;
    /** Who of it may be living (to another person only); empty: nobody. */
    living: HandoverPerson[];
    refusal?: HandoverRefused;
}

/**
 * What a preview says of each of its tasks. Somebody living nobody can tell the task of counts for every task that
 * names nobody: a confirmation asked too often, never one left out.
 */
export function giveKnownOf(p: HandoverPreview): Map<string, GiveKnown> {
    const named = new Set(p.tasks.flatMap(t => t.about));
    const loose = p.about.filter(a => !a.id || !named.has(a.id));
    return new Map(p.tasks.map(t => {
        const refusal = t.refusal ?? (t.can ? undefined : p.refusal);
        // Only the person's yes is missing: the task can go once it is there.
        const can = t.can || refusal?.code === 'task.hand-living';
        const own = t.about.map(id => p.about.find(a => a.id === id) ?? { id, name: '' });
        const living = p.for !== 'person' || !can ? [] : own.length ? own : loose;
        return [t.id, { can, ...(t.bytes !== undefined ? { bytes: t.bytes } : {}), living, ...(refusal && !can ? { refusal } : {}) }];
    }));
}

/** Who a task is about, for noticing that it is somebody else than the person confirmed. */
export function livingKey(k: GiveKnown | undefined): string { return (k?.living ?? []).map(a => `${a.id ?? ''}:${a.name}`).join('|'); }

/** "Alena Vzorná (1938)" of those who may be living; '' when nobody is named. */
export function livingNames(k: GiveKnown): string {
    return k.living.filter(a => a.name).map(a => `${a.name}${a.born ? ` (${a.born})` : ''}`).join(', ');
}

/** The tasks of the dialog: what goes, what cannot, what waits for the person's yes (`living`: every one about somebody living). */
export interface GiveSplit { go: string[]; cant: string[]; living: string[]; wait: string[] }

/** A task no preview told of yet counts as going (it is asked of the research before anything is made). */
export function giveSplit(tasks: readonly string[], known: ReadonlyMap<string, GiveKnown>, confirmed: ReadonlySet<string>): GiveSplit {
    const out: GiveSplit = { go: [], cant: [], living: [], wait: [] };
    for (const id of tasks) {
        const k = known.get(id);
        if (k && !k.can) { out.cant.push(id); continue; }
        if (k?.living.length) out.living.push(id);
        (k?.living.length && !confirmed.has(id) ? out.wait : out.go).push(id);
    }
    return out;
}

/** The tasks asked about: those waiting for a yes stay out of the numbers, unless nothing else would be left. */
export function giveAsked(tasks: readonly string[], split: GiveSplit): string[] {
    return split.go.length ? tasks.filter(t => !split.wait.includes(t)) : [...tasks];
}

/**
 * The tasks named in a text that leaves: only as they left in the file (`outs` of the work just done, else `whatOut` of
 * the status), else by their number; five and "and N more".
 */
export const LETTER_TASKS_MAX = 5;
export function tasksOut(tasks: readonly string[], h: LiveHandover | undefined, lang: Language, outs: HandoverJob['whatOuts'] = []): string {
    const said = tasks.slice(0, LETTER_TASKS_MAX).map(t => whatGoesOut({ kind: 'person', task: t, whatOut: outs.find(o => o.id === t)?.whatOut ?? handedOf(h, t)?.whatOut }));
    const more = tasks.length - said.length;
    return said.join('; ') + (more > 0 ? ` ${getStringsForLang(lang).live.handover.andMore(more)}` : '');
}

/** The text for the recipient of a file with several tasks. */
export function handoverLetterMany(o: { kind: HandoverTo; to: string; tasks: readonly string[]; research: string; handover?: LiveHandover; outs?: HandoverJob['whatOuts'] }, lang: Language): string {
    const L = getStringsForLang(lang).live.handover;
    return o.kind === 'computer' ? L.letterComputer(o.to)
        : L.letterMany(o.tasks.length, o.research, tasksOut(o.tasks, o.handover, lang, o.outs), o.handover?.strom ?? '', o.handover?.installUrl ?? '');
}

/** The text reminding of the tasks of one file that did not come back. */
export function handoverReminderMany(tasks: readonly string[], h: LiveHandover | undefined, lang: Language): string {
    return getStringsForLang(lang).live.handover.reminderTextMany(tasks.length, tasksOut(tasks, h, lang));
}

// ==================== THE PICKS OF STEP 2 ====================

/** What was picked by hand: scans added and left out, texts left out. */
export interface HandoverPicks { with: string[]; without: string[]; drop: string[] }

export const noPicks = (): HandoverPicks => ({ with: [], without: [], drop: [] });

/** A scan picked in advance: the research gives no reason for it to stay home. */
export function scanInAdvance(s: HandoverScan): boolean { return s.why === undefined && !s.locked; }

/** Whether a scan goes with these picks (before the research counts them). */
export function scanPicked(s: HandoverScan, p: HandoverPicks, to: HandoverTo): boolean {
    if (s.locked) return false;
    if (p.without.includes(s.id)) return false;
    return p.with.includes(s.id) || to === 'computer' || scanInAdvance(s);
}

/** The picks after a scan was ticked or unticked: only what differs from the choice in advance is kept. */
export function pickScan(s: HandoverScan, on: boolean, p: HandoverPicks, to: HandoverTo): HandoverPicks {
    if (s.locked) return p;
    const out = { ...p, with: p.with.filter(x => x !== s.id), without: p.without.filter(x => x !== s.id) };
    const ahead = to === 'computer' || scanInAdvance(s);
    if (on && !ahead) out.with.push(s.id);
    if (!on && ahead) out.without.push(s.id);
    return out;
}

/** The picks without any scan ("Make it without scans"). */
export function dropAllScans(scans: readonly HandoverScan[], p: HandoverPicks, to: HandoverTo): HandoverPicks {
    return scans.reduce((acc, s) => pickScan(s, false, acc, to), p);
}

/** The picks as they are asked of the bridge: to one's own computer nothing is added or left out of the texts. */
export function picksFor(p: HandoverPicks, to: HandoverTo): HandoverPicks {
    return to === 'computer' ? { with: [], without: p.without, drop: [] } : p;
}

/** The scans as step 2 counts them: in advance, by hand, and those by hand that may show the living. */
export function scansSplit(scans: readonly HandoverScan[]): { ahead: number; hand: number; living: HandoverScan[]; out: HandoverScan[] } {
    const on = scans.filter(s => s.in);
    const hand = on.filter(s => !scanInAdvance(s));
    return { ahead: on.length - hand.length, hand: hand.length, living: hand.filter(s => s.why === 'living' || (s.living ?? 0) > 0), out: scans.filter(s => !s.in) };
}

/** "Left out: 2 family photos, 1 scan that may show the living" ('' nothing). */
export function leftOutText(p: Pick<HandoverPreview, 'scans' | 'missing'>, dropped: number, lang: Language): string {
    const L = getStringsForLang(lang).live.handover;
    const out = p.scans.filter(s => !s.in);
    const n = (f: (s: HandoverScan) => boolean): number => out.filter(f).length;
    const living = (s: HandoverScan): boolean => s.why === 'living' || (s.why !== 'archive' && (s.living ?? 0) > 0);
    const parts: [number, (n: number) => string][] = [
        [n(s => s.why === 'family' && !living(s)), L.leftFamily],
        [n(living), L.leftLiving],
        [n(s => s.why === 'archive'), L.leftArchive],
        [n(s => !living(s) && s.why !== 'family' && s.why !== 'archive'), L.leftOther],
        [dropped, L.leftTexts],
        [p.missing, L.leftMissing],
    ];
    const list = parts.filter(([k]) => k > 0).map(([k, say]) => say(k)).join(', ');
    return list ? L.left(list) : '';
}

/** Whom the task is about and who may be living, in one name and year ("Alena Vzorná", "1938"); null: nobody. */
export function handoverAbout(p: Pick<HandoverPreview, 'about' | 'for'> | null): { name: string; born: string } | null {
    if (!p || p.for !== 'person' || p.about.length === 0) return null;
    return { name: p.about.map(a => a.name).filter(Boolean).join(', '), born: p.about.length === 1 ? p.about[0].born ?? '' : '' };
}

/** A text cut into plain and marked parts (what may still be a name, a surname, a phone number); joined it is the text. */
export function markedParts(t: Pick<HandoverText, 'text' | 'marks'>): { text: string; why?: HandoverText['marks'][number]['why'] }[] {
    const out: { text: string; why?: HandoverText['marks'][number]['why'] }[] = [];
    let at = 0;
    for (const m of [...t.marks].sort((a, b) => a.from - b.from)) {
        if (m.from < at || m.to <= m.from || m.to > t.text.length) continue;
        if (m.from > at) out.push({ text: t.text.slice(at, m.from) });
        out.push({ text: t.text.slice(m.from, m.to), why: m.why });
        at = m.to;
    }
    if (at < t.text.length) out.push({ text: t.text.slice(at) });
    return out;
}

/** What a text is, by the research's kind ("person.note"). */
export function textKindWord(kind: string, lang: Language): string {
    const L = getStringsForLang(lang).live.handover;
    if (/^task(\.|$)/.test(kind)) return L.kindTask;
    if (/note|explain|reason/.test(kind)) return L.kindNote;
    if (/transcript|quote|citation/.test(kind)) return L.kindTranscript;
    return L.kindText;
}

/** Where a file made is, in the app's language where the research says which folder it is, else in its own word. */
export function handoverFolder(f: { folder: string; place?: 'desktop' | 'home' }, lang: Language): string {
    const t = getStringsForLang(lang).live.handover;
    return f.place === 'desktop' ? t.placeDesktop : f.place === 'home' ? t.placeHome : f.folder;
}

/** "13.4 MB", "640 kB", "1.2 GB" with the language's decimal mark; nothing under 10 is rounded to whole. */
export function handoverSize(bytes: number, lang: string): string {
    const num = (v: number): string => v.toLocaleString(lang, { maximumFractionDigits: v < 10 ? 2 : 1 });
    if (bytes >= 1024 ** 3) return `${num(bytes / 1024 ** 3)} GB`;
    if (bytes >= 1024 ** 2) return `${num(bytes / 1024 ** 2)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString(lang)} kB`;
}

// ==================== HANDED OVER ====================

/** What the research says of a task handed over (null: an older research, or not handed over). */
export function handedOf(h: LiveHandover | undefined, id: string): HandedMore | null {
    const task = researchTaskRef(id);
    return task ? h?.handed[task] ?? null : null;
}

/** For how many days a task has waited for a result: since the last one, else since it was handed over. */
export function handedDaysOf(m: HandedMore, now: number): number {
    const last = m.group?.lastResultAt;
    const from = last && Number.isFinite(Date.parse(last)) ? localDayOf(Date.parse(last)) : m.since;
    const days = calendarDaysBetween(from, localDayOf(now));
    return Number.isFinite(days) ? Math.max(0, days) : 0;
}

/**
 * The task's name in a text that leaves: as it left in the file. The queue's own name may carry somebody living, so to
 * another person it never goes; a research that does not say `whatOut`: the task's number alone. An own computer has it all.
 */
function whatGoesOut(o: { kind: HandoverTo; task: string; whatOut?: string; own?: string }): string {
    return ((o.kind === 'computer' ? o.own : o.whatOut) || o.whatOut || o.task).replace(/[.\s]+$/u, '');
}

/** The text reminding the recipient of a task. */
export function handoverReminder(m: Pick<HandedMore, 'kind' | 'whatOut'>, task: string, own: string, lang: Language): string {
    return getStringsForLang(lang).live.handover.reminderText(whatGoesOut({ kind: m.kind, task, whatOut: m.whatOut, own }));
}

/** The text for the recipient: another person's letter (`research`: its name as it left in the file, '' not known), or how the file opens on one's own computer. */
export function handoverLetter(o: { kind: HandoverTo; to: string; task: string; whatOut?: string; research: string; handover?: Pick<LiveHandover, 'strom' | 'installUrl'> }, lang: Language): string {
    const L = getStringsForLang(lang).live.handover;
    return o.kind === 'computer' ? L.letterComputer(o.to)
        : L.letter(o.research, whatGoesOut(o), o.handover?.strom ?? '', o.handover?.installUrl ?? '');
}

/** The names typed last are offered again (at most 8, the newest first, one name once). */
export const HANDOVER_NAMES_MAX = 8;
export function namesWith(names: readonly string[], name: string): string[] {
    const n = name.trim();
    if (!n) return [...names];
    return [n, ...names.filter(x => x.toLocaleLowerCase() !== n.toLocaleLowerCase())].slice(0, HANDOVER_NAMES_MAX);
}
export function readNames(raw: string | null): string[] {
    try {
        const v = JSON.parse(raw ?? '[]') as unknown;
        return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, HANDOVER_NAMES_MAX) : [];
    } catch { return []; }
}

// ==================== AT THE RECIPIENT (A2) ====================

/** The first Strom Research that hands tasks over (what is said where no research here does). */
export const HANDOVER_STROM = '1.47.0';

/** A file dropped here that is neither a task nor a result: its sentence; null: one of those, it goes on. */
export function handoverFileText(f: HandoverFileSaid, lang: Language): string | null {
    const L = getStringsForLang(lang).live.handover;
    switch (f.kind) {
        case 'task': case 'result': return null;
        case 'newer': return L.fileNewer;
        case 'gift': return L.fileGift;
        case 'too-big': return L.fileTooBig(handoverSize(f.is, lang), handoverSize(f.max, lang));
        case 'broken': return L.fileBroken;
        case 'none': case 'foreign': return L.fileForeign;
    }
}

/** What a task from another research needs next. `returned`: its last result holds all there is. */
export type RecipientNext = 'archives' | 'run' | 'working' | 'return' | 'returned';

export function recipientNext(r: Pick<HandoverRecipient, 'archives' | 'started' | 'working' | 'found' | 'returned' | 'changedSince'>, working = false): RecipientNext {
    if (r.working || working) return 'working';
    const found = Object.values(r.found).some(n => (n ?? 0) > 0);
    if (r.returned && !r.changedSince) return 'returned';
    if (r.started || found || r.returned) return 'return';
    return r.archives > 0 ? 'run' : 'archives';
}

// ---- several tasks came in one file (U9) ----

export interface RecipientTask {
    id: string;
    /** The name as it came in the file. */
    what: string;
    /** `begun`: worked on and not finished, nobody at it now (the research says `working` of both). */
    state: 'open' | 'working' | 'begun' | 'done' | 'returned';
    returnedIn?: HandoverReturnedIn;
    /** Whether a result can hold it now. */
    can: boolean;
}

/** The tasks of the file, how each stands and whether it can be returned now: one returned done goes again only when all are back and more was found. */
export function recipientTasks(r: HandoverRecipient, working: HandoverSource['working'] = []): RecipientTask[] {
    const busy = new Set(working.filter(w => !w.paused && !!w.task).map(w => w.task));
    const all = r.tasks.map((t): RecipientTask => {
        const state = busy.has(t.what) || busy.has(t.id) ? 'working' : t.state === 'working' && (t.begun || !r.working) ? 'begun' : t.state ?? (t.returnedIn ? 'returned' : 'open');
        return { id: t.id, what: t.what, state, ...(t.returnedIn ? { returnedIn: t.returnedIn } : {}), can: state !== 'working' && (state !== 'returned' || t.returnedIn?.finished === false) };
    });
    return r.changedSince && all.every(t => t.state === 'returned') ? all.map(t => ({ ...t, can: true })) : all;
}

/** What several tasks of one file need next: the finished ones go back as soon as there is one, whatever the agent does. */
export function recipientNextMany(r: HandoverRecipient, tasks: readonly RecipientTask[], working = false): { next: RecipientNext; done: number; rest: number } {
    const done = tasks.filter(t => t.state === 'done').length;
    const open = tasks.filter(t => t.state === 'open');
    const begun = tasks.some(t => t.state === 'begun');
    const rest = open.length + tasks.filter(t => t.state === 'working' || t.state === 'begun').length;
    const next = (): RecipientNext => {
        if (done) return 'return';
        if (r.working || working || tasks.some(t => t.state === 'working')) return 'working';
        if (!rest) return r.changedSince ? 'return' : 'returned';
        // Something found, yet no task told done by a research that says nothing of each: returned as one task is.
        if (r.tasks.every(t => !t.state)) return recipientNext(r);
        // One begun may go back unfinished; those not begun yet can still be worked on.
        if (begun) return open.length && r.archives > 0 ? 'run' : 'return';
        return r.archives > 0 ? 'run' : 'archives';
    };
    return { next: next(), done, rest };
}

/** How a task of the file stands, in words. */
export function recipientTaskWord(t: RecipientTask, lang: Language, day: (iso: string) => string): string {
    const L = getStringsForLang(lang).live.handover;
    const back = t.returnedIn;
    const returned = back ? L.taskReturned(back.n, day(back.at)) + (back.finished === false ? ` · ${inWords(L.stateUnfinished, lang)}` : '') : L.taskReturnedPlain;
    switch (t.state) {
        case 'returned': return returned;
        case 'working': return L.taskWorking;
        case 'begun': return L.taskBegun;
        case 'done': return L.taskDone;
        case 'open': return back ? returned : L.taskOpen;
    }
}

/** A task in the dialog of returning: whether it goes, and how it stands by the person's word. */
export interface ReturnRow extends RecipientTask {
    on: boolean;
    done: boolean;
    left: string;
    /** What was filled in before the person said anything. */
    was: { done: boolean; left: string };
    /** The person said how it stands: nothing read later changes it. */
    said: boolean;
}

/** Ticked in advance are the finished tasks not returned yet; with one task left to return, that one. */
export function returnRows(tasks: readonly RecipientTask[]): ReturnRow[] {
    const can = tasks.filter(t => t.can);
    return tasks.map(t => {
        const done = t.state === 'done';
        return { ...t, on: t.can && (done || can.length === 1), done, left: '', was: { done, left: '' }, said: false };
    });
}

/** What the research says of the tasks asked about fills in only where the person said nothing. */
export function fillReturnRows(rows: readonly ReturnRow[], p: Pick<HandoverReturnPreview, 'tasks' | 'done' | 'left'>): ReturnRow[] {
    const on = rows.filter(r => r.on);
    return rows.map(r => {
        const said = p.tasks.find(t => t.id === r.id) ?? (r.on && on.length === 1 ? p : null);
        if (!said) return r;
        const was = { done: said.done, left: said.left?.text ?? '' };
        return r.said ? { ...r, was } : { ...r, ...was, was };
    });
}

/** The first ticked task whose rest is not written yet. */
export function returnLeftMissing(rows: readonly ReturnRow[]): ReturnRow | null {
    return rows.find(r => r.on && !r.done && !plain(r.left)) ?? null;
}

/** Why these tasks cannot be returned now ('' they can). */
export function returnBlockedMany(p: HandoverReturnPreview | null, rows: readonly ReturnRow[], lang: Language): string {
    const L = getStringsForLang(lang).live.handover;
    const on = rows.filter(r => r.on);
    if (!on.length) return L.returnNone;
    if (!p) return '';
    if (!p.can) return p.refusal ? handoverRefusedText(p.refusal, lang) : L.errUnknown;
    if (returnLeftMissing(rows)) return L.leftNeeded;
    // A task that goes for the first time is something new by itself.
    const same = on.every(r => r.returnedIn && r.done === r.was.done && (r.done || plain(r.left) === plain(r.was.left)));
    return p.nothing && p.prev && same ? L.returnNothing(p.prev.n) : '';
}

/** What stays for a later result, or that then all is back. */
export function returnRestText(rows: readonly ReturnRow[], n: number, lang: Language): string {
    const L = getStringsForLang(lang).live.handover;
    const stays = rows.filter(r => !r.on && !r.returnedIn && r.state !== 'returned').length;
    return stays ? L.returnLeftN(stays, n + 1) : L.returnAll(rows.length);
}

/** The text sent with a result of several tasks: their names as they came in the file and how each stands. */
export function returnLetterMany(n: number, rows: readonly Pick<ReturnRow, 'id' | 'what' | 'done'>[], lang: Language): string {
    const L = getStringsForLang(lang).live.handover;
    return L.returnLetterMany(n, rows.map(r => `– ${(r.what || r.id).replace(/[.\s]+$/u, '')}: ${(r.done ? L.stateDone : L.stateUnfinished).toLocaleLowerCase(lang)}`).join('\n'));
}

/** The tasks of this research that came from somebody else: the queue says from whom ('' for its own). */
export function queueTaskFrom(h: LiveHandover | undefined, task: string, lang: Language): string {
    const f = h?.from;
    return f?.name && f.tasks.some(t => t.id === task) ? getStringsForLang(lang).live.handover.queueFrom(f.name) : '';
}

/** What a result brings, a line each: since the one before when that is known, else all of it. `examplesNew`: the examples are of what is new. */
export function returnLines(p: Pick<HandoverReturnPreview, 'counts' | 'sincePrev' | 'prev' | 'examples'>, lang: Language, examplesNew = false): { text: string; example: string }[] {
    const L = getStringsForLang(lang).live.handover;
    const c: HandoverReturnCounts = p.prev && p.sincePrev ? p.sincePrev : p.counts;
    // An older research names examples of the whole file: of what came since the result before only where that is all there is.
    const example = (kinds: readonly string[], n: number, of: number | undefined): string => (!examplesNew && n < (of ?? 0) ? '' : p.examples.find(e => kinds.includes(e.kind))?.title ?? '');
    const out: { text: string; example: string }[] = [];
    const add = (n: number | undefined, say: (n: number) => string, kinds: readonly string[], of?: number): void => {
        if (n) out.push({ text: say(n), example: example(kinds, n, of) });
    };
    add(c.sources, L.retSources, ['source'], p.counts.sources);
    add(c.scans, L.retScans, ['scan', 'media'], p.counts.scans);
    add(c.people, L.retPeople, ['person'], p.counts.people);
    add(c.factsAdded, L.retFacts, ['fact'], p.counts.factsAdded);
    add(c.factsChanged, L.retChanged, ['change'], p.counts.factsChanged);
    add(c.found, L.retFound, []);
    add(c.notFound, L.retNotFound, ['search'], p.counts.notFound);
    add((c.otherNew ?? 0) + (c.otherChanged ?? 0) + (c.removed ?? 0) + (c.notes ?? 0), L.retOther, []);
    return out;
}

/** How many records the file of a result holds: every count the research said, so that it agrees with the file. */
export function returnTotal(c: HandoverReturnCounts): number {
    return Object.values(c).reduce((n, x) => n + (x ?? 0), 0);
}

/** A word inside a line, in small letters (these are no nouns in any of the languages). */
const inWords = (s: string, lang: Language): string => s.toLocaleLowerCase(lang);

const plain = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** Whether how the task stands differs from what the research filled in: then it is a new result even with nothing added. */
export function returnStateChanged(p: Pick<HandoverReturnPreview, 'done' | 'left'>, done: boolean, left: string): boolean {
    return done !== p.done || (!done && plain(left) !== plain(p.left?.text ?? ''));
}

/** Why the result cannot be made now ('' it can). */
export function returnBlocked(p: HandoverReturnPreview, done: boolean, left: string, lang: Language): string {
    const L = getStringsForLang(lang).live.handover;
    if (!p.can) return p.refusal ? handoverRefusedText(p.refusal, lang) : L.errUnknown;
    if (!done && !plain(left)) return L.leftNeeded;
    return p.nothing && p.prev && !returnStateChanged(p, done, left) ? L.returnNothing(p.prev.n) : '';
}

/** The text sent with a result: the task's name as it came in the file, never anything found since. */
export function returnLetterText(n: number, what: string, done: boolean, lang: Language): string {
    const L = getStringsForLang(lang).live.handover;
    const state = (done ? L.stateDone : L.stateUnfinished).toLocaleLowerCase(lang);
    return L.returnLetter(n, what.replace(/[.\s]+$/u, ''), state);
}

/** A task of a file: its name, and what its sender wrote to it (or why it is asked for) where that says more. */
export function fileTaskWords(t: HandoverFile['tasks'][number]): { name: string; words?: ForeignText } {
    const name = t.what || t.id;
    return { name, ...(t.words && t.words.text !== name ? { words: t.words } : {}) };
}

// ==================== REFUSALS ====================

/** Why nothing was done, in the app's own words; the research's code never shows. `day`: a day as the app writes it. */
export function handoverRefusedText(r: HandoverRefused, lang: Language, day: (iso: string) => string = d => d): string {
    const L = getStringsForLang(lang).live.handover;
    const p = r.params;
    const size = (n: number | undefined): string => n === undefined ? '' : handoverSize(n, lang);
    switch (r.code) {
        case 'disk.full': return L.diskFull(size(p.freeBytes), size(p.needBytes));
        case 'handover.too-big': case 'handover.over': return L.limitWhy(size(p.max ?? 1024 ** 3));
        case 'task.handed': return L.whyHanded(p.to ?? '', p.since ? day(p.since) : '');
        case 'task.hand-state': return p.state === 'doing' ? L.whyWorking : L.errState;
        case 'task.hand-living': return L.livingWhy;
        case 'handover.newer': return L.fileNewer;
        case 'handover.broken': return L.fileBroken;
        case 'handover.own': return L.errOwn;
        case 'handover.other-research': return L.errOther;
        case 'task.return-session': return L.whyReturnWorking;
        case 'handover.nothing': return L.errReturnNothing;
        case 'task.return-commit': return L.errReturnCommit;
        case 'unsupported': return L.openOlder(HANDOVER_STROM);
        case 'task.hand-on': return L.errOn;
        case 'task.hand-nothing': return L.errNothing;
        case 'task.hand-none': return L.giveManyNone;
        case 'task.hand-gone': case 'task.none': return L.errGone;
        case 'handover.none': return L.errNone;
        case 'handover.file-gone': return L.revealGone;
        case 'handover.locked': return L.errLocked;
        case 'handover.busy': case 'research.busy': return L.errBusy;
        case 'handover.too-late': return L.cancelLate;
        case 'handover.moved': return L.whatMoved;
        case 'handover.interrupted': return L.errInterrupted;
        case 'handover.archive': return L.errArchive;
        case 'handover.no-key': return L.errNoKey;
        case 'handover.failed': return L.errFailed;
        case 'handover.not-ours': return L.errNotOurs;
        case 'task.accept-held': return L.errHeld;
        case 'result.moved': return L.movedLead;
        case 'task.undo.blocked': case 'task.undo': return L.undoCannot;
        case 'task.hand-commit': return L.errCommit;
        case 'review.running': return L.reviewOther;
        case 'handover.decide-human': return L.autoHuman;
        case 'handover.person': case 'unpaired': return L.errPair;
        case 'device.computer-only': return L.errComputer;
        case 'network': case 'replay': case 'unreadable': return L.bridgeLost;
        default: return L.errUnknown;
    }
}

/** Whether nobody knows how it ended: the request may have come through. */
export function handoverUnsure(r: HandoverRefused): boolean {
    return r.code === 'network' || r.code === 'replay' || r.code === 'unreadable';
}
