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
 */
export function decideReasonHtml(id: string, note: string, opts: { disabled?: boolean } = {}): string {
    const k = strings.conflict;
    const fieldId = `prc-reason-${id}`;
    const count = decideReasonCount(note.length);
    return `
        <div class="prc-reason">
            <label class="form-label prc-reason-label" for="${esc(fieldId)}">${esc(k.reasonLabel)}</label>
            <textarea id="${esc(fieldId)}" class="prc-reason-input" data-reason data-focus="reason" rows="1" maxlength="${NOTE_MAX}"
                placeholder="${esc(k.reasonHint)}" aria-describedby="${esc(fieldId)}-count"${opts.disabled ? ' disabled' : ''}>${esc(note)}</textarea>
            <span class="prc-count${count?.full ? ' prc-count--full' : ''}" id="${esc(fieldId)}-count" aria-live="polite"${count ? '' : ' hidden'}>${count ? esc(count.text) : ''}</span>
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

/** The reason fields under `root` grow from one line to three. */
export function growDecideReasons(root: ParentNode): void {
    root.querySelectorAll<HTMLTextAreaElement>('textarea[data-reason]').forEach(el => autoGrow(el, { maxLines: REASON_LINES }));
}
