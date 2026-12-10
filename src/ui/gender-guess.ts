/**
 * Male / Female / Unknown preset from the given name while a person is
 * entered by hand (spec 178 §2, K1.3): Add parent / partner / child /
 * sibling and the editor of a NEW person — never an import, the research,
 * the Table or a saved person.
 *
 * The dialog's hidden <select> holds the value (scripts and tests read it);
 * its segment shows it. A guess sets the select and says so beside the
 * segment ("guessed from the given name" / "can't tell from the given
 * name"); a choice of the user's own (a segment click, the select changed
 * from the keyboard) ends the guessing for this open of the dialog.
 */

import { guessGender } from '../given-name-gender.js';
import { strings } from '../strings.js';

export interface GenderGuessIds {
    /** The given-name input. */
    name: string;
    /** The hidden <select> with the value. */
    select: string;
    /** The segment (its data-* carries the state of this open). */
    segment: string;
    /** The note beside the segment. */
    note: string;
}

export const RELATION_GENDER_IDS: GenderGuessIds = {
    name: 'rel-firstname', select: 'rel-gender', segment: 'rel-gender-segment', note: 'rel-gender-note',
};
export const PERSON_GENDER_IDS: GenderGuessIds = {
    name: 'input-firstname', select: 'input-gender', segment: 'gender-segment', note: 'gender-guess-note',
};

/** The wait after the last keystroke before the name is read. */
const DEBOUNCE_MS = 300;

/** A guess is changing the select: its change event is no choice of the user's. */
let applying = false;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const bound = new WeakSet<HTMLElement>();

function els(ids: GenderGuessIds): { name: HTMLInputElement; select: HTMLSelectElement; segment: HTMLElement; note: HTMLElement } | null {
    const name = document.getElementById(ids.name) as HTMLInputElement | null;
    const select = document.getElementById(ids.select) as HTMLSelectElement | null;
    const segment = document.getElementById(ids.segment);
    const note = document.getElementById(ids.note);
    return name && select && segment && note ? { name, select, segment, note } : null;
}

function clearTimer(ids: GenderGuessIds): void {
    const t = timers.get(ids.select);
    if (t !== undefined) clearTimeout(t);
    timers.delete(ids.select);
}

function hideNote(note: HTMLElement): void {
    note.textContent = '';
    note.hidden = true;
}

/** Read the name now and set the sex from it (when guessing is on and the user has not chosen). */
function apply(ids: GenderGuessIds): void {
    clearTimer(ids);
    const e = els(ids);
    if (!e || e.segment.dataset.guess !== 'on' || e.segment.dataset.manual === '1') return;
    const typed = e.name.value.trim();
    const guess = typed ? guessGender(typed) : null;
    const value = guess ?? 'unknown';
    if (typed) {
        e.note.textContent = guess ? strings.gender.guessed : strings.gender.notGuessed;
        e.note.hidden = false;
    } else {
        hideNote(e.note);
    }
    if (e.select.value === value) return;
    e.select.value = value;
    applying = true;
    try {
        e.select.dispatchEvent(new Event('change', { bubbles: true }));
    } finally {
        applying = false;
    }
}

function bindOnce(ids: GenderGuessIds): void {
    const e = els(ids);
    if (!e || bound.has(e.segment)) return;
    bound.add(e.segment);
    e.name.addEventListener('input', () => {
        clearTimer(ids);
        if (e.segment.dataset.guess !== 'on' || e.segment.dataset.manual === '1') return;
        timers.set(ids.select, setTimeout(() => apply(ids), DEBOUNCE_MS));
    });
    e.name.addEventListener('change', () => apply(ids));
    // Any change that is no guess is the user's own choice: the guessing stops, its note goes.
    e.select.addEventListener('change', () => {
        if (applying) return;
        clearTimer(ids);
        e.segment.dataset.manual = '1';
        hideNote(e.note);
    });
}

/**
 * At each open of the dialog: guessing on (a new person whose sex nothing
 * preset) or off, no choice of the user's yet, no note.
 */
export function armGenderGuess(ids: GenderGuessIds, enabled: boolean): void {
    bindOnce(ids);
    clearTimer(ids);
    const e = els(ids);
    if (!e) return;
    if (enabled) e.segment.dataset.guess = 'on';
    else delete e.segment.dataset.guess;
    delete e.segment.dataset.manual;
    hideNote(e.note);
}

/** A guess still waiting for the end of typing is made now (before a save). */
export function flushGenderGuess(ids: GenderGuessIds): void {
    if (timers.has(ids.select)) apply(ids);
}

/** Whether the user chose the sex in this open of the dialog. */
export function genderChosenByUser(ids: GenderGuessIds): boolean {
    return document.getElementById(ids.segment)?.dataset.manual === '1';
}
