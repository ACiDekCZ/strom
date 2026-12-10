/**
 * "Fill in for the selected…" of the People table (spec 178 §16): one value
 * written into one simple text column (a place, a surname, the residence,
 * religion or occupation) for the rows selected together, or for every row
 * of the filter (a phone). Only empty cells by default, or filled ones too;
 * the preview says, before the write, whom it changes and whom not
 * ("unchanged", "filled, not overwritten"). The write goes through the
 * cell's own edit (table-edit) in one undo step, by the caller.
 */

import { strings } from '../../strings.js';
import { DataManager } from '../../data.js';
import type { PersonId, StromData } from '../../types.js';
import { shownNameOrEmpty as personName } from '../../person-name.js';
import { eventValueOffer } from '../../events.js';
import { editChangeOf, editValueOf, fillTargetOf, FILL_COLUMNS, type EditChange, type EditTarget, type FillColumn } from './table-edit.js';
import { columnById, columnLabel } from './table-columns.js';

/**
 * What the fill does to one person: `change` it writes; `same` the value is
 * already there; `filled` another value kept (only empty cells); `several`
 * the person has several occupations, residences or religions (a history the
 * fill does not choose from); `locked` the person may not change.
 */
export type FillStatus = 'change' | 'same' | 'filled' | 'several' | 'locked';

export interface FillRow {
    personId: PersonId;
    name: string;
    /** The value the cell shows now ('' when empty). */
    old: string;
    status: FillStatus;
    target: EditTarget | null;
}

/** The value a fill compares with: the stored fact, for a residence also its note or address the cell shows. */
function shownOf(data: StromData, t: EditTarget): string {
    const value = editValueOf(data, t);
    if (value || t.field !== 'residence') return value;
    const p = data.persons[t.personId!];
    const evs = (p?.events ?? []).filter(e => e.type === 'residence');
    return evs.length === 1 ? (evs[0].note || evs[0].address || '').trim() : '';
}

/**
 * The preview of a fill (spec 178 §16): for each person (in the order
 * given) what the fill does. `value` is trimmed; an empty value changes nobody.
 */
export function fillPreview(data: StromData, ids: readonly PersonId[], col: FillColumn, value: string, overwrite: boolean,
    locked: (id: PersonId) => boolean = () => false): FillRow[] {
    const v = value.trim();
    const out: FillRow[] = [];
    for (const id of ids) {
        const p = data.persons[id];
        if (!p) continue;
        const name = personName(p) || '?';
        const target = fillTargetOf(p, col);
        if (!target) { out.push({ personId: id, name, old: '', status: 'several', target: null }); continue; }
        const old = shownOf(data, target);
        let status: FillStatus;
        if (locked(id)) status = 'locked';
        else if (old === v) status = 'same';
        else if (old && !overwrite) status = 'filled';
        else status = v ? 'change' : 'same';
        out.push({ personId: id, name, old, status, target });
    }
    return out;
}

/** The rows a fill changes. */
export const fillCount = (rows: readonly FillRow[]): number => rows.filter(r => r.status === 'change').length;

/**
 * What the fill writes (spec 178 §16): each changed person's edit, as a save
 * of the cell makes it (the same checks and the same calls).
 */
export function fillChanges(data: StromData, rows: readonly FillRow[], value: string): EditChange[] {
    const out: EditChange[] = [];
    for (const r of rows) {
        if (r.status !== 'change' || !r.target) continue;
        const res = editChangeOf(data, r.target, value);
        if (res.ok && res.change) out.push(res.change);
    }
    return out;
}

/** A person's change a fill writes (the People table's cells change no union). */
export type FillChange = Extract<EditChange, { kind: 'person' | 'occupation' | 'event' }>;

/**
 * The fill written (spec 178 §16): every change by `apply` (the cell's own
 * write) in one undo step, "filling in the birthplace for 2 people". In a
 * Table window the step goes to the main window as one edit. The number written.
 */
export function writeFill(col: FillColumn, changes: readonly EditChange[], apply: (c: FillChange) => void): number {
    const own = changes.filter((c): c is FillChange => c.kind === 'person' || c.kind === 'occupation' || c.kind === 'event');
    if (!own.length) return 0;
    DataManager.runBatch(strings.undo.fill(strings.table.fill.what[col], own.length), () => {
        for (const c of own) apply(c);
    });
    return own.length;
}

