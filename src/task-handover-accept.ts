/**
 * Taking over the result of a task handed over (spec 201, A3), without the DOM: what the person chose in the overview
 * and what of it goes to the research, the choices kept when the research changed meanwhile, how a result stands after
 * a lost answer, and the words of it all. Nothing here decides for the person: a change that was not ticked is never
 * sent, and two people are joined only by an explicit "yes".
 */

import { getStringsForLang, type Language } from './strings.js';
import type { AcceptBody } from './task-handover-bridge.js';
import type {
    HandoverAccepted, HandoverPerson, HandoverPlan, HandoverResultState, HandoverUndoPreview, HandoverWritten, PlanChange, PlanConflict, PlanLead, PlanNew, PlanNote, PlanSame,
} from './task-handover.js';

export type SameChoice = 'same' | 'other' | 'later';

export interface AcceptChoices {
    /** The changes ticked, by their keys. */
    take: ReadonlySet<string>;
    /** What was said of the people who may be the same. */
    same: ReadonlyMap<string, SameChoice>;
    /** The new details that stay out (only the agent's look at the scans makes one be asked about). */
    skip: ReadonlySet<string>;
}

/** Nothing is ticked and nobody joined in advance; everything new comes. */
export const noChoices = (): AcceptChoices => ({ take: new Set(), same: new Map(), skip: new Set() });

/** Whether a change can be ticked: only one this version can show and name for what it is. */
export function changeTakeable(c: PlanChange): boolean {
    if (c.sort === 'other') return false;
    return c.sort === 'gone' || c.sort === 'back' || !!c.proposed || !!c.status;
}

export function chooseChanges(c: AcceptChoices, keys: readonly string[], on: boolean): AcceptChoices {
    const take = new Set(c.take);
    for (const k of keys) { if (on) take.add(k); else take.delete(k); }
    return { ...c, take };
}

export function chooseSame(c: AcceptChoices, key: string, choice: SameChoice): AcceptChoices {
    return { ...c, same: new Map(c.same).set(key, choice) };
}

export function chooseSkip(c: AcceptChoices, key: string, off: boolean): AcceptChoices {
    if (c.skip.has(key) === off) return c;
    const skip = new Set(c.skip);
    if (off) skip.add(key); else skip.delete(key);
    return { ...c, skip };
}

/** The new details left out. Not all of the new sent yet: also one the app has not been shown. */
export function skippedNew(plan: Pick<HandoverPlan, 'new' | 'newMore'>, c: AcceptChoices): string[] {
    const known = new Set(plan.new.map(n => n.key));
    return [...c.skip].filter(k => known.has(k) || plan.newMore > 0);
}

/** The people nothing was said of yet. */
export function undecided(plan: Pick<HandoverPlan, 'same'>, c: AcceptChoices): PlanSame[] {
    return plan.same.filter(s => !c.same.has(s.key));
}

/** The changes that would be taken over: ticked, in the plan, and shown for what they are. */
export function takenChanges(plan: Pick<HandoverPlan, 'changes'>, c: AcceptChoices): PlanChange[] {
    return plan.changes.filter(x => c.take.has(x.key) && changeTakeable(x));
}

/** How many new items there are in all (the plan sends only the first of many). */
export function newCount(plan: Pick<HandoverPlan, 'new' | 'newMore' | 'counts'>): number {
    return Math.max(plan.counts.new ?? 0, plan.new.length + plan.newMore);
}

export interface AcceptSum { added: number; changes: number; leads: number; join: number }

/**
 * Whether a person who may be the same is among the new items too: the research lists each such new person there; one
 * an earlier result brought (the file looked at again) is in the tree already. Of a plan sent in part: as the first.
 */
const isNewToo = (plan: Pick<HandoverPlan, 'new' | 'newMore' | 'counts' | 'again'>, s: HandoverPlan['same'][number]): boolean =>
    plan.new.some(i => i.kind === 'person' && (i.title === s.result.name || !!i.title?.startsWith(`${s.result.name} (`)))
    || (!plan.again && newCount(plan) > plan.new.length);

/** The new people a question "is it the same person?" is of: the answer to it decides them, they are no items of their own. */
export function askedNew(plan: Pick<HandoverPlan, 'new' | 'same'>): ReadonlySet<string> {
    const out = new Set<string>();
    for (const s of plan.same) {
        const of = plan.new.find(i => i.kind === 'person' && !out.has(i.key) && (i.title === s.result.name || !!i.title?.startsWith(`${s.result.name} (`)));
        if (of) out.add(of.key);
    }
    return out;
}

