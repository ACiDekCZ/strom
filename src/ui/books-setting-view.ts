/**
 * "Books" in "Research for this tree" (spec 105 §4): the research's two
 * settings of its books (`/status.books.settings`) as a collapsible group —
 * from how many tasks a book is offered for downloading, and the downloaded
 * book first in the queue. Plain data in, HTML out; the dialog writes a
 * change through the bridge (`POST books`).
 */

import { strings } from '../strings.js';
import {
    BOOKS_MIN_TASKS_DEFAULT, BOOKS_MIN_TASKS_MAX, BOOKS_MIN_TASKS_MIN, BOOKS_SAME_BOOK_DEFAULT, type LiveBooksSettings, type LiveWholeArchive,
} from '../research-link.js';
import type { WholeFixPreview } from '../history-bridge.js';

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** What stands under the group: the write on its way, the research's confirmation, a sentence (with Try again). */
export type BooksSettingNote = { kind: 'busy' } | { kind: 'ok' } | { kind: 'text'; text: string; retry?: boolean };

/** The person's word on an archive's whole book as its segment shows it: yes, no, or as the terms say. */
export type WholeChoice = 'yes' | 'no' | 'default';

/** The segment's choice of an archive: its own word, else "As the archive's terms say". */
export function wholeChoiceOf(a: Pick<LiveWholeArchive, 'own'>): WholeChoice {
    return !a.own ? 'default' : a.own.have ? 'yes' : 'no';
}

/** The fix's part of an archive's row (spec 105 K6.4): its preview loading, shown, or being written. */
export type WholeFixView =
    | { phase: 'loading' }
    | { phase: 'preview' | 'busy'; preview: WholeFixPreview; error?: string };

/** One archive of "Whole book to download" (spec 105 K6.2): its state, the write on its way, its sentence, its fix. */
export interface WholeArchiveRow {
    archive: LiveWholeArchive;
    /** The switch's write on its way. */
    busy?: boolean;
    note?: { text: string; ok?: boolean; retry?: boolean } | null;
    /** Fix and Undo offered (`books.fix`, a computer). */
    fixAllowed: boolean;
    fix?: WholeFixView | null;
    /** The date of its own word as shown ('' none). */
    ownDate: string;
    /** A book's title by its id (the preview's books), '' when not known. */
    bookTitle?: (id: string) => string;
}

export interface BooksSettingInput {
    settings: LiveBooksSettings;
    /** The group is open. */
    open: boolean;
    /** The research's bridge answers (else the controls rest, dimmed). */
    up: boolean;
    note?: BooksSettingNote | null;
    /** The number field's text as typed, when it is not a valid number (shown with its sentence). */
    invalid?: string | null;
    /** The archives whose terms offer the whole book (only with `books.whole`; none: no part). */
    archives?: WholeArchiveRow[];
}

/** An archive's key in ids (its host, made of a-z, 0-9, '.', '-'). */
function hostKey(host: string): string {
    return host.replace(/[^a-z0-9-]/g, '_');
}

/** The fix's preview of an archive (the look of the task finding's preview, spec 109): what changes, what remains, Cancel and Fix. */
function wholeFixHtml(r: WholeArchiveRow, off: string): string {
    const W = strings.treeSettings.whole;
    const fix = r.fix!;
    const key = hostKey(r.archive.host);
    if (fix.phase === 'loading') {
        return `<div class="waiting-audit__loading research-books-whole-loading" role="status"><i class="busy-spin" aria-hidden="true"></i><span>${esc(W.loading)}</span></div>`;
    }
    const p = fix.preview;
    const busy = fix.phase === 'busy';
    const book = (id: string): string => r.bookTitle?.(id) || id;
    const changes = p.changes.map(c => {
        const to = c.to === 'whole' ? W.toWhole : W.toImages(c.images ?? '');
        return `<li class="waiting-audit__chg waiting-audit__chg--fix"><span class="waiting-audit__glyph" aria-hidden="true">→</span><div class="waiting-audit__chg-body">`
            + `<div class="waiting-audit__chg-text"><b>${esc(c.task)}</b> · ${esc(book(c.book))} → ${esc(to)}</div>`
            + (c.was ? `<div class="waiting-audit__sub research-books-whole-was"><span class="research-books-whole-label">${esc(W.now)}:</span> ${esc(c.was)}</div>` : '')
            + (c.text ? `<div class="waiting-audit__sub research-books-whole-text"><span class="research-books-whole-label">${esc(W.after)}:</span> ${esc(c.text)}</div>` : '')
            + `</div></li>`;
    }).join('');
    const left = p.left.length === 0 ? '' : `<h5 class="waiting-audit__remains-title waiting-audit__sec">${esc(W.remains)}</h5>`
        + `<ul class="waiting-audit__chg-list waiting-audit__remains">${p.left.map(l => `<li class="waiting-audit__chg waiting-audit__chg--left">`
            + `<span class="waiting-audit__glyph" aria-hidden="true">–</span><div class="waiting-audit__chg-body"><div class="waiting-audit__chg-text">`
            + `<b>${esc(l.task)}</b> · ${esc(book(l.book))}</div><div class="waiting-audit__sub">${esc(W.leftWhy)}</div></div></li>`).join('')}</ul>`;
    const note = fix.error
        ? `<p class="waiting-audit__err" role="alert">${esc(fix.error)}</p>`
        : `<p class="waiting-audit__note">${esc(W.note)}</p>`;
    const n = p.changes.length;
    const confirm = busy
        ? `<i class="busy-spin" aria-hidden="true"></i>${esc(W.busy)}`
        : esc(W.confirm(n));
    return `<section class="waiting-audit__preview research-books-whole-preview" aria-labelledby="research-books-whole-chg-${key}">`
        + `<h4 class="waiting-audit__preview-title waiting-audit__sec" id="research-books-whole-chg-${key}" tabindex="-1">${esc(W.changes(n))}</h4>`
        + (n > 0 ? `<ul class="waiting-audit__chg-list">${changes}</ul>` : '')
        + left
        + `<footer class="waiting-audit__foot">${note}<div class="waiting-audit__foot-btns">`
        + `<button type="button" class="waiting-audit__cancel" data-whole-act="cancel"${busy ? ' disabled' : ''}>${esc(strings.live.waitingTask.cancel)}</button>`
        + `<button type="button" class="waiting-audit__confirm" data-whole-act="apply"${busy || n === 0 || off ? ' disabled' : ''}>${confirm}</button>`
        + `</div></footer></section>`;
}