/** The values offered for a column (once per open of the dialog): the tree's surnames, religions, occupations; places from the shared list. */
function offersOf(data: StromData, col: FillColumn): string[] | 'places' {
    if (col === 'bPlace' || col === 'dPlace' || col === 'res') return 'places';
    if (col === 'rel') return eventValueOffer(data, 'religion', strings.events.religionCommon);
    if (col === 'occ') return eventValueOffer(data, 'occupation', []);
    const counts = new Map<string, number>();
    for (const p of Object.values(data.persons)) {
        for (const s of [p.lastName, p.marriedSurname]) {
            const t = s?.trim();
            if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
        }
    }
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 400).map(([s]) => s);
}

const esc = (text: string): string => text.replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

/** The dialog's overlay (one at a time). */
export const FILL_DIALOG_ID = 'table-fill-modal';

/** The most rows the preview lists ("and n more" after them). */
const PREVIEW_MAX = 100;

export interface FillDialogOpts {
    data: StromData;
    /** The people to fill, in the table's order. */
    ids: readonly PersonId[];
    /** The rows selected together (desktop, tablet) or all rows of the filter (a phone). */
    mode: 'selected' | 'filtered';
    /** The line under the title: "3 selected people", "All rows of the filter "No place" (2)". */
    subtitle: string;
    /** The column first offered (the cell the menu was opened on). */
    column?: string | null;
    locked(id: PersonId): boolean;
    /** "Fill in for n people": the dialog is closed already. */
    onApply(col: FillColumn, value: string, rows: FillRow[]): void;
    /** The dialog closed (any way: Cancel, ×, Esc, a click outside, the fill). */
    onClose(): void;
}

/**
 * The dialog of a fill (spec 178 §16): Column, Value (the tree's places or
 * names offered), Which cells (Only empty / Overwrite filled too), the
 * preview, "Fill in for n people" (disabled at 0) and Cancel. On a phone a
 * full-height sheet. Returns its overlay, put into the page.
 */
