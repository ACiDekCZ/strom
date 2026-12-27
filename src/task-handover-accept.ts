/**
 * Taking over the result of a task handed over (spec 201, A3), without the DOM: what the person chose in the overview
 * and what of it goes to the research, the choices kept when the research changed meanwhile, how a result stands after
 * a lost answer, and the words of it all. Nothing here decides for the person: a change that was not ticked is never
 * sent, and two people are joined only by an explicit "yes".
 */

import { getStringsForLang, type Language } from './strings.js';
import type { AcceptBody } from './task-handover-bridge.js';
import type {
    HandoverAccepted, HandoverPerson, HandoverPlan, HandoverResultState, HandoverUndoPreview, HandoverWritten, PlanChange, PlanConflict, PlanNew, PlanSame,
} from './task-handover.js';

export type SameChoice = 'same' | 'other' | 'later';

export interface AcceptChoices {
    /** The changes ticked, by their keys. */
    take: ReadonlySet<string>;
    /** What was said of the people who may be the same. */
    same: ReadonlyMap<string, SameChoice>;
}

/** Nothing is ticked and nobody joined in advance. */
export const noChoices = (): AcceptChoices => ({ take: new Set(), same: new Map() });

/** Whether a change can be ticked: only one this version can show and name for what it is. */
export function changeTakeable(c: PlanChange): boolean {
    if (c.sort === 'other') return false;
    return c.sort === 'gone' || c.sort === 'back' || !!c.proposed;
}

export function chooseChanges(c: AcceptChoices, keys: readonly string[], on: boolean): AcceptChoices {
    const take = new Set(c.take);
    for (const k of keys) { if (on) take.add(k); else take.delete(k); }
    return { ...c, take };
}

export function chooseSame(c: AcceptChoices, key: string, choice: SameChoice): AcceptChoices {
    return { ...c, same: new Map(c.same).set(key, choice) };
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

/** What the button writes: a person not joined comes as a new one. */
export function acceptSum(plan: HandoverPlan, c: AcceptChoices): AcceptSum {
    const join = plan.same.filter(s => c.same.get(s.key) === 'same').length;
    return { added: newCount(plan) + plan.same.length - join, changes: takenChanges(plan, c).length, leads: plan.leads.length, join };
}

/** Nothing but new items (and leads, notes): nothing to decide, one button. */
export function nothingToDecide(plan: HandoverPlan): boolean {
    return !plan.changes.length && !plan.same.length && !plan.conflicts.length;
}

/** The body of `accept`: only what was ticked and said, and only what is in this plan. */
export function acceptBody(file: string, plan: HandoverPlan, c: AcceptChoices): AcceptBody {
    const same = Object.fromEntries(plan.same.filter(s => c.same.has(s.key)).map(s => [s.key, c.same.get(s.key)!]));
    return { file, base: plan.base, take: takenChanges(plan, c).map(x => x.key), ...(Object.keys(same).length ? { same } : {}) };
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
const changePrint = (c: PlanChange): string => JSON.stringify([c.sort, c.field, c.person?.id ?? '', c.now?.text ?? null, c.proposed?.text ?? null]);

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
    return { choices: { take, same }, was, again };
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
        tasks: plan.tasks.map(t => ({ id: t.id, state: t.state === 'done' || plan.result.done ? 'done' : 'waiting' })),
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
    return i.title || (what ? what.charAt(0).toLocaleUpperCase(lang) + what.slice(1) : '');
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

/** The first line of the overview: how the task stands and what is left to decide, said again after each choice. */
export function acceptLead(plan: HandoverPlan, c: AcceptChoices, lang: Language): string {
    const L = words(lang);
    const out = [plan.result.done ? L.acceptDone : L.acceptUnfinished];
    if (nothingToDecide(plan)) {
        const what = newWords(plan, lang) || (newCount(plan) ? L.sumNew(newCount(plan)) : '');
        out.push(what ? L.acceptOnlyNew(what) : L.acceptNothing);
        return out.join(' ');
    }
    out.push(plan.changes.length ? L.acceptHow : L.acceptHowNew);
    const left = undecided(plan, c).length;
    if (plan.same.length) out.push(left ? L.acceptLeft(left) : L.allDecided);
    return out.join(' ');
}

/** What was written, from the research's numbers. */
export function writtenWords(w: HandoverWritten, lang: Language, leads = 0): string {
    const L = words(lang);
    return joined([
        w.new ? L.sumNew(w.new) : '', w.changes ? L.sumChanges(w.changes) : '', leads ? L.sumLeads(leads) : '', w.conflicts ? L.sumConflicts(w.conflicts) : '',
        w.scans ? L.retScans(w.scans) : '',
    ], lang);
}

export function acceptedLead(a: HandoverAccepted, lang: Language, leads = 0): string {
    const L = words(lang);
    const what = writtenWords(a.written, lang, leads);
    return [what ? L.acceptedWritten(what) : L.acceptedNothing, ...a.tasks.slice(0, 3).map(t => (t.state === 'done' ? L.acceptedTaskDone(t.id) : L.acceptedTaskBack(t.id)))].join(' ');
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
