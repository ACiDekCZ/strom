/**
 * The optional reason of a decision made in the app (spec 174 U4 §4): one
 * field shared by a conflict's card, the panel by the edit form's field, a
 * hypothesis's card and the bar of "What waits" — "Reason (optional)", empty,
 * one line growing to three, at most 200 characters, its count shown only
 * from 160 on. The research's own default reason is never said under it.
 */

import { strings } from '../strings.js';
import { NOTE_MAX } from '../research-decide.js';
import { autoGrow } from './autogrow.js';

/** From how many characters the count shows. */
export const REASON_COUNT_FROM = 160;

/** The lines the field grows to at most (then it scrolls). */
export const REASON_LINES = 3;

/** The count under the field for a reason this long (UTF-16 units, as maxlength counts): null below 160; `full` at the limit. */
export function decideReasonCount(length: number): { text: string; full: boolean } | null {
    if (length < REASON_COUNT_FROM) return null;
    const n = Math.min(length, NOTE_MAX);
    return { text: strings.conflict.reasonCount(n), full: n >= NOTE_MAX };
}

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * The field of the reason: its label, the text area (`data-reason`, one row,
 * maxlength 200) and its count. `id` makes the ids unique in the page.
 * `required` (a conflict of the sources, spec 177 §4): "Reason" without
 * "(optional)", its own hint, `aria-required`; `error` says under it that it
 * is missing (`aria-invalid`).
 */
export function decideReasonHtml(id: string, note: string, opts: { disabled?: boolean; required?: boolean; error?: string } = {}): string {
    const k = strings.conflict;
    const fieldId = `prc-reason-${id}`;
    const count = decideReasonCount(note.length);
    const errId = `${fieldId}-err`;
    const described = [`${fieldId}-count`, ...(opts.error ? [errId] : [])].join(' ');
    // An empty field on a phone shows its hint on two lines (it does not fit on one at 390 px, spec 177 §3).
    const rows = opts.required && !note ? ' data-rows-empty="2"' : '';
    return `
        <div class="prc-reason">
            <label class="form-label prc-reason-label" for="${esc(fieldId)}">${esc(opts.required ? k.reasonRequiredLabel : k.reasonLabel)}</label>
            <textarea id="${esc(fieldId)}" class="prc-reason-input" data-reason data-focus="reason" rows="1" maxlength="${NOTE_MAX}"${rows}
                placeholder="${esc(opts.required ? k.claimsReasonHint : k.reasonHint)}" aria-describedby="${esc(described)}"${opts.required ? ' aria-required="true"' : ''}${opts.error ? ' aria-invalid="true"' : ''}${opts.disabled ? ' disabled' : ''}>${esc(note)}</textarea>
            <span class="prc-count${count?.full ? ' prc-count--full' : ''}" id="${esc(fieldId)}-count" aria-live="polite"${count ? '' : ' hidden'}>${count ? esc(count.text) : ''}</span>${opts.error ? `
            <p class="prs-field-error" id="${esc(errId)}">${esc(opts.error)}</p>` : ''}
        </div>`;
}

/**
 * The field of a conclusion in own words ("Another conclusion", spec 177 §3): one row growing to three, at most 200
 * characters, its count from 160; shown by the stylesheet only with its choice selected. `error`: it is missing.
 */
export function claimOwnHtml(id: string, own: string, opts: { disabled?: boolean; error?: string } = {}): string {
    const k = strings.conflict;
    const fieldId = `prs-own-${id}`;
    const count = decideReasonCount(own.length);
    const errId = `${fieldId}-err`;
    const described = [`${fieldId}-count`, ...(opts.error ? [errId] : [])].join(' ');
    return `
                <div class="prs-other">
                    <textarea id="${esc(fieldId)}" class="prc-reason-input" data-own data-focus="own" rows="1" maxlength="${NOTE_MAX}"${own ? '' : ' data-rows-empty="2"'}
                        placeholder="${esc(k.claimOtherHint)}" aria-label="${esc(k.claimOther)}" aria-describedby="${esc(described)}"${opts.error ? ' aria-invalid="true"' : ''}${opts.disabled ? ' disabled' : ''}>${esc(own)}</textarea>
                    <span class="prc-count${count?.full ? ' prc-count--full' : ''}" id="${esc(fieldId)}-count" aria-live="polite"${count ? '' : ' hidden'}>${count ? esc(count.text) : ''}</span>${opts.error ? `
                    <p class="prs-field-error" id="${esc(errId)}">${esc(opts.error)}</p>` : ''}
                </div>`;
}

/** Its count again after typing (the field itself is not drawn again: the caret stays). */
export function updateDecideReasonCount(field: HTMLTextAreaElement): void {
    const el = field.parentElement?.querySelector<HTMLElement>('.prc-count');
    if (!el) return;
    const count = decideReasonCount(field.value.length);
    el.hidden = !count;
    el.textContent = count?.text ?? '';
    el.classList.toggle('prc-count--full', !!count?.full);
}

/** The reason fields (and own conclusions) under `root` grow from one line to three. */
export function growDecideReasons(root: ParentNode): void {
    root.querySelectorAll<HTMLTextAreaElement>('textarea[data-reason], textarea[data-own]').forEach(el => {
        emptyRows(el);
        autoGrow(el, { maxLines: REASON_LINES });
    });
}

/** A phone (≤ 640 px): a field with a long hint shows it on two lines while empty, then grows by its text. */
function emptyRows(el: HTMLTextAreaElement): void {
    const two = el.dataset.rowsEmpty;
    if (!two) return;
    el.rows = !el.value && window.matchMedia?.('(max-width: 640px)').matches ? Number(two) : 1;
}

/** Typed into a field with a two-line hint: back to one row once not empty (the grow takes it from there). */
export function decideFieldTyped(el: HTMLTextAreaElement): void {
    emptyRows(el);
    autoGrow(el, { maxLines: REASON_LINES });
}
