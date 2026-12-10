/**
 * Family wizard: one form to add a whole family around an anchor person —
 * parents, a partner, siblings and children — saved as a single undo step via
 * DataManager.addFamily. Each name row offers a duplicate hint ("use existing")
 * so the wizard never creates duplicates.
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { DataManager } from '../data.js';
import { isPurePlaceholder } from '../single-parent.js';
import { TreeRenderer } from '../renderer.js';
import { strings } from '../strings.js';
import { PersonId, Gender, FamilyWizardMember, FamilyWizardSpec } from '../types.js';
import { isGender, oppositeGender } from '../model-values.js';
import { findSimilarPersons } from '../merge/matching.js';
import { normalizeDateInput } from '../dates.js';
import { uiModule } from './module.js';
import { shownNameOrEmpty } from '../person-name.js';
import { guardEdit } from './browse-mode-ui.js';

type RowKind = 'father' | 'mother' | 'partner' | 'sibling' | 'child';

export const familyWizardMethods = uiModule({
    /**
     * Toolbar "Add family" shortcut: the wizard needs an anchor person, so it
     * opens around the current focus; on an empty tree it falls back to the
     * plain add-person dialog.
     */
    startFamilyWizardFromToolbar(): void {
        const focusId = TreeRenderer.getFocusPersonId();
        if (!focusId || !DataManager.getPerson(focusId)) {
            this.showAddPersonModal();
            return;
        }
        this.showFamilyWizard(focusId);
    },

    /** Open the wizard for the given anchor person. */
    showFamilyWizard(anchorId: PersonId): void {
        // View mode (spec 153 §0): the tree does not change.
        if (!guardEdit('edit')) return;
        const anchor = DataManager.getPerson(anchorId);
        if (!anchor || DataManager.isReadOnly()) return;
        this.clearDialogStack?.();
        this.closeMobileMenu?.();
        this.hideContextMenu?.();
        this.wizardAnchorId = anchorId;
        const fw = strings.familyWizard;

        const surname = anchor.lastName;
        document.getElementById('family-wizard-anchor')!.textContent = fw.aroundName(shownNameOrEmpty(anchor));
        document.getElementById('wiz-parents')!.innerHTML =
            this.wizardRowHtml('father', 'male', surname) + this.wizardRowHtml('mother', 'female', surname);
        // A partner the opposite of a person of known sex; siblings and children unknown until set (U01).
        document.getElementById('wiz-partner')!.innerHTML = this.wizardRowHtml('partner', oppositeGender(anchor.gender), '');
        document.getElementById('wiz-siblings')!.innerHTML = this.wizardRowHtml('sibling', 'unknown', surname);
        document.getElementById('wiz-children')!.innerHTML = this.wizardRowHtml('child', 'unknown', surname);

        document.getElementById('family-wizard-modal')!.classList.add('active');
        this.wireFamilyWizardOnce();
        this.prefillWizardParents(anchorId);
    },

    /**
     * The anchor's existing parents fill their rows as fixed links: the wizard
     * never adds a third parent next to them, nor pairs a new father with a
     * mother who is not the anchor's (review V11). Only a free slot stays
     * editable.
     */
    prefillWizardParents(anchorId: PersonId): void {
        const anchor = DataManager.getPerson(anchorId);
        if (!anchor) return;
        const fatherRow = document.querySelector<HTMLElement>('#wiz-parents .wiz-row[data-kind="father"]');
        const motherRow = document.querySelector<HTMLElement>('#wiz-parents .wiz-row[data-kind="mother"]');
        const free = [fatherRow, motherRow];
        // A "?" stand-in is no parent to keep: its slot stays free, the parent entered takes its place.
        const parents = anchor.parentIds
            .filter(id => !isPurePlaceholder(DataManager.getData(), id))
            .map(id => DataManager.getPerson(id))
            .filter((p): p is NonNullable<typeof p> => !!p);
        const place = (parent: NonNullable<typeof parents[number]>, row: HTMLElement | null) => {
            if (!row) return;
            free.splice(free.indexOf(row), 1);
            this.useWizardExisting(row, parent.id);
            if (parent.isPlaceholder) (row.querySelector('.wiz-first') as HTMLInputElement).value = '?';
            row.querySelectorAll<HTMLInputElement>('input').forEach(i => { i.readOnly = true; });
            const gender = row.querySelector('.wiz-gender') as HTMLSelectElement | null;
            if (gender) gender.disabled = true;
            // A fixed link: no "unlink" — the parent is already the anchor's.
            row.querySelector('.wiz-unlink')?.remove();
            row.dataset.fixed = '1';
        };
        // Gender picks the row; whoever does not fit takes the row left over.
        const rest: typeof parents = [];
        for (const parent of parents) {
            const row = parent.gender === 'female' ? motherRow : fatherRow;
            if (row && free.includes(row)) place(parent, row);
            else rest.push(parent);
        }
        for (const parent of rest) place(parent, free[0] ?? null);
    },

    closeFamilyWizard(): void {
        document.getElementById('family-wizard-modal')?.classList.remove('active');
        this.wizardAnchorId = null;
    },

    /**
     * Non-blocking offer (after the first person) to add the whole family. A
     * small action toast — it never steals focus or blocks the canvas, so it
     * cannot interrupt other flows. Auto-dismisses.
     */
    showFamilyOffer(personId: PersonId): void {
        document.querySelector('.family-offer')?.remove();
        const fw = strings.familyWizard;
        // Full-width, click-transparent container (pointer-events: none) so it
        // never blocks the canvas; only the visible pill inside takes clicks.
        const el = document.createElement('div');
        el.className = 'family-offer';
        const pill = document.createElement('div');
        pill.className = 'family-offer-pill';
        // data-i18n: a change of the UI language while it shows says it in the new one (initializeStrings).
        pill.innerHTML = `<span data-i18n="familyWizard.continuePrompt">${this.escapeHtml(fw.continuePrompt)}</span>`
            + `<button type="button" class="family-offer-btn" data-i18n="familyWizard.continueYes">${this.escapeHtml(fw.continueYes)}</button>`
            + `<button type="button" class="family-offer-close" data-i18n-aria-label="buttons.close" aria-label="${strings.buttons.close}">&times;</button>`;
        el.appendChild(pill);

        let done = false;
        const close = (): void => { if (done) return; done = true; clearInterval(timer); el.remove(); };
        pill.querySelector('.family-offer-btn')!.addEventListener('click', () => {
            close();
            this.showFamilyWizard(personId);
        });
        pill.querySelector('.family-offer-close')!.addEventListener('click', close);
        document.body.appendChild(el);
        requestAnimationFrame(() => el.classList.add('show'));

        // 12s of VISIBLE time. The offer is hidden while a dialog covers it
        // (CSS display:none), steps aside while a message toast shows (CSS
        // visibility:hidden) or the tab is in the background — that time must
        // not count, or the offer is gone the moment the user returns to it.
        // getClientRects() is empty exactly when an ancestor is display:none.
        let remaining = 12000;
        const tickMs = 250;
        const timer = setInterval(() => {
            if (!document.body.contains(el)) { clearInterval(timer); return; }
            // The person it offers relatives for is gone (the adding undone): nothing to offer.
            if (!DataManager.getPerson(personId)) { close(); return; }
            const hidden = document.hidden || el.getClientRects().length === 0 || getComputedStyle(el).visibility === 'hidden';
            if (hidden) return;
            remaining -= tickMs;
            if (remaining <= 0) close();
        }, tickMs);
    },

    /** One editable person row. `partner` also carries a wedding-year field. */
    wizardRowHtml(kind: RowKind, gender: Gender, lastName: string): string {
        const fw = strings.familyWizard;
        const label = fw.roles[kind];
        const removable = kind === 'sibling' || kind === 'child';
        const ls = this.escapeHtml(lastName);
        return `<div class="wiz-row" data-kind="${kind}" data-default-last="${ls}">
            <span class="wiz-role">${label}</span>
            <input class="wiz-first" type="text" placeholder="${fw.firstName}" autocapitalize="words" enterkeyhint="next">
            <input class="wiz-last" type="text" placeholder="${fw.lastName}" value="${ls}" autocapitalize="words" enterkeyhint="next">
            <select class="wiz-gender">
                <option value="male"${gender === 'male' ? ' selected' : ''}>${strings.gender.male}</option>
                <option value="female"${gender === 'female' ? ' selected' : ''}>${strings.gender.female}</option>
                <option value="unknown"${gender === 'unknown' ? ' selected' : ''}>${strings.gender.unknown}</option>
            </select>
            <input class="wiz-birth" type="text" placeholder="${fw.year}" enterkeyhint="next">
            ${kind === 'partner' ? `<input class="wiz-wedding" type="text" placeholder="${fw.weddingYear}" enterkeyhint="next">` : ''}
            ${removable ? `<button class="wiz-remove" type="button" title="${fw.remove}" aria-label="${fw.remove}">×</button>` : '<span class="wiz-spacer"></span>'}
            <div class="wiz-hint"></div>
        </div>`;
    },

    /** Append another sibling/child row. */
    wizardAddRow(kind: 'sibling' | 'child'): void {
        const anchor = this.wizardAnchorId ? DataManager.getPerson(this.wizardAnchorId) : null;
        const surname = anchor?.lastName ?? '';
        const container = document.getElementById(kind === 'sibling' ? 'wiz-siblings' : 'wiz-children');
        container?.insertAdjacentHTML('beforeend', this.wizardRowHtml(kind, 'unknown', surname));
    },

    /** Read one row into a member (empty rows collapse to a blank member). */
    readWizardRow(row: HTMLElement): FamilyWizardMember & { weddingDate?: string } {
        const val = (sel: string) => (row.querySelector(sel) as HTMLInputElement | null)?.value.trim() ?? '';
        const existingId = row.dataset.existingId as PersonId | undefined;
        // Normalize flex dates the same way the person modal does — raw input
        // like "5.6.1980" must not land in the data unparsed.
        const birth = normalizeDateInput(val('.wiz-birth'));
        const wedding = normalizeDateInput(val('.wiz-wedding'));
        // The surname is prefilled for convenience; a row with nothing but
        // that default is an untouched row, not a surname-only person
        // (otherwise every blank parent/sibling/child row became a nameless
        // relative).
        if (!existingId && !val('.wiz-first') && !birth && !wedding
            && val('.wiz-last') === (row.dataset.defaultLast ?? '').trim()) {
            return { firstName: '', lastName: '', gender: 'unknown' };
        }
        return {
            ...(existingId ? { existingId } : {}),
            firstName: val('.wiz-first'),
            lastName: val('.wiz-last'),
            gender: isGender((row.querySelector('.wiz-gender') as HTMLSelectElement | null)?.value)
                ? (row.querySelector('.wiz-gender') as HTMLSelectElement).value as Gender : 'unknown',
            ...(birth ? { birthDate: birth } : {}),
            ...(wedding ? { weddingDate: wedding } : {}),
        };
    },

    /**
     * Mark every date field that does not parse; true when all are valid.
     * An unreadable date used to be dropped silently (review S5) — like the
     * person modal, the wizard now refuses to save it.
     */
    validateWizardDates(): boolean {
        let ok = true;
        document.querySelectorAll<HTMLInputElement>('#family-wizard-modal .wiz-birth, #family-wizard-modal .wiz-wedding')
            .forEach(input => {
                const invalid = !input.readOnly && normalizeDateInput(input.value) === null;
                input.classList.toggle('invalid', invalid);
                if (invalid) ok = false;
            });
        return ok;
    },

    saveFamilyWizard(): void {
        const anchorId = this.wizardAnchorId;
        if (!anchorId) return;
        if (!this.validateWizardDates()) {
            this.clearDialogStack();
            this.pushDialog('family-wizard-modal');
            this.showAlert(strings.personModal.invalidDate, 'warning');
            return;
        }
        const rows = (sel: string) => Array.from(document.querySelectorAll<HTMLElement>(sel));
        const one = (sel: string) => {
            const el = document.querySelector<HTMLElement>(sel);
            return el ? this.readWizardRow(el) : undefined;
        };

        const spec: FamilyWizardSpec = {
            anchorId,
            father: one('.wiz-row[data-kind="father"]'),
            mother: one('.wiz-row[data-kind="mother"]'),
            partner: one('.wiz-row[data-kind="partner"]'),
            siblings: rows('.wiz-row[data-kind="sibling"]').map(r => this.readWizardRow(r)),
            children: rows('.wiz-row[data-kind="child"]').map(r => this.readWizardRow(r)),
        };

        const created = DataManager.addFamily(spec);
        this.closeFamilyWizard();
        TreeRenderer.render();
        this.refreshSearch();
        this.showToast(strings.familyWizard.added(created));
    },

    /** Duplicate hint for a row: suggest linking to an existing similar person. */
    checkWizardDuplicate(row: HTMLElement): void {
        const hint = row.querySelector('.wiz-hint') as HTMLElement | null;
        if (!hint || row.dataset.existingId) return;
        const first = (row.querySelector('.wiz-first') as HTMLInputElement).value.trim();
        const last = (row.querySelector('.wiz-last') as HTMLInputElement).value.trim();
        const gender = (row.querySelector('.wiz-gender') as HTMLSelectElement).value as Gender;
        const birthDate = (row.querySelector('.wiz-birth') as HTMLInputElement).value.trim();
        if (!first && !last) { hint.innerHTML = ''; return; }

        const matches = findSimilarPersons(DataManager.getData(), { firstName: first, lastName: last, gender, birthDate });
        const top = matches.filter(m => m.person.id !== this.wizardAnchorId).slice(0, 1)[0];
        if (!top) { hint.innerHTML = ''; return; }
        const name = shownNameOrEmpty(top.person);
        hint.innerHTML = `<span class="wiz-hint-text">${strings.familyWizard.maybe(this.escapeHtml(name))}</span>`
            + `<button class="wiz-use" type="button" data-existing="${this.escapeHtml(top.person.id)}">${strings.familyWizard.useExisting}</button>`;
    },

    /** Link a row to an existing person instead of creating a new one. */
    useWizardExisting(row: HTMLElement, personId: PersonId): void {
        const p = DataManager.getPerson(personId);
        if (!p) return;
        row.dataset.existingId = personId;
        (row.querySelector('.wiz-first') as HTMLInputElement).value = p.firstName;
        (row.querySelector('.wiz-last') as HTMLInputElement).value = p.lastName;
        (row.querySelector('.wiz-gender') as HTMLSelectElement).value = p.gender;
        row.classList.add('wiz-linked');
        const hint = row.querySelector('.wiz-hint') as HTMLElement | null;
        if (hint) hint.innerHTML = `<span class="wiz-linked-label">${strings.familyWizard.linked}</span>`
            + `<button class="wiz-unlink" type="button" title="${strings.familyWizard.unlink}" aria-label="${strings.familyWizard.unlink}">×</button>`;
    },

    /** Attach the modal's delegated listeners exactly once. */
    wireFamilyWizardOnce(): void {
        const modal = document.getElementById('family-wizard-modal');
        if (!modal || modal.dataset.wired) return;
        modal.dataset.wired = '1';

        modal.addEventListener('click', (e) => {
            const t = e.target as HTMLElement;
            if (t.classList.contains('wiz-remove')) { t.closest('.wiz-row')?.remove(); return; }
            if (t.classList.contains('wiz-use')) {
                const row = t.closest('.wiz-row') as HTMLElement | null;
                const id = t.dataset.existing as PersonId | undefined;
                if (row && id) this.useWizardExisting(row, id);
                return;
            }
            if (t.classList.contains('wiz-unlink')) {
                const row = t.closest('.wiz-row') as HTMLElement | null;
                if (row) { delete row.dataset.existingId; row.classList.remove('wiz-linked'); this.checkWizardDuplicate(row); }
            }
        });
        modal.addEventListener('change', (e) => {
            const row = (e.target as HTMLElement).closest('.wiz-row') as HTMLElement | null;
            if (row && !row.dataset.existingId) this.checkWizardDuplicate(row);
        });
        // Enter moves to the next field of the rows, as in the other dialogs; the
        // last one says "done" on a phone's keyboard and Enter there only
        // closes the keyboard (Add family stays a button press).
        const editable = (): HTMLInputElement[] => [...modal.querySelectorAll<HTMLInputElement>('.wiz-row input')]
            .filter(i => !i.readOnly && !i.disabled && i.offsetParent !== null);
        modal.addEventListener('focusin', (e) => {
            const t = e.target;
            if (!(t instanceof HTMLInputElement) || !t.closest('.wiz-row')) return;
            const list = editable();
            t.setAttribute('enterkeyhint', list.indexOf(t) === list.length - 1 ? 'done' : 'next');
        });
        modal.addEventListener('keydown', (e) => {
            const t = e.target;
            if (e.key !== 'Enter' || e.isComposing || !(t instanceof HTMLInputElement) || !t.closest('.wiz-row')) return;
            e.preventDefault();
            const list = editable();
            const next = list[list.indexOf(t) + 1];
            if (next) next.focus();
            else t.blur();
        });
        // Live red border on an unreadable date, like the person modal.
        modal.addEventListener('input', (e) => {
            const t = e.target as HTMLInputElement;
            if (t.classList.contains('wiz-birth') || t.classList.contains('wiz-wedding')) {
                t.classList.toggle('invalid', normalizeDateInput(t.value) === null);
            }
        });
    },
});
