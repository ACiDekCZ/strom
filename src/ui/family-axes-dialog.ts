/**
 * "Edit the family" (spec 164 §5, K2.3): the axes of a person's family
 * outside the list dialog, in a small dialog of its own. The body is the
 * editor of "Family of a person" (`familyAxesEditor`, the list dialog's
 * builder has it too) as one row without the handle, the ⋯ menu, the
 * all/any switch and adding conditions; the footer the people it gives on
 * the left, Cancel and Apply.
 *
 * Apply hands back a circle (the axes are exactly a circle: `{ ring }`) or
 * own axes (`{ axes }`), with the person (it may have been changed here).
 * Opened from the Timeline's Family section, the block "Window selection"
 * of Selection ▾ and the phone's Scope sheet.
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import { shownName } from '../person-name.js';
import { ringApproxAxes, ringOf, type FamilyAxes, type FamilyRing } from '../lineage.js';
import { selectionPersonIds, type SelectionRef } from '../view-selection.js';
import { familyRingOf, sanitizeFamilyAxes } from '../view-selection-ref.js';
import { getSelection, setSelection } from './view-selection-ui.js';
import { condLabel } from '../person-list-rules.js';
import type { PersonId, RuleCond, RuleParamsMap } from '../types.js';
import { escHtml, type RuleEditorCtx } from './person-list-rule-editors.js';
import { familyAxesEditor } from './person-list-rule-family.js';
import { openPersonPopover } from './person-popover.js';
import { readRecent } from './tree-overview.js';
import { TreeRenderer } from '../renderer.js';
import { uiModule } from './module.js';

const ID = 'family-axes-modal';

type Family = RuleParamsMap['family'];
type FamilyCond = Extract<RuleCond, { c: 'family' }>;

/** What the dialog starts from and hands back: a circle, or own axes. */
export type FamilyAxesValue = { ring: FamilyRing } | { axes: FamilyAxes };

interface DialogState {
    cond: FamilyCond;
    onApply: (personId: PersonId, value: FamilyAxesValue) => void;
    opener: HTMLElement | null;
    closePick: (() => void) | null;
}

let state: DialogState | null = null;

/** The condition the editor shows for a person and a circle or own axes. */
export function familyAxesCond(personId: PersonId, current: FamilyAxesValue): FamilyCond {
    const person = DataManager.getPerson(personId);
    const p: Family = 'ring' in current
        ? { personId, personName: person ? shownName(person) : '', ...ringApproxAxes(current.ring), ring: current.ring }
        : { personId, personName: person ? shownName(person) : '', ...current.axes };
    return { t: 'cond', c: 'family', p };
}

/** What Apply hands back for a condition: its circle, or its axes without the person (spec 164 §5). */
export function familyAxesValue(p: Family): FamilyAxesValue {
    const ring = ringOf(p);
    if (ring) return { ring };
    const { personId: _id, personName: _name, ring: _ring, ...axes } = p;
    return { axes };
}

/**
 * Own axes in words for the circle control's "custom" (spec 164 §5): the
 * rule without the person's name (shown) and whole (its title).
 */
export function familyRuleWords(personId: PersonId, axes: FamilyAxes): { text: string; title: string } {
    const cond = familyAxesCond(personId, { axes });
    const title = condLabel(cond, DataManager.getLineageIndex());
    const name = cond.p.personName;
    const at = name ? title.indexOf(name) : -1;
    const text = at >= 0 ? title.slice(at + name.length).replace(/^[\s,·:–-]+/, '') : title;
    return { text: text || title, title };
}

/** The window's selection of a person's family by a circle or own axes (circle 1 written as no circle). */
export function familyRef(personId: PersonId, value: FamilyAxesValue): Extract<SelectionRef, { kind: 'family' }> {
    return 'ring' in value
        ? { kind: 'family', personId, ...(value.ring !== 1 ? { ring: value.ring } : {}) }
        : { kind: 'family', personId, axes: value.axes };
}

/** The circle or own axes of a family selection. */
export function familyValueOf(ref: Extract<SelectionRef, { kind: 'family' }>): FamilyAxesValue {
    const axes = ref.axes ? sanitizeFamilyAxes(ref.axes) : undefined;
    return axes ? { axes } : { ring: familyRingOf(ref.ring) ?? 1 };
}

function overlayEl(): HTMLElement | null {
    return document.getElementById(ID);
}