/** An archive's row: its name, the segment Yes | No | As the archive's terms say, what the terms say and its own word, Fix and Undo. */
function wholeArchiveHtml(r: WholeArchiveRow, up: boolean): string {
    const W = strings.treeSettings.whole;
    const a = r.archive;
    const name = a.name || a.host;
    const choice = wholeChoiceOf(a);
    const off = !up || r.busy ? ' disabled' : '';
    const opts: [WholeChoice, string][] = [['yes', W.yes], ['no', W.no], ['default', W.byTerms]];
    const seg = opts.map(([c, label]) => `<button type="button" class="sel-opt research-books-whole-opt" data-sel-form="seg" role="radio" data-whole="${c}"`
        + ` aria-checked="${c === choice}" tabindex="${c === choice ? 0 : -1}"${off}>${esc(label)}</button>`).join('');
    const facts = [W.terms(a.how, a.zip, a.login), a.own ? W.own(r.ownDate, a.own.by) : ''].filter(Boolean).join(' ');
    const n = r.note;
    // While the word is being written, Fix and Undo wait for the research's answer (their counts are of the state
    // before it; a preview read meanwhile would be lost to the answer, 1201 N3): disabled, the note saying why.
    const busyId = `research-books-whole-busy-${hostKey(a.host)}`;
    const act = !up ? ' disabled' : r.busy ? ` disabled aria-describedby="${busyId}"` : '';
    const note = r.busy
        ? `<p class="research-stories-note research-readtask-note" id="${busyId}" role="status"><i class="busy-spin" aria-hidden="true"></i><span>${esc(strings.treeSettings.rtBusy)}</span></p>`
        : !n ? '' : `<p class="research-stories-note research-readtask-note${n.ok ? ' is-ok' : ''}" role="status">${n.ok ? '<span class="research-readtask-ok" aria-hidden="true">✓</span>' : ''}`
            + `<span>${esc(n.text)}</span>${n.retry ? ` <button type="button" class="link-button" data-whole-act="retry">${esc(strings.treeSettings.booksRetry)}</button>` : ''}</p>`;
    const fixOpen = !!r.fix;
    const fixBtn = r.fixAllowed && a.fix > 0 && !fixOpen
        ? `<button type="button" class="research-books-whole-fix" data-whole-act="fix"${act}>${esc(W.fix(a.fix))}</button>` : '';
    const undoBtn = r.fixAllowed && a.undoable > 0 && !fixOpen
        ? `<button type="button" class="link-button research-books-whole-undo" data-whole-act="undo"${act}>${esc(W.undo(a.undoable))}</button>` : '';
    const hint = a.fix > 0 && r.fixAllowed && !fixOpen ? `<p class="settings-desc research-books-whole-hint">${esc(W.fixHint(a.fix))}</p>` : '';
    return `<div class="research-books-archive" data-archive="${esc(a.host)}">
                <span class="settings-name research-books-archive-name">${esc(name)}</span>
                <div class="sel-seg research-books-whole-seg" role="radiogroup" aria-label="${esc(W.aria(name))}">${seg}</div>
                <p class="settings-desc research-books-whole-facts">${esc(facts)}</p>
                ${note}
                ${hint}
                ${fixBtn || undoBtn ? `<div class="research-books-whole-actions">${fixBtn}${undoBtn}</div>` : ''}
                ${fixOpen ? wholeFixHtml(r, !up ? ' disabled' : '') : ''}
            </div>`;
}