export function openFillDialog(o: FillDialogOpts): HTMLElement {
    document.getElementById(FILL_DIALOG_ID)?.remove();
    const f = strings.table.fill;
    const first = (FILL_COLUMNS as readonly string[]).includes(o.column ?? '') ? o.column as FillColumn : 'bPlace';
    const label = (id: FillColumn): string => { const c = columnById('persons', id); return c ? columnLabel(c) : id; };
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay active tv-fill-overlay';
    overlay.id = FILL_DIALOG_ID;
    overlay.innerHTML = `<div class="modal modal--sm tv-fill-dlg" role="dialog" aria-modal="true" aria-labelledby="tv-fill-title" data-skeleton="done">`
        + `<div class="modal-header"><div class="tv-fill-head"><h2 id="tv-fill-title">${esc(o.mode === 'selected' ? f.title : f.titleFiltered)}</h2>`
        + `<div class="tv-fill-sub">${esc(o.subtitle)}</div></div>`
        + `<button type="button" class="close-btn" data-fill="cancel" aria-label="${esc(strings.buttons.close)}">&times;</button></div>`
        + `<div class="modal-content">`
        + `<div class="form-group"><label for="tv-fill-col">${esc(f.column)}</label><select id="tv-fill-col">`
        + FILL_COLUMNS.map(id => `<option value="${id}"${id === first ? ' selected' : ''}>${esc(label(id))}</option>`).join('')
        + `</select></div>`
        + `<div class="form-group"><label for="tv-fill-value">${esc(f.value)}</label>`
        + `<input type="text" id="tv-fill-value" autocomplete="off" enterkeyhint="done" spellcheck="false">`
        + `<datalist id="tv-fill-offers"></datalist></div>`
        + `<div class="form-group"><span class="tv-fill-label" id="tv-fill-which">${esc(f.which)}</span>`
        + `<div class="segment sel-seg tv-fill-seg" role="group" aria-labelledby="tv-fill-which">`
        + `<button type="button" class="segment-btn sel-opt active" data-sel-form="seg" data-fill-mode="empty" aria-pressed="true">${esc(f.onlyEmpty)}</button>`
        + `<button type="button" class="segment-btn sel-opt" data-sel-form="seg" data-fill-mode="all" aria-pressed="false">${esc(f.overwrite)}</button>`
        + `</div></div>`
        + `<div class="tv-fill-preview"><div class="tv-fill-count" aria-live="polite"></div><ul class="tv-fill-list"></ul></div>`
        + `</div>`
        + `<div class="buttons">`
        + `<button type="button" class="secondary" data-fill="cancel" data-dismiss>${esc(strings.buttons.cancel)}</button>`
        + `<button type="button" class="primary" data-fill="apply" disabled></button>`
        + `</div></div>`;
    const colSel = overlay.querySelector<HTMLSelectElement>('#tv-fill-col')!;
    const input = overlay.querySelector<HTMLInputElement>('#tv-fill-value')!;
    const offers = overlay.querySelector<HTMLDataListElement>('#tv-fill-offers')!;
    const count = overlay.querySelector<HTMLElement>('.tv-fill-count')!;
    const list = overlay.querySelector<HTMLElement>('.tv-fill-list')!;
    const apply = overlay.querySelector<HTMLButtonElement>('[data-fill="apply"]')!;
    let overwrite = false;
    let rows: FillRow[] = [];
    const offerCache = new Map<FillColumn, string[] | 'places'>();

    const column = (): FillColumn => colSel.value as FillColumn;
    const setOffers = (): void => {
        const col = column();
        let o2 = offerCache.get(col);
        if (!o2) { o2 = offersOf(o.data, col); offerCache.set(col, o2); }
        if (o2 === 'places') input.setAttribute('list', 'places-datalist');
        else {
            offers.innerHTML = o2.map(v => `<option value="${esc(v)}"></option>`).join('');
            input.setAttribute('list', 'tv-fill-offers');
        }
        // Places and names start with a capital (an occupation or a religion need not).
        if (col === 'occ' || col === 'rel') input.setAttribute('autocapitalize', 'sentences');
        else input.setAttribute('autocapitalize', 'words');
    };
    const why: Record<Exclude<FillStatus, 'change'>, string> = { same: f.unchanged, filled: f.keepsFilled, several: f.several, locked: f.locked };
    const draw = (): void => {
        const value = input.value.trim();
        rows = fillPreview(o.data, o.ids, column(), value, overwrite, o.locked);
        const n = value ? fillCount(rows) : 0;
        count.textContent = f.preview(n);
        apply.textContent = f.apply(n);
        apply.disabled = n === 0;
        // The changes first, then those the fill leaves (dimmed); a long list ends with "and n more".
        const ordered = [...rows.filter(r => r.status === 'change'), ...rows.filter(r => r.status !== 'change')];
        list.innerHTML = ordered.slice(0, PREVIEW_MAX).map(r => r.status === 'change' && value
            ? `<li class="tv-fill-row"><span class="tv-fill-name">${esc(r.name)}</span>: `
                + `<span class="tv-fill-old">${r.old ? esc(r.old) : '—'}</span> → <span class="tv-fill-new">${esc(value)}</span></li>`
            : `<li class="tv-fill-row is-dim"><span class="tv-fill-name">${esc(r.name)}</span> `
                + `<span class="tv-fill-why">(${esc(r.status === 'change' ? f.unchanged : why[r.status])})</span></li>`).join('')
            + (ordered.length > PREVIEW_MAX ? `<li class="tv-fill-row is-dim tv-fill-more">${esc(f.more(ordered.length - PREVIEW_MAX))}</li>` : '');
    };
    let timer = 0;
    const later = (): void => { clearTimeout(timer); timer = window.setTimeout(draw, 120); };

    let closed = false;
    const close = (): void => {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        overlay.remove();
        o.onClose();
    };
    const doApply = (): void => {
        clearTimeout(timer);
        draw();
        if (apply.disabled) return;
        const col = column();
        const value = input.value.trim();
        const r = rows;
        close();
        o.onApply(col, value, r);
    };
    colSel.addEventListener('change', () => { setOffers(); draw(); });
    input.addEventListener('input', later);
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); doApply(); }
    });
    overlay.querySelector('.tv-fill-seg')!.addEventListener('click', e => {
        const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-fill-mode]');
        if (!b) return;
        overwrite = b.dataset.fillMode === 'all';
        overlay.querySelectorAll<HTMLButtonElement>('[data-fill-mode]').forEach(x => {
            const on = x === b;
            x.classList.toggle('active', on);
            x.setAttribute('aria-pressed', String(on));
        });
        draw();
    });
    overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });
    overlay.addEventListener('click', e => {
        const act = (e.target as HTMLElement).closest<HTMLElement>('[data-fill]')?.dataset.fill;
        if (act === 'cancel') close();
        else if (act === 'apply') doApply();
    });
    // Esc = Cancel, before the app's own Esc (which would only hide the overlay).
    overlay.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    });
    setOffers();
    draw();
    document.body.appendChild(overlay);
    input.focus({ preventScroll: true });
    return overlay;
}