/** What the button writes: a person not joined comes as a new one (counted among the new items already). */
export function acceptSum(plan: HandoverPlan, c: AcceptChoices): AcceptSum {
    const joined = plan.same.filter(s => c.same.get(s.key) === 'same');
    return {
        added: Math.max(0, newCount(plan) - skippedNew(plan, c).length - joined.filter(s => isNewToo(plan, s)).length),
        changes: takenChanges(plan, c).length, leads: plan.leads.length, join: joined.length,
    };
}

/** Nothing but new items (and leads, notes): nothing to decide, one button. */
export function nothingToDecide(plan: HandoverPlan): boolean {
    return !plan.changes.length && !plan.same.length && !plan.conflicts.length;
}

/** The body of `accept`: only what was ticked and said, and only what is in this plan. `reviewed`: the agent's look stands behind it. */
export function acceptBody(file: string, plan: HandoverPlan, c: AcceptChoices, reviewed = false): AcceptBody {
    const skip = skippedNew(plan, c);
    const same = Object.fromEntries(plan.same.filter(s => c.same.has(s.key)).map(s => [s.key, c.same.get(s.key)!]));
    return { file, base: plan.base, take: takenChanges(plan, c).map(x => x.key), ...(Object.keys(same).length ? { same } : {}), ...(skip.length ? { skip } : {}), ...(reviewed ? { review: true as const } : {}) };
}

// ==================== SEVERAL TASKS IN ONE RESULT (U9) ====================

type PlanTask = HandoverPlan['tasks'][number];

/**
 * The tasks this result returns now: a later one also carries those accepted with a result before, which the research
 * marks (`told`). An older research does not: there they are those done here by then.
 */
export function planTasksNow(plan: Pick<HandoverPlan, 'tasks' | 'before'>): PlanTask[] {
    const marked = plan.tasks.some(t => t.told);
    const now = marked ? plan.tasks.filter(t => !t.told) : plan.before && plan.tasks.length > 1 ? plan.tasks.filter(t => t.state !== 'done') : plan.tasks;
    return now.length ? now : plan.tasks;
}

/** The tasks done or dropped here meanwhile, asked about first; one taken over by a result before is none of them. */
export function planClosed(plan: Pick<HandoverPlan, 'tasks' | 'before'>): PlanTask[] {
    return planTasksNow(plan).filter(t => !t.told && (t.state === 'done' || t.state === 'dropped'));
}

/** Whether a task comes back done: as the result says of it; null: not said of each. */
export function planTaskDone(plan: Pick<HandoverPlan, 'tasks' | 'result'>, t: PlanTask): boolean | null {
    return t.done ?? (plan.tasks.length === 1 || plan.result.done ? plan.result.done : null);
}

/** Items of the overview shown together: of one task, shared by several (`shared`: by how many), or those the research names no task of. */
export interface AcceptPart {
    /** Tells its elements apart; '' the whole plan. */
    key: string;
    task?: PlanTask;
    shared?: number;
    new: PlanNew[];
    changes: PlanChange[];
    same: PlanSame[];
    conflicts: PlanConflict[];
    leads: PlanLead[];
    notes: PlanNote[];
}

/**
 * The plan by its tasks, what several share once at the end. A person who may be the same and came with several tasks
 * is one question, at the first of them. `fresh` false: the new items stay out (the research has not sent them all).
 */
export function acceptParts(plan: HandoverPlan, fresh = true): AcceptPart[] {
    const now = planTasksNow(plan);
    const known = new Set(plan.tasks.map(t => t.id));
    const of = (i: { tasks: string[] }, first = false): string => {
        const own = i.tasks.filter(t => known.has(t));
        return own.length === 1 || (first && own.length) ? own[0]! : own.length ? '+' : '';
    };
    const part = (key: string): AcceptPart => ({
        key, new: fresh ? plan.new.filter(i => of(i) === key) : [], changes: plan.changes.filter(i => of(i) === key), same: plan.same.filter(i => of(i, true) === key),
        conflicts: plan.conflicts.filter(i => of(i) === key), leads: plan.leads.filter(i => of(i) === key), notes: plan.notes.filter(i => of(i) === key),
    });
    const some = (p: AcceptPart): boolean => [p.new, p.changes, p.same, p.conflicts, p.leads, p.notes].some(l => l.length > 0);
    return [
        ...plan.tasks.map(task => ({ ...part(task.id), task })).filter(p => some(p) || now.includes(p.task)),
        { ...part('+'), key: 'shared', shared: plan.tasks.length }, { ...part(''), key: 'rest' },
    ].filter(p => !!p.task || some(p));
}

