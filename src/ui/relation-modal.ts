/**
 * relation modal UI methods. Extracted from the original UIClass;
 * see src/ui/module.ts for the composition pattern.
 */

import { DataManager, auditPersonName } from '../data.js';
import { placeholderSiblings } from '../single-parent.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { TreePreview, TreeCompare } from '../tree-preview.js';
import {
    Person,
    PersonId,
    PartnershipId,
    PartnershipStatus,
    Gender, 
    RelationType,
    RelationContext,
    StromData,
    TreeId,
    LastFocusedMarker
} from '../types.js';
import { isGender, oppositeGender, LAST_FOCUSED } from '../model-values.js';
import { strings } from '../strings.js';
import { normalizeDateInput } from '../dates.js';
import { bindDeceasedAutoTick } from './deceased-autotick.js';
import { parseGedcom, convertToStrom, GedcomConversionResult } from '../ged-parser.js';
import {
    validateJsonImport,
    ValidationResult,
    MergerUI,
    getCurrentMergeInfo,
    listMergeSessionsInfo,
    deleteMergeSession,
    renameMergeSession
} from '../merge/index.js';
import { PersonPicker } from '../person-picker.js';
import { AppExporter } from '../export.js';
import { SettingsManager } from '../settings.js';
import { ThemeMode, LanguageSetting, AppMode, AuditLog } from '../types.js';
import { CryptoSession, isEncrypted, encrypt, decrypt, EncryptedData } from '../crypto.js';
import { validateTreeData, ValidationResult as TreeValidationResult, ValidationIssue } from '../validation.js';
import * as CrossTree from '../cross-tree.js';
import { AuditLogManager } from '../audit-log.js';
import { uiModule } from './module.js';

import { chainLinkSvg } from '../icons.js';
import { shownNameOrEmpty } from '../person-name.js';
import { viewLinkChildOf } from '../view-links.js';
import { dialogScopeSource } from './search-scope-ui.js';
import { guardEdit } from './browse-mode-ui.js';
import { armGenderGuess, flushGenderGuess, RELATION_GENDER_IDS } from './gender-guess.js';
import { prefillSurname, prefillBirthPlace, PrefillContext } from './relation-prefill.js';

/** The fields Add … fills in itself (spec 178 §1); each has its "from …" note `<id>-from` under it. */
const PREFILL_FIELDS = ['rel-lastname', 'rel-birthplace'] as const;
type PrefillField = typeof PREFILL_FIELDS[number];
const boundPrefill = new WeakSet<HTMLElement>();

/**
 * A field filled in by the dialog until the user touches it: typing in it,
 * or × beside its note (which empties it), makes it the user's own
 * (data-manual) — then it is never filled in again during this open.
 */
function bindPrefillField(id: PrefillField): void {
    const input = document.getElementById(id) as HTMLInputElement | null;
    const note = document.getElementById(`${id}-from`);
    if (!input || !note || boundPrefill.has(input)) return;
    boundPrefill.add(input);
    const own = (): void => {
        input.dataset.manual = '1';
        note.hidden = true;
    };
    input.addEventListener('input', own);
    note.querySelector('.rel-from-clear')?.addEventListener('click', () => {
        input.value = '';
        own();
        input.focus();
    });
}

