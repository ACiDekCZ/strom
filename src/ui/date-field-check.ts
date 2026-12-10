/**
 * A date the app cannot read, said under its field (spec 178 §11, K6): every
 * date field of the dialogs (person, Add…, the family wizard, life and couple
 * events, a source, a marriage in the person dialog) is checked after a pause
 * in typing and when the field is left. Under the field a short sentence
 * ("31. 2. does not exist (February has at most 29 days).") takes the place
 * of the format hint; a date with a question mark ("1926?") says how it will
 * be saved ("will be saved as about 1926").
 *
 * Save with an unreadable date opens no window: the first such field gets the
 * focus and is scrolled to the middle of the dialog, its sentence stays.
 *
 * Phone: while a date field has the focus and the on-screen keyboard is up,
 * the dialog takes the height the keyboard leaves (visualViewport) and the
 * field with its sentence is kept above the keyboard.
 *
 * One set of listeners on the document serves every dialog: fields that are
 * drawn anew (wizard rows, marriages) need no wiring of their own.
 */

import { explainInvalidDate, questionMarkNote } from '../dates.js';
import { isPhoneBar } from '../breakpoints.js';

/** The date fields this check serves. */
export const DATE_FIELD_SELECTOR = 'input.flex-date, input.wiz-birth, input.wiz-wedding';

/** The pause in typing after which the field is checked. */
export const DATE_CHECK_PAUSE_MS = 600;

const timers = new WeakMap<HTMLInputElement, ReturnType<typeof setTimeout>>();
let installed = false;
let noteSeq = 0;

function isDateField(el: EventTarget | null): el is HTMLInputElement {
    return el instanceof HTMLInputElement && el.matches(DATE_FIELD_SELECTOR);
}

/** The element under the field that holds the sentence, if any. */
function noteOf(input: HTMLInputElement): HTMLElement | null {
    const id = input.dataset.dateNote;
    return id ? document.getElementById(id) : null;
}

/** Where the sentence goes: under the field, or under the row the field shares with others. */
function placeNote(input: HTMLInputElement, note: HTMLElement): void {
    const wizRow = input.closest('.wiz-row');
    if (wizRow) {
        wizRow.insertBefore(note, wizRow.querySelector('.wiz-hint'));
        return;
    }
    const pgRow = input.closest('.pg-row');
    if (pgRow) {
        pgRow.insertAdjacentElement('afterend', note);
        return;
    }
    input.insertAdjacentElement('afterend', note);
}

/** The format hint the field names in aria-describedby ("Exact, year or estimate: …"), hidden while a sentence stands. */
function formatHintOf(input: HTMLInputElement): HTMLElement | null {
    const ids = (input.dataset.dateDescribedby ?? input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    for (const id of ids) {
        const el = document.getElementById(id);
        if (el && (el.classList.contains('pm-date-hint') || el.classList.contains('field-hint'))) return el;
    }
    return null;
}

function removeNote(input: HTMLInputElement): void {
    const note = noteOf(input);
    if (!note) return;
    note.remove();
    delete input.dataset.dateNote;
    const hint = formatHintOf(input);
    if (hint && hint.dataset.dateHidden === '1') {
        hint.hidden = false;
        delete hint.dataset.dateHidden;
    }
    const described = input.dataset.dateDescribedby;
    if (described) input.setAttribute('aria-describedby', described);
    else input.removeAttribute('aria-describedby');
    delete input.dataset.dateDescribedby;
}

/**
 * Check one field now and say the result under it. `announce` (the field was
 * left, or Save was pressed) makes a sentence an alert for a screen reader.
 * True when the field holds a date (or nothing).
 */
export function checkDateField(input: HTMLInputElement, announce = false): boolean {
    ensureInstalled();
    const pending = timers.get(input);
    if (pending !== undefined) { clearTimeout(pending); timers.delete(input); }
    const error = input.readOnly || input.disabled ? null : explainInvalidDate(input.value);
    const about = error ? null : questionMarkNote(input.value);
    input.classList.toggle('invalid', !!error);
    if (error) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    if (!error && !about) {
        removeNote(input);
        return true;
    }
    let note = noteOf(input);
    if (!note) {
        note = document.createElement('div');
        note.id = `${input.id || 'date-field'}-check-${++noteSeq}`;
        input.dataset.dateNote = note.id;
        const described = input.getAttribute('aria-describedby');
        input.dataset.dateDescribedby = described ?? '';
        placeNote(input, note);
        const hint = formatHintOf(input);
        if (hint && !hint.hidden) {
            hint.hidden = true;
            hint.dataset.dateHidden = '1';
        }
        const others = (described ?? '').split(/\s+/).filter(id => id && id !== hint?.id);
        input.setAttribute('aria-describedby', [...others, note.id].join(' '));
    }
    note.className = error ? 'date-error' : 'pm-date-hint date-about';
    note.textContent = error ?? about;
    if (error && announce) note.setAttribute('role', 'alert');
    else note.removeAttribute('role');
    if (document.activeElement === input) keepAboveKeyboard(input);
    return !error;
}

/**
 * Every date field under `root` checked again without an alert: a dialog
 * opened with new values says at once what its fields hold (a date kept as
 * text that cannot be read, "1926?"), and a sentence left from an earlier
 * open goes.
 */
export function refreshDateChecks(root: ParentNode = document): void {
    root.querySelectorAll<HTMLInputElement>(DATE_FIELD_SELECTOR).forEach(input => checkDateField(input, false));
}

/** Drawn and seen (the content of a closed <details> still has boxes in Chromium: checkVisibility says it is not seen). */
function isSeen(el: HTMLElement): boolean {
    return typeof el.checkVisibility === 'function' ? el.checkVisibility() : el.getClientRects().length > 0;
}

/** A field the person can reach: seen, or seen once the closed <details> around it opens (they are opened). */
function reveal(el: HTMLElement): boolean {
    if (isSeen(el)) return true;
    const closed: HTMLDetailsElement[] = [];
    for (let d = el.closest<HTMLDetailsElement>('details:not([open])'); d; d = d.parentElement?.closest<HTMLDetailsElement>('details:not([open])') ?? null) {
        closed.push(d);
    }
    if (closed.length === 0) return false;
    closed.forEach(d => { d.open = true; });
    if (isSeen(el)) return true;
    closed.forEach(d => { d.open = false; });
    return false;
}

/**
 * Save with a date that cannot be read: every date field under `root` is
 * checked, the first one that cannot be read gets the focus, in the middle of
 * the dialog, its sentence under it (no window). False when no field shown
 * under `root` is the culprit (the caller then says it its own way).
 */
export function focusFirstInvalidDate(root: ParentNode | null): boolean {
    if (!root) return false;
    let first: HTMLInputElement | null = null;
    root.querySelectorAll<HTMLInputElement>(DATE_FIELD_SELECTOR).forEach(input => {
        if (!checkDateField(input, true) && !first && reveal(input)) first = input;
    });
    const field = first as HTMLInputElement | null;
    if (!field) return false;
    field.scrollIntoView({ block: 'center' });
    field.focus({ preventScroll: true });
    keepAboveKeyboard(field);
    return true;
}

/** The nearest ancestor that scrolls its content (the dialog's body), or null. */
function scrollParentOf(el: HTMLElement): HTMLElement | null {
    for (let node = el.parentElement; node; node = node.parentElement) {
        const overflow = getComputedStyle(node).overflowY;
        if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight) return node;
    }
    return null;
}