// ==================== THE RESEARCH CHANGED MEANWHILE ====================

export interface AcceptMoved {
    choices: AcceptChoices;
    /** What the tree said before, at a change whose tick was taken back (by key). */
    was: Map<string, string>;
    /** People to be decided again. */
    again: string[];
}

const personPrint = (p: HandoverPerson): string => [p.id ?? '', p.name, p.born ?? '', p.died ?? ''].join('\n');
const samePrint = (s: PlanSame): string => [personPrint(s.tree), personPrint(s.result)].join('\n\n');
const changePrint = (c: PlanChange): string => JSON.stringify([c.sort, c.field, c.person?.id ?? '', c.now?.text ?? null, c.proposed?.text ?? null, c.status ?? null, c.into?.id ?? c.into?.name ?? '', c.title ?? '']);

/** The choices that hold in the new plan: only at an item that says the very same as when it was chosen. */
export function keepChoices(before: HandoverPlan, now: HandoverPlan, c: AcceptChoices): AcceptMoved {
    const was = new Map<string, string>();
    const take = new Set<string>();
    const same = new Map<string, SameChoice>();
    const again: string[] = [];
    for (const x of now.changes) {
        const old = before.changes.find(o => o.key === x.key);
        if (!old) continue;
        if (changePrint(old) === changePrint(x)) { if (c.take.has(x.key)) take.add(x.key); } else was.set(x.key, old.now?.text ?? '');
    }
    for (const x of now.same) {
        const old = before.same.find(o => o.key === x.key);
        const said = c.same.get(x.key);
        if (!old) continue;
        if (samePrint(old) !== samePrint(x)) again.push(x.key);
        else if (said) same.set(x.key, said);
    }
    // A detail left out stays out while the result says the same of it.
    const fresh = (p: HandoverPlan): Map<string, string> => new Map(p.new.map(n => [n.key, JSON.stringify([n.field ?? '', n.person?.id ?? '', n.value?.text ?? ''])]));
    const [old, said] = [fresh(before), fresh(now)];
    const skip = new Set([...c.skip].filter(k => (said.has(k) ? !old.has(k) || old.get(k) === said.get(k) : now.newMore > 0)));
    return { choices: { take, same, skip }, was, again };
}

// ==================== AFTER A LOST ANSWER ====================

/** Whether the taking-over whose answer was lost came through. A result taken over once before (`again`) stands since then. */
export function acceptLanded(plan: Pick<HandoverPlan, 'again'>, r: Pick<HandoverResultState, 'state' | 'at'>): boolean {
    return r.state === 'accepted' && (!plan.again || (!!r.at && r.at !== plan.again.at));
}

/** What was written, told from how the result stands. */
export function acceptedFrom(plan: HandoverPlan, r: HandoverResultState): HandoverAccepted {
    return {
        result: r.result, written: r.written, left: r.left, head: '', undo: r.undo,
        tasks: r.tasks.length ? r.tasks : plan.tasks.map(t => ({ id: t.id, state: t.state === 'done' || planTaskDone(plan, t) ? 'done' : 'waiting' })),
    };
}

// ==================== WORDS ====================

const words = (lang: Language) => getStringsForLang(lang).live.handover;

/** A word as it stands inside a sentence (German keeps its nouns). */
const inside = (s: string, lang: Language): string => (lang === 'de' ? s : s.charAt(0).toLocaleLowerCase(lang) + s.slice(1));

const own = (o: Record<string, string>, k: string): string => (Object.prototype.hasOwnProperty.call(o, k) ? o[k]! : '');

/**
 * A field of the research in words ("birth.date" → "narození"); one this version does not know is only "a detail":
 * the research's name of it never shows.
 */
