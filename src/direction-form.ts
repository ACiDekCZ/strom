/**
 * What the direction form decides by itself (spec 038 §2, §3.1): the name it
 * fills in, the direction that is there already, the year limit it takes, and
 * when its primary button acts. No DOM here (src/ui/direction-form-ui.ts).
 */

import type { LiveDirection } from './research-link.js';
import { directionRetryHelps, type DirectionWriteRefused } from './research-directions-write.js';
import { strings } from './strings.js';
import { heldSentence, houseDiskFullText, houseRefusalReason } from './ui/house-write-said.js';

/** The kinds the form creates. */
export type FormKind = 'ancestors' | 'descendants' | 'question';

export const FORM_KINDS: readonly FormKind[] = ['ancestors', 'descendants', 'question'];

/** The earliest and latest year "Only before the year" takes. */
export const BEFORE_MIN = 1000;
export const BEFORE_MAX = 2100;

/** Most generations offered under "Generations at most". */
export const GENERATIONS_MAX = 12;

/** The first `n` words of a question, "…" after them when there were more. */
export function firstWords(text: string, n = 6): string {
    const words = text.trim().split(/\s+/).filter(Boolean);
    return words.length > n ? `${words.slice(0, n).join(' ')}…` : words.join(' ');
}

/**
 * The name the form fills in until it is changed: "Ancestors: Jan Fíšek",
 * "Descendants: …"; a question: its first six words ("Question: {person}"
 * while it has none). '' without a person.
 */
export function autoDirectionName(kind: FormKind, personName: string, question = ''): string {
    const L = strings.live;
    if (kind === 'question') {
        if (question.trim()) return firstWords(question);
        return personName ? L.dirAutoQuestion(personName) : '';
    }
    if (!personName) return '';
    return kind === 'ancestors' ? L.dirAutoAncestors(personName) : L.dirAutoDescendants(personName);
}