/** The on-screen keyboard takes part of the screen (the visible part is clearly shorter than the window). */
function keyboardUp(): boolean {
    const vv = window.visualViewport;
    return !!vv && window.innerHeight - vv.height > 80;
}

/**
 * Phone: the dialog of a focused date field takes the height the keyboard
 * leaves, and the field with the sentence under it stands above the
 * keyboard (the dialog's own scroll moves, not the page behind it).
 */
function keepAboveKeyboard(input: HTMLInputElement): void {
    const overlay = input.closest<HTMLElement>('.modal-overlay');
    const vv = window.visualViewport;
    if (!overlay || !vv) return;
    if (!isPhoneBar() || !keyboardUp() || document.activeElement !== input) {
        releaseKeyboardFit(overlay);
        return;
    }
    overlay.classList.add('kb-fit');
    overlay.style.setProperty('--kb-top', `${Math.round(vv.offsetTop)}px`);
    overlay.style.setProperty('--kb-h', `${Math.round(vv.height)}px`);
    const scroller = scrollParentOf(input);
    if (!scroller) return;
    const target = noteOf(input) ?? input;
    const visibleBottom = Math.min(vv.offsetTop + vv.height, scroller.getBoundingClientRect().bottom) - 8;
    const below = target.getBoundingClientRect().bottom - visibleBottom;
    if (below <= 0) return;
    // Never so far that the field itself goes under the dialog's header.
    const room = input.getBoundingClientRect().top - Math.max(scroller.getBoundingClientRect().top, vv.offsetTop) - 8;
    scroller.scrollTop += Math.max(0, Math.min(below, room));
}

function releaseKeyboardFit(overlay: HTMLElement): void {
    if (!overlay.classList.contains('kb-fit')) return;
    overlay.classList.remove('kb-fit');
    overlay.style.removeProperty('--kb-top');
    overlay.style.removeProperty('--kb-h');
}

function ensureInstalled(): void {
    if (installed || typeof document === 'undefined') return;
    installed = true;
    document.addEventListener('input', e => {
        const input = e.target;
        if (!isDateField(input)) return;
        const pending = timers.get(input);
        if (pending !== undefined) clearTimeout(pending);
        // A date again: the sentence goes at once; anything else waits for the pause.
        if (explainInvalidDate(input.value) === null) {
            timers.delete(input);
            checkDateField(input, false);
            return;
        }
        timers.set(input, setTimeout(() => {
            timers.delete(input);
            if (input.isConnected) checkDateField(input, false);
        }, DATE_CHECK_PAUSE_MS));
    });
    document.addEventListener('focusout', e => {
        const input = e.target;
        if (!isDateField(input)) return;
        checkDateField(input, true);
        const overlay = input.closest<HTMLElement>('.modal-overlay');
        if (overlay) releaseKeyboardFit(overlay);
    });
    document.addEventListener('focusin', e => {
        if (isDateField(e.target)) keepAboveKeyboard(e.target);
    });
    // A test's stub document may come without a window.
    if (typeof window === 'undefined') return;
    window.visualViewport?.addEventListener('resize', () => {
        const active = document.activeElement;
        if (isDateField(active)) keepAboveKeyboard(active);
    });
}

/** Wire the document's listeners (idempotent; every check wires them too). */
export function installDateFieldChecks(): void {
    ensureInstalled();
}

// Wired when the app loads: a dialog that never checks its fields on open (the wizard) is served too.
installDateFieldChecks();