export function planFieldWord(field: string, lang: Language): string {
    const S = getStringsForLang(lang);
    const L = S.live.handover;
    const parts = field.split('.');
    const last = parts[parts.length - 1] ?? '';
    const event = own(S.events.types, parts[0]!) || own(S.partnerEvents.types, parts[0]!)
        || (parts[0] === 'marriage' || parts[0] === 'divorce' ? own(L.fields, parts[0]) : '');
    if (event) return parts.length > 1 && last === 'place' ? L.fieldPlaceOf(inside(event, lang)) : inside(event, lang);
    return own(L.fields, last) || L.fieldOther;
}

/** What an item is about: "Josef Vzorný, narození". */
export function planItemTitle(i: { person?: HandoverPerson; field?: string; title?: string }, lang: Language): string {
    const what = i.field ? planFieldWord(i.field, lang) : '';
    if (i.person) return [i.person.name, what || i.title].filter(Boolean).join(', ');
    // A record or a task by its name, and what of it when that has a word.
    if (i.title) return what && what !== words(lang).fieldOther ? `${i.title}, ${what}` : i.title;
    return what ? what.charAt(0).toLocaleUpperCase(lang) + what.slice(1) : '';
}

/** Whether only the certainty changes: the value is the same, or was not said again. */
export function onlyStatus(c: PlanChange): boolean {
    return !!c.status && (!c.proposed || (c.proposed.text === c.now?.text && !c.proposed.cut && !c.now?.cut));
}

/** What else a change means: how certain it is, whom the record was joined into there, why it was made. */
export function changeSays(c: PlanChange, lang: Language): string[] {
    const L = words(lang);
    return [
        c.status ? L.changeStatus(c.status.now ?? '', c.status.proposed) : '', c.into ? L.changeInto(c.into.name || L.fieldOther) : '',
        c.reason ? L.changeReason(c.reason.cut ? `${c.reason.text}…` : c.reason.text) : '',
    ].filter(Boolean);
}

export function sourceText(s: PlanNew['source']): string {
    return s ? [s.title, s.page].filter(Boolean).join(', ') : '';
}

const joined = (list: string[], lang: Language): string => {
    const all = list.filter(Boolean);
    return all.length < 2 ? all[0] ?? '' : `${all.slice(0, -1).join(', ')} ${words(lang).and} ${all[all.length - 1]}`;
};

/** The button: what one click writes; a result with nothing taken only keeps what was decided. */
export function acceptButton(s: AcceptSum, lang: Language): string {
    const L = words(lang);
    const what = joined([s.added ? L.sumNew(s.added) : '', s.changes ? L.sumChanges(s.changes) : '', s.leads ? L.sumLeads(s.leads) : ''], lang);
    if (!what && !s.join) return L.acceptSave;
    return L.acceptWrite(what, s.join);
}

/** What the new items are, in numbers; '' when the plan did not send them all. */
export function newWords(plan: Pick<HandoverPlan, 'new' | 'newMore' | 'counts'>, lang: Language): string {
    if (newCount(plan) !== plan.new.length) return '';
    const L = words(lang);
    const n = (kind: string): number => plan.new.filter(i => i.kind === kind).length;
    const [sources, people, facts] = [n('source'), n('person'), n('fact')];
    const scans = new Set(plan.new.map(i => i.scan).filter(Boolean)).size;
    const rest = plan.new.length - sources - people - facts;
    return joined([
        sources ? L.retSources(sources) : '', people ? L.retPeople(people) : '', facts ? L.retFacts(facts) : '', rest ? L.newRest(rest) : '', scans ? L.retScans(scans) : '',
    ], lang);
}

/** How what comes back stands: the one task, or how many of several are done and how many not. */
function acceptState(plan: HandoverPlan, lang: Language): string {
    const L = words(lang);
    // One task of a file of several is done by itself, whatever the rest.
    if (plan.tasks.length < 2) return plan.tasks[0]?.done ?? plan.result.done ? L.acceptDone : L.acceptUnfinished;
    const said = planTasksNow(plan).map(t => planTaskDone(plan, t));
    // Not said of each: only that not all of them are done, which is no number.
    return said.includes(null) ? '' : L.acceptDoneMany(said.filter(d => d).length, said.filter(d => !d).length);
}