export const familyAxesDialogMethods = uiModule({
    /**
     * Select a person's family in the view now (spec 164 §6, §8): on the
     * Timeline with the axis' scope Selection (as "Show on the axis", × goes
     * back, O4), elsewhere the window's selection (the view's scope as it is;
     * from the person page over the Table its scope Selection).
     */
    selectPersonFamily(personId: PersonId, value: FamilyAxesValue = { ring: 1 }, origin: 'picker' | 'menu' | 'person' = 'menu'): void {
        if (!DataManager.getPerson(personId)) return;
        if (TreeRenderer.getViewMode() === 'timeline') {
            this.showFamilyOnAxis(personId, 'ring' in value ? value.ring : value.axes);
            return;
        }
        setSelection(familyRef(personId, value), origin);
        // From the person page over the Table: the Table's scope Selection (spec 164 §8).
        if (origin === 'person' && TreeRenderer.getViewMode() === 'table' && this.viewScope('table') !== 'sel') void this.setViewScope('table', 'sel');
    },

    /** "Edit…" of the window's family selection (the block of Selection ▾, the Scope sheet): Apply selects the result. */
    editSelectionFamily(): void {
        const ref = getSelection().ref;
        if (ref?.kind !== 'family' || DataManager.isReadOnly()) return;
        this.showFamilyAxesDialog(ref.personId, familyValueOf(ref), (id, v) => this.selectPersonFamily(id, v, 'picker'));
    },

    /**
     * Open "Edit the family" for a person from a circle or own axes; Apply
     * calls `onApply` with the person and the circle (or own axes).
     */
    showFamilyAxesDialog(personId: PersonId, current: FamilyAxesValue, onApply: (personId: PersonId, value: FamilyAxesValue) => void): void {
        if (!DataManager.getPerson(personId)) return;
        this.closeFamilyAxesDialog(false);
        const active = document.activeElement;
        state = { cond: familyAxesCond(personId, current), onApply, opener: active instanceof HTMLElement ? active : null, closePick: null };
        const t = strings.lists.rules.family;
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active fam-dlg-overlay';
        overlay.id = ID;
        overlay.innerHTML = `<div class="modal modal--md pln-modal fam-dlg" role="dialog" aria-modal="true" aria-labelledby="fam-dlg-title" data-dialog-kind="form">`
            + `<div class="modal-header pln-head"><h2 id="fam-dlg-title">${escHtml(t.dlgTitle)}</h2>`
            + `<button type="button" class="close-btn" data-act="cancel" aria-label="${escHtml(strings.buttons.close)}">&times;</button></div>`
            + `<div class="modal-content pln-body"><div class="plr fam-dlg-plr"></div></div>`
            + `<div class="buttons pln-foot"><div class="pln-total fam-dlg-n" aria-live="polite"></div>`
            + `<button type="button" class="secondary" data-dismiss data-act="cancel">${escHtml(strings.buttons.cancel)}</button>`
            + `<button type="button" class="primary" data-act="apply">${escHtml(t.dlgApply)}</button></div></div>`;
        overlay.addEventListener('click', (e) => this.onFamilyAxesClick(e));
        overlay.addEventListener('change', (e) => this.onFamilyAxesChange(e));
        document.body.appendChild(overlay);
        this.pushDialog(ID);
        this.renderFamilyAxesDialog(null);
        const first = overlay.querySelector<HTMLElement>('.plr-ring [aria-pressed="true"], .fam-dlg-plr .plr-pick');
        first?.focus({ preventScroll: true });
    },

    isFamilyAxesDialogOpen(): boolean {
        return !!state && !!overlayEl();
    },

    /** Close without applying; the focus goes back where it was. */
    closeFamilyAxesDialog(restoreFocus = true): void {
        state?.closePick?.();
        const st = state;
        state = null;
        overlayEl()?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== ID);
        if (restoreFocus && st?.opener?.isConnected) st.opener.focus({ preventScroll: true });
    },

    /** Escape: an open person choice first, then the dialog. */
    familyAxesEscape(): void {
        if (state?.closePick) { state.closePick(); return; }
        this.closeFamilyAxesDialog();
    },

    /** The editor's context for the one row. */
    familyAxesCtx(): RuleEditorCtx {
        return {
            path: '0', index: DataManager.getLineageIndex(), focusId: TreeRenderer.getFocusPersonId(),
            key: (name) => `0:${name}`, host: overlayEl(), listId: null,
            update: (cond) => {
                if (!state || cond.c !== 'family') return;
                state.cond = cond;
                const focus = (document.activeElement as HTMLElement | null)?.dataset?.key ?? null;
                this.renderFamilyAxesDialog(focus);
            },
            // The family's editor opens no choice of its own (its "via" is a select).
            menu: () => {},
            pickPerson: (anchor, selectedId, onPick) => this.familyAxesPickPerson(anchor, selectedId, onPick),
        };
    },

    /** Draw the row and the count, keeping the focus on the control of `focusKey`. */
    renderFamilyAxesDialog(focusKey: string | null): void {
        const st = state;
        const box = overlayEl()?.querySelector<HTMLElement>('.fam-dlg-plr');
        if (!st || !box) return;
        const ctx = this.familyAxesCtx();
        const t = strings.lists.rules;
        const hint = familyAxesEditor.hint?.(st.cond, ctx) ?? '';
        box.innerHTML = `<div class="plr-row fam-dlg-row" data-path="0"><div class="plr-m"><span class="plr-n">${escHtml(t.cond.family)}</span>`
            + `<span class="plr-p">${familyAxesEditor.paramsHtml(st.cond, ctx)}</span>`
            + (hint ? `<span class="plr-s">${escHtml(hint)}</span>` : '') + `</div></div>`;
        const p = st.cond.p;
        const ok = !!p.personId && !!DataManager.getPerson(p.personId);
        const n = ok ? selectionPersonIds(DataManager.getData(), DataManager.getLineageIndex(), { kind: 'family', personId: p.personId, ...familyAxesValue(p) })?.size ?? 0 : 0;
        const total = overlayEl()?.querySelector<HTMLElement>('.fam-dlg-n');
        if (total) total.textContent = ok ? strings.lists.persons(n) : '';
        const apply = overlayEl()?.querySelector<HTMLButtonElement>('[data-act="apply"]');
        if (apply) apply.disabled = !ok;
        if (focusKey) box.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
    },

    onFamilyAxesClick(e: MouseEvent): void {
        const st = state;
        const target = e.target as HTMLElement;
        if (!st) return;
        const act = target.closest<HTMLElement>('[data-act]')?.dataset.act;
        if (act === 'cancel') { this.closeFamilyAxesDialog(); return; }
        if (act === 'apply') {
            const p = st.cond.p;
            if (!p.personId || !DataManager.getPerson(p.personId)) return;
            const { onApply } = st;
            this.closeFamilyAxesDialog();
            onApply(p.personId, familyAxesValue(p));
            return;
        }
        const el = target.closest<HTMLElement>('[data-pc]');
        if (!el || el.tagName !== 'BUTTON' || el.getAttribute('aria-disabled') === 'true') return;
        familyAxesEditor.click?.(st.cond, el, this.familyAxesCtx());
    },

    onFamilyAxesChange(e: Event): void {
        const st = state;
        const el = e.target as HTMLInputElement;
        if (!st || !el.dataset?.pc || !familyAxesEditor.change) return;
        const p = familyAxesEditor.change(st.cond, el, this.familyAxesCtx());
        if (p) this.familyAxesCtx().update({ ...st.cond, p });
    },

    /** The person's choice (search, the person in focus, the recent ones), as in the list dialog. */
    familyAxesPickPerson(anchor: HTMLElement, selectedId: PersonId | null, onPick: (id: PersonId) => void): void {
        const st = state;
        const overlay = overlayEl();
        if (!st || !overlay) return;
        if (st.closePick) { st.closePick(); return; }
        const tt = strings.treeOverview;
        const suggested: Array<{ id: PersonId; meta: string }> = [];
        if (selectedId) suggested.push({ id: selectedId, meta: '' });
        const focus = TreeRenderer.getFocusPersonId();
        if (focus && focus !== selectedId) suggested.push({ id: focus, meta: tt.inFocus });
        const treeId = DataManager.getCurrentTreeId();
        if (treeId) for (const id of readRecent(treeId)) suggested.push({ id, meta: tt.recent });
        anchor.setAttribute('aria-expanded', 'true');
        st.closePick = openPersonPopover({
            host: overlay, anchor, data: DataManager.getData(), selectedId, suggested,
            labels: { search: strings.lists.pickSearch, list: strings.lists.rules.pick.person, noMatch: tt.noMatch },
            onClose: () => { if (state) state.closePick = null; if (anchor.isConnected) anchor.setAttribute('aria-expanded', 'false'); },
            onPick: (id) => onPick(id),
        });
    },
});
