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
    handoverCan, type ForeignText, type HandedMore, type HandoverFile, type HandoverJob, type HandoverPreview, type HandoverRecipient, type HandoverRefused, type HandoverReturnCounts,
    type HandoverReturnPreview, type HandoverScan, type HandoverText, type HandoverTo, type LiveHandover,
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

/** The tasks of this research that came from somebody else: the queue says from whom ('' for its own). */
export function queueTaskFrom(h: LiveHandover | undefined, task: string, lang: Language): string {
    const f = h?.from;
    return f?.name && f.tasks.some(t => t.id === task) ? getStringsForLang(lang).live.handover.queueFrom(f.name) : '';
}

/** What a result brings, a line each: since the one before when that is known, else all of it. */
export function returnLines(p: Pick<HandoverReturnPreview, 'counts' | 'sincePrev' | 'prev' | 'examples'>, lang: Language): { text: string; example: string }[] {
    const L = getStringsForLang(lang).live.handover;
    const c: HandoverReturnCounts = p.prev && p.sincePrev ? p.sincePrev : p.counts;
    const example = (kinds: readonly string[]): string => p.examples.find(e => kinds.includes(e.kind))?.title ?? '';
    const out: { text: string; example: string }[] = [];
    const add = (n: number | undefined, say: (n: number) => string, kinds: readonly string[]): void => {
        if (n) out.push({ text: say(n), example: example(kinds) });
    };
    add(c.sources, L.retSources, ['source']);
    add(c.scans, L.retScans, ['scan', 'media']);
    add(c.people, L.retPeople, ['person']);
    add(c.factsAdded, L.retFacts, ['fact']);
    add(c.factsChanged, L.retChanged, ['change']);
    add(c.found, L.retFound, []);
    add(c.notFound, L.retNotFound, ['search']);
    add((c.otherNew ?? 0) + (c.otherChanged ?? 0) + (c.removed ?? 0) + (c.notes ?? 0), L.retOther, []);
    return out;
}

/** How many records the file of a result holds: every count the research said, so that it agrees with the file. */
export function returnTotal(c: HandoverReturnCounts): number {
    return Object.values(c).reduce((n, x) => n + (x ?? 0), 0);
}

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

/** A task of a file in the sender's words: what they wrote, else the task's name. */
export function fileTaskWords(t: HandoverFile['tasks'][number]): ForeignText {
    return t.words ?? { text: t.what };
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