/** The first line of the overview: how the task stands and what is left to decide, said again after each choice. */
export function acceptLead(plan: HandoverPlan, c: AcceptChoices, lang: Language): string {
    const L = words(lang);
    const out = [acceptState(plan, lang)];
    if (nothingToDecide(plan)) {
        const what = newWords(plan, lang) || (newCount(plan) ? L.sumNew(newCount(plan)) : '');
        out.push(what ? L.acceptOnlyNew(what) : L.acceptNothing);
        return out.filter(Boolean).join(' ');
    }
    out.push(plan.changes.length ? L.acceptHow : L.acceptHowNew);
    const left = undecided(plan, c).length;
    if (plan.same.length) out.push(left ? L.acceptLeft(left) : L.allDecided);
    return out.filter(Boolean).join(' ');
}

/** What was written, from the research's numbers. */
export function writtenWords(w: HandoverWritten, lang: Language, leads = 0): string {
    const L = words(lang);
    return joined([
        w.new ? L.sumNew(w.new) : '', w.changes ? L.sumChanges(w.changes) : '', leads ? L.sumLeads(leads) : '', w.conflicts ? L.sumConflicts(w.conflicts) : '',
        w.scans ? L.retScans(w.scans) : '',
    ], lang);
}

/** How the tasks stand after it: up to three by name, of more only those that went back. */
const TASKS_SAID = 3;
function acceptedTasksText(tasks: HandoverAccepted['tasks'], lang: Language): string[] {
    const L = words(lang);
    const say = (list: HandoverAccepted['tasks']): string[] => list.map(t => (t.state === 'done' ? L.acceptedTaskDone(t.id) : L.acceptedTaskBack(t.id)));
    if (tasks.length <= TASKS_SAID) return say(tasks);
    const back = tasks.filter(t => t.state !== 'done');
    return [L.acceptedTasks(tasks.length), ...(back.length <= TASKS_SAID ? say(back) : [L.acceptDoneMany(tasks.length - back.length, back.length)])];
}

/**
 * The tasks an undo takes back: as the research names them, else those known from the accepting. The research names every
 * task of a result, also those accepted with one before; where the accepting knows which this one returned, only those.
 */
export function undoneTogether(p: Pick<HandoverUndoPreview, 'task' | 'tasks'>, known: readonly string[]): string[] {
    if (known.length && known.every(id => p.tasks.includes(id))) return [...known];
    return p.tasks.length ? [...p.tasks] : known.includes(p.task) ? [...known] : [p.task];
}

/** The tasks after a lost answer that are handed over again; an older research says it of none, then only of one task alone. */
export function undoneHanded(r: Pick<HandoverResultState, 'tasks'>, undone: readonly string[]): string[] {
    return r.tasks.length ? r.tasks.filter(t => t.state === 'handed').map(t => t.id) : undone.length === 1 ? [...undone] : [];
}

/** The tasks by their numbers: five and how many more. */
export function tasksListed(ids: readonly string[], lang: Language): string {
    const more = ids.length - Math.min(ids.length, LISTED);
    return ids.slice(0, LISTED).join(', ') + (more > 0 ? ` ${words(lang).andMore(more)}` : '');
}
const LISTED = 5;

/** What was written and how the tasks stand; `plan`: those accepted with a result before are no news. */
export function acceptedLead(a: HandoverAccepted, lang: Language, leads = 0, plan?: Pick<HandoverPlan, 'tasks' | 'before'>): string {
    const L = words(lang);
    const what = writtenWords(a.written, lang, leads);
    const told = new Set(plan ? plan.tasks.filter(t => !planTasksNow(plan).includes(t)).map(t => t.id) : []);
    const now = a.tasks.filter(t => !told.has(t.id));
    return [what ? L.acceptedWritten(what) : L.acceptedNothing, ...acceptedTasksText(now.length ? now : a.tasks, lang)].join(' ');
}

/** A conflict's two values. */
export function conflictWords(c: PlanConflict, lang: Language): string {
    return words(lang).conflictValues(c.now?.text ?? '', c.proposed?.text ?? '');
}

/** Why a taking-over cannot be undone. `day`: a day as the app writes it. */
export function undoBlockedText(p: Pick<HandoverUndoPreview, 'blocked'>, lang: Language, day: (iso: string) => string): string {
    const L = words(lang);
    const b = p.blocked[0];
    if (!b) return L.undoCannot;
    const where = b.by.via === 'app' ? L.viaApp : b.by.via === 'terminal' ? L.viaTerminal : b.by.session ? L.viaAgent : '';
    return L.undoBlocked(b.name || L.fieldOther, b.what, [b.at ? day(b.at) : '', where].filter(Boolean).join(', '), p.blocked.length - 1);
}