/** "Whole book to download" (spec 105 K6.2): its heading and sentence, a row for each archive; '' without any. */
export function wholeArchivesHtml(rows: readonly WholeArchiveRow[], up: boolean): string {
    if (rows.length === 0) return '';
    const W = strings.treeSettings.whole;
    return `<div class="research-books-whole" id="research-books-whole" role="group" aria-labelledby="research-books-whole-title">
                <span class="settings-name research-books-whole-title" id="research-books-whole-title">${esc(W.title)}</span>
                <span class="settings-desc">${esc(W.desc)}</span>
                ${rows.map(r => wholeArchiveHtml(r, up)).join('')}
            </div>`;
}

/** A number of tasks typed in the field, or null (not a whole number 1–999). */
export function booksMinTasksInput(text: string): number | null {
    const t = text.trim();
    if (!/^\d{1,3}$/.test(t)) return null;
    const n = Number(t);
    return n >= BOOKS_MIN_TASKS_MIN && n <= BOOKS_MIN_TASKS_MAX ? n : null;
}

/** "yes" / "no" in the app's language. */
function yesNo(v: 'yes' | 'no'): string {
    return v === 'yes' ? strings.treeSettings.booksYes : strings.treeSettings.booksNo;
}

export function booksSettingHtml(o: BooksSettingInput): string {
    const t = strings.treeSettings;
    const s = o.settings;
    const busy = o.note?.kind === 'busy';
    const off = !o.up || busy ? ' disabled' : '';
    const same = s.sameBook === 'yes';
    const dflt = ` <span class="research-transcripts-default">${esc(t.default)}</span>`;
    const invalid = o.invalid != null;
    const minDefault = s.minTasksDefault ?? BOOKS_MIN_TASKS_DEFAULT;
    const sameDefault = s.sameBookDefault ?? BOOKS_SAME_BOOK_DEFAULT;
    const n = o.note;
    const note = !n ? '' : n.kind === 'busy'
        ? `<p class="research-stories-note research-readtask-note" id="research-books-note" role="status"><i class="busy-spin" aria-hidden="true"></i><span>${esc(t.rtBusy)}</span></p>`
        : n.kind === 'ok'
            ? `<p class="research-stories-note research-readtask-note is-ok" id="research-books-note" role="status"><span class="research-readtask-ok" aria-hidden="true">✓</span><span>${esc(t.booksOk)}</span></p>`
            : `<p class="research-stories-note research-readtask-note" id="research-books-note" role="status"><span>${esc(n.text)}</span>${n.retry
                ? ` <button type="button" class="link-button research-books-retry" id="research-books-retry">${esc(t.booksRetry)}</button>` : ''}</p>`;
    return `
        <details class="research-group research-books-group" id="research-books-group"${o.open ? ' open' : ''}>
            <summary class="research-group-summary">
                <span class="research-group-caret" aria-hidden="true"></span>
                <span class="research-group-title">${esc(t.booksGroup)}</span>
                <span class="research-group-value"><span class="research-group-value-full">${esc(t.booksSum(s.minTasks, same))}</span><span class="research-group-value-short">${esc(t.booksSumShort(s.minTasks))}</span></span>
            </summary>
            <div class="research-books${o.up ? '' : ' is-down'}" id="research-books">
                <div class="research-books-row">
                    <span class="settings-text">
                        <label class="settings-name" for="research-books-min">${esc(t.minTasks)}${s.minTasksOwn ? '' : dflt}</label>
                        <span class="settings-desc" id="research-books-min-desc">${esc(t.minTasksDesc)}</span>
                    </span>
                    <span class="research-books-field">
                        <input type="number" class="research-books-min${invalid ? ' is-invalid' : ''}" id="research-books-min" inputmode="numeric"
                            min="${BOOKS_MIN_TASKS_MIN}" max="${BOOKS_MIN_TASKS_MAX}" step="1" value="${esc(invalid ? o.invalid! : String(s.minTasks))}"
                            aria-describedby="research-books-min-desc${invalid ? ' research-books-invalid' : ''}"${invalid ? ' aria-invalid="true"' : ''}${off}>
                        <span class="research-books-unit">${esc(t.minTasksUnit)}</span>
                    </span>
                </div>
                ${invalid ? `<p class="research-books-invalid" id="research-books-invalid" role="status">${esc(t.minTasksInvalid)}</p>` : ''}
                ${s.minTasksOwn ? `<button type="button" class="link-button research-books-reset" id="research-books-min-reset"${off}>${esc(t.resetDefault(String(minDefault)))}</button>` : ''}
                <label class="settings-checkbox research-books-same">
                    <input type="checkbox" role="switch" id="research-books-same"${same ? ' checked' : ''}${off}>
                    <span class="settings-text"><span class="settings-name">${esc(t.sameBook)}${s.sameBookOwn ? '' : dflt}</span><span class="settings-desc">${esc(t.sameBookDesc)}</span></span>
                </label>
                ${s.sameBookOwn ? `<button type="button" class="link-button research-books-reset" id="research-books-same-reset"${off}>${esc(t.resetDefault(yesNo(sameDefault)))}</button>` : ''}
                ${note}
                ${wholeArchivesHtml(o.archives ?? [], o.up)}
            </div>
        </details>`;
}