const sameQuestion = (a: string | undefined, b: string): boolean =>
    (a ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase() === b.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

/**
 * The direction there is already for this person and kind (a question: the
 * same question too): a running one first, then a paused one, then the
 * latest ended one. Null: none.
 */
export function findDuplicateDirection(directions: readonly LiveDirection[], person: string, kind: FormKind, question = ''): LiveDirection | null {
    const mine = directions.filter(d => d.focus === person && d.direction === kind
        && (kind !== 'question' || sameQuestion(d.question, question)));
    if (mine.length === 0) return null;
    const by = (state: LiveDirection['state']) => mine.filter(d => d.state === state);
    const latest = (list: LiveDirection[]) => [...list].sort((a, b) => (Date.parse(b.since ?? '') || 0) - (Date.parse(a.since ?? '') || 0))[0];
    return by('active')[0] ?? by('paused')[0] ?? latest(by('done')) ?? null;
}

/** "Only before the year": null when empty, the year when it is one between 1000 and 2100, 'bad' otherwise. */
export function parseBeforeYear(text: string): number | null | 'bad' {
    const t = text.trim();
    if (!t) return null;
    if (!/^\d{1,4}$/.test(t)) return 'bad';
    const y = Number.parseInt(t, 10);
    return y >= BEFORE_MIN && y <= BEFORE_MAX ? y : 'bad';
}

/** What the primary button of a new direction does. */
export type NewPrimary =
    /** Not yet: no person, a person the research does not know, a question kind without its question. */
    | 'off'
    /** Create it. */
    | 'create'
    /** One is running and the research takes no second one: show it. */
    | 'show'
    /** One is running, a second one is allowed: create anyway. */
    | 'anyway'
    /** One is paused or ended: restart it. */
    | 'resume';

export function newPrimary(o: {
    person: boolean; linked: boolean; kind: FormKind; question: string;
    duplicate: LiveDirection | null; duplicatesAllowed: boolean;
}): NewPrimary {
    if (o.duplicate?.state === 'active') return o.duplicatesAllowed ? (o.person && o.linked ? 'anyway' : 'off') : 'show';
    if (o.duplicate) return 'resume';
    if (!o.person || !o.linked) return 'off';
    if (o.kind === 'question' && !o.question.trim()) return 'off';
    return 'create';
}

/** A refusal said in the form: the sentence, its tone, and whether "Try again" helps. */
export interface FormProblem {
    text: string;
    tone: 'warn' | 'danger';
    retry: boolean;
    /** What an Undo that failed says in its toast (`directionUndoRefused`). */
    undo: { text: string; final: boolean };
}

/**
 * Why the research refused a direction, in the app's language, by its code: the bridge's own words are English
 * and written for a program. '' for a code not known here (its words are then all there is).
 */
export function directionRefusedWhy(r: DirectionWriteRefused): string {
    const W = strings.live.dirWhy;
    switch (r.errorCode) {
        case 'directions.person': return W.person;
        case 'directions.none': return W.none;
        case 'directions.failed': return W.failed;
        case 'offline.none': return strings.live.branchGone;
        case 'directions.body': break;
        default: return '';
    }
    // The field it names first ("question: only for a question").
    if (/^question: only\b|\bis no question\b/.test(r.reason)) return W.noQuestion;
    if (/\bis not paused\b/.test(r.reason)) return W.notPaused;
    const field = /^(name|question|limits|note|reason):/.exec(r.reason)?.[1] as 'name' | 'question' | 'limits' | 'note' | 'reason' | undefined;
    return field ? W[field] : W.body;
}

/**
 * The form's texts after the kind was switched: the question belongs to the kind Question only, so what was
 * written there goes to "What is known about the person", and back while nobody changed it there.
 */
export function switchKindTexts(t: { question: string; known: string; moved: string }, to: FormKind): { question: string; known: string; moved: string } {
    if (to === 'question') {
        if (!t.moved || t.question.trim() || !(t.known === t.moved || t.known.endsWith(`\n${t.moved}`))) return { ...t, moved: '' };
        return { question: t.moved, known: t.known.slice(0, -t.moved.length).replace(/\n$/, ''), moved: '' };
    }
    const q = t.question.trim();
    return q ? { question: '', known: t.known.trim() ? `${t.known.trimEnd()}\n${q}` : q, moved: q } : t;
}

/**
 * What a refused Undo of a direction's change says in its toast: the change stays, and why when it is known.
 * `final`: a reason another try does not change (no Try again).
 */
export function directionUndoRefused(r: DirectionWriteRefused): { text: string; final: boolean } {
    const L = strings.live;
    const own = houseDiskFullText(r) ?? (r.held ? heldSentence(r.held) : '');
    if (own) return { text: `${L.dirUndoFailed} ${own}`, final: true };
    const said = houseRefusalReason(r);
    return said ? { text: L.dirUndoFailedSaid(said), final: true } : { text: L.dirUndoFailed, final: false };
}

/**
 * What a refused create or edit says in the form: a busy research (amber,
 * Try again), why by the research's code in the app's language, else its own sentence when it gave one ("The research did
 * not create the direction: “…”" for a new one), else the panel's sentence.
 * Try again only where it can help (busy, no answer), never with a refusal.
 */
export function formProblem(r: DirectionWriteRefused, mode: 'new' | 'edit', panelText: (r: DirectionWriteRefused) => string): FormProblem {
    const retry = directionRetryHelps(r);
    const undo = directionUndoRefused(r);
    const said = r.code === 'held' || houseDiskFullText(r) ? '' : houseRefusalReason(r);
    if (r.code === 'busy') return { text: strings.live.dirBusy, tone: 'warn', retry, undo };
    const why = directionRefusedWhy(r);
    if (mode === 'new' && why) return { text: `${strings.live.dirNotCreated} ${why}`, tone: 'danger', retry, undo };
    if (mode === 'new' && said) return { text: strings.live.dirRefused(said), tone: 'danger', retry, undo };
    return { text: panelText(r), tone: 'danger', retry, undo };
}

/** The limits an edit writes: only what changed, `null` = no limit any more. Null: nothing changed. */
export function changedLimits(before: { generations?: number; before?: number } | undefined,
    after: { generations: number | null; before: number | null }): { generations?: number | null; before?: number | null } | null {
    const out: { generations?: number | null; before?: number | null } = {};
    if ((before?.generations ?? null) !== after.generations) out.generations = after.generations;
    if ((before?.before ?? null) !== after.before) out.before = after.before;
    return Object.keys(out).length > 0 ? out : null;
}

/**
 * What a new direction lying inside wider ones says before it is created (spec 126 U10, K2.15;
 * `directions.move`): the wider directions' names and how many of their open tasks it would take over.
 */
export interface DirectionMoveOffer {
    /** The wider directions' names (each once, never empty). */
    inside: string[];
    /** The tasks it would take over (0: nothing is asked, the sentence alone). */
    move: number;
}

/** The form asks the bridge for a preview only when creating, with `directions.move`, and the primary creates. */
export function directionMoveAsked(o: { edit: boolean; moveOn: boolean; primary: NewPrimary | 'save' }): boolean {
    return !o.edit && o.moveOn && (o.primary === 'create' || o.primary === 'anyway');
}

/** The offer from a preview's answer; null when the new direction lies in no wider one (nothing shown). */
export function directionMoveOffer(preview: { inside: readonly string[]; move: number },
    nameOf: (id: string) => string | undefined): DirectionMoveOffer | null {
    const inside = [...new Set(preview.inside.map(id => nameOf(id)?.trim() || id))];
    if (inside.length === 0) return null;
    return { inside, move: Number.isInteger(preview.move) && preview.move > 0 ? preview.move : 0 };
}

/** The question about moving the tasks ('' when there is nothing to move): from the one wider direction by name. */
export function directionMoveAsk(offer: DirectionMoveOffer | null): string {
    if (!offer || offer.move <= 0) return '';
    return strings.live.dirMoveAsk(offer.move, offer.inside.length === 1 ? offer.inside[0] : null);
}

/** What a create sends about the tasks: `moveTasks` only when the question was shown (an older research gets nothing new). */
export function moveTasksSent(offer: DirectionMoveOffer | null, checked: boolean): { moveTasks?: boolean } {
    return offer && offer.move > 0 ? { moveTasks: checked } : {};
}

/** The toast after a create: the tasks moved into it, else the usual one. */
export function createdToastText(moved: number | undefined): string {
    return moved !== undefined && moved > 0 ? strings.live.dirToastMoved(moved) : strings.live.dirToastCreated;
}