/** Fill a field (unless it is the user's own): the value and the note where it came from, or empty. */
function showPrefill(id: PrefillField, prefill: { value: string; note: string } | null): void {
    const input = document.getElementById(id) as HTMLInputElement | null;
    const note = document.getElementById(`${id}-from`);
    if (!input || !note || input.dataset.manual === '1') return;
    // A field whose whole content is selected (Tab into it, or about to be typed over) keeps it
    // selected: what is typed next replaces the new value instead of joining it.
    const allSelected = input.selectionStart === 0 && input.selectionEnd === input.value.length;
    input.value = prefill?.value ?? '';
    if (allSelected) input.setSelectionRange(0, input.value.length);
    const text = note.querySelector('.rel-from-text');
    if (text) text.textContent = prefill?.note ?? '';
    note.title = prefill?.note ?? '';
    note.hidden = !prefill;
}
export const relationModalMethods = uiModule({
    // ---- RELATION MODAL ----
    addRelation(personId: PersonId, relationType: RelationType, gender?: Gender): void {
        // View mode (spec 153 §0): the tree does not change.
        if (!guardEdit('edit')) return;
        const person = DataManager.getPerson(personId);
        if (!person || DataManager.isReadOnly()) return;

        this.relationContext = { personId, relationType, ...(gender ? { gender } : {}) };

        // For child with single partner: pre-select (combo in modal allows changing)
        if (relationType === 'child') {
            const partners = DataManager.getPartners(personId);
            if (partners.length === 1) {
                (this.relationContext as RelationContext & { includePartner?: PersonId }).includePartner = partners[0].id;
            }
            // 0 or 2+ partners: combo in showRelationModal handles selection
        }

        this.showRelationModal();
    },

    /**
     * The sex a new relative starts with (U01): the slot's when the caller
     * names one (the fan's father / mother sector); a parent the opposite of
     * the other parent's (the father first when there is none); a partner the
     * opposite of a person of known sex; anyone else (a child, a sibling, the
     * partner of a person of unknown sex) unknown until it is set.
     */
    newRelativeGender(context: RelationContext): Gender {
        if (context.gender) return context.gender;
        const person = DataManager.getPerson(context.personId);
        if (context.relationType === 'partner') return oppositeGender(person?.gender);
        if (context.relationType === 'parent') {
            // The "?" stand-in of the missing parent is no parent to be opposite to.
            const parents = (person?.parentIds ?? []).map(pid => DataManager.getPerson(pid)).filter((p): p is Person => !!p && !p.isPlaceholder);
            if (parents.length === 0) return 'male';
            return parents.length === 1 ? oppositeGender(parents[0].gender) : 'unknown';
        }
        return 'unknown';
    },

    showRelationModal(): void {
        if (!this.relationContext) return;

        const modal = document.getElementById('relation-modal');
        const title = document.getElementById('relation-title');
        const newFields = document.getElementById('new-person-fields');
        const existingField = document.getElementById('existing-person-field');
        const genderSelect = document.getElementById('rel-gender') as HTMLSelectElement;
        const linkBtn = document.getElementById('toggle-link-mode');
        const submitBtn = document.getElementById('rel-submit-btn');

        if (!modal || !title || !newFields || !existingField || !genderSelect || !linkBtn || !submitBtn) return;

        const titles: Record<RelationType, string> = {
            parent: strings.relationModal.addParent,
            partner: strings.relationModal.addPartner,
            child: strings.relationModal.addChild,
            sibling: strings.relationModal.addSibling
        };

        title.textContent = titles[this.relationContext.relationType];
        this.renderRelationViewLinkNote();

        // Setup "other parent" combo for child relation type
        const otherParentGroup = document.getElementById('rel-other-parent');
        const otherParentLabel = document.getElementById('rel-other-parent-label');
        const otherParentSelect = document.getElementById('rel-other-parent-select') as HTMLSelectElement;
        if (otherParentGroup && otherParentLabel && otherParentSelect) {
            if (this.relationContext.relationType === 'child') {
                const { personId } = this.relationContext;
                const partners = DataManager.getPartners(personId);
                otherParentLabel.textContent = strings.addChild.selectParent;
                otherParentSelect.innerHTML = '';

                // Add partner options
                for (const partner of partners) {
                    const partnership = DataManager.getPartnerships(personId)
                        .find(p => p.person1Id === partner.id || p.person2Id === partner.id);
                    const statusText = partnership ? strings.partnershipStatus[partnership.status] : '';
                    const birthYear = partner.birthDate?.split('-')[0] || '';
                    let nameStr: string;
                    if (partner.isPlaceholder) {
                        nameStr = strings.addChild.unknownPerson + (statusText ? ` (${statusText})` : '');
                    } else {
                        nameStr = shownNameOrEmpty(partner);
                        const detail = [birthYear ? `*${birthYear}` : '', statusText].filter(Boolean).join(', ');
                        if (detail) nameStr += ` (${detail})`;
                    }
                    const opt = document.createElement('option');
                    opt.value = partner.id;
                    opt.textContent = nameStr;
                    otherParentSelect.appendChild(opt);
                }

                // Add "New person (unknown)" option
                const newOpt = document.createElement('option');
                newOpt.value = '__new_placeholder__';
                newOpt.textContent = strings.addChild.newPlaceholder;
                otherParentSelect.appendChild(newOpt);

                // Pre-select: if includePartner was set (1 partner), select it; otherwise select last partner
                const includePartner = (this.relationContext as RelationContext & { includePartner?: PersonId }).includePartner;
                if (includePartner) {
                    otherParentSelect.value = includePartner;
                } else if (partners.length > 0) {
                    otherParentSelect.value = partners[partners.length - 1].id;
                }

                otherParentGroup.style.display = '';
            } else {
                otherParentGroup.style.display = 'none';
            }
        }

        // Add parent to a child whose other parent is a "?": the siblings of that "?" family are listed —
        // the new parent is theirs too only where the user ticks it (they may have another father).
        const alsoGroup = document.getElementById('rel-also-children');
        const alsoList = document.getElementById('rel-also-children-list');
        const alsoLabel = document.getElementById('rel-also-children-label');
        if (alsoGroup && alsoList && alsoLabel) {
            const siblings = this.relationContext.relationType === 'parent'
                ? placeholderSiblings(DataManager.getData(), this.relationContext.personId) : [];
            alsoGroup.hidden = siblings.length === 0;
            alsoLabel.textContent = strings.relationModal.alsoParentOf;
            alsoList.innerHTML = '';
            for (const sid of siblings) {
                const sib = DataManager.getPerson(sid);
                if (!sib) continue;
                const label = document.createElement('label');
                label.className = 'rel-also-child';
                const box = document.createElement('input');
                box.type = 'checkbox';
                box.value = sid;
                label.append(box, document.createTextNode(shownNameOrEmpty(sib)));
                alsoList.appendChild(label);
            }
        }

        // Reset form and link mode
        this.linkMode = false;
        linkBtn.classList.remove('active');
        linkBtn.innerHTML = `${chainLinkSvg({ size: 13 })} ${strings.relationModal.linkExisting}`;
        linkBtn.title = strings.relationModal.linkExistingTitle;
        submitBtn.textContent = strings.buttons.add;
        (document.getElementById('rel-firstname') as HTMLInputElement).value = '';

        // The sex the relation gives (a parent or partner opposite the other) stays; else it is
        // guessed from the given name as it is typed (spec 178 §2).
        const presetGender = this.newRelativeGender(this.relationContext);
        genderSelect.value = presetGender;
        armGenderGuess(RELATION_GENDER_IDS, presetGender === 'unknown');
        // Another sex (chosen or guessed) gives the surname another form; another other parent another family.
        genderSelect.onchange = () => {
            this.syncRelGenderSegment();
            this.prefillRelation('surname');
        };
        this.syncRelGenderSegment();
        if (otherParentSelect && !boundPrefill.has(otherParentSelect)) {
            boundPrefill.add(otherParentSelect);
            otherParentSelect.addEventListener('change', () => this.prefillRelation('all'));
        }

        // Reset date and place fields; the surname and the birth place the family gives are filled in.
        (document.getElementById('rel-birthdate') as HTMLInputElement).value = '';
        for (const id of PREFILL_FIELDS) {
            bindPrefillField(id);
            const input = document.getElementById(id) as HTMLInputElement | null;
            if (input) delete input.dataset.manual;
        }
        this.prefillRelation('all');
        (document.getElementById('rel-deathdate') as HTMLInputElement).value = '';
        (document.getElementById('rel-deathplace') as HTMLInputElement).value = '';
        const relDeceased = document.getElementById('rel-is-deceased') as HTMLInputElement | null;
        if (relDeceased) relDeceased.checked = false;
        bindDeceasedAutoTick('rel-is-deceased', ['rel-deathdate', 'rel-deathplace']);
        // Refresh flex-date styling (clear any stale .invalid/.has-value from a
        // previous open) now that the values were reset programmatically.
        this.setupDateInputs();

        // Reset extended fields - collapse by default
        const expandBtn = document.getElementById('rel-expand-btn');
        const extendedFields = document.getElementById('rel-extended-fields');
        if (expandBtn && extendedFields) {
            expandBtn.classList.remove('expanded');
            extendedFields.classList.remove('visible');
            expandBtn.onclick = () => {
                const isExpanded = expandBtn.classList.toggle('expanded');
                extendedFields.classList.toggle('visible', isExpanded);
            };
        }

        // Initialize PersonPicker for existing persons
        this.initRelationPicker();

        // Show new person fields by default
        newFields.style.display = 'block';
        existingField.style.display = 'none';

        // Setup link button toggle
        const previewBtn = document.getElementById('rel-preview-btn');
        linkBtn.onclick = () => {
            this.linkMode = !this.linkMode;
            if (this.linkMode) {
                linkBtn.classList.add('active');
                linkBtn.innerHTML = `+ ${strings.relationModal.createNewTitle}`;
                linkBtn.title = strings.relationModal.createNewTitle;
                // Show link title with relationship type
                const linkTitles: Record<RelationType, string> = {
                    parent: strings.relationModal.linkAsParent,
                    partner: strings.relationModal.linkAsPartner,
                    child: strings.relationModal.linkAsChild,
                    sibling: strings.relationModal.linkAsSibling
                };
                title.textContent = linkTitles[this.relationContext!.relationType];
                submitBtn.textContent = strings.relationModal.linkButton;
                newFields.style.display = 'none';
                existingField.style.display = 'block';
                // The name typed for a new person is searched for (review S2 13).
                // A surname the dialog filled in joins only a name typed (alone it would narrow the list unasked).
                const first = (document.getElementById('rel-firstname') as HTMLInputElement | null)?.value.trim() ?? '';
                const lastEl = document.getElementById('rel-lastname') as HTMLInputElement | null;
                const last = first || lastEl?.dataset.manual === '1' ? lastEl?.value.trim() ?? '' : '';
                const typed = [first, last].filter(Boolean).join(' ');
                this.relationPicker?.search(typed);
                // Hide preview button until selection
                if (previewBtn) previewBtn.style.display = 'none';
            } else {
                linkBtn.classList.remove('active');
                linkBtn.innerHTML = `${chainLinkSvg({ size: 13 })} ${strings.relationModal.linkExisting}`;
                linkBtn.title = strings.relationModal.linkExistingTitle;
                title.textContent = titles[this.relationContext!.relationType];
                submitBtn.textContent = strings.buttons.add;
                newFields.style.display = 'block';
                existingField.style.display = 'none';
                // Hide preview button in create mode
                if (previewBtn) previewBtn.style.display = 'none';
            }
        };

        modal.classList.add('active');

        // Duplicate suggestions while typing a new related person.
        this.initDuplicateSuggest('relation');

        // Enter as Tab through the form, as in the person dialog: the last visible field adds.
        this.setupEnterAsTab('relation-modal', ['rel-firstname', 'rel-lastname', 'rel-gender', 'rel-birthdate', 'rel-birthplace',
            'rel-deathdate', 'rel-deathplace'], () => this.saveRelation());
    },

    /**
     * Fill in what the family gives (spec 178 §1): the surname ('surname':
     * after the sex changed) or also the birth place ('all': at the open,
     * after another other parent). A field the user touched stays as it is.
     */
    prefillRelation(which: 'surname' | 'all'): void {
        if (!this.relationContext) return;
        const { personId, relationType } = this.relationContext;
        const data = DataManager.getData();
        const genderValue = (document.getElementById('rel-gender') as HTMLSelectElement | null)?.value;
        const gender: Gender = isGender(genderValue) ? genderValue : 'unknown';
        const ctx: PrefillContext = { personId, relationType, otherParentId: this.selectedOtherParent() };
        const rm = strings.relationModal;

        const surname = prefillSurname(data, ctx, gender);
        const surnameFrom = surname
            ? ({ father: rm.fromFather, mother: rm.fromMother, child: rm.fromChild, sibling: rm.fromSibling })[surname.from]
                + (surname.feminine ? rm.femForm : '')
            : '';
        showPrefill('rel-lastname', surname ? { value: surname.value, note: surnameFrom } : null);
        // A woman's surname at birth is another family's: a mother and a female partner are asked for it.
        const lastInput = document.getElementById('rel-lastname') as HTMLInputElement | null;
        if (lastInput) {
            const atBirth = gender === 'female' && (relationType === 'parent' || relationType === 'partner');
            lastInput.placeholder = atBirth ? strings.familyWizard.birthSurname : strings.placeholders.lastName;
        }
        if (which === 'surname') return;

        const place = prefillBirthPlace(data, ctx);
        const placeFrom = !place ? ''
            : place.from === 'parentsMarriage' ? rm.fromParentsMarriage
            : place.siblingName ? rm.fromSiblingNamed(place.siblingName) : rm.fromSibling;
        showPrefill('rel-birthplace', place ? { value: place.value, note: placeFrom } : null);
    },

    /** A click on the Male / Female / Unknown segment of Add …: the user's own choice (no more guessing). */
    setRelGenderFromSegment(gender: Gender): void {
        const sel = document.getElementById('rel-gender') as HTMLSelectElement | null;
        if (!sel) return;
        sel.value = gender;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
    },

    /** The segment of Add … shows the hidden select's value. */
    syncRelGenderSegment(): void {
        const sel = document.getElementById('rel-gender') as HTMLSelectElement | null;
        document.querySelectorAll<HTMLButtonElement>('#rel-gender-segment .segment-btn').forEach(btn => {
            const on = btn.dataset.gender === sel?.value;
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-pressed', String(on));
        });
    },

    /**
     * Linked in the view only, at the top of the dialog: adding a parent to a
     * person whose parents the view shows ("The shown parents are in the
     * view only." and "Link the shown: Jakub Horák and Marie Pokorná" — the
     * link made for real, by hand), adding a sibling ("The sibling is not
     * attached to the shown parents."; it joins the real parents only).
     */
    renderRelationViewLinkNote(): void {
        const note = document.getElementById('rel-view-link-note');
        if (!note || !this.relationContext) return;
        const { personId, relationType } = this.relationContext;
        const shown = relationType === 'parent' || relationType === 'sibling' ? this.viewLinkShownParents(personId) : null;
        note.replaceChildren();
        note.hidden = !shown;
        if (!shown) return;
        const v = strings.viewLinks;
        const text = document.createElement('p');
        text.className = 'rel-view-link-note__text';
        const icon = document.createElement('span');
        icon.className = 'view-link-icon';
        icon.setAttribute('aria-hidden', 'true');
        text.append(icon, document.createTextNode(relationType === 'parent' ? v.viewParentsNote : v.siblingNote));
        note.appendChild(text);
        if (relationType !== 'parent') return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'secondary rel-view-link-note__link';
        btn.innerHTML = chainLinkSvg({ size: 13 });
        btn.append(` ${v.linkShown(v.names(viewLinkChildOf(shown)!.parents.map(id => shownNameOrEmpty(DataManager.getPerson(id)!))))}`);
        btn.onclick = () => {
            if (!this.linkShownParents(personId)) return;
            this.closeRelationModal();
            TreeRenderer.render();
            this.refreshSearch();
            if (this.relationshipsPanelPersonId) this.refreshRelationshipsPanel();
        };
        note.appendChild(btn);
    },

    /**
     * Initialize PersonPicker for relation modal
     */
    initRelationPicker(): void {
        if (!this.relationContext) return;

        const { personId, relationType } = this.relationContext;
        const person = DataManager.getPerson(personId);
        if (!person) return;

        // Destroy existing picker
        if (this.relationPicker) {
            this.relationPicker.destroy();
            this.relationPicker = null;
        }

        const allPersons = DataManager.getAllPersons();
        const currentPartnerIds = DataManager.getPartners(personId).map(p => p.id);

        // Filter based on relation type
        const filteredPersons = allPersons.filter(p => {
            if (p.id === personId) return false; // Exclude self
            if (p.isPlaceholder) return false; // Exclude placeholders

            if (relationType === 'partner') return !currentPartnerIds.includes(p.id);
            // Only people the link would accept: no third parent, no cycle.
            return this.canLinkRelation(personId, p.id, relationType);
        });

        this.relationPicker = new PersonPicker({
            containerId: 'existing-person-picker',
            onSelect: () => {
                // Show/hide preview button based on selection
                const previewBtn = document.getElementById('rel-preview-btn');
                if (previewBtn) {
                    previewBtn.style.display = this.relationPicker?.getValue() ? '' : 'none';
                }
            },
            placeholder: strings.relationModal.selectPerson,
            persons: filteredPersons,
            // Whole tree / Direct line of the dialog's person / In view (spec 137 §1.5).
            scope: dialogScopeSource(() => personId),
        });
    },

    /**
     * Preview person selected in relation modal
     */
    previewRelationPerson(): void {
        const selectedId = this.relationPicker?.getValue();
        if (!selectedId) return;

        const person = DataManager.getPerson(selectedId);
        if (!person) return;

        const data = DataManager.getData();
        const name = shownNameOrEmpty(person);
        const year = person.birthDate?.split('-')[0];
        const subtitle = year ? `${name} (*${year})` : name;

        TreePreview.show({
            data,
            focusPersonId: selectedId,
            depthUp: 2,
            depthDown: 2,
            title: strings.treePreview.preview,
            subtitle
        });
    },


    /**
     * The "other parent" chosen in the combo when adding a child; undefined
     * for "new unknown person" (createRelationship then makes a placeholder).
     */
    selectedOtherParent(): PersonId | undefined {
        if (this.relationContext?.relationType !== 'child') return undefined;
        const val = (document.getElementById('rel-other-parent-select') as HTMLSelectElement | null)?.value;
        return val && val !== '__new_placeholder__' ? val as PersonId : undefined;
    },

    saveRelation(): void {
        if (!this.relationContext) return;

        const { personId, relationType } = this.relationContext;
        const person = DataManager.getPerson(personId);
        if (!person) return;

        // Read other parent from combo (for child relation type)
        const includePartner = this.selectedOtherParent();

        let newPersonId: PersonId;
        // Creating the new person and linking it is ONE undo step (review V12).
        let batchOpen = false;

        if (this.linkMode) {
            // Link to existing person via PersonPicker
            const selectedId = this.relationPicker?.getValue();
            if (!selectedId) {
                this.clearDialogStack();
                this.pushDialog('relation-modal');
                this.showAlert(strings.relationModal.selectPersonError, 'warning');
                return;
            }
            if (!this.canLinkRelation(personId, selectedId, relationType)) {
                this.showLinkRefused();
                return;
            }
            newPersonId = selectedId;
        } else {
            // A third parent is refused — before the new person exists.
            if (relationType === 'parent' && !DataManager.parentSlotFree(personId)) {
                this.showLinkRefused();
                return;
            }
            // Create new person (a sex still to be guessed from the name typed just now is guessed first)
            flushGenderGuess(RELATION_GENDER_IDS);
            const firstName = (document.getElementById('rel-firstname') as HTMLInputElement)?.value.trim() || '';
            const lastName = (document.getElementById('rel-lastname') as HTMLInputElement)?.value.trim() || '';
            const genderValue = (document.getElementById('rel-gender') as HTMLSelectElement)?.value;
            const gender: Gender = isGender(genderValue) ? genderValue : 'unknown';
            // Flex-date normalization mirrors the person modal: null means the
            // text did not parse — block the save and point the user back.
            const birthDateRaw = normalizeDateInput((document.getElementById('rel-birthdate') as HTMLInputElement)?.value || '');
            const deathDateRaw = normalizeDateInput((document.getElementById('rel-deathdate') as HTMLInputElement)?.value || '');
            if (birthDateRaw === null || deathDateRaw === null) {
                this.clearDialogStack();
                this.pushDialog('relation-modal');
                this.showAlert(strings.personModal.invalidDate, 'warning');
                return;
            }
            const birthDate = birthDateRaw || undefined;
            const birthPlace = (document.getElementById('rel-birthplace') as HTMLInputElement)?.value.trim() || undefined;
            const deathDate = deathDateRaw || undefined;
            const deathPlace = (document.getElementById('rel-deathplace') as HTMLInputElement)?.value.trim() || undefined;
            // Ticked = known to have died (a death date says so by itself).
            const isDeceased = (document.getElementById('rel-is-deceased') as HTMLInputElement | null)?.checked && !deathDate;

            // Begin batch before person creation to suppress individual audit logs
            AuditLogManager.beginBatch();
            DataManager.beginBatch();
            batchOpen = true;

            const isPlaceholder = !firstName && !lastName;
            const newPerson = DataManager.createPerson(
                { firstName: isPlaceholder ? '?' : firstName, lastName, gender, birthDate, birthPlace, deathDate, deathPlace,
                    ...(isDeceased ? { isDeceased: true } : {}) },
                isPlaceholder
            );
            newPersonId = newPerson.id;
        }

        // Create the relationship (endBatch is called inside)
        try {
            this.createRelationship(personId, newPersonId, relationType, includePartner);
        } finally {
            if (batchOpen) DataManager.commitBatch(null, false);
        }

        this.closeRelationModal();
        TreeRenderer.render();
        this.refreshSearch();

        // If relationships panel was open, refresh it (closeRelationModal already handled stack)
        if (this.relationshipsPanelPersonId) {
            this.refreshRelationshipsPanel();
        }
    },

    /**
     * Whether an EXISTING person `otherId` can be linked to `personId` as the
     * given relation without a third parent or a cycle in the ancestry
     * (review V10). The pickers offer only people this accepts, and the save
     * paths refuse the rest with a toast instead of half-linking them.
     */
    canLinkRelation(personId: PersonId, otherId: PersonId, relationType: RelationType): boolean {
        const person = DataManager.getPerson(personId);
        const other = DataManager.getPerson(otherId);
        if (!person || !other || personId === otherId) return false;
        switch (relationType) {
            case 'partner':
                return true;
            case 'parent':
                return !person.parentIds.includes(otherId) && DataManager.canAddParentChild(otherId, personId);
            case 'child':
                return !person.childIds.includes(otherId) && DataManager.canAddParentChild(personId, otherId);
            case 'sibling': {
                if (person.parentIds.length === 0) {
                    // The person joins the sibling's parents (placeholders
                    // are created for both only when neither has any).
                    return other.parentIds.every(par => DataManager.canAddParentChild(par, personId));
                }
                const missing = person.parentIds.filter(par => !other.parentIds.includes(par));
                if (other.parentIds.length + missing.length > 2) return false;
                return missing.every(par => DataManager.canAddParentChild(par, otherId));
            }
        }
        return false;
    },

    /** Toast for a relation link the data model refuses (third parent / cycle). */
    showLinkRefused(): void {
        this.showToast(strings.relationModal.linkRefused);
    },

    /**
     * Link `newPersonId` to `personId` as `relationType`. One user action, so
     * one undo step (review V12) — also when the caller already opened a
     * batch (a new person created just before joins the same step). Returns
     * false when the link was refused (nothing is changed then).
     */
    createRelationship(personId: PersonId, newPersonId: PersonId, relationType: RelationType, includePartner?: PersonId): boolean {
        const person = DataManager.getPerson(personId);
        if (!person) return false;
        if (!this.canLinkRelation(personId, newPersonId, relationType)) {
            if (AuditLogManager.isBatching()) AuditLogManager.cancelBatch();
            this.showLinkRefused();
            return false;
        }
        DataManager.runBatch(null, () => this.createRelationshipInner(person, personId, newPersonId, relationType, includePartner));
        return true;
    },

    createRelationshipInner(person: Person, personId: PersonId, newPersonId: PersonId, relationType: RelationType, includePartner?: PersonId): void {
        const treeId = DataManager.getCurrentTreeId();
        // Begin batch if not already started (new person path starts it earlier)
        if (!AuditLogManager.isBatching()) {
            AuditLogManager.beginBatch();
        }

        switch (relationType) {
            case 'partner': {
                DataManager.createPartnership(personId, newPersonId);
                AuditLogManager.endBatch(treeId, 'partnership.create',
                    strings.auditLog.addedPartner(auditPersonName(person), auditPersonName(DataManager.getPerson(newPersonId))));
                return;
            }

            case 'child': {
                const newChild = DataManager.getPerson(newPersonId);
                DataManager.addParentChild(personId, newPersonId);
                // The second parent only into a FREE slot: a linked child may
                // already have its other parent (never make a third one).
                const freeSlot = (newChild?.parentIds.length ?? 0) < 2;
                if (includePartner) {
                    if (DataManager.canAddParentChild(includePartner, newPersonId)
                        && DataManager.addParentChild(includePartner, newPersonId)) {
                        const partnership = DataManager.getPartnerships(personId)
                            .find(p => p.person1Id === includePartner || p.person2Id === includePartner);
                        if (partnership) {
                            DataManager.addParentChild(personId, newPersonId, partnership.id);
                        }
                    }
                } else if (freeSlot) {
                    const placeholderGender: Gender = oppositeGender(person.gender);
                    const placeholder = DataManager.createPerson({
                        firstName: '?',
                        lastName: '',
                        gender: placeholderGender
                    }, true);
                    const partnership = DataManager.createPartnership(personId, placeholder.id);
                    DataManager.addParentChild(placeholder.id, newPersonId);
                    if (partnership) {
                        DataManager.addParentChild(personId, newPersonId, partnership.id);
                    }
                }
                AuditLogManager.endBatch(treeId, 'person.create',
                    strings.auditLog.addedChild(auditPersonName(person), auditPersonName(newChild)));
                return;
            }

            case 'parent': {
                const also = [...document.querySelectorAll<HTMLInputElement>('#rel-also-children-list input:checked')].map(b => b.value as PersonId);
                DataManager.addParentChild(newPersonId, personId, undefined, also);
                const child = DataManager.getPerson(personId);
                if (child && child.parentIds.length === 2) {
                    const otherParentId = child.parentIds.find(pid => pid !== newPersonId);
                    if (otherParentId) {
                        const existingPartnership = DataManager.getPartnerships(newPersonId)
                            .find(p => p.person1Id === otherParentId || p.person2Id === otherParentId);
                        const partnership = existingPartnership || DataManager.createPartnership(newPersonId, otherParentId);
                        if (partnership) {
                            DataManager.addParentChild(newPersonId, personId, partnership.id);
                        }
                    }
                }
                // One parent known: a family with a "?" for the other (drawn and kept as any family).
                DataManager.ensureSingleParentFamilies();
                AuditLogManager.endBatch(treeId, 'person.create',
                    strings.auditLog.addedParent(auditPersonName(DataManager.getPerson(newPersonId)), auditPersonName(person)));
                return;
            }

            case 'sibling': {
                const sibling = DataManager.getPerson(newPersonId);
                // Share the parents of whichever side has them.
                const [withParents, joining] = person.parentIds.length > 0 || !sibling?.parentIds.length
                    ? [person, newPersonId]
                    : [sibling, personId];
                if (withParents.parentIds.length > 0) {
                    const parents = [...withParents.parentIds];
                    for (const parentId of parents) {
                        DataManager.addParentChild(parentId, joining);
                    }
                    if (parents.length === 2) {
                        const partnership = DataManager.getPartnerships(parents[0])
                            .find(p => p.person1Id === parents[1] || p.person2Id === parents[1]);
                        if (partnership) {
                            DataManager.addParentChild(parents[0], joining, partnership.id);
                        }
                    }
                } else {
                    const father = DataManager.createPerson({
                        firstName: '?',
                        lastName: person.lastName,
                        gender: 'male'
                    }, true);

                    const mother = DataManager.createPerson({
                        firstName: '?',
                        lastName: '',
                        gender: 'female'
                    }, true);

                    const partnership = DataManager.createPartnership(father.id, mother.id);

                    DataManager.addParentChild(father.id, personId, partnership?.id);
                    DataManager.addParentChild(mother.id, personId);
                    DataManager.addParentChild(father.id, newPersonId, partnership?.id);
                    DataManager.addParentChild(mother.id, newPersonId);
                }
                AuditLogManager.endBatch(treeId, 'person.create',
                    strings.auditLog.addedSibling(auditPersonName(person), auditPersonName(DataManager.getPerson(newPersonId))));
                return;
            }
        }

        AuditLogManager.cancelBatch();
    },

    /**
     * Something typed in the dialog would be lost by closing it: a name, a
     * date, a place or the "deceased" tick of the new person, or in link mode
     * a person chosen in the picker. The preset sex and other parent, and the
     * surname and birth place the dialog filled in, are no input of the user's own.
     */
    hasRelationModalChanges(): boolean {
        if (!document.getElementById('relation-modal')?.classList.contains('active') || !this.relationContext) return false;
        if (this.linkMode) return !!this.relationPicker?.getValue();
        // A surname or birth place the dialog filled in itself is nothing the user typed (spec 178 §1).
        const typed = ['rel-firstname', 'rel-lastname', 'rel-birthdate', 'rel-birthplace', 'rel-deathdate', 'rel-deathplace']
            .some(id => {
                const el = document.getElementById(id) as HTMLInputElement | null;
                if (!el?.value.trim()) return false;
                return !(PREFILL_FIELDS as readonly string[]).includes(id) || el.dataset.manual === '1';
            });
        return typed || !!(document.getElementById('rel-is-deceased') as HTMLInputElement | null)?.checked;
    },

    /**
     * ×, Cancel and Escape: with something typed, the same Unsaved changes
     * question as the person dialog (Stay / Discard changes / Add); else the
     * dialog just closes.
     */
    requestCloseRelationModal(): void {
        if (!this.hasRelationModalChanges()) {
            this.closeRelationModal();
            return;
        }
        const saveLabel = this.linkMode ? strings.relationModal.linkButton : strings.buttons.add;
        this.showUnsavedEditorDialog(strings.personModal.unsavedMessage,
            () => this.saveRelation(), () => this.closeRelationModal(), saveLabel);
    },

    closeRelationModal(): void {
        document.getElementById('relation-modal')?.classList.remove('active');
        this.linkMode = false;  // Reset link mode when closing
        this.relationContext = null;
        // Clean up picker
        if (this.relationPicker) {
            this.relationPicker.destroy();
            this.relationPicker = null;
        }
        // Return to parent dialog (e.g. relationships-modal)
        // Remove relation-modal from stack first
        const relIdx = this.dialogStack.indexOf('relation-modal');
        if (relIdx !== -1) {
            this.dialogStack.splice(relIdx, 1);
            // Reopen parent if exists (only if we found relation-modal in stack)
            if (this.dialogStack.length > 0) {
                const parentDialog = this.dialogStack[this.dialogStack.length - 1];
                // Ensure parent modal element exists and add active class
                const parentEl = document.getElementById(parentDialog);
                if (parentEl) {
                    parentEl.classList.add('active');
                }
            }
        }
    },

    /**
     * Toggle between link existing person and create new person modes
     */
    toggleLinkMode(): void {
        const linkBtn = document.getElementById('toggle-link-mode');
        if (linkBtn) {
            linkBtn.click();
        }
    },

    closeConfirmModal(): void {
        document.getElementById('confirmation-modal')?.classList.remove('active');
        this.relationContext = null;
    },
});
