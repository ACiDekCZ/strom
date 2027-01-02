/**
 * person modal UI methods. Extracted from the original UIClass;
 * see src/ui/module.ts for the composition pattern.
 */

import { namedLineagesOf, personHeaderHeld, readPersonHeader, readTimeline, timelineHeld, treeAddresses, treeBirthBounds } from '../tree-held.js';
import { remoteThumbAddr } from '../image-ref.js';
import { imgSrcAttr } from '../image-src.js';
import { DataManager, auditPersonName } from '../data.js';
import { emailsFromInput } from '../person-contact.js';
import { shownEvents } from './person-events.js';
import { readFormFields, writeFormFields, type PersonDraft } from '../windows/window-drafts.js';
import { placeKey } from '../places.js';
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
    
    LifeEvent,
    Story,
    RelationType,
    RelationContext,
    StromData,
    TreeId,
    LastFocusedMarker,
    PortraitCrop,
    PortraitSource
} from '../types.js';
import { GENDERS, isGender, LAST_FOCUSED } from '../model-values.js';
import { coupleEventLabel, eventValueOffer, newestLifeEvent, sortLifeEvents } from '../events.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { armGenderGuess, flushGenderGuess, PERSON_GENDER_IDS } from './gender-guess.js';
import { storyFactText } from '../story-sources.js';
import { isLivingPerson } from '../privacy.js';
import { dataUrlByteSize } from '../photo.js';
import { openPortraitEditor, type PortraitOtherFrame } from './portrait-editor.js';
import { PendingPortrait, PortraitFileLink, PortraitOrigin, portraitCropOf, portraitOriginOf, portraitOriginImage, canEditPortrait, linkPortraitFile, portraitLinkImage } from './portrait-actions-ui.js';
import { personInitials } from '../initials.js';
import { shownName, shownNameOrEmpty, nameHtml, showsBothSurnames } from '../person-name.js';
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
import { lifelineChips, setLifelineChip, newLifelineCard } from '../lifeline-view.js';
import { ThemeMode, LanguageSetting, AppMode, AuditLog, MediaOriginal } from '../types.js';
import { personSourceIds, isPrimaryName } from '../model-values.js';
import type { PrimaryName } from '../types.js';
import { CryptoSession, isEncrypted, encrypt, decrypt, EncryptedData } from '../crypto.js';
import { validateTreeData, ValidationResult as TreeValidationResult, ValidationIssue } from '../validation.js';
import * as CrossTree from '../cross-tree.js';
import { AuditLogManager } from '../audit-log.js';
import { uiModule } from './module.js';
import { isMobile, isPhoneBar, MQ_MOBILE } from '../breakpoints.js';
import { iconSvg } from '../icons.js';
import { suggestMarriedSurname, MarriedSurnameSuggestion } from '../married-suggestion.js';
import { normalizeDateInput, formatDateForInput, yearOf } from '../dates.js';
import { focusFirstInvalidDate, refreshDateChecks } from './date-field-check.js';
import { autoGrowAll } from './autogrow.js';
import { computePersonLifeline, LifelinePoint } from '../timeline.js';
import { kinPointHtml, kinCoupleEventHtml, twinNames, type KinRowCtx } from '../chronology-kin.js';
import { lifelineGlyph } from '../lifeline-glyphs.js';
import { RodId } from '../lineage.js';
import { familyFirstNames, familyHasWindowPage } from '../family-pages.js';
import { partnershipsInOrder } from '../story-text.js';
import { personRodRowValue } from '../lineage-row.js';
import { lastPersonHouse, personHouses, type PersonHouse } from '../person-houses.js';
import { houseLabel } from '../houses.js';
import { clearRodSelection, getSelectedRod, setRodSelection } from './rod-view.js';
import { interleaveHistory } from '../history.js';
import { storyWithDraft } from './story-compare-ui.js';
import { offeredDetails, refreshDetailGroup, resetDetailGroup, renderAgeCheck, ageBirthDate, eventDetailLineHtml } from './event-details-ui.js';
import { bindDeceasedAutoTick } from './deceased-autotick.js';
import { TreeEditLock } from './tree-edit-lock.js';
import { IMAGES_ARRIVED_EVENT, IMAGES_STATE_EVENT, imageLoads, type ImagesArrivedDetail } from '../image-loads.js';
import { setImgState, type ImgState } from './image-slot.js';
import { busySpinHtml } from './busy.js';
import {
    openPhotoModel, setModelPhoto, photoStored, photoModelState, photoArrived, photoFollowsData, photoSaveFields, photoSaved,
    photoChanged, canRecropPhoto, personPhotoKey,
} from './person-photo-model.js';
import { guardEdit } from './browse-mode-ui.js';
import { NameFormsUI } from './name-forms-ui.js';
import { setNameForms } from '../name-forms.js';
import { selectionPersonIds } from '../view-selection.js';
import { selectionIndex } from './view-selection-ui.js';
import { noAutofillIn } from './no-autofill.js';
import { focusAfterAlert } from './dialog-focus.js';

/** The event types the person form edits by a field of its own (occupation, residence, denomination). */
type QuickEventType = 'occupation' | 'residence' | 'religion';

/**
 * Delete person sits in the footer, except on a phone (T24): there the footer
 * keeps only Merge and Save, and the delete link goes to the end of the
 * content (#pm-delete-slot). Called on every open and on crossing the phone
 * breakpoint.
 */
let deleteLinkWatch = false;
/** The open "Family line" menu's outside-click listener (null: the menu is closed). */
let rodMenuAway: ((ev: Event) => void) | null = null;
function placePersonDeleteLink(): void {
    const btn = document.getElementById('btn-delete');
    const slot = document.getElementById('pm-delete-slot');
    const footer = document.querySelector('#person-modal .pm-footer');
    if (!btn || !slot || !footer) return;
    if (isMobile()) {
        if (btn.parentElement !== slot) slot.appendChild(btn);
    } else if (btn.parentElement !== footer) {
        footer.prepend(btn);
    }
    if (!deleteLinkWatch && typeof window.matchMedia === 'function') {
        deleteLinkWatch = true;
        window.matchMedia(MQ_MOBILE).addEventListener?.('change', placePersonDeleteLink);
    }
}

/** The nearest ancestor that scrolls its content (the dialog's body), or null. */
function scrollParentOf(el: HTMLElement): HTMLElement | null {
    for (let node = el.parentElement; node; node = node.parentElement) {
        const overflow = getComputedStyle(node).overflowY;
        if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight) return node;
    }
    return null;
}

/** The person dialog's detail inputs and the Person fields they edit. */
export const PERSON_DETAIL_FIELDS = [
    ['input-married-surname', 'marriedSurname'],
    ['input-title-before', 'titleBefore'],
    ['input-title-after', 'titleAfter'],
    ['input-birth-address', 'birthAddress'],
    ['input-death-cause', 'deathCause'],
    ['input-death-age', 'deathAge'],
    ['input-death-address', 'deathAddress'],
] as const;

/** The camera badge of the phone's "Add a photo" circle (spec 178 §14). */
export const CAMERA_BADGE = (): string => `<span class="pm-avatar-camera" aria-hidden="true">${iconSvg('camera', { size: 14, strokeWidth: 1.8 })}</span>`;

export const personModalMethods = uiModule({
    showAddPersonModal(): void {
        // View mode (spec 153 §0): the tree does not change.
        if (!guardEdit('edit')) return;
        // Block adding persons when the tree is locked or read-only
        if (DataManager.isTreeLocked() || DataManager.isReadOnly()) return;

        this.currentId = null;
        this.dropContinued();
        newLifelineCard();
        const modal = document.getElementById('person-modal');
        const title = document.getElementById('modal-title');
        const deleteBtn = document.getElementById('btn-delete');
        const firstNameInput = document.getElementById('input-firstname') as HTMLInputElement;
        const lastNameInput = document.getElementById('input-lastname') as HTMLInputElement;
        const genderSelect = document.getElementById('input-gender') as HTMLSelectElement;
        const birthDateInput = document.getElementById('input-birthdate') as HTMLInputElement;
        const birthPlaceInput = document.getElementById('input-birthplace') as HTMLInputElement;
        const deathDateInput = document.getElementById('input-deathdate') as HTMLInputElement;
        const deathPlaceInput = document.getElementById('input-deathplace') as HTMLInputElement;
        const notesInput = document.getElementById('input-notes') as HTMLTextAreaElement;

        const mergeBtn = document.getElementById('btn-merge');
        const saveBtn = document.getElementById('btn-save');

        if (!modal || !title || !deleteBtn || !firstNameInput || !lastNameInput || !genderSelect) return;

        // Reset readonly states (may have been set by edit modal for locked person)
        this.setPersonFormReadOnly(false);
        if (saveBtn) saveBtn.style.display = '';
        this.setPersonModalDismiss(false);
        this.showSaveContinue(true);

        deleteBtn.style.display = 'none';
        if (mergeBtn) mergeBtn.style.display = 'none';
        // Relationships need a saved person; hide the whole section while adding.
        const relSectionAdd = document.getElementById('pm-relations-section');
        if (relSectionAdd) relSectionAdd.style.display = 'none';
        const viewLinksAdd = document.getElementById('pm-view-links');
        if (viewLinksAdd) viewLinksAdd.hidden = true;
        // Life timeline is built from a saved person's data — nothing to show yet.
        const lifelineAdd = document.getElementById('pm-lifeline-section');
        if (lifelineAdd) lifelineAdd.style.display = 'none';
        firstNameInput.value = '';
        lastNameInput.value = '';
        // A new person on their own (the first one, Add person): the sex is not known until it is set.
        genderSelect.value = 'unknown';
        if (birthDateInput) birthDateInput.value = '';
        if (birthPlaceInput) birthPlaceInput.value = '';
        if (deathDateInput) deathDateInput.value = '';
        if (deathPlaceInput) deathPlaceInput.value = '';
        if (notesInput) notesInput.value = '';
        this.fillPersonDetails(null);
        NameFormsUI.setup();
        NameFormsUI.fill(null);
        const refnClear = document.getElementById('input-refn') as HTMLInputElement | null;
        if (refnClear) refnClear.value = '';
        const questionClear = document.getElementById('input-question') as HTMLInputElement | null;
        if (questionClear) questionClear.value = '';
        const emailsClear = document.getElementById('input-emails') as HTMLInputElement | null;
        if (emailsClear) emailsClear.value = '';
        const addDeceased = document.getElementById('input-is-deceased') as HTMLInputElement;
        if (addDeceased) addDeceased.checked = false;
        bindDeceasedAutoTick('input-is-deceased', ['input-deathdate', 'input-deathplace']);
        const occupationClear = document.getElementById('input-occupation') as HTMLInputElement | null;
        if (occupationClear) { occupationClear.value = ''; occupationClear.readOnly = false; }
        const residenceClear = document.getElementById('input-residence') as HTMLInputElement | null;
        if (residenceClear) { residenceClear.value = ''; residenceClear.readOnly = false; }
        this.fillReligionField(null);
        // Not saved yet: no event to open.
        const residenceMoreNew = document.getElementById('residence-more');
        if (residenceMoreNew) residenceMoreNew.hidden = true;
        this.fillStoryFields(null);
        this.pendingPortrait = null;
        this.portraitSavedNote = null;
        this.resetAttachmentRows();
        this.photoModel = openPhotoModel(null, undefined);
        this.showPhotoModel();

        // Header LAST — it reads the name inputs and the photo preview, so it
        // must run after they are reset, or it shows the previous person.
        // The big title is "New person" until a name is typed (then the typed
        // name, live); no mode subtitle — it would just repeat the title.
        this.updatePersonModalHeader(null, '');
        this.renderPersonReliability(null);

        this.applyAdvancedFieldVisibility(null);

        // Snapshot original values (all empty for add)
        this.personModalSnapshot = {
            firstName: '', lastName: '', gender: 'unknown',
            birthDate: '', birthPlace: '', deathDate: '', deathPlace: '', notes: '',
            nameVariants: NameFormsUI.snapshot(), refn: '', question: '', emails: '',
            occupation: '', residence: '', religion: '',
            storyTitle: '', storyText: '',
            deceased: false, photo: '', details: this.personDetailsSnapshot(),
        };

        // A new person entered by hand: the sex is guessed from the given name (spec 178 §2);
        // the first person of an empty tree says what the sex is good for.
        armGenderGuess(PERSON_GENDER_IDS, true);
        const firstHint = document.getElementById('pm-first-gender-hint');
        if (firstHint) firstHint.dataset.armed = treeHasNoPerson() ? '1' : '';
        // Setup gender change listener for dynamic labels
        this.setupGenderChangeListener();
        // Setup date input styling
        this.setupDateInputs();
        // Setup expand button
        this.setupExpandButton(true);

        // Relationships need somebody to relate TO, which means a saved person —
        // so the button is not here while adding. The offer after Save is what
        // leads on to relatives (see savePerson).
        const linkRelBtn = document.getElementById('link-relationships');
        if (linkRelBtn) linkRelBtn.style.display = 'none';

        // Events, citations and attachments need a saved person — hide.
        const eventsSection = document.getElementById('events-section');
        if (eventsSection) eventsSection.style.display = 'none';
        const sourcesSection = document.getElementById('person-sources-section');
        if (sourcesSection) sourcesSection.style.display = 'none';
        const attachmentsSection = document.getElementById('attachments-section');
        if (attachmentsSection) attachmentsSection.style.display = 'none';
        document.querySelectorAll('#person-modal .pm-conflict-tag').forEach(n => n.remove());

        placePersonDeleteLink();
        noAutofillIn(modal);
        modal.classList.add('active');
        firstNameInput.focus();
        this.setupPersonModalContinue();

        // Duplicate suggestions (new-person mode only).
        this.initDuplicateSuggest('person');

        // Setup Enter as Tab for form fields
        this.setupEnterAsTab('person-modal', ['input-firstname', 'input-lastname', 'input-married-surname', 'input-gender', 'input-birthdate', 'input-birthplace', 'input-deathdate', 'input-deathplace'], () => this.savePerson());
    },

    /**
     * Switch every editable control of the person form between editable and
     * read-only (a locked person is only viewed). Called with false at the
     * start of every open, so a locked person's read-only state never leaks
     * into the next edit.
     */
    /** Read-only (locked person) or already saved (Save and continue): nothing to throw away, so "Close", not "Cancel". */
    setPersonModalDismiss(readOnly: boolean): void {
        const btn = document.getElementById('pm-dismiss');
        if (btn) btn.textContent = readOnly || this.continuedNew ? strings.buttons.close : strings.buttons.cancel;
        // On a phone Cancel gives way to the ×; a read-only card keeps Close.
        btn?.parentElement?.classList.toggle('is-read-only', readOnly);
    },

    setPersonFormReadOnly(readOnly: boolean): void {
        for (const id of ['input-firstname', 'input-lastname', 'input-birthdate', 'input-birthplace',
            'input-deathdate', 'input-deathplace', 'input-notes', 'input-refn',
            'input-question', 'input-emails', 'input-occupation', 'input-residence', 'input-religion', 'input-story-title', 'input-story',
            ...PERSON_DETAIL_FIELDS.map(([inputId]) => inputId)]) {
            const el = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | null;
            if (el) el.readOnly = readOnly;
        }
        const gender = document.getElementById('input-gender') as HTMLSelectElement | null;
        if (gender) gender.disabled = readOnly;
        NameFormsUI.setReadOnly(readOnly);
        const deceased = document.getElementById('input-is-deceased') as HTMLInputElement | null;
        if (deceased) deceased.disabled = readOnly;
        document.querySelectorAll<HTMLButtonElement>('#person-modal .photo-actions button, #btn-add-event')
            .forEach(b => { b.disabled = readOnly; });
    },

    /**
     * Setup Enter key to move to next field (like Tab), and submit on last field.
     * A phone's keyboard says the same on its Enter key (enterkeyhint): "next"
     * where a visible field follows, "done" on the one that saves — worked out
     * on focus, as a collapsed section ("More information") changes the last.
     */
    setupEnterAsTab(modalId: string, fieldIds: string[], onSubmit: () => void): void {
        const fields = fieldIds.map(id => document.getElementById(id) as HTMLInputElement | HTMLSelectElement).filter(f => f);
        // The next field that is visible (not in a collapsed section), else -1.
        const nextVisible = (index: number): number => {
            for (let i = index + 1; i < fields.length; i++) {
                if (fields[i].offsetParent !== null) return i;
            }
            return -1;
        };

        fields.forEach((field, index) => {
            const hint = (): void => {
                if (field instanceof HTMLInputElement) field.setAttribute('enterkeyhint', nextVisible(index) >= 0 ? 'next' : 'done');
            };
            hint();
            field.onfocus = hint;
            field.onkeydown = (e: KeyboardEvent) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    const next = nextVisible(index);
                    if (next >= 0) {
                        fields[next].focus();
                        return;
                    }
                    // No more visible fields - submit
                    onSubmit();
                }
            };
        });
    },

    setupGenderChangeListener(): void {
        const genderSelect = document.getElementById('input-gender') as HTMLSelectElement;
        const lastnameLabel = document.getElementById('lastname-label');
        const lastnameInput = document.getElementById('input-lastname') as HTMLInputElement;
        if (!genderSelect || !lastnameLabel) return;

        const updateLastnameLabel = () => {
            const isFemale = genderSelect.value === 'female';
            lastnameLabel.textContent = isFemale
                ? strings.labels.maidenName
                : strings.labels.lastName;
            if (lastnameInput) {
                lastnameInput.placeholder = isFemale
                    ? strings.placeholders.maidenName
                    : strings.placeholders.lastName;
            }
            // Keep the Male/Female segment and the header avatar ring in step.
            this.syncGenderSegment();
            // A woman with a union has the married surname at hand (and maybe its suggestion).
            this.refreshMarriedSurname();
            this.updateGenderChangeNote();
            this.updateFirstGenderHint();
        };

        genderSelect.onchange = updateLastnameLabel;
        updateLastnameLabel();
    },

    /**
     * Male ↔ female of a saved person with partners says that the
     * relationships change their names too (husband ↔ wife, father ↔ mother;
     * UX review 1210, O4): a slip of the click shows before it is saved.
     */
    updateGenderChangeNote(): void {
        const note = document.getElementById('gender-change-note');
        if (!note) return;
        const value = (document.getElementById('input-gender') as HTMLSelectElement | null)?.value;
        const person = this.currentId ? DataManager.getPerson(this.currentId) : null;
        const partners = person ? DataManager.getPartners(person.id).filter(p => !p.isPlaceholder).length : 0;
        const flipped = !!person && partners > 0 && value !== person.gender
            && (value === 'male' || value === 'female') && (person.gender === 'male' || person.gender === 'female');
        note.textContent = flipped ? strings.personModal.genderChangeNote(shownNameOrEmpty(person!), partners) : '';
        note.hidden = !flipped;
    },

    /** The first person of an empty tree while the sex is not Male or Female: what the sex is good for (spec 178 §2). */
    updateFirstGenderHint(): void {
        const hint = document.getElementById('pm-first-gender-hint');
        if (!hint) return;
        const value = (document.getElementById('input-gender') as HTMLSelectElement | null)?.value;
        hint.hidden = !(hint.dataset.armed === '1' && value !== 'male' && value !== 'female');
    },

    /**
     * Gender is edited through a Male/Female/Unknown segment, but the underlying
     * <select id="input-gender"> stays in the DOM (visually hidden, still
     * focusable/selectable) so every script and e2e test that reads or sets it
     * keeps working. Clicking a segment button drives the select and fires a
     * change event, which loops back through syncGenderSegment().
     */
    setGenderFromSegment(gender: Gender): void {
        const sel = document.getElementById('input-gender') as HTMLSelectElement | null;
        if (!sel || sel.disabled) return;
        sel.value = gender;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
    },

    /** Reflect the select's value/disabled state onto the segment buttons. */
    syncGenderSegment(): void {
        const sel = document.getElementById('input-gender') as HTMLSelectElement | null;
        const seg = document.getElementById('gender-segment');
        if (sel && seg) {
            seg.querySelectorAll('.segment-btn').forEach((b) => {
                const btn = b as HTMLButtonElement;
                btn.classList.toggle('active', btn.dataset.gender === sel.value);
                btn.setAttribute('aria-pressed', String(btn.dataset.gender === sel.value));
                btn.disabled = sel.disabled;
            });
        }
        this.updateHeaderAvatar();
    },

    /** Compose the modal header: name (serif), context line and avatar. */
    updatePersonModalHeader(person: Person | null, modeTitle: string): void {
        const ctxEl = document.getElementById('modal-title');
        if (ctxEl) {
            const summary = this.personBirthSummary(person);
            ctxEl.textContent = [modeTitle, summary].filter(Boolean).join(' · ');
            ctxEl.style.display = ctxEl.textContent ? '' : 'none';
        }
        this.updatePortraitOffer();
        this.bindLivePersonModalName();
        this.updatePersonModalName();
        this.updatePersonModalRod(person);
        // Spec 038 §5.1 b: the directions the person is in, under the lineage row.
        this.renderPersonInLine(person && DataManager.getPerson(person.id) ? person.id : null);
    },

    /**
     * The "Family line" row under the header's context (spec 1031 §3.1): the
     * person's lineage as saved, the names linking to the tree overview, and
     * a ⋯ menu of the lineage's actions. No row for a new person or one
     * without a lineage.
     */
    updatePersonModalRod(person: Person | null): void {
        const el = document.getElementById('pm-rod');
        if (!el) return;
        this.closePersonModalRodMenu();
        const saved = !!person && !!DataManager.getPerson(person.id);
        // A large tree not read yet: the row keeps its line and is filled once the lineages and the houses are read.
        if (saved && !personHeaderHeld()) {
            el.hidden = false;
            el.innerHTML = '\u00a0';
            delete el.dataset.rod;
            const id = person!.id;
            void readPersonHeader(() => this.currentId === id && !!document.getElementById('person-modal')?.classList.contains('active')).then(read => {
                if (read) this.updatePersonModalRod(DataManager.getPerson(id) ?? null);
            });
            return;
        }
        const lineages = saved ? namedLineagesOf(DataManager.getData()) : null;
        const index = lineages?.index ?? null;
        const value = lineages && person ? personRodRowValue(lineages.index, lineages.labels, person.id, getCurrentLanguage()) : null;
        // The person's houses (1 Dec 2026): only in a tree with houses and for a person with a house (as the person page).
        const houses: PersonHouse[] = saved ? personHouses(treeAddresses(), person!.id) : [];
        if (!value && !houses.length) {
            el.hidden = true;
            el.innerHTML = '';
            delete el.dataset.rod;
            return;
        }
        const esc = (s: string): string => this.escapeHtml(s);
        const R = strings.lineage.row;
        const parts = (value?.parts ?? []).map(p => 'rodId' in p
            ? `<a href="#" class="pm-rod-link" data-rod="${esc(p.rodId)}">${esc(p.label)}</a>`
            : `<span class="pm-rod-join">${esc(p.text)}</span>`).join('');
        const followed = DataManager.isLiveFollowing();
        const locked = followed || DataManager.isReadOnly() || DataManager.isTreeLocked();
        const hint = followed ? R.followed : R.readOnly;
        const item = (act: string, label: string, off = false): string => off
            ? `<button type="button" role="menuitem" class="pm-rod-item" data-rod-act="${act}" aria-disabled="true" title="${esc(hint)}">${esc(label)}</button>`
            : `<button type="button" role="menuitem" class="pm-rod-item" data-rod-act="${act}">${esc(label)}</button>`;
        // 026 §7: the person's families with a page; several under one item that unfolds them.
        const data = DataManager.getData();
        const FP = strings.familyPages;
        const families = !value ? [] : partnershipsInOrder(data, person!.partnerships.map(id => data.partnerships[id])
            .filter((u): u is NonNullable<typeof u> => !!u && familyHasWindowPage(data, index!, u)), person!.id);
        const houseText = (h: PersonHouse): string => `${strings.houses.integration.houseTip(houseLabel(h.text))}, ${h.town}`;
        const last = lastPersonHouse(houses);
        // In the header the house lived in last, "+N" for the others (all of them in the menu).
        const houseHtml = last
            ? `<span class="pm-rod-house">${value ? '<span class="pm-rod-join" aria-hidden="true">\u00b7</span>' : ''}`
                + `<a href="#" class="pm-rod-link pm-rod-house-link" data-house="${esc(last.id)}" title="${esc(houseText(last))}">${esc(houseText(last))}</a>`
                + (houses.length > 1 ? `<span class="pm-rod-join pm-rod-house-more" title="${esc(houses.filter(h => h !== last).map(houseText).join(', '))}">+${houses.length - 1}</span>` : '')
                + '</span>'
            : '';
        const houseItems = houses.length > 1
            ? houses.map(h => `<button type="button" role="menuitem" class="pm-rod-item" data-rod-act="house" data-house="${esc(h.id)}">${esc(houseText(h))}</button>`).join('')
            : '';
        const famItem = (uid: string, label: string): string =>
            `<button type="button" role="menuitem" class="pm-rod-item" data-rod-act="family" data-fam="${esc(uid)}">${esc(label)}</button>`;
        const famLabel = (u: typeof families[number]): string => FP.fam.menu(familyFirstNames(data, u, getCurrentLanguage()));
        // Unfolded under "Family pages" (§7, design 7b): "⚭ 1846 Anna Kvapilová", the other partner after the wedding's year.
        const subLabel = (u: typeof families[number]): string => {
            const otherId = u.person1Id === person!.id ? u.person2Id : u.person1Id;
            const other = otherId ? data.persons[otherId] : undefined;
            if (!other || other.isPlaceholder) return famLabel(u);
            const y = u.status === 'married' || u.status === 'divorced' ? yearOf(u.startDate) : null;
            return `${y !== null ? `⚭ ${y} ` : ''}${shownName(other)}`;
        };
        const famHtml = families.length === 1 ? famItem(families[0].id, famLabel(families[0]))
            : families.length > 1
                ? `<button type="button" role="menuitem" class="pm-rod-item pm-rod-item--sub" data-rod-act="families" aria-haspopup="menu" aria-expanded="false">${esc(FP.fam.menuMany)}</button>`
                    + `<div class="pm-rod-sub" role="menu" aria-label="${esc(FP.fam.menuMany)}" hidden>${families.map(u => famItem(u.id, subLabel(u))).join('')}</div>`
                : '';
        if (value) el.dataset.rod = value.row.rodId;
        else delete el.dataset.rod;
        const menuLabel = value ? R.menu : R.menuPerson;
        el.innerHTML = (value ? `<span class="pm-rod-label">${esc(value.label)}</span>` : '')
            + `<span class="pm-rod-value">${value ? `<span class="pm-rod-names">${parts}</span>` : ''}${houseHtml}</span>`
            + `<span class="pm-rod-more"><button type="button" class="pm-rod-more-btn" aria-haspopup="menu" aria-expanded="false"`
            + ` aria-label="${esc(menuLabel)}" title="${esc(menuLabel)}">⋯</button>`
            + `<div class="pm-rod-menu" role="menu" aria-label="${esc(menuLabel)}" hidden>`
            // Person page first (1 Dec 2026), the person's houses when more than one, then 026 §7, 1102 §3.2:
            // Show in tree · Family line page · Family page (…) · Family book… · Pages for selected people… · Edit… · Start…
            + item('person', strings.personPage.menu) + this.personModalFamilyItem(saved ? person!.id : null) + houseItems
            + (value ? item('show', getSelectedRod() === value.row.rodId ? strings.selection.clear : R.showInTree) + item('page', strings.familyPages.rodPage) + famHtml + item('book', R.book)
                + item('selpages', strings.familyPages.selPersonsAction)
                + item('edit', R.edit, locked) + item('split', R.split, locked)
                + (locked ? `<p class="pm-rod-menu-note">${esc(hint)}</p>` : '') : '')
            + `</div></span>`;
        el.hidden = false;
        if (!el.dataset.bound) {
            el.dataset.bound = '1';
            el.addEventListener('click', (e) => this.onPersonModalRodClick(e));
            el.addEventListener('keydown', (e) => this.onPersonModalRodKey(e));
        }
    },

    /**
     * "Family" under the person page in ⋯ (spec 166 C30): the card menu's and
     * the person page's action, selecting the person's family (circle 1) in
     * the view under the dialog; only when there is someone besides the person.
     */
    personModalFamilyItem(personId: PersonId | null): string {
        if (!personId) return '';
        const { index } = selectionIndex();
        const ids = selectionPersonIds(index.data, index, { kind: 'family', personId });
        if (!ids || ids.size - (ids.has(personId) ? 1 : 0) <= 0) return '';
        return `<button type="button" role="menuitem" class="pm-rod-item pm-rod-item--fam" data-rod-act="person-family">`
            + `<span class="pm-rod-item-t">${this.escapeHtml(strings.personPage.familySel)}</span>`
            + `<span class="pm-rod-item-n" aria-hidden="true">${ids.size}</span></button>`;
    },

    /** A click in the row: a lineage's name, the ⋯ button or an item of its menu. */
    onPersonModalRodClick(e: MouseEvent): void {
        const target = e.target as HTMLElement;
        const link = target.closest<HTMLElement>('.pm-rod-link');
        // The names are links in the text flow: never follow their "#".
        if (link) e.preventDefault();
        const el = document.getElementById('pm-rod');
        const personId = this.currentId;
        const treeId = DataManager.getCurrentTreeId();
        if (!el || !personId || !treeId) return;
        if (link?.dataset.house) {
            const house = link.dataset.house;
            this.leavePersonModalThen(() => this.openHouse(house));
            return;
        }
        if (link?.dataset.rod) {
            const rodId = link.dataset.rod as RodId;
            this.leavePersonModalThen(() => void this.showTreeOverviewRod(treeId, rodId));
            return;
        }
        if (target.closest('.pm-rod-more-btn')) {
            const menu = el.querySelector<HTMLElement>('.pm-rod-menu');
            if (menu?.hidden) this.openPersonModalRodMenu();
            else this.closePersonModalRodMenu();
            return;
        }
        const itemEl = target.closest<HTMLElement>('.pm-rod-item');
        if (!itemEl || itemEl.getAttribute('aria-disabled') === 'true') return;
        // The person's own items (1 Dec 2026), also for a person without a lineage.
        if (itemEl.dataset.rodAct === 'person' || itemEl.dataset.rodAct === 'house') {
            this.closePersonModalRodMenu();
            const house = itemEl.dataset.house;
            this.leavePersonModalThen(() => house ? this.openHouse(house) : this.showPersonPage(personId));
            return;
        }
        if (itemEl.dataset.rodAct === 'person-family') {
            // As the card's menu and the person page (spec 166 C30): the dialog closes, the family selected in the view under it.
            this.closePersonModalRodMenu();
            this.leavePersonModalThen(() => this.selectPersonFamily(personId, { ring: 1 }, 'person'));
            return;
        }
        const rodId = el.dataset.rod as RodId | undefined;
        if (!rodId) return;
        if (itemEl.dataset.rodAct === 'families') {
            // Several families: the item unfolds them under itself (on every width).
            const sub = el.querySelector<HTMLElement>('.pm-rod-sub');
            if (!sub) return;
            sub.hidden = !sub.hidden;
            itemEl.setAttribute('aria-expanded', String(!sub.hidden));
            if (!sub.hidden) sub.querySelector<HTMLElement>('.pm-rod-item')?.focus();
            return;
        }
        this.closePersonModalRodMenu();
        switch (itemEl.dataset.rodAct) {
            case 'show':
                // The family line chosen in the tree view (spec 039 §2.3); chosen already: the whole tree.
                this.leavePersonModalThen(() => {
                    if (getSelectedRod() === rodId) clearRodSelection();
                    else setRodSelection(rodId, 'person');
                });
                break;
            case 'edit':
                this.leavePersonModalThen(() => this.openLineageEdit(rodId));
                break;
            case 'split':
                this.leavePersonModalThen(() => this.openLineageSplitFrom(personId));
                break;
            case 'page':
                this.leavePersonModalThen(() => this.openRodPage(rodId));
                break;
            case 'book':
                this.leavePersonModalThen(() => this.openBookForRods([rodId]));
                break;
            case 'selpages':
                this.leavePersonModalThen(() => this.openSelectedPersonsPages(personId));
                break;
            case 'family': {
                const uid = itemEl.dataset.fam;
                if (uid) this.leavePersonModalThen(() => this.openFamilyPagesTarget(null, `family:${uid}`));
                break;
            }
        }
    },

    /** Escape closes the menu (not the card); the arrows move between its items. */
    onPersonModalRodKey(e: KeyboardEvent): void {
        const menu = document.querySelector<HTMLElement>('#pm-rod .pm-rod-menu');
        if (!menu || menu.hidden) return;
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            this.closePersonModalRodMenu();
            document.querySelector<HTMLElement>('#pm-rod .pm-rod-more-btn')?.focus();
            return;
        }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const items = [...menu.querySelectorAll<HTMLElement>('.pm-rod-item')].filter(x => !x.closest('[hidden]'));
        const at = items.indexOf(document.activeElement as HTMLElement);
        const next = e.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
        items[next]?.focus();
    },

    openPersonModalRodMenu(): void {
        const btn = document.querySelector<HTMLElement>('#pm-rod .pm-rod-more-btn');
        const menu = document.querySelector<HTMLElement>('#pm-rod .pm-rod-menu');
        if (!btn || !menu) return;
        menu.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
        menu.querySelector<HTMLElement>('.pm-rod-item')?.focus();
        // A click anywhere else closes it (the listener goes with it).
        const away = (ev: Event): void => {
            if ((ev.target as HTMLElement).closest?.('#pm-rod .pm-rod-more')) return;
            this.closePersonModalRodMenu();
        };
        rodMenuAway = away;
        setTimeout(() => { if (rodMenuAway === away) document.addEventListener('pointerdown', away, true); }, 0);
    },

    closePersonModalRodMenu(): void {
        const menu = document.querySelector<HTMLElement>('#pm-rod .pm-rod-menu');
        if (menu) menu.hidden = true;
        const sub = menu?.querySelector<HTMLElement>('.pm-rod-sub');
        if (sub) sub.hidden = true;
        menu?.querySelector<HTMLElement>('.pm-rod-item--sub')?.setAttribute('aria-expanded', 'false');
        document.querySelector<HTMLElement>('#pm-rod .pm-rod-more-btn')?.setAttribute('aria-expanded', 'false');
        if (rodMenuAway) document.removeEventListener('pointerdown', rodMenuAway, true);
        rodMenuAway = null;
    },

    /**
     * The header name mirrors the name inputs — only ever the name being typed
     * in THIS form, never another person's (e.g. the focused one).
     */
    updatePersonModalName(): void {
        const nameEl = document.getElementById('pm-name');
        const val = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value.trim() || '';
        const first = val('input-firstname');
        const last = val('input-lastname');
        // The married surname being typed (#input-married-surname), else the
        // edited person's own: the header shows the surname Settings →
        // "Surname display" picks, with "(roz. …)" as the cards' tooltip does.
        const marriedInput = document.getElementById('input-married-surname') as HTMLInputElement | null;
        const married = marriedInput
            ? marriedInput.value.trim()
            : (this.currentId ? DataManager.getPerson(this.currentId)?.marriedSurname?.trim() ?? '' : '');
        // With its titles, as the cards show it — the titles only beside a name.
        // The surname the person goes by as chosen in the form: under the
        // birth one, the person's detail says "(dříve …)".
        const named = { firstName: first, lastName: last, titleBefore: val('input-title-before'), titleAfter: val('input-title-after'),
            ...(married ? { marriedSurname: married, primaryName: this.primaryNameDraft } : {}) };
        if (nameEl) {
            if (first || last) nameEl.innerHTML = nameHtml(named, { former: true });
            else nameEl.textContent = strings.personModal.newPersonName;
            // Both surnames (spec 192) make a long name: it wraps as one with a note does.
            nameEl.classList.toggle('pm-name--both', !!(first || last) && showsBothSurnames(named));
        }
        this.updateHeaderAvatar();
    },

    /** Wire the name inputs to the header once (listeners survive reopening). */
    bindLivePersonModalName(): void {
        for (const id of ['input-firstname', 'input-lastname', 'input-title-before', 'input-title-after', 'input-married-surname']) {
            const input = document.getElementById(id) as HTMLInputElement | null;
            if (!input || input.dataset.liveHeader) continue;
            input.dataset.liveHeader = '1';
            input.addEventListener('input', () => this.updatePersonModalName());
        }
    },

    /** "* 1958 Praha" — a compact birth line for the header context. */
    personBirthSummary(person: Person | null): string {
        if (!person) return '';
        const year = person.birthDate ? person.birthDate.split('-')[0] : '';
        const place = person.birthPlace || '';
        if (!year && !place) return '';
        return `* ${[year, place].filter(Boolean).join(' ')}`;
    },

    /** Redraw the 56px header avatar from the current gender/name/photo. */
    updateHeaderAvatar(): void {
        const avatar = document.getElementById('pm-avatar');
        if (!avatar) return;
        const value = (document.getElementById('input-gender') as HTMLSelectElement | null)?.value;
        const gender = isGender(value) ? value : 'unknown';
        for (const g of GENDERS) avatar.classList.toggle(g, g === gender);
        const first = (document.getElementById('input-firstname') as HTMLInputElement | null)?.value.trim() || '';
        const last = (document.getElementById('input-lastname') as HTMLInputElement | null)?.value.trim() || '';
        const thumb = this.photoModel.touched || !this.photoModel.key ? null : imageLoads.thumbOf(this.photoModel.key);
        const photo = thumb ? remoteThumbAddr(thumb) : this.photoModel.value;
        if (photo) {
            avatar.innerHTML = `<img ${imgSrcAttr(photo)} alt="">`;
        } else {
            const initials = personInitials(first, last);
            avatar.innerHTML = `<span class="pm-avatar-initials">${this.escapeHtml(initials || '?')}</span>`;
            // The phone's camera badge stays while the name is typed (spec 178 §14).
            if (avatar.classList.contains('has-camera')) avatar.insertAdjacentHTML('beforeend', CAMERA_BADGE());
        }
        // The same state as the preview while a photo is on its way (one that did not come: calm, as without one).
        const state = photoModelState(this.photoModel);
        setImgState(avatar, state === 'loading' || state === 'refresh' ? state : 'none');
    },

    /** "Photo and notes": the portrait the dialog holds (chosen or removed before Save too), the saved notes and e-mail. */
    updatePhotoNotesSummary(person: Person): void {
        const S = strings.personModal;
        const parts: string[] = [];
        if (this.photoModel.value) parts.push(S.sumPhoto);
        if (person.notes?.trim()) parts.push(S.sumNote);
        if (person.emails?.length) parts.push(S.sumEmail);
        const el = document.getElementById('pm-sum-photonotes');
        if (el) el.textContent = `— ${parts.length ? parts.join(', ') : S.sumNone}`;
    },

    /** Fill the small copper section summaries from the person's data. */
    updatePersonSummaries(person: Person): void {
        const S = strings.personModal;
        const set = (id: string, parts: string[]) => {
            const el = document.getElementById(id);
            if (el) el.textContent = `— ${parts.length ? parts.join(', ') : S.sumNone}`;
        };

        const relParts: string[] = [];
        if (person.parentIds?.length) relParts.push(S.sumParents);
        const partnerCount = DataManager.getPartners(person.id).length;
        if (partnerCount) relParts.push(S.sumPartners(partnerCount));
        if (person.childIds?.length) relParts.push(S.sumChildren(person.childIds.length));
        set('pm-sum-relations', relParts);

        const deathParts: string[] = [];
        if (person.deathDate) deathParts.push(S.sumDeceased);
        const eventCount = shownEvents(person).length;
        if (eventCount) deathParts.push(S.sumEvents(eventCount));
        set('pm-sum-deathevents', deathParts);

        const sourceParts: string[] = [];
        const citeCount = personSourceIds(person).length;
        const scanCount = DataManager.personMedia(person.id).length;
        if (citeCount) sourceParts.push(S.sumCitations(citeCount));
        if (scanCount) sourceParts.push(S.sumScans(scanCount));
        set('pm-sum-sources', sourceParts);

        this.updatePhotoNotesSummary(person);

        const storyParts: string[] = [];
        if (person.story?.text?.trim()) {
            storyParts.push(strings.story.sumWords(person.story.text.trim().split(/\s+/).length));
            if (person.story.status === 'draft') storyParts.push(strings.story.statusDraft);
        }
        set('pm-sum-story', storyParts);
        // A new version waits beside the approved story: amber, after the words.
        const sumStory = document.getElementById('pm-sum-story');
        if (sumStory && storyWithDraft({ personId: person.id })) {
            const nv = document.createElement('span');
            nv.className = 'story-nv-sum';
            nv.textContent = strings.story.nvSummary;
            sumStory.append(' · ', nv);
        }
    },

    /**
     * The narrative fields. The text is the person's chapter in the family
     * book; `kind`, the facts it leans on and the author's caveat come from the
     * file that brought it in and are shown read-only — they belong to whoever
     * wrote the story, and dropping them on the first edit would quietly break
     * the round-trip back to GEDCOM.
     */
    fillStoryFields(person: Person | null): void {
        const story = person?.story;
        const title = document.getElementById('input-story-title') as HTMLInputElement | null;
        const text = document.getElementById('input-story') as HTMLTextAreaElement | null;
        if (title) { title.value = story?.title || ''; title.readOnly = false; }
        if (text) { text.value = story?.text || ''; text.readOnly = false; }

        const factsGroup = document.getElementById('story-facts-group');
        const facts = document.getElementById('story-facts');
        if (factsGroup && facts) {
            // The facts readable (never the raw GEDCOM lines), each once, then the caveat.
            const lang = getCurrentLanguage();
            const read = [...new Set((story?.facts ?? []).map(f => storyFactText(f, strings, lang)).filter(Boolean))];
            const lines = [...read, ...(story?.note ? [story.note] : [])];
            facts.innerHTML = lines.map(f => `<div>${this.escapeHtml(f)}</div>`).join('');
            factsGroup.style.display = lines.length > 0 ? '' : 'none';
        }

        // The research has a new version: editing here does not discard it.
        // "Compare" sets the new version against what the fields hold now.
        const nvBanner = document.getElementById('story-nv-edit');
        if (nvBanner) {
            const personId = person?.id;
            const waiting = personId ? storyWithDraft({ personId }) : null;
            nvBanner.style.display = waiting ? '' : 'none';
            const compare = document.getElementById('story-nv-edit-compare') as HTMLButtonElement | null;
            if (compare && personId) {
                compare.onclick = () => this.showStoryCompare({ personId }, { title: title?.value.trim(), text: text?.value ?? '' });
            }
        }

        // Same rule as the research fields: out of the way until asked for, but
        // never hidden once there is something written.
        const section = document.getElementById('pm-story-section');
        if (section) {
            section.style.display = (SettingsManager.isAdvancedFields() || story?.text?.trim())
                ? '' : 'none';
        }
    },

    /** The narrative fields as the unsaved-changes check compares them. */
    storySnapshot(): { storyTitle: string; storyText: string } {
        return {
            storyTitle: (document.getElementById('input-story-title') as HTMLInputElement | null)?.value || '',
            storyText: (document.getElementById('input-story') as HTMLTextAreaElement | null)?.value || '',
        };
    },

    /**
     * Read the narrative back off the form, keeping what only the file knows.
     *
     * `status` (the GEDCOM contract's draft/final) is among those: the app does
     * not act on it anywhere — the family book stopped printing a draft badge —
     * so an editable control for it was a knob wired to nothing. The value
     * still travels through untouched, so a file that arrives marked as a draft
     * leaves marked as a draft.
     */
    collectStory(existing: Story | undefined): Story | undefined {
        const text = (document.getElementById('input-story') as HTMLTextAreaElement | null)?.value ?? '';
        if (!text.trim()) return undefined;
        const title = (document.getElementById('input-story-title') as HTMLInputElement | null)?.value.trim() ?? '';
        return {
            ...(existing?.kind ? { kind: existing.kind } : {}),
            ...(title ? { title } : {}),
            ...(existing?.status ? { status: existing.status } : {}),
            text,
            ...(existing?.facts?.length ? { facts: existing.facts } : {}),
            ...(existing?.note ? { note: existing.note } : {}),
            ...(existing?.sources?.length ? { sources: existing.sources } : {}),
            // The research's waiting new version: its state, not the form's.
            ...(existing?.draft ? { draft: existing.draft } : {}),
        };
    },

    setupDateInputs(): void {
        // Flex-date text inputs (person modal + add-relation modal): a date
        // that cannot be read is said under its field (spec 178 §11); the
        // values just put in are checked now, an earlier open's sentence goes.
        refreshDateChecks();
    },

    /**
     * The fields most people never touch. Sources, attachments, reference
     * numbers and name spellings are for working from archives; an open question
     * ("does anyone know when she was born?") is for the moment you send the file
     * to your aunt — a real flow, but not one you meet while writing down your
     * grandmother, who gets a note instead.
     *
     * The rule that matters: hiding only ever applies to an EMPTY field. A
     * person who HAS a source cited shows the sources section whatever the
     * setting says — hiding filled data would be the invisible-value bug again,
     * just with a switch on it.
     */
    applyAdvancedFieldVisibility(person: Person | null): void {
        const advanced = SettingsManager.isAdvancedFields();
        const filled: Record<string, boolean> = {
            'refn-group': !!person?.refn?.trim(),
            'question-group': !!person?.question?.trim(),
            'emails-group': !!person?.emails?.length,
            'person-sources-section': !!person?.sourceIds?.length,
            'attachments-section': !!person && DataManager.personMedia(person.id).length > 0,
        };
        for (const [id, hasValue] of Object.entries(filled)) {
            const el = document.getElementById(id);
            if (el) el.style.display = (advanced || hasValue) ? '' : 'none';
        }
        // Materials from the research (or a linked tree on touch): always shown, even empty.
        const materials = this.applyMaterialsSection(person);
        // Hide the whole "Sources and attachments" section when nothing in it is
        // shown, so the copper header never sits above an empty block.
        const anyResearch = advanced || materials || Object.values(filled).some(Boolean);
        const research = document.getElementById('pm-section-research');
        if (research) research.style.display = anyResearch ? '' : 'none';
        this.updateFactSourceRows(person);
    },

    /**
     * The "Source" rows under the birth and death fields: the whole row with
     * advanced fields on or when cited; otherwise (and for a person not saved
     * yet) only the quiet "+ source" link, none for a locked person (B099).
     * The death's only for someone who has died.
     */
    updateFactSourceRows(person: Person | null): void {
        const locked = !!person && DataManager.isPersonLocked(person.id);
        const advanced = SettingsManager.isAdvancedFields();
        const val = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value.trim() ?? '';
        const died = (document.getElementById('input-is-deceased') as HTMLInputElement | null)?.checked
            || !!val('input-deathdate') || !!val('input-deathplace');
        const rows: [string, boolean, boolean][] = [
            ['birth-sources-group', !!person?.birthSourceIds?.length, true],
            ['death-sources-group', !!person?.deathSourceIds?.length, died],
        ];
        for (const [id, cited, applies] of rows) {
            const el = document.getElementById(id);
            if (!el) continue;
            const quiet = !cited && (!person || !advanced);
            el.style.display = cited || (applies && !(quiet && locked)) ? '' : 'none';
            el.classList.toggle('is-quiet', quiet);
            el.querySelector('.fact-cite-btn')?.classList.toggle('source-quick', quiet);
        }
        // Follows the death fields as they are filled in.
        for (const id of ['input-is-deceased', 'input-deathdate', 'input-deathplace']) {
            const input = document.getElementById(id) as HTMLInputElement | null;
            if (input) input.oninput = input.onchange = () => this.updateFactSourceRows(person);
        }
    },

    /**
     * "More info" is for ADDING someone quickly — name, year, Save — so the rest
     * of the form starts out of the way. Editing shows everything: you opened
     * the record to look at it, and hunting for a collapsed section to find the
     * death date is not looking at it.
     *
     * It used to auto-expand when the person "had extended data", which meant a
     * hand-written list of every field behind it. Miss one and its value was
     * invisible until the user expanded by hand — which happened twice
     * (refn/question, then name variants). With editing always expanded, that
     * list has nothing to be wrong about.
     *
     * @param collapsible true while adding, false while editing
     */
    setupExpandButton(collapsible: boolean): void {
        const expandBtn = document.getElementById('expand-details');
        const extendedFields = document.getElementById('extended-fields');
        if (!expandBtn || !extendedFields) return;

        const icon = expandBtn.querySelector('.pm-expand-icon');
        const setExpanded = (expanded: boolean) => {
            expandBtn.classList.toggle('expanded', expanded);
            extendedFields.classList.toggle('visible', expanded);
            expandBtn.setAttribute('aria-expanded', String(expanded));
            if (icon) icon.textContent = expanded ? '▾' : '▸';
        };

        if (!collapsible) {
            expandBtn.style.display = 'none';
            setExpanded(true);
            return;
        }

        expandBtn.style.display = '';
        setExpanded(false);
        expandBtn.onclick = () => setExpanded(!extendedFields.classList.contains('visible'));
    },

    showEditPersonModal(id: PersonId): void {
        const person = DataManager.getPerson(id);
        if (!person) {
            // Saved by "Save and continue" and gone since: what was filled in comes back as a new person.
            this.returnFromGonePerson(id);
            return;
        }
        if (this.continuedNew && this.continuedNew.id !== id) this.dropContinued();
        // View mode (spec 153 §3): the form opens from nowhere; the person's page to read instead.
        if (DataManager.isBrowse()) {
            this.dialogStack = this.dialogStack.filter(d => d !== 'person-modal');
            this.showPersonPage(id);
            return;
        }
        document.querySelectorAll('#person-modal .pm-window-conflict').forEach(n => n.remove());

        this.currentId = id;
        // A new card: the timeline's chips start from the tree's default (K4.5).
        newLifelineCard();
        const modal = document.getElementById('person-modal');
        const title = document.getElementById('modal-title');
        const deleteBtn = document.getElementById('btn-delete');
        const firstNameInput = document.getElementById('input-firstname') as HTMLInputElement;
        const lastNameInput = document.getElementById('input-lastname') as HTMLInputElement;
        const genderSelect = document.getElementById('input-gender') as HTMLSelectElement;
        const birthDateInput = document.getElementById('input-birthdate') as HTMLInputElement;
        const birthPlaceInput = document.getElementById('input-birthplace') as HTMLInputElement;
        const deathDateInput = document.getElementById('input-deathdate') as HTMLInputElement;
        const deathPlaceInput = document.getElementById('input-deathplace') as HTMLInputElement;
        const notesInput = document.getElementById('input-notes') as HTMLTextAreaElement;

        const mergeBtn = document.getElementById('btn-merge');

        if (!modal || !title || !deleteBtn || !firstNameInput || !lastNameInput || !genderSelect) return;

        // Start editable with Save visible — the locked branch below switches
        // back to read-only; without this reset a viewed locked person's state
        // leaked into the next edit (review S8).
        this.setPersonFormReadOnly(false);
        const saveBtnReset = document.getElementById('btn-save');
        if (saveBtnReset) saveBtnReset.style.display = '';
        this.showSaveContinue(false);
        this.setPersonModalDismiss(false);

        deleteBtn.style.display = 'block';
        if (mergeBtn) mergeBtn.style.display = 'block';
        firstNameInput.value = person.isPlaceholder ? '' : person.firstName;
        lastNameInput.value = person.lastName;
        genderSelect.value = person.gender;

        // Extended info (dates shown in the locale's input form, e.g. 15.5.1880)
        if (birthDateInput) birthDateInput.value = formatDateForInput(person.birthDate);
        this.updateBirthEstimate(person);
        if (birthPlaceInput) birthPlaceInput.value = person.birthPlace || '';
        if (deathDateInput) deathDateInput.value = formatDateForInput(person.deathDate);
        if (deathPlaceInput) deathPlaceInput.value = person.deathPlace || '';
        this.fillPersonDetails(person);
        if (notesInput) notesInput.value = person.notes || '';
        NameFormsUI.setup();
        NameFormsUI.fill(person);
        const refnInput = document.getElementById('input-refn') as HTMLInputElement | null;
        if (refnInput) refnInput.value = person.refn || '';
        const questionInput = document.getElementById('input-question') as HTMLInputElement | null;
        if (questionInput) questionInput.value = person.question || '';
        const emailsInput = document.getElementById('input-emails') as HTMLInputElement | null;
        if (emailsInput) emailsInput.value = (person.emails ?? []).join(', ');

        // Quick-entry event fields: the newest occupation/residence event —
        // the same one the detailed card density displays.
        const occupationInput = document.getElementById('input-occupation') as HTMLInputElement | null;
        if (occupationInput) {
            occupationInput.value = this.latestQuickEvent(person, 'occupation', 'note')?.note?.trim() || '';
            occupationInput.readOnly = false;
        }
        const residenceInput = document.getElementById('input-residence') as HTMLInputElement | null;
        if (residenceInput) {
            residenceInput.value = this.latestQuickEvent(person, 'residence', 'place')?.place?.trim() || '';
            residenceInput.readOnly = false;
        }
        const residenceMore = document.getElementById('residence-more');
        if (residenceMore) residenceMore.hidden = DataManager.isPersonLocked(person.id);
        this.fillReligionField(person);

        // "Deceased" checkbox reflects the current (heuristic or explicit) status.
        const deceasedInput = document.getElementById('input-is-deceased') as HTMLInputElement;
        if (deceasedInput) {
            deceasedInput.checked = !isLivingPerson(
                person, new Date().getFullYear(), treeBirthBounds());
        }
        bindDeceasedAutoTick('input-is-deceased', ['input-deathdate', 'input-deathplace']);

        this.fillStoryFields(person);

        // Photo preview: the portrait as a value of its own (a photo still on its way shows as such, spec 116 I2).
        this.pendingPortrait = null;
        this.portraitSavedNote = null;
        this.resetAttachmentRows();
        this.photoModel = openPhotoModel(person.id, person.photo);
        this.wirePersonModalImages();
        // Opened: a portrait that stays in the research is asked for now (spec 160 K5.2).
        imageLoads.want([personPhotoKey(person.id)]);
        this.showPhotoModel();

        // Header LAST — it reads the name inputs and the photo preview, so it
        // must run after they are filled, or it shows the PREVIOUS person.
        this.updatePersonModalHeader(
            person,
            person.isPlaceholder ? strings.personModal.completeTitle : strings.personModal.editTitle);

        // Snapshot original values for unsaved changes detection
        this.personModalSnapshot = {
            firstName: firstNameInput.value,
            lastName: lastNameInput.value,
            gender: genderSelect.value,
            birthDate: birthDateInput?.value || '',
            birthPlace: birthPlaceInput?.value || '',
            deathDate: deathDateInput?.value || '',
            deathPlace: deathPlaceInput?.value || '',
            notes: notesInput?.value || '',
            nameVariants: NameFormsUI.snapshot(),
            refn: (document.getElementById('input-refn') as HTMLInputElement | null)?.value || '',
            question: (document.getElementById('input-question') as HTMLInputElement | null)?.value || '',
            emails: (document.getElementById('input-emails') as HTMLInputElement | null)?.value || '',
            occupation: occupationInput?.value || '',
            residence: residenceInput?.value || '',
            religion: (document.getElementById('input-religion') as HTMLInputElement | null)?.value || '',
            ...this.storySnapshot(),
            deceased: deceasedInput?.checked ?? false,
            photo: person.photo || '',
            details: this.personDetailsSnapshot(),
        };

        // Setup gender change listener for dynamic labels
        // A saved person's sex is never guessed (spec 178 §2).
        armGenderGuess(PERSON_GENDER_IDS, false);
        const firstHintEdit = document.getElementById('pm-first-gender-hint');
        if (firstHintEdit) firstHintEdit.dataset.armed = '';
        this.setupGenderChangeListener();
        // Setup date input styling
        this.setupDateInputs();

        // Editing shows the whole record — no list of fields to keep in sync.
        this.setupExpandButton(false);

        // Show the relationships section (summary + manage button)
        const relSection = document.getElementById('pm-relations-section');
        if (relSection) relSection.style.display = '';
        const linkRelBtn = document.getElementById('link-relationships');
        if (linkRelBtn) {
            linkRelBtn.style.display = 'block';
            linkRelBtn.onclick = () => {
                // Setup dialog stack: person-modal -> relationships-modal
                this.clearDialogStack();
                this.pushDialog('person-modal');
                this.closeDialogById('person-modal');
                this.showRelationshipsPanel(id, true);  // Return to edit dialog when closing
                this.pushDialog('relationships-modal');
            };
        }

        // Lock handling: make form read-only if person is locked
        const saveBtn = document.getElementById('btn-save');
        if (DataManager.isPersonLocked(id)) {
            this.setPersonFormReadOnly(true);
            if (saveBtn) saveBtn.style.display = 'none';
            this.setPersonModalDismiss(true);
            deleteBtn.style.display = 'none';
            if (mergeBtn) mergeBtn.style.display = 'none';
            if (linkRelBtn) linkRelBtn.style.display = 'none';
            const relSectionLocked = document.getElementById('pm-relations-section');
            if (relSectionLocked) relSectionLocked.style.display = 'none';
        }
        this.syncGenderSegment();
        this.renderPersonViewLinkRows(id);

        // Life events section: visible for existing persons, list rendered fresh.
        const eventsSection = document.getElementById('events-section');
        if (eventsSection) eventsSection.style.display = '';
        this.renderEventsList();

        // Sources/citations section (same lifecycle as events).
        const sourcesSection = document.getElementById('person-sources-section');
        if (sourcesSection) sourcesSection.style.display = '';
        const citeBtn = document.getElementById('btn-cite-person');
        if (citeBtn) citeBtn.style.display = DataManager.isPersonLocked(id) ? 'none' : '';
        this.renderPersonSourcesChips();
        // The birth and death entries have their own "Source" row under the fields.
        this.renderFactSourcesChips('birth');
        this.renderFactSourcesChips('death');
        document.querySelectorAll<HTMLElement>('#person-modal .fact-cite-btn')
            .forEach(b => { b.style.display = DataManager.isPersonLocked(id) ? 'none' : ''; });

        // Attachments section (same lifecycle as events/sources).
        const attachmentsSection = document.getElementById('attachments-section');
        if (attachmentsSection) attachmentsSection.style.display = '';
        this.renderAttachmentsList();

        // Read-only life timeline (R2): a compact chronological mini-timeline.
        this.renderPersonLifeline(id);

        // LAST: the lines above switch sources/attachments on for edit mode, so
        // deciding what a research field should do has to come after them.
        this.applyAdvancedFieldVisibility(person);
        // The person's files from the research, asked again quietly (the section shows the remembered ones first).
        void this.refreshPersonMaterials(id);

        // Live section summaries (— rodiče, 1 partnerka, 2 děti …).
        this.updatePersonSummaries(person);

        // Editing an existing person → no duplicate suggestions.
        this.disableDuplicateSuggest('person');
        // "conflict ›" at the fields the research has an open conflict about.
        this.markResearchConflicts(id);
        this.renderPersonReliability(id);

        placePersonDeleteLink();
        noAutofillIn(modal);
        modal.classList.add('active');
        // Now that the dialog has a layout, let the long text fields take the
        // height their content needs.
        autoGrowAll(modal, '#input-notes, #input-story');
        if (!DataManager.isPersonLocked(id)) firstNameInput.focus();

        // Setup Enter as Tab for form fields
        this.setupEnterAsTab('person-modal', ['input-firstname', 'input-lastname', 'input-married-surname', 'input-gender', 'input-birthdate', 'input-birthplace', 'input-deathdate', 'input-deathplace'], () => this.savePerson());
    },

    /**
     * R2: render the read-only life timeline for a person — birth, life events
     * (with participants), marriages (partner named), each child's birth, and
     * death, in chronological order. The section is hidden entirely when the
     * person has fewer than two dated points (nothing worth a timeline).
     */
    renderPersonLifeline(id: PersonId, keepState = false): void {
        const section = document.getElementById('pm-lifeline-section');
        const body = document.getElementById('pm-lifeline-body');
        if (!section || !body) return;

        // The children's events (T15) sit behind the head's chip; the chip
        // only appears when there is something for it to show.
        const all = computePersonLifeline(DataManager.getData(), id, { childEvents: true });
        const hasChildEvents = all.some(pt => pt.kind === 'childEvent');
        const showChildEvents = lifelineChips(DataManager.getCurrentTreeId()).childEvents;
        const points = showChildEvents ? all : all.filter(pt => pt.kind !== 'childEvent');
        const toggle = document.getElementById('pm-lifeline-child-toggle');
        if (toggle) {
            toggle.hidden = !hasChildEvents;
            toggle.setAttribute('aria-checked', String(showChildEvents));
        }
        // History in the life timeline (spec 020): null with the layer
        // off — then nothing below touches the card.
        if (!keepState) this.resetLifelineHistoryMemory();
        const historyView = this.historyForPerson(id);
        this.syncLifelineHistoryChip(historyView);
        if (points.length < 2 && !(hasChildEvents && all.length >= 2)) {
            section.style.display = 'none';
            body.innerHTML = '';
            return;
        }
        section.style.display = '';
        // A redraw for the chip keeps the section as it was.
        if (!keepState) {
            section.classList.remove('collapsed');
            const head = document.getElementById('pm-lifeline-head');
            if (head) head.setAttribute('aria-expanded', 'true');
        }

        // The places' states (§8) before the rows are drawn.
        this.prepareLifelinePlaces(points.map(pt => pt.place));
        if (!timelineHeld()) {
            void readTimeline(() => this.currentId === id && !!document.getElementById('person-modal')?.classList.contains('active')).then(read => {
                if (read) this.renderPersonLifeline(id, true);
            });
        }
        // A couple's event opens its editor (over this dialog) unless the tree is locked.
        const editable = !DataManager.isTreeLocked();
        const person = DataManager.getPerson(id);
        const layer = historyView?.chipOn && historyView.history ? this.lifelineHistoryLayer(historyView.history) : null;
        body.classList.toggle('has-ranges', points.some(pt => pt.yearLabel));
        // A redraw keeps the focus on the layer's button it was on (or the head when that row went).
        const focusKey = (document.activeElement as HTMLElement | null)?.closest?.('#pm-lifeline-body [data-hfocus]')?.getAttribute('data-hfocus');
        // An address at a house of the tree is the link to the house (spec 030 §5).
        const houseOf = this.eventHouseFinder();
        // Another person's row says what they are to the person (spec 164 §12).
        const data = DataManager.getData();
        const kin: KinRowCtx = {
            data, xId: id, lang: getCurrentLanguage(), S: strings, esc: t => this.escapeHtml(t),
            twins: twinNames(points, data), nameHtml: (pid, name) => this.lifelinePersonHtml(name, pid),
        };
        const rows = points.map(pt => {
            const desc = this.lifelineDescription(pt, kin);
            let extra = eventDetailLineHtml(pt.details, true, address => {
                const house = houseOf(pt.place, address);
                return house ? this.houseLinkHtml(house, address) : null;
            });
            if (pt.kind === 'coupleEvent' && pt.participants?.length) {
                extra = [extra, this.escapeHtml(strings.partnerEvents.witnesses(pt.participants.join(', ')))].filter(Boolean).join(' · ');
            }
            const link = pt.kind === 'coupleEvent' && editable && pt.partnershipId && pt.eventId
                ? ` is-link" role="button" tabindex="0" data-partnership-id="${this.escapeHtml(pt.partnershipId)}" data-event-id="${this.escapeHtml(pt.eventId)}`
                : '';
            // A shared event: "with Terezie, Bohumil, Anežka" under it (spec 085 §2).
            const ev = pt.kind === 'event' && pt.eventId ? person?.events?.find(e => e.id === pt.eventId) : undefined;
            const shared = ev ? this.sharedLineHtml(id, ev, editable && !DataManager.isPersonLocked(id)) : '';
            return `<div class="pm-lifeline-row k-${pt.kind}${link}">`
                + `<span class="pm-lifeline-year">${this.escapeHtml(pt.yearLabel ?? String(pt.year))}</span>`
                + `<span class="pm-lifeline-glyph k-${pt.kind}">${this.lifelineGlyph(pt)}</span>`
                + `<span class="pm-lifeline-desc">${desc}${shared}${extra
                    ? `<span class="event-details-line">${extra}</span>` : ''}</span>`
                + `</div>`;
        });
        // Spec 020 K1.6: without the layer, a line when the research does not search yet.
        const strip = historyView ? '' : this.lifelineHistoryStripHtml();
        body.innerHTML = layer
            ? interleaveHistory(points.map(pt => pt.year), layer.groups.map(g => g.year))
                .map(slot => 'point' in slot ? rows[slot.point] : layer.groups[slot.group].html).join('') + layer.tail
            : rows.join('') + strip;
        if (historyView) {
            this.bindLifelineHistory(body);
            this.relinkLifelineHistoryPopup(body);
        }
        if (strip) this.bindLifelineHistoryStrip(body);
        this.bindSharedLines(body);
        if (focusKey) {
            const again = body.querySelector<HTMLElement>(`[data-hfocus="${CSS.escape(focusKey)}"]`)
                ?? document.getElementById('pm-lifeline-head');
            again?.focus({ preventScroll: true });
        }
        // A name or a place inside a row is its own link (T17); it must not
        // also open the row's couple event.
        const fromLink = (e: Event): boolean => !!(e.target as HTMLElement).closest('.pm-lifeline-link, .pm-place-badge, .pm-place-menu-btn, .pm-house-link');
        body.querySelectorAll<HTMLElement>('.pm-lifeline-row.is-link').forEach(row => {
            const open = () => this.showEditCoupleEventModal(
                row.dataset.partnershipId as PartnershipId, row.dataset.eventId ?? '');
            row.addEventListener('click', (e: MouseEvent) => { if (!fromLink(e)) open(); });
            row.addEventListener('keydown', (e: KeyboardEvent) => {
                if (fromLink(e)) return;
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
            });
        });
        body.querySelectorAll<HTMLButtonElement>('.pm-lifeline-link').forEach(btn => {
            btn.addEventListener('click', (e: MouseEvent) => {
                e.stopPropagation();
                if (btn.dataset.personId) this.openLifelinePerson(btn.dataset.personId as PersonId);
                else if (btn.dataset.place !== undefined) this.openLifelinePlace(btn.dataset.place, btn);
            });
        });
        body.querySelectorAll<HTMLButtonElement>('.pm-house-link[data-house]').forEach(btn => {
            btn.addEventListener('click', (e: MouseEvent) => {
                e.stopPropagation();
                const house = btn.dataset.house ?? '';
                this.leavePersonModalThen(() => this.openHouse(house));
            });
        });
        // The state badge of a place without a location opens the same menu as its name; the "!" of a location to
        // check is its own button that opens the menu (the name opens the map, §7).
        body.querySelectorAll<HTMLButtonElement>('.pm-lifeline-place .pm-place-menu-btn').forEach(btn => {
            btn.addEventListener('click', (e: MouseEvent) => {
                e.stopPropagation();
                if (btn.dataset.place !== undefined) this.openPlaceMenu(btn.dataset.place, btn);
            });
        });
        body.querySelectorAll<HTMLElement>('.pm-lifeline-place .pm-place-badge').forEach(badge => {
            if (badge.closest('.pm-place-menu-btn')) return;
            badge.addEventListener('click', (e: MouseEvent) => {
                e.stopPropagation();
                const btn = badge.closest('.pm-lifeline-place')?.querySelector<HTMLButtonElement>('.pm-lifeline-link.is-place');
                if (btn?.dataset.place !== undefined && btn.getAttribute('aria-haspopup')) this.openLifelinePlace(btn.dataset.place, btn);
            });
        });
    },

    /** A name in the life timeline (T17): that person's card, unsaved changes asked about first. */
    openLifelinePerson(personId: PersonId): void {
        if (personId === this.currentId || !DataManager.getPerson(personId)) return;
        this.leavePersonModalThen(() => {
            this.clearDialogStack();
            this.pushDialog('person-modal');
            this.showEditPersonModal(personId);
            // The new card starts at its top, not where the timeline was.
            const box = document.querySelector<HTMLElement>('#person-modal .pm-modal > .modal-content');
            if (box) box.scrollTop = 0;
        }, { card: true });
    },

    /**
     * A place in the life timeline (T17): the map on that place when it has
     * coordinates (a spelling: its place's point), otherwise the place menu
     * by the place (§8; `anchor`), or the places manager on its row.
     */
    openLifelinePlace(place: string, anchor?: HTMLElement): void {
        const info = this.lifelinePlace(place);
        if (!info.hasGeo && anchor) { this.openPlaceMenu(place, anchor); return; }
        this.leavePersonModalThen(() => {
            if (info.hasGeo) this.showPlaceOnMap(info.key);
            else this.showPlacesManager(info.key, undefined, 'tree');
        });
    },

    /**
     * Close the person card and then `next()` — after the Save / Discard /
     * Stay question when the form has unsaved changes. Stay, or a save the
     * form refuses (no name, a bad date), leaves the card as it is.
     * `card`: `next` opens another person's card, so a window waiting under
     * a relative's (spec 200) goes on waiting; elsewhere it is left too, or
     * comes back instead when it holds unsaved changes.
     */
    leavePersonModalThen(next: () => void, opts?: { card?: boolean }): void {
        if (!this.hasPersonModalChanges()) {
            this.leaveOverStash(() => this.forceCloseModal(), next, !!opts?.card);
            return;
        }
        this.showUnsavedEditorDialog(this.personUnsavedMessage(),
            () => this.leaveOverStash(() => this.savePerson(), next, !!opts?.card),
            () => this.leaveOverStash(() => this.forceCloseModal(), next, !!opts?.card));
    },

    /** A name in the life timeline: a link to that person's card, unless it is this card. */
    lifelinePersonHtml(name: string, id: string | undefined): string {
        const esc = this.escapeHtml(name);
        if (!id || id === this.currentId || !DataManager.getPerson(id as PersonId)) return esc;
        return `<button type="button" class="pm-lifeline-link is-person" data-person-id="${this.escapeHtml(id)}">${esc}</button>`;
    },

    /**
     * The "· place" of a life-timeline row: a link to the map, or — while
     * the place has no coordinates — to its menu, with the place's state as
     * a small badge (§8); a place with coordinates has the muted mark of its
     * source after it, a location to check its "!" badge first (§7). In a
     * locked tree, where nothing can change, a place without coordinates
     * stays plain text.
     */
    lifelinePlaceHtml(place: string | undefined): string {
        if (!place) return '';
        const esc = this.escapeHtml(place);
        const hasGeo = this.lifelinePlace(place).hasGeo;
        if (!hasGeo && DataManager.isTreeLocked()) return ` <span class="pm-lifeline-place">· ${esc}</span>`;
        const badge = this.lifelinePlaceBadge(place);
        const menu = badge && !hasGeo ? ' aria-haspopup="menu" aria-expanded="false"' : '';
        return ` <span class="pm-lifeline-place">· <button type="button" class="pm-lifeline-link is-place" data-place="${esc}"${menu}>${esc}</button>${badge ? ` ${badge}` : ''}</span>`;
    },

    /** The head's chip (T15): the children's events on or off, for this card only (K4.5). */
    toggleLifelineChildEvents(): void {
        const treeId = DataManager.getCurrentTreeId();
        setLifelineChip(treeId, 'childEvents', !lifelineChips(treeId).childEvents);
        const id = this.currentId;
        if (id) this.renderPersonLifeline(id, true);
    },

    /** Collapse / expand the life-timeline section (R2). */
    toggleLifelineSection(): void {
        const section = document.getElementById('pm-lifeline-section');
        const head = document.getElementById('pm-lifeline-head');
        if (!section) return;
        const collapsed = section.classList.toggle('collapsed');
        if (head) head.setAttribute('aria-expanded', String(!collapsed));
    },

    /** Localized description (HTML, escaped) for one life-timeline point; another person with the relation (spec 164 §12). */
    lifelineDescription(pt: LifelinePoint, kin: KinRowCtx): string {
        const pm = strings.personModal;
        const place = this.lifelinePlaceHtml(pt.place);
        const text = kinPointHtml(kin, pt);
        if (text !== null) return `${text}${pt.kind === 'child' ? '' : place}`;
        switch (pt.kind) {
            case 'birth':
                return `${pm.lifelineBorn}${place}`;
            case 'death':
                return `${pm.lifelineDied}${place}`;
            case 'coupleEvent': {
                // "Banns — wife Marie Dvořáková · Dolní Lhota"; witnesses and house go below.
                const label = this.escapeHtml(coupleEventLabel({ type: pt.coupleType ?? 'custom', customLabel: pt.customLabel }));
                return `${kinCoupleEventHtml(kin, pt, label)}${place}`;
            }
            default: {
                const label = pt.eventType === 'custom'
                    ? (pt.customLabel || strings.events.types.custom)
                    : (strings.events.types[pt.eventType as keyof typeof strings.events.types] ?? String(pt.eventType));
                const withPeople = pt.participants && pt.participants.length
                    ? ` <span class="pm-lifeline-place">· ${pm.lifelineWith(pt.participants
                        .map((n, k) => this.lifelinePersonHtml(n, pt.participantIds?.[k])).join(', '))}</span>`
                    : '';
                // The trade itself, ahead of who and where — it is what the row
                // is about (see LifelinePoint.detail).
                const detail = pt.detail
                    ? ` <span class="pm-lifeline-place">· ${this.escapeHtml(pt.detail)}</span>` : '';
                return `${this.escapeHtml(label)}${detail}${withPeople}${place}`;
            }
        }
    },

    /** Small SVG glyph (14×14) chosen by the timeline point's kind / event type (one definition: lifeline-glyphs). */
    lifelineGlyph(pt: LifelinePoint): string {
        return lifelineGlyph(pt);
    },

    /**
     * K11: when a person has no birth date, show the latest-possible birth year
     * inferred from their other dates (death, events, wedding, children), with
     * a one-click "use" that fills the field as an approximate year.
     */
    updateBirthEstimate(person: import('../types.js').Person): void {
        const hint = document.getElementById('birthdate-estimate');
        if (!hint) return;
        if (person.birthDate) { hint.style.display = 'none'; hint.innerHTML = ''; return; }
        const bounds = treeBirthBounds();
        const year = bounds.get(person.id);
        if (year === undefined) { hint.style.display = 'none'; hint.innerHTML = ''; return; }
        hint.style.display = '';
        hint.textContent = strings.personModal.birthEstimate(year) + ' ';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'field-hint-apply';
        btn.textContent = strings.personModal.birthEstimateApply;
        btn.onclick = () => {
            const input = document.getElementById('input-birthdate') as HTMLInputElement | null;
            if (input) { input.value = `~${year}`; input.dispatchEvent(new Event('input', { bubbles: true })); }
            hint.style.display = 'none';
        };
        hint.appendChild(btn);
    },

    /** The dialog's portrait (photoModel) in the preview, in the state the evidence gives it; `arrived`: it just came (fades in). */
    showPhotoModel(arrived = false): void {
        this.setPhotoPreview(this.photoModel.value, arrived ? 'loaded' : photoModelState(this.photoModel));
        const person = this.currentId ? DataManager.getPerson(this.currentId) : null;
        if (person) this.updatePhotoNotesSummary(person);
    },

    /**
     * Update the modal's photo preview, its buttons, size label and the
     * sentence of a photo still on its way (spec 116 §4.1): loading (the
     * initials under the veil), refresh (the stored one under it), failed
     * (with Try again; a kept older photo works as always), loaded (the one
     * that came, fading in). Edit crop and Remove wait while it comes.
     * The preview only shows: Save takes the portrait from photoModel.
     */
    setPhotoPreview(dataUrl: string | undefined, state: ImgState | 'research' = 'none'): void {
        const preview = document.getElementById('photo-preview');
        const removeBtn = document.getElementById('photo-remove-btn');
        const sizeEl = document.getElementById('photo-size');
        const waiting = state === 'loading' || state === 'refresh' || state === 'research';
        // One that stays in the research (spec 160): its small picture until it is here.
        const thumb = this.photoModel.touched || !this.photoModel.key ? null : imageLoads.thumbOf(this.photoModel.key);
        if (preview) {
            preview.dataset.look = state === 'loaded' ? 'none' : state;
            if (state === 'loaded' && dataUrl) {
                setImgState(preview, 'loaded', dataUrl);
            } else {
                const initials = () => {
                    const value = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value.trim() || '';
                    return personInitials(value('input-firstname'), value('input-lastname')) || '?';
                };
                preview.innerHTML = thumb || dataUrl ? `<img ${imgSrcAttr(thumb ? remoteThumbAddr(thumb) : dataUrl!)} alt="">`
                    : state === 'loading' || state === 'failed' ? `<span class="pm-avatar-initials">${this.escapeHtml(initials())}</span>` : '';
                // A kept older photo whose newer one did not come shows as it is (the sentence says it).
                setImgState(preview, thumb || (state === 'failed' && dataUrl) || state === 'loaded' || state === 'research' ? 'none' : state);
            }
        }
        const shown = !!dataUrl && !waiting;
        if (removeBtn) removeBtn.style.display = shown ? '' : 'none';
        // "Edit crop" only beside a portrait (spec 107 §2).
        const recropBtn = document.getElementById('photo-recrop-btn');
        if (recropBtn) recropBtn.style.display = shown ? '' : 'none';
        if (sizeEl) sizeEl.textContent = shown && dataUrl ? `${Math.round(dataUrlByteSize(dataUrl) / 1024)} kB` : '';
        this.renderPhotoState(state, !!dataUrl);
        this.renderPortraitSavedNote();
        // Mirror the photo into the header avatar (falls back to initials).
        this.updateHeaderAvatar();
        this.updatePortraitOffer();
    },

    /**
     * "Portrait from a photo…" (spec 107 §2): a person without a portrait
     * who has a photo to offer now gets the link beside the header's context,
     * the header's circle and the empty preview as buttons into the picker.
     * A person without such photos (or with a portrait) keeps them quiet.
     */
    updatePortraitOffer(): void {
        const id = this.currentId;
        const offer = !!id && !this.photoModel.value && !imageLoads.thumbOf(personPhotoKey(id)) && canEditPortrait(id)
            && this.portraitPickerModel(id).shown.length > 0;
        const label = strings.portrait.fromPhoto;
        const link = document.getElementById('pm-portrait-link');
        const sep = document.getElementById('pm-portrait-sep');
        const ctx = document.getElementById('modal-title');
        if (link) link.hidden = !offer;
        const ctxShown = !!ctx?.textContent && ctx.style.display !== 'none';
        if (sep) sep.hidden = !offer || !ctxShown;
        const row = link?.parentElement;
        if (row) row.hidden = !offer && !ctxShown && !this.continuedNew;
        this.renderSavedNote();
        const avatar = document.getElementById('pm-avatar') as HTMLButtonElement | null;
        // The phone (spec 178 §14): a person without a portrait has the circle as "Add a photo" with a camera badge, always.
        // A new person has it on every screen, also right after "Save and continue" (spec 200 §1).
        const fresh = !id || this.continuedNew?.id === id;
        const editable = !DataManager.isReadOnly() && (!id || canEditPortrait(id));
        const camera = (isMobile() || fresh) && !this.photoModel.value && editable;
        avatar?.querySelector('.pm-avatar-camera')?.remove();
        avatar?.classList.toggle('has-camera', camera);
        if (avatar && camera) {
            const add = strings.attachments.addPhoto;
            avatar.disabled = false;
            avatar.setAttribute('aria-label', add);
            avatar.title = add;
            avatar.removeAttribute('aria-hidden');
            avatar.insertAdjacentHTML('beforeend', CAMERA_BADGE());
        } else if (avatar && fresh && editable) {
            // With a photo in it: a click chooses again.
            const change = strings.portrait.changePhoto;
            avatar.disabled = false;
            avatar.setAttribute('aria-label', change);
            avatar.title = change;
            avatar.removeAttribute('aria-hidden');
        } else if (avatar) {
            avatar.disabled = !offer;
            if (offer) {
                avatar.setAttribute('aria-label', label);
                avatar.title = label;
            } else {
                avatar.removeAttribute('aria-label');
                avatar.removeAttribute('title');
            }
            // Without the offer only a picture (as the circle was before).
            if (offer) avatar.removeAttribute('aria-hidden');
            else avatar.setAttribute('aria-hidden', 'true');
        }
        // The empty preview of the photo section: a button into the picker too.
        const preview = document.getElementById('photo-preview');
        if (preview) {
            const pick = offer && !preview.querySelector('img, .pm-avatar-initials');
            preview.classList.toggle('is-pick', pick);
            if (pick) {
                preview.setAttribute('role', 'button');
                preview.tabIndex = 0;
                preview.setAttribute('aria-label', strings.labels.photoChoose);
                preview.setAttribute('aria-haspopup', 'dialog');
            } else {
                preview.removeAttribute('role');
                preview.removeAttribute('tabindex');
                preview.removeAttribute('aria-label');
                preview.removeAttribute('aria-haspopup');
            }
        }
    },

    /** The empty preview chosen (a click, Enter, Space): the picker under it. */
    photoPreviewPick(e: Event): void {
        const preview = e.currentTarget as HTMLElement | null;
        if (!preview?.classList.contains('is-pick')) return;
        if (e instanceof KeyboardEvent) {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
        }
        this.choosePersonPhoto(preview);
    },

    /** The sentence under the photo's buttons: on its way (spinner), or did not come with Try again (neutral, §2). */
    renderPhotoState(state: ImgState | 'research', hasPhoto: boolean): void {
        const actions = document.querySelector('#person-modal .photo-actions');
        if (!actions) return;
        actions.querySelectorAll('.photo-state').forEach(el => el.remove());
        const p = strings.photos;
        if (state === 'loading' || state === 'refresh') {
            const line = document.createElement('span');
            line.className = 'busy-st photo-state';
            line.setAttribute('role', 'status');
            line.innerHTML = `${busySpinHtml(12)}${this.escapeHtml(state === 'refresh' ? p.loadingNew : p.loading)}`;
            actions.appendChild(line);
        } else if (state === 'research') {
            const line = document.createElement('div');
            line.className = 'busy-msg photo-state';
            line.setAttribute('role', 'status');
            line.innerHTML = `<span>${this.escapeHtml(p.inResearch)}</span>`;
            actions.appendChild(line);
        } else if (state === 'failed') {
            const key = this.photoModel.key;
            const line = document.createElement('div');
            line.className = 'busy-msg photo-state';
            line.setAttribute('role', 'status');
            line.innerHTML = `<span>${this.escapeHtml(hasPhoto ? p.failedNew : p.failed)}</span>`
                + `<button type="button" class="link">${this.escapeHtml(strings.busy.retry)}</button>`;
            line.querySelector('button')!.addEventListener('click', () => { if (key) imageLoads.retry([key]); });
            actions.appendChild(line);
        }
    },

    /**
     * Images that come after the tree while the person dialog is open (spec
     * 116 §4.1): the portrait not changed in the dialog takes the one that
     * came (the typed fields stay as they are); a change of its state (did
     * not come, Try again) shows at once.
     */
    wirePersonModalImages(): void {
        if (this.personModalImagesWired || typeof window === 'undefined') return;
        this.personModalImagesWired = true;
        // The dialog in use (also while the relationships panel is over it: it comes back as it was left).
        const open = (): boolean => !!this.currentId && !!this.personModalSnapshot && this.photoModel.key === personPhotoKey(this.currentId);
        window.addEventListener(IMAGES_ARRIVED_EVENT, (e) => {
            const keys = (e as CustomEvent<ImagesArrivedDetail>).detail?.keys ?? [];
            const key = this.photoModel.key;
            if (!open() || !key || !keys.includes(key)) return;
            const person = DataManager.getPerson(this.currentId!);
            if (photoArrived(this.photoModel, keys, person?.photo)) {
                // Not a change made in the dialog: the snapshot follows, so leaving asks nothing.
                if (this.personModalSnapshot) this.personModalSnapshot.photo = this.photoModel.value ?? '';
                this.showPhotoModel(true);
            } else this.showPhotoModel();
        });
        window.addEventListener(IMAGES_STATE_EVENT, () => {
            if (!open() || !this.photoModel.key || this.photoModel.touched) return;
            // Drawn again only when its look changes (did not come, asked again).
            if (document.getElementById('photo-preview')?.dataset.look !== photoModelState(this.photoModel)) this.showPhotoModel();
        });
    },

    /**
     * "Choose photo": the photos of the person a portrait can be cut from
     * (spec 107 "Portrait from a photo"), or straight the file picker when
     * there are none (and for a person not saved yet).
     */
    choosePersonPhoto(anchor: HTMLElement): void {
        if (this.currentId) {
            this.openPortraitPicker(this.currentId, anchor, { where: 'dialog' });
            return;
        }
        (document.getElementById('input-photo') as HTMLInputElement | null)?.click();
    },

    /**
     * A chosen file opens the portrait editor (spec 107 §1): Done shows the
     * portrait in the preview and keeps the whole photo and the crop until the
     * dialog is saved (then an attachment and the portrait's source); Cancel
     * leaves the dialog as it was.
     */
    async handlePhotoInput(event: Event): Promise<void> {
        const input = event.target as HTMLInputElement;
        const file = input.files?.[0];
        input.value = '';  // allow re-selecting the same file
        if (!file) return;
        await this.portraitIntoPersonModal({ source: file, fileName: file.name, replace: true });
    },

    /** The person as the open form has them now (name, gender, dates): the portrait editor's card preview. */
    personFromForm(): Person {
        const value = (id: string): string => (document.getElementById(id) as HTMLInputElement | null)?.value.trim() ?? '';
        const base = this.currentId ? DataManager.getPerson(this.currentId) : undefined;
        const gender = value('input-gender');
        return {
            ...(base ?? { id: '' as PersonId, partnerships: [], parentIds: [], childIds: [] }),
            firstName: value('input-firstname'),
            lastName: value('input-lastname'),
            gender: isGender(gender) ? gender : 'unknown',
            birthDate: normalizeDateInput(value('input-birthdate')) || undefined,
            deathDate: normalizeDateInput(value('input-deathdate')) || undefined,
        } as Person;
    },

    /**
     * The portrait from the editor still in the preview, ready for Save: the
     * whole photo as an attachment, or the attachment / couple's photo it was
     * cut from, the portrait's source naming it with its crop (spec 107 §1,
     * §2, §4). Null once the preview shows something else (removed, another
     * person's form).
     */
    pendingPortraitFor(photo: string | undefined): PendingPortrait | null {
        const p = this.pendingPortrait;
        return p && photo && p.photo === photo ? p : null;
    },

    /** Save the pending portrait's original as the person's attachment (a new file); the source for updatePerson. */
    attachPendingPortrait(personId: PersonId, pending: PendingPortrait | null): { photoSource?: PortraitSource } {
        if (!pending) return {};
        // A research's picture: the tree's file at the person now, in Save's step (1121).
        if (pending.link) {
            const origin = linkPortraitFile(personId, pending.link);
            return origin ? { photoSource: { ...origin, ...pending.crop } } : {};
        }
        if (pending.origin) {
            // Cut from what the tree has: only while it is still there.
            const person = DataManager.getPerson(personId);
            return person && portraitOriginImage(person, pending.origin) ? { photoSource: { ...pending.origin, ...pending.crop } } : {};
        }
        if (!pending.original) return {};
        const meta = pending.originalMeta;
        const att = DataManager.addAttachment(personId, {
            name: pending.fileName || 'photo.jpg',
            mimeType: 'image/jpeg',
            dataUrl: pending.original,
            sizeBytes: dataUrlByteSize(pending.original),
            ...(meta ? { original: meta } : {}),
        });
        // The file as it was goes to the research as that attachment's original (spec 108 K2.4), once saved.
        const file = pending.file;
        if (att && meta && file) setTimeout(() => { void this.sendPortraitOriginal(personId, meta, file); }, 0);
        return att ? { photoSource: { attachmentId: att.id, ...pending.crop } } : {};
    },

    /**
     * "Edit crop" in the dialog (spec 107 §2): the portrait in the preview
     * over its original — a new file still waiting for Save, or the
     * attachment / couple's photo the person's portrait names — else within
     * the finished square, "Choose the photo again…" opening the file picker.
     */
    async recropPersonPhoto(): Promise<void> {
        const photo = this.photoModel.value;
        if (!photo) return;
        // Not over a photo still on its way (the button is hidden then, spec 116 §4.3).
        if (!canRecropPhoto(this.photoModel)) {
            this.showToast(strings.photos.recropWait);
            return;
        }
        if (this.currentId && !canEditPortrait(this.currentId)) return;
        const pending = this.pendingPortraitFor(photo);
        const linked = pending?.link ? portraitLinkImage(pending.link) : null;
        if (pending?.link && linked) {
            await this.portraitIntoPersonModal({ source: linked, initial: pending.crop, link: pending.link });
            return;
        }
        if (pending?.original) {
            await this.portraitIntoPersonModal({ source: pending.original, initial: pending.crop, original: pending.original, fileName: pending.fileName,
                ...(pending.file ? { file: pending.file } : {}), ...(pending.originalMeta ? { originalMeta: pending.originalMeta } : {}) });
            return;
        }
        const stored = this.currentId ? DataManager.getPerson(this.currentId) : null;
        const origin = pending ? pending.origin ?? null
            : stored?.photo === photo && stored.photoSource ? portraitOriginOf(stored.photoSource) : null;
        const crop = pending ? pending.crop : stored?.photoSource ? portraitCropOf(stored.photoSource) : undefined;
        const image = stored && origin ? portraitOriginImage(stored, origin) : null;
        if (image && origin) {
            await this.portraitIntoPersonModal({ source: image, initial: crop, origin });
            return;
        }
        await this.portraitIntoPersonModal({
            source: photo,
            squareOnly: true,
            onChooseAgain: () => document.getElementById('input-photo')?.click(),
        });
    },

    /**
     * Open the portrait editor over the person dialog and put its portrait
     * into the preview (saved with the dialog). `origin`: cut from the
     * person's attachment or the couple's photo; `original`: a new file's
     * whole photo; neither (squareOnly): no source.
     */
    async portraitIntoPersonModal(opts: {
        source: string | Blob;
        initial?: PortraitCrop;
        origin?: PortraitOrigin;
        original?: string;
        fileName?: string;
        squareOnly?: boolean;
        onChooseAgain?: () => void;
        /** Another photo for a person with a portrait: Current → New. */
        replace?: boolean;
        /** A recrop of a new file still waiting for Save: the file and its original's identity (spec 108 K2.4). */
        file?: Blob;
        originalMeta?: MediaOriginal;
        /** A research's picture: it becomes the tree's file at the person (1121). */
        link?: PortraitFileLink;
        /** A group photo: the crop starts zoomed in (spec 178 §14). */
        zoom?: number;
        /** Other people's frames on the photo (spec 188 §6). */
        others?: PortraitOtherFrame[];
    }): Promise<void> {
        const current = this.photoModel.value;
        let result: Awaited<ReturnType<typeof openPortraitEditor>>;
        try {
            result = await openPortraitEditor({
                source: opts.source,
                squareOnly: opts.squareOnly,
                onChooseAgain: opts.onChooseAgain,
                steps: [{ person: this.personFromForm(), ...(opts.initial ? { initial: opts.initial } : opts.zoom ? { zoom: opts.zoom } : {}), ...(opts.replace && current ? { current } : {}),
                    ...(opts.others?.length ? { others: opts.others } : {}) }],
            });
        } catch (e) {
            console.error('Photo processing failed:', e);
            this.showAlert(strings.personModal.photoError, 'error');
            return;
        }
        const step = result?.steps[0];
        if (!result || !step) return;
        const original = result.original ?? opts.original;
        // A saved person: the portrait is written at once (spec 178 §13), one undo step; Cancel does not take it back.
        const savedId = this.currentId;
        if (savedId && DataManager.getPerson(savedId)) {
            await this.savePortraitFromDialog(savedId, step, original, opts);
            return;
        }
        // A person not saved yet: Save writes it, and a photo on its way no longer comes over it (spec 116 I2).
        setModelPhoto(this.photoModel, step.photo);
        this.showPhotoModel();
        const pending: PendingPortrait | null = opts.squareOnly ? null
            : opts.link ? { photo: step.photo, crop: step.crop, link: opts.link }
            : opts.origin ? { photo: step.photo, crop: step.crop, origin: opts.origin }
            : original ? { photo: step.photo, crop: step.crop, original, fileName: opts.fileName ?? '' }
            : null;
        this.pendingPortrait = pending;
        // The attachment named as the portrait's source shows its tag at once.
        this.renderAttachmentsList();
        // A new file: its original's identity, taken while the file is at hand, for a research that keeps it
        // (spec 108 K2.4) — put on the pending portrait when it is still the one waiting (Save may come first).
        const file = opts.file ?? (opts.source instanceof Blob ? opts.source : undefined);
        if (pending?.original && file) {
            const meta = opts.originalMeta ?? await this.preparePhotoOriginal(file, opts.fileName || (file instanceof File ? file.name : '') || 'photo.jpg', 'portrait');
            if (meta && this.pendingPortrait === pending) { pending.file = file; pending.originalMeta = meta; }
        }
    },

    /**
     * The editor's portrait of a saved person written at once (spec 178 §13):
     * a new file as the person's attachment, or the attachment / couple's
     * photo / research picture it is cut from, the portrait and its crop —
     * one undo step "portrait of {name}" with its pill. The dialog then holds
     * it as stored (Save does not write it again, Cancel keeps it) and says
     * "Portrait saved" under the photo.
     */
    async savePortraitFromDialog(personId: PersonId, step: { photo: string; crop: PortraitCrop }, original: string | undefined, opts: {
        source: string | Blob; origin?: PortraitOrigin; fileName?: string; squareOnly?: boolean;
        file?: Blob; originalMeta?: MediaOriginal; link?: PortraitFileLink;
    }): Promise<void> {
        if (!canEditPortrait(personId)) return;
        const fileName = opts.fileName || 'photo.jpg';
        // A new file's whole photo becomes the attachment; the file as it was is its original (spec 108 K2.4).
        const newFile = !opts.squareOnly && !opts.origin && !opts.link && !!original;
        const blob = newFile ? opts.file ?? (opts.source instanceof Blob ? opts.source : undefined) : undefined;
        const meta = blob ? opts.originalMeta ?? await this.preparePhotoOriginal(blob, opts.fileName || (blob instanceof File ? blob.name : '') || 'photo.jpg', 'portrait') : null;
        // The tree may have changed while the editor was open (another window, a sync).
        const now = DataManager.getPerson(personId);
        if (!now) {
            this.showToast(strings.portrait.personGone);
            return;
        }
        if (!canEditPortrait(personId)) return;
        let source: string | null = null;
        DataManager.runBatch(strings.undo.portrait(auditPersonName(now)), () => {
            let origin = opts.squareOnly ? null : opts.origin ?? null;
            if (opts.link) origin = linkPortraitFile(personId, opts.link);
            if (origin && !portraitOriginImage(now, origin)) origin = null;
            if (!origin && newFile && original) {
                const att = DataManager.addAttachment(personId, {
                    name: fileName,
                    mimeType: 'image/jpeg',
                    dataUrl: original,
                    sizeBytes: dataUrlByteSize(original),
                    ...(meta ? { original: meta } : {}),
                });
                if (att) origin = { attachmentId: att.id };
            }
            if (origin && 'attachmentId' in origin) {
                const att = DataManager.getMedia(origin.attachmentId);
                source = att ? att.title || att.name : null;
            }
            DataManager.updatePerson(personId, {
                photo: step.photo,
                photoSource: origin ? { ...origin, ...step.crop } : undefined,
            });
        });
        // The person's own portrait: one still on its way no longer comes over it (spec 116 I2).
        this.dropImageWait(personPhotoKey(personId));
        this.pendingPortrait = null;
        if (this.currentId === personId) {
            const stored = DataManager.getPerson(personId)?.photo;
            photoStored(this.photoModel, stored);
            if (this.personModalSnapshot) this.personModalSnapshot.photo = stored ?? '';
            this.portraitSavedNote = stored ? { photo: stored, file: source } : null;
            this.showPhotoModel();
            this.renderAttachmentsList();
        }
        if (blob && meta) await this.sendPortraitOriginal(personId, meta, blob);
    },

    /** "Portrait saved" under the photo while the preview shows the portrait saved from the dialog (spec 178 §13). */
    renderPortraitSavedNote(): void {
        const actions = document.querySelector('#person-modal .photo-actions');
        if (!actions) return;
        actions.querySelector('.photo-saved')?.remove();
        const note = this.portraitSavedNote;
        if (!note || !note.photo || this.photoModel.value !== note.photo) return;
        const P = strings.attachments;
        const line = document.createElement('div');
        line.className = 'photo-saved';
        line.setAttribute('role', 'status');
        const title = document.createElement('span');
        title.className = 'photo-saved-title';
        title.textContent = P.portraitSaved;
        const hint = document.createElement('span');
        hint.className = 'pm-date-hint photo-saved-hint';
        hint.textContent = note.file ? P.portraitSavedAs(note.file) : P.portraitSavedCrop;
        line.append(title, hint);
        actions.prepend(line);
    },

    /** The open dialog after an undo or redo: a portrait not changed in it follows the person's (spec 178 §13: Undo takes back the saved portrait). */
    personModalPhotoFollows(): void {
        const id = this.currentId;
        if (!id || !document.getElementById('person-modal')?.classList.contains('active')) return;
        const person = DataManager.getPerson(id);
        if (!person || !photoFollowsData(this.photoModel, person.photo)) return;
        if (this.personModalSnapshot) this.personModalSnapshot.photo = this.photoModel.value ?? '';
        this.showPhotoModel();
    },

    removePersonPhoto(): void {
        setModelPhoto(this.photoModel, undefined);
        this.showPhotoModel();
        // The Portrait tag leaves the source attachment (spec 107 §4).
        this.renderAttachmentsList();
    },

    /**
     * "+ house, since when" under the residence field: the residence event the
     * field shows, where its house and date are; with none, a new residence
     * event at the place typed in the field.
     */
    openResidenceEvent(): void {
        if (!this.currentId || DataManager.isPersonLocked(this.currentId)) return;
        const person = DataManager.getPerson(this.currentId);
        if (!person) return;
        const latest = this.latestQuickEvent(person, 'residence', 'place');
        if (latest) {
            this.showEditEventModal(latest.id);
        } else {
            const place = (document.getElementById('input-residence') as HTMLInputElement | null)?.value.trim() ?? '';
            this.showAddEventModal({ type: 'residence', place });
        }
        // The house is behind its own quiet link when empty: shown at once, it is what was asked for.
        const group = document.getElementById('event-details');
        if (group) {
            group.dataset.open = '1';
            refreshDetailGroup(group, offeredDetails('residence'));
        }
        (document.getElementById('input-event-date') as HTMLInputElement | null)?.focus();
    },

    /**
     * The newest event of the type whose given field is filled — the same one
     * the detailed card density shows, so the form edits what the user sees.
     * The denomination is the first one (spec 178 §17): the others stand in
     * the events, the field says how many.
     */
    latestQuickEvent(person: Person, type: QuickEventType, field: 'note' | 'place'): LifeEvent | null {
        const hits = (person.events ?? []).filter(e => e.type === type && e[field]?.trim());
        if (type === 'religion') return sortLifeEvents(hits)[0] ?? null;
        // The newest DATED one — an undated entry is not "the latest" (review).
        return newestLifeEvent(hits);
    },

    /**
     * The denomination field (spec 178 §17): the first religion event's value,
     * under it "and {n} more in the events" when the person has more of them.
     * The offer (the tree's values, then the common ones) is filled on the
     * field's first focus, not on every open.
     */
    fillReligionField(person: Person | null): void {
        const input = document.getElementById('input-religion') as HTMLInputElement | null;
        if (!input) return;
        const shown = person ? this.latestQuickEvent(person, 'religion', 'note') : null;
        input.value = shown?.note?.trim() ?? '';
        const all = (person?.events ?? []).filter(e => e.type === 'religion').length;
        const more = all - (shown ? 1 : 0);
        const hint = document.getElementById('religion-more');
        if (hint) {
            hint.hidden = more <= 0;
            hint.textContent = more > 0 ? strings.personModal.religionMore(more) : '';
        }
        const list = document.getElementById('religion-datalist');
        if (list) list.replaceChildren();
        if (!input.dataset.offerWired) {
            input.dataset.offerWired = '1';
            input.addEventListener('focus', () => {
                const box = document.getElementById('religion-datalist');
                if (!box || box.childElementCount > 0) return;
                box.replaceChildren(...eventValueOffer(DataManager.getData(), 'religion', strings.events.religionCommon)
                    .map(value => Object.assign(document.createElement('option'), { value })));
            });
        }
    },

    /**
     * The event list was edited while the form is open: bring the quick
     * occupation/residence fields (and their snapshot) up to date, unless the
     * user has typed into them — then their text wins on Save (review S1).
     */
    refreshQuickFieldsFromEvents(): void {
        if (!this.currentId || !this.personModalSnapshot) return;
        const person = DataManager.getPerson(this.currentId);
        if (!person) return;
        const snap = this.personModalSnapshot;
        const religionInput = document.getElementById('input-religion') as HTMLInputElement | null;
        if (religionInput) {
            const typed = religionInput.value;
            this.fillReligionField(person);
            // Typed into: its text wins on Save; untouched: it follows the events.
            if (typed !== snap.religion) religionInput.value = typed;
            else snap.religion = religionInput.value;
        }
        const occupationInput = document.getElementById('input-occupation') as HTMLInputElement | null;
        if (occupationInput && occupationInput.value === snap.occupation) {
            const value = this.latestQuickEvent(person, 'occupation', 'note')?.note?.trim() || '';
            occupationInput.value = value;
            snap.occupation = value;
        }
        const residenceInput = document.getElementById('input-residence') as HTMLInputElement | null;
        if (residenceInput && residenceInput.value === snap.residence) {
            const value = this.latestQuickEvent(person, 'residence', 'place')?.place?.trim() || '';
            residenceInput.value = value;
            snap.residence = value;
        }
    },

    /**
     * Keep the quick-entry event in sync with its form field: create it,
     * update the newest one, or remove it when the field was emptied. Other
     * events of the type (an occupation history) are left alone.
     */
    syncQuickEvent(personId: PersonId, type: QuickEventType, field: 'note' | 'place', value: string): void {
        const person = DataManager.getPerson(personId);
        if (!person) return;
        const latest = this.latestQuickEvent(person, type, field);
        if (!value) {
            if (latest) DataManager.removeLifeEvent(personId, latest.id);
            return;
        }
        if (!latest) {
            DataManager.addLifeEvent(personId, { type, [field]: value });
        } else if ((latest[field] ?? '').trim() !== value) {
            DataManager.updateLifeEvent(personId, latest.id, { [field]: value });
        }
    },

    /**
     * The house, cause and age of the birth and death (src/ui/event-details-ui.ts):
     * filled from the person, each group starting closed, the computed age
     * following the dates as they are typed.
     */
    fillPersonDetails(person: Person | null): void {
        for (const [inputId, key] of PERSON_DETAIL_FIELDS) {
            const input = document.getElementById(inputId) as HTMLInputElement | null;
            if (input) input.value = person?.[key] ?? '';
        }
        const readOnly = !!person && DataManager.isPersonLocked(person.id);
        resetDetailGroup(document.getElementById('name-details'), ['title'], readOnly);
        // The married surname: a fresh form has hidden no suggestion yet.
        this.marriedSuggestionDismissed = null;
        this.marriedSurnameOpened = !!person?.marriedSurname?.trim();
        // Which surname the person goes by: the person's own until chosen.
        this.primaryNameInitial = person?.marriedSurname?.trim() && isPrimaryName(person.primaryName) ? person.primaryName : undefined;
        this.primaryNameDraft = this.primaryNameInitial;
        this.setupMarriedSurname();
        this.refreshMarriedSurname();
        resetDetailGroup(document.getElementById('birth-details'), offeredDetails('birth'), readOnly);
        resetDetailGroup(document.getElementById('death-details'), offeredDetails('death'), readOnly);
        for (const id of ['input-death-age', 'input-birthdate', 'input-deathdate']) {
            const input = document.getElementById(id);
            if (!input || input.dataset.ageCheck) continue;
            input.dataset.ageCheck = '1';
            input.addEventListener('input', () => this.updateDeathAgeCheck());
        }
        this.updateDeathAgeCheck();
    },

    /** "Calculated 56–57 years" under the age at death, from the dates in the form. */
    updateDeathAgeCheck(): void {
        const val = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value ?? '';
        const person = this.currentId ? DataManager.getPerson(this.currentId) : null;
        const birth = normalizeDateInput(val('input-birthdate'));
        const death = normalizeDateInput(val('input-deathdate'));
        renderAgeCheck(document.getElementById('death-age-check'), val('input-death-age'),
            ageBirthDate(person, birth === null ? undefined : birth || null), death || undefined);
    },

    personDetailsSnapshot(): string {
        return PERSON_DETAIL_FIELDS
            .map(([inputId]) => (document.getElementById(inputId) as HTMLInputElement | null)?.value ?? '')
            .join('\u0000');
    },

    collectPersonDetails(): Pick<Person, typeof PERSON_DETAIL_FIELDS[number][1]> {
        const out: Partial<Record<typeof PERSON_DETAIL_FIELDS[number][1], string>> = {};
        for (const [inputId, key] of PERSON_DETAIL_FIELDS) {
            out[key] = (document.getElementById(inputId) as HTMLInputElement | null)?.value.trim() ?? '';
        }
        return out;
    },

    /**
     * The married surname field (spec 010, K1.1): right under the surname,
     * always there for a woman with a union and whenever it holds a value;
     * otherwise behind the quiet "+ married surname" link beside "+ title".
     * Under the empty field, the suggestion from the husband's surname (K3.1).
     */
    refreshMarriedSurname(): void {
        const row = document.getElementById('married-surname-row');
        const link = document.getElementById('married-surname-more');
        const input = document.getElementById('input-married-surname') as HTMLInputElement | null;
        if (!row || !link || !input) return;
        const person = this.currentId ? DataManager.getPerson(this.currentId) : null;
        const readOnly = !!person && DataManager.isPersonLocked(person.id);
        const female = (document.getElementById('input-gender') as HTMLSelectElement | null)?.value === 'female';
        const hasUnion = !!person && person.partnerships.length > 0;
        const filled = input.value.trim() !== '';
        // Once on screen it stays while the form is open (emptying it does not hide it mid-typing).
        if (filled) this.marriedSurnameOpened = true;
        const show = filled || (!readOnly && (this.marriedSurnameOpened || (female && hasUnion)));
        row.hidden = !show;
        link.hidden = show || readOnly;

        // The suggestion only under the empty field, the choice of the
        // surname in use only under the filled one: never both.
        const suggestion = show && !readOnly && !filled ? this.currentMarriedSuggestion() : null;
        // Which surname goes where (the maiden name holds the one from birth),
        // while a woman's married surname is still empty.
        const hint = document.getElementById('married-surname-hint');
        if (hint) hint.hidden = !(show && !readOnly && !filled && female);
        this.refreshPrimaryNameChoice(show && filled, readOnly);
        const chip = document.getElementById('married-suggestion');
        const main = document.getElementById('married-suggestion-main');
        const source = document.getElementById('married-suggestion-source');
        if (!chip || !main || !source) return;
        chip.hidden = !suggestion;
        if (!suggestion) return;
        const marker = '';
        main.innerHTML = this.escapeHtml(strings.person.suggestion(marker))
            .replace(marker, `<strong>${this.escapeHtml(suggestion.surname)}</strong>`);
        source.textContent = [
            strings.person.suggestionSource(shownName(suggestion.husband)),
            ...(suggestion.inNameVariants ? [strings.person.suggestionOtherForm] : []),
        ].join(' · ');
    },

    /**
     * The choice of the surname in use (Person.primaryName, spec 024, 192):
     * Birth | Married | Both under the filled married surname. Emptying the
     * field drops the choice (typed again, it starts at Married, as the person
     * shows then). The hint says what the choice made is for: after a divorce,
     * or with Both, that both make one official name and where another second
     * surname goes (K1.9). A locked person sees it, disabled, without a hint.
     */
    refreshPrimaryNameChoice(visible: boolean, readOnly: boolean): void {
        const box = document.getElementById('primary-name-choice');
        if (!box) return;
        if (!visible && !readOnly) {
            const input = document.getElementById('input-married-surname') as HTMLInputElement | null;
            if (input && !input.value.trim()) this.primaryNameDraft = undefined;
        }
        box.hidden = !visible;
        const active = this.primaryNameDraft ?? 'married';
        box.querySelectorAll<HTMLButtonElement>('.segment-btn[data-primary]').forEach(btn => {
            const on = btn.dataset.primary === active;
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-checked', String(on));
            btn.tabIndex = on ? 0 : -1;
            btn.disabled = readOnly;
        });
        const hint = document.getElementById('primary-name-hint');
        if (hint) hint.hidden = readOnly || active === 'both';
        const bothHint = document.getElementById('primary-name-both-hint');
        if (bothHint) bothHint.hidden = readOnly || active !== 'both';
    },

    /** Choose the surname in use in the open form (said outright, Married too). */
    choosePrimaryName(value: PrimaryName, focus = false): void {
        const person = this.currentId ? DataManager.getPerson(this.currentId) : null;
        if (person && DataManager.isPersonLocked(person.id)) return;
        this.primaryNameDraft = value;
        this.refreshPrimaryNameChoice(true, false);
        if (focus) document.querySelector<HTMLButtonElement>(`#primary-name-choice .segment-btn[data-primary="${value}"]`)?.focus();
        this.updatePersonModalName();
    },

    /** Wire the Birth | Married | Both radios once: click, ←/→ and Space (listeners survive reopening). */
    setupPrimaryNameChoice(): void {
        const box = document.getElementById('primary-name-choice');
        if (!box || box.dataset.wired) return;
        box.dataset.wired = '1';
        box.querySelectorAll<HTMLButtonElement>('.segment-btn[data-primary]').forEach(btn => {
            const value = btn.dataset.primary;
            if (!isPrimaryName(value)) return;
            btn.addEventListener('click', () => this.choosePrimaryName(value));
            btn.addEventListener('keydown', (e: KeyboardEvent) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    // The next option that way, round at the ends (as radios do).
                    const order: PrimaryName[] = ['birth', 'married', 'both'];
                    const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
                    this.choosePrimaryName(order[(order.indexOf(value) + step + order.length) % order.length], true);
                } else if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault();
                    this.choosePrimaryName(value);
                }
            });
        });
    },

    /** The suggestion for the form as it is now (sex, surnames, spellings as typed), or null. */
    currentMarriedSuggestion(): MarriedSurnameSuggestion | null {
        const person = this.currentId ? DataManager.getPerson(this.currentId) : null;
        if (!person) return null;
        const val = (id: string) => (document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null)?.value ?? '';
        const gender = val('input-gender');
        return suggestMarriedSurname(DataManager.getData(), person.id, {
            gender: isGender(gender) ? gender : 'unknown',
            lastName: val('input-lastname'),
            marriedSurname: val('input-married-surname'),
            dismissed: this.marriedSuggestionDismissed ?? person.dismissedMarriedSuggestion,
            nameVariants: NameFormsUI.values(),
        });
    },

    /** Wire the married surname's link, suggestion and phone scrolling once (listeners survive reopening). */
    setupMarriedSurname(): void {
        const input = document.getElementById('input-married-surname') as HTMLInputElement | null;
        if (!input || input.dataset.marriedWired) return;
        input.dataset.marriedWired = '1';
        this.setupPrimaryNameChoice();
        const refresh = () => this.refreshMarriedSurname();
        for (const id of ['input-married-surname', 'input-lastname', 'name-forms-rows']) {
            document.getElementById(id)?.addEventListener('input', refresh);
        }
        const link = document.getElementById('married-surname-more');
        if (link) link.onclick = () => {
            this.marriedSurnameOpened = true;
            this.refreshMarriedSurname();
            input.focus();
        };
        const use = document.getElementById('married-suggestion-use');
        if (use) use.onclick = () => {
            const suggestion = this.currentMarriedSuggestion();
            if (!suggestion) return;
            input.focus();
            // Typed into the field as an edit, so Ctrl/⌘Z in the field takes it back.
            const typed = typeof document.execCommand === 'function'
                && document.execCommand('insertText', false, suggestion.surname);
            if (!typed || input.value !== suggestion.surname) {
                input.value = suggestion.surname;
                input.dispatchEvent(new Event('input', { bubbles: true }));
            }
            const end = input.value.length;
            input.setSelectionRange(end, end);
        };
        const dismiss = document.getElementById('married-suggestion-dismiss');
        if (dismiss) dismiss.onclick = () => {
            const suggestion = this.currentMarriedSuggestion();
            if (!suggestion) return;
            // Kept with the person when the form is saved; gone from the form now.
            this.marriedSuggestionDismissed = suggestion.surname;
            this.refreshMarriedSurname();
            // Keyboard focus stays in the form; a tap does not raise the keyboard.
            if (!window.matchMedia('(pointer: coarse)').matches) input.focus();
        };
        this.keepMarriedSurnameAboveKeyboard(input);
    },

    /**
     * Phone: the focused married surname sits in the upper third of what the
     * on-screen keyboard leaves visible, with its suggestion right under it,
     * above the keyboard. The dialog's own scroll moves (scrollTop), not the
     * page (scrollIntoView would also scroll the page behind the dialog).
     */
    keepMarriedSurnameAboveKeyboard(input: HTMLInputElement): void {
        const vv = window.visualViewport;
        const place = () => {
            if (document.activeElement !== input || !isPhoneBar()) return;
            const scroller = scrollParentOf(input);
            if (!scroller) return;
            const viewTop = vv?.offsetTop ?? 0;
            const height = vv?.height ?? window.innerHeight;
            // The dialog's own header stays on top: the visible part of the scroll starts under it.
            const from = Math.max(scroller.getBoundingClientRect().top, viewTop);
            const top = input.getBoundingClientRect().top;
            // Room for the field's label above it.
            const want = from + 32;
            // Already in the upper third, under the header: leave it.
            if (top >= want && top - viewTop <= height / 3) return;
            scroller.scrollTop += top - want;
        };
        input.addEventListener('focus', () => {
            place();
            // The keyboard opens after the focus: place again once the visible area shrinks.
            vv?.addEventListener('resize', place);
        });
        input.addEventListener('blur', () => vv?.removeEventListener('resize', place));
    },

    /**
     * Save. `continue` ("Save and continue", spec 200 §2): the new person is
     * saved in the same way and one undo step, then the window stays open and
     * edits it.
     */
    savePerson(opts?: { continue?: boolean }): void {
        // The tree is being replaced (a load of the research's version): the edit waits, the dialog stays (§2.6).
        if (TreeEditLock.refuse()) return;
        // A sex still to be guessed from a name typed just now is guessed before the save.
        if (this.currentId === null) flushGenderGuess(PERSON_GENDER_IDS);
        const firstNameInput = document.getElementById('input-firstname') as HTMLInputElement;
        const lastNameInput = document.getElementById('input-lastname') as HTMLInputElement;
        const genderSelect = document.getElementById('input-gender') as HTMLSelectElement;
        const birthDateInput = document.getElementById('input-birthdate') as HTMLInputElement;
        const birthPlaceInput = document.getElementById('input-birthplace') as HTMLInputElement;
        const deathDateInput = document.getElementById('input-deathdate') as HTMLInputElement;
        const deathPlaceInput = document.getElementById('input-deathplace') as HTMLInputElement;
        const notesInput = document.getElementById('input-notes') as HTMLTextAreaElement;

        const firstName = firstNameInput?.value.trim() || '';
        const lastName = lastNameInput?.value.trim() || '';
        const gender: Gender = isGender(genderSelect?.value) ? genderSelect.value as Gender : 'unknown';
        const birthDate = normalizeDateInput(birthDateInput?.value || '');
        const birthPlace = birthPlaceInput?.value.trim() || '';
        const deathDate = normalizeDateInput(deathDateInput?.value || '');
        const deathPlace = deathPlaceInput?.value.trim() || '';
        const notes = notesInput?.value.trim() || '';
        // The other forms of the name with their kinds (spec 178 §18).
        const formsHolder: Pick<Person, 'nameVariants' | 'nameFormKinds'> = {};
        setNameForms(formsHolder, NameFormsUI.read());
        const nameVariants = formsHolder.nameVariants ?? [];
        const nameFormKinds = formsHolder.nameFormKinds ?? {};
        const refn = (document.getElementById('input-refn') as HTMLInputElement | null)?.value.trim() || '';
        const question = (document.getElementById('input-question') as HTMLInputElement | null)?.value.trim() || '';
        // The contact: addresses separated by commas, semicolons or spaces.
        const emails = emailsFromInput((document.getElementById('input-emails') as HTMLInputElement | null)?.value ?? '');
        const occupation = (document.getElementById('input-occupation') as HTMLInputElement | null)?.value.trim() || '';
        const residence = (document.getElementById('input-residence') as HTMLInputElement | null)?.value.trim() || '';
        const religion = (document.getElementById('input-religion') as HTMLInputElement | null)?.value.trim() || '';
        // Explicit alive/deceased override; a death date already implies deceased.
        // The box opens showing the HEURISTIC status, so only a real toggle is
        // an explicit statement — writing it on every save froze a guess
        // forever (review S2).
        const deceasedChecked = (document.getElementById('input-is-deceased') as HTMLInputElement)?.checked || false;
        const deceasedToggled = !!this.personModalSnapshot && deceasedChecked !== this.personModalSnapshot.deceased;
        // The dialog's portrait (never what the preview shows): written only when changed here, so a
        // photo still on its way is neither emptied nor overwritten with the older one (spec 116 I2).
        const photo = this.photoModel.value;
        const photoFields = photoSaveFields(this.photoModel);
        // A portrait from the editor: its original goes to the attachments, the portrait names it.
        const pendingPortrait = this.pendingPortraitFor(photo);

        if (birthDate === null || deathDate === null) {
            // No window: the field that cannot be read takes the focus, its sentence under it (spec 178 §11).
            if (focusFirstInvalidDate(document.getElementById('person-modal'))) return;
            this.clearDialogStack();
            this.pushDialog('person-modal');
            this.showAlert(strings.personModal.invalidDate, 'warning');
            return;
        }

        // A name is required when adding AND when editing — emptying both on
        // an existing person left a nameless card (placeholders keep "?").
        const editedPlaceholder = !!this.currentId && !!DataManager.getPerson(this.currentId)?.isPlaceholder;
        if (!firstName && !lastName && !editedPlaceholder) {
            this.clearDialogStack();
            this.pushDialog('person-modal');
            // Back in the form, the first name takes the focus (audit of 16. 12. 2026, point 7).
            void this.showAlert(strings.personModal.enterName, 'warning')
                .then(() => focusAfterAlert('person-modal', () => document.getElementById('input-firstname')));
            return;
        }

        // Only now: a save refused above keeps the photo's original for the next one.
        this.pendingPortrait = null;
        let createdFirstId: PersonId | null = null;
        const snapshot = this.personModalSnapshot;

        if (this.currentId) {
            // Update existing — person fields and quick events are ONE undo step.
            const id = this.currentId;
            // A satellite's edit carries the form: refused by the main window, the dialog opens again with it (spec 079 §3.4).
            const modalEl = document.getElementById('person-modal');
            const draft: PersonDraft | null = DataManager.isWindowCopy() && modalEl
                ? { kind: 'person', tree: DataManager.getCurrentTreeId() ?? '', personId: id, fields: readFormFields(modalEl) }
                : null;
            DataManager.runWithEditContext(draft, () => DataManager.runBatch(() => strings.undo.editPerson(auditPersonName(DataManager.getPerson(id))), () => {
                DataManager.updatePerson(id, {
                    firstName,
                    lastName,
                    gender,
                    birthDate,
                    birthPlace,
                    deathDate,
                    deathPlace,
                    ...this.collectPersonDetails(),
                    // The surname in use only when the form changed it (absent
                    // keeps the person's; the core drops it with the married surname).
                    ...(this.primaryNameDraft !== this.primaryNameInitial ? { primaryName: this.primaryNameDraft } : {}),
                    // The suggestion hidden with × is not offered again (app-local).
                    ...(this.marriedSuggestionDismissed ? { dismissedMarriedSuggestion: this.marriedSuggestionDismissed } : {}),
                    notes,
                    nameVariants,
                    nameFormKinds,
                    refn,
                    question,
                    emails,
                    // A death date implies deceased; otherwise only a toggle speaks.
                    ...(deathDate ? { isDeceased: undefined }
                        : deceasedToggled ? { isDeceased: deceasedChecked } : {}),
                    ...photoFields,
                    ...this.attachPendingPortrait(id, pendingPortrait),
                    story: this.collectStory(DataManager.getPerson(id)?.story)
                });
                // Only a quick field the user actually changed touches the
                // events — an untouched one may be older than the event list.
                if (!snapshot || occupation !== snapshot.occupation.trim()) {
                    this.syncQuickEvent(id, 'occupation', 'note', occupation);
                }
                if (!snapshot || residence !== snapshot.residence.trim()) {
                    this.syncQuickEvent(id, 'residence', 'place', residence);
                }
                if (!snapshot || religion !== snapshot.religion.trim()) {
                    this.syncQuickEvent(id, 'religion', 'note', religion);
                }
            }));
        } else {
            // Create new — create + details + quick events are ONE undo step.
            const story = this.collectStory(undefined);
            const newPerson = DataManager.runBatch(null, () => {
                const details = this.collectPersonDetails();
                // The titles and the married surname with the name, so the undo step says it as the card does.
                const created = DataManager.createPerson({
                    firstName, lastName, gender, titleBefore: details.titleBefore, titleAfter: details.titleAfter,
                    marriedSurname: details.marriedSurname,
                    ...(details.marriedSurname && this.primaryNameDraft ? { primaryName: this.primaryNameDraft } : {}),
                });
                // Update with extended info if provided
                if (birthDate || birthPlace || deathDate || deathPlace || notes || refn || question || emails.length > 0
                    || photoFields.photo || story || nameVariants.length > 0 || (deceasedChecked && !deathDate)
                    || Object.values(details).some(Boolean)) {
                    DataManager.updatePerson(created.id, {
                        birthDate,
                        birthPlace,
                        deathDate,
                        deathPlace,
                        ...details,
                        notes,
                        nameVariants,
                        nameFormKinds,
                        refn,
                        question,
                        emails,
                        // Ticked while adding = known to be deceased (was ignored).
                        ...(deceasedChecked && !deathDate ? { isDeceased: true } : {}),
                        ...photoFields,
                        ...this.attachPendingPortrait(created.id, pendingPortrait),
                        story
                    });
                }
                // Register-style quick entry: "Jan Novák, blacksmith of Lipany".
                if (occupation) DataManager.addLifeEvent(created.id, { type: 'occupation', note: occupation });
                if (residence) DataManager.addLifeEvent(created.id, { type: 'residence', place: residence });
                if (religion) DataManager.addLifeEvent(created.id, { type: 'religion', note: religion });
                return created;
            });
            // A person added from the toolbar has no relatives yet — the form
            // cannot offer relationships, because there was nobody to relate
            // until Save. Rather than leaving them floating (the tree's own
            // statistics call that "linked to nobody"), offer the family wizard,
            // which is where relatives get added. Non-blocking, auto-dismisses.
            createdFirstId = newPerson.id;
        }
        photoSaved(this.photoModel);

        if (createdFirstId && opts?.continue) {
            this.continueAsEdit(createdFirstId, pendingPortrait);
            this.refreshSearch();
            return;
        }
        // Closing a window that stayed open after its first Save shows the person itself (forceCloseModal).
        const continued = !!this.continuedNew;
        this.forceCloseModal();
        // A new person on its own: the focus on it, its card lit, "Show" on its undo pill (spec 178 §12).
        if (createdFirstId) this.revealAdded([createdFirstId], null);
        else if (!continued) TreeRenderer.render();
        // The toolbar picker caches the person list — without this, a person
        // added or renamed here is unfindable until an import or tree switch.
        this.refreshSearch();

        // Saved past the duplicate hint: the undo pill offers the merge too (spec 178 §10).
        if (createdFirstId) this.offerDuplicateMerge('person', createdFirstId);
        // After the very first person, offer to add the rest of the family — as
        // a non-blocking action toast, so it never interrupts other flows.
        if (createdFirstId) this.showFamilyOffer(createdFirstId);
    },

    /**
     * Under the Family section (real links only): what the view shows of the
     * person "linked in the view only", each with "Unlink" (the row goes, the
     * tree is drawn again; the form stays as it is).
     */
    renderPersonViewLinkRows(personId: PersonId): void {
        const host = document.getElementById('pm-view-links');
        if (!host) return;
        host.innerHTML = this.personViewLinkRowsHtml(personId);
        host.hidden = !host.innerHTML;
        host.querySelectorAll<HTMLButtonElement>('.pm-view-link-unlink').forEach(btn => {
            btn.onclick = async () => {
                if (await this.viewLinkUnlink(btn.dataset.viewHypo ?? '', { near: btn })) this.renderPersonViewLinkRows(personId);
            };
        });
    },

    async confirmDelete(personId: PersonId, parentDialogId?: string): Promise<void> {
        const person = DataManager.getPerson(personId);
        if (!person) return;

        // Setup dialog stack if there's a parent dialog
        this.clearDialogStack();
        if (parentDialogId) {
            this.pushDialog(parentDialogId);
        }

        const confirmed = await this.confirmDeletePersonDialog(personId);

        if (confirmed) {
            // Deleted on purpose: the window does not turn back into a new person.
            if (this.continuedNew?.id === personId) this.dropContinued();
            DataManager.deletePerson(personId);
            if (parentDialogId) {
                document.getElementById(parentDialogId)?.classList.remove('active');
            }
            TreeRenderer.render();
            this.refreshSearch();
        }
        // If not confirmed, parent dialog stays open (returnToParentDialog handles it)
    },

    async deletePerson(): Promise<void> {
        if (!this.currentId) return;
        const personId = this.currentId;
        await this.confirmDelete(personId, 'person-modal');
        // Cancelled: the window goes on editing the person.
        if (DataManager.getPerson(personId)) return;
        this.currentId = null;
        this.restoreStashedWindow();
    },

    mergePersonFromModal(): void {
        if (!this.currentId) return;
        const personId = this.currentId;
        // Setup dialog stack: person-modal -> person-merge-modal
        this.clearDialogStack();
        this.pushDialog('person-modal');
        this.closeDialogById('person-modal');
        this.pushDialog('person-merge-modal');
        // Keep currentId so we can return to edit modal
        this.showPersonMergeDialog(personId);
    },

    closeModal(): void {
        if (this.hasPersonModalChanges()) {
            this.showPersonUnsavedChangesDialog();
            return;
        }
        this.forceCloseModal();
    },

    /**
     * The person dialog's edit the main window refused (spec 079 §3.4): the
     * fresh tree is in; the dialog opens again for that person with the fields
     * as they were typed and the conflict said at its top. Save sends a new
     * edit. False when the person is not in this tree.
     */
    reopenPersonDraft(draft: PersonDraft): boolean {
        const id = draft.personId as PersonId;
        if (DataManager.getCurrentTreeId() !== draft.tree || !DataManager.getPerson(id)) return false;
        this.showEditPersonModal(id);
        const modal = document.getElementById('person-modal');
        if (!modal?.classList.contains('active')) return false;
        writeFormFields(modal, draft.fields);
        const header = modal.querySelector('.pm-header');
        if (header) {
            const notice = document.createElement('p');
            notice.className = 'form-notice pm-window-conflict';
            notice.setAttribute('role', 'alert');
            notice.textContent = strings.win.editConflict;
            header.after(notice);
        }
        return true;
    },

    forceCloseModal(): void {
        document.querySelectorAll('#person-modal .pm-window-conflict').forEach(n => n.remove());
        this.closePersonModalRodMenu();
        this.closePortraitPicker(false, 'dialog');
        this.resetAttachmentRows();
        this.portraitSavedNote = null;
        this.closeResearchConflictPanel({ focus: false });
        this.closeLifelineHistoryPopups();
        this.dropLifelineHistoryToastLift();
        document.getElementById('person-modal')?.classList.remove('active');
        this.currentId = null;
        this.personModalSnapshot = null;
        const continued = this.continuedNew;
        this.continuedNew = null;
        // Opened from the context menu the modal is on the dialog stack; a
        // stale entry would keep swallowing Escape and keyboard shortcuts.
        if (this.dialogStack[this.dialogStack.length - 1] === 'person-modal') {
            this.dialogStack.pop();
        }
        // Saved with "Save and continue": shown in the tree now; and back to the window it was added from.
        if (continued) this.finishContinued(continued);
        this.restoreStashedWindow();
    },

    /**
     * Check if person modal form has unsaved changes compared to snapshot
     */
    hasPersonModalChanges(hidden = false): boolean {
        if (!this.personModalSnapshot) return false;
        // Only check if the modal is actually visible (`hidden`: also while another dialog is over it)
        const modal = document.getElementById('person-modal');
        if (!modal || (!hidden && !modal.classList.contains('active'))) return false;

        const s = this.personModalSnapshot;
        const firstName = (document.getElementById('input-firstname') as HTMLInputElement)?.value || '';
        const lastName = (document.getElementById('input-lastname') as HTMLInputElement)?.value || '';
        const gender = (document.getElementById('input-gender') as HTMLSelectElement)?.value || 'unknown';
        const birthDate = (document.getElementById('input-birthdate') as HTMLInputElement)?.value || '';
        const birthPlace = (document.getElementById('input-birthplace') as HTMLInputElement)?.value || '';
        const deathDate = (document.getElementById('input-deathdate') as HTMLInputElement)?.value || '';
        const deathPlace = (document.getElementById('input-deathplace') as HTMLInputElement)?.value || '';
        const notes = (document.getElementById('input-notes') as HTMLTextAreaElement)?.value || '';
        const refn = (document.getElementById('input-refn') as HTMLInputElement)?.value || '';
        const question = (document.getElementById('input-question') as HTMLInputElement)?.value || '';
        const emails = (document.getElementById('input-emails') as HTMLInputElement | null)?.value || '';
        const occupation = (document.getElementById('input-occupation') as HTMLInputElement | null)?.value || '';
        const residence = (document.getElementById('input-residence') as HTMLInputElement | null)?.value || '';
        const religion = (document.getElementById('input-religion') as HTMLInputElement | null)?.value || '';
        const nameVariants = NameFormsUI.snapshot();
        const deceased = (document.getElementById('input-is-deceased') as HTMLInputElement | null)?.checked ?? false;
        const story = this.storySnapshot();

        return firstName !== s.firstName || lastName !== s.lastName || gender !== s.gender
            || birthDate !== s.birthDate || birthPlace !== s.birthPlace
            || deathDate !== s.deathDate || deathPlace !== s.deathPlace
            || notes !== s.notes || refn !== s.refn || question !== s.question || emails !== s.emails
            || occupation !== s.occupation || residence !== s.residence || religion !== s.religion
            || nameVariants !== s.nameVariants || deceased !== s.deceased || photoChanged(this.photoModel, s.photo)
            || story.storyTitle !== s.storyTitle || story.storyText !== s.storyText
            || this.personDetailsSnapshot() !== s.details
            // A suggestion hidden with × is kept only by saving.
            || this.marriedSuggestionDismissed !== null
            || this.primaryNameDraft !== this.primaryNameInitial;
    },

    /**
     * The open edit form after the person's data changed under it (the
     * research's version loaded after a conflict was decided): each field not
     * edited in the form since it opened takes the value now; one edited
     * keeps what was typed (still unsaved, against the new value). The
     * conflicts' tags follow.
     */
    syncPersonFormWithData(): void {
        const modal = document.getElementById('person-modal');
        const id = this.currentId;
        const snap = this.personModalSnapshot;
        const person = id ? DataManager.getPerson(id) : null;
        if (!modal?.classList.contains('active') || !id || !snap || !person) return;
        const fields: [string, 'firstName' | 'lastName' | 'gender' | 'birthDate' | 'birthPlace' | 'deathDate' | 'deathPlace', string][] = [
            ['input-firstname', 'firstName', person.isPlaceholder ? '' : person.firstName],
            ['input-lastname', 'lastName', person.lastName],
            ['input-gender', 'gender', person.gender],
            ['input-birthdate', 'birthDate', formatDateForInput(person.birthDate)],
            ['input-birthplace', 'birthPlace', person.birthPlace || ''],
            ['input-deathdate', 'deathDate', formatDateForInput(person.deathDate)],
            ['input-deathplace', 'deathPlace', person.deathPlace || ''],
        ];
        for (const [inputId, key, value] of fields) {
            const input = document.getElementById(inputId) as HTMLInputElement | HTMLSelectElement | null;
            if (input && input.value === snap[key]) input.value = value;
            snap[key] = value;
        }
        const before = snap.details.split('\u0000');
        PERSON_DETAIL_FIELDS.forEach(([inputId, key], i) => {
            const input = document.getElementById(inputId) as HTMLInputElement | null;
            if (input && input.value === (before[i] ?? '')) input.value = person[key] ?? '';
        });
        snap.details = PERSON_DETAIL_FIELDS.map(([, key]) => person[key] ?? '').join('\u0000');
        if (person.marriedSurname?.trim()) this.marriedSurnameOpened = true;
        // The surname in use likewise: an untouched choice takes the new value.
        const primaryNow = person.marriedSurname?.trim() && isPrimaryName(person.primaryName) ? person.primaryName : undefined;
        if (this.primaryNameDraft === this.primaryNameInitial) this.primaryNameDraft = primaryNow;
        this.primaryNameInitial = primaryNow;
        // A portrait not changed in the dialog follows the data too.
        if (photoFollowsData(this.photoModel, person.photo)) {
            snap.photo = this.photoModel.value ?? '';
            this.showPhotoModel();
        }
        this.syncGenderSegment();
        this.refreshMarriedSurname();
        this.updateBirthEstimate(person);
        this.updateDeathAgeCheck();
        this.updatePersonModalHeader(person, person.isPlaceholder ? strings.personModal.completeTitle : strings.personModal.editTitle);
        this.renderEventsList();
        this.markResearchConflicts(id);
        this.renderPersonReliability(id);
    },

    /**
     * Show unsaved changes dialog for person modal
     */
    showPersonUnsavedChangesDialog(): void {
        const modal = document.getElementById('confirmation-modal');
        const titleEl = document.getElementById('confirm-title');
        const messageEl = document.getElementById('confirm-message');
        const buttonsEl = document.getElementById('confirm-buttons');
        const optionsEl = document.getElementById('confirm-options');

        if (!modal || !titleEl || !messageEl || !buttonsEl) return;

        modal.className = 'modal-overlay dialog-warning';
        // Not a promise dialog — drop any stale Escape handler of one.
        this.confirmEscape = null;
        titleEl.innerHTML = `<span class="dialog-dot"></span>${strings.relationships.unsavedTitle}`;
        messageEl.textContent = this.personUnsavedMessage();
        if (optionsEl) optionsEl.innerHTML = '';

        buttonsEl.innerHTML = `
            <button class="secondary" id="confirm-stay-btn">${strings.relationships.unsavedStay}</button>
            <button class="secondary" id="confirm-discard-btn">${strings.relationships.unsavedDiscard}</button>
            <button class="primary" id="confirm-save-btn">${strings.relationships.unsavedSave}</button>
        `;

        const closeConfirm = () => { modal.classList.remove('active'); };

        document.getElementById('confirm-stay-btn')!.onclick = () => { closeConfirm(); };
        document.getElementById('confirm-discard-btn')!.onclick = () => { closeConfirm(); this.forceCloseModal(); };
        document.getElementById('confirm-save-btn')!.onclick = () => { closeConfirm(); this.savePerson(); };

        modal.onclick = (e) => { if (e.target === modal) closeConfirm(); };
        modal.classList.add('active');
    },

    /**
     * The same Save & Close | Discard | Stay question for the smaller editors
     * (event, source, a new relative) opened on top of another dialog.
     * `saveLabel` names the keeping action where it is no plain save (Add).
     */
    showUnsavedEditorDialog(message: string, onSave: () => void, onDiscard: () => void, saveLabel?: string): void {
        const modal = document.getElementById('confirmation-modal');
        const titleEl = document.getElementById('confirm-title');
        const messageEl = document.getElementById('confirm-message');
        const buttonsEl = document.getElementById('confirm-buttons');
        const optionsEl = document.getElementById('confirm-options');
        if (!modal || !titleEl || !messageEl || !buttonsEl) return;

        modal.className = 'modal-overlay dialog-warning';
        this.confirmEscape = null;
        titleEl.innerHTML = `<span class="dialog-dot"></span>${strings.relationships.unsavedTitle}`;
        messageEl.textContent = message;
        if (optionsEl) optionsEl.innerHTML = '';
        buttonsEl.innerHTML = `
            <button class="secondary" id="confirm-stay-btn">${strings.relationships.unsavedStay}</button>
            <button class="secondary" id="confirm-discard-btn">${strings.relationships.unsavedDiscard}</button>
            <button class="primary" id="confirm-save-btn">${this.escapeHtml(saveLabel ?? strings.relationships.unsavedSave)}</button>
        `;
        const closeConfirm = () => { modal.classList.remove('active'); };
        document.getElementById('confirm-stay-btn')!.onclick = () => { closeConfirm(); };
        document.getElementById('confirm-discard-btn')!.onclick = () => { closeConfirm(); onDiscard(); };
        document.getElementById('confirm-save-btn')!.onclick = () => { closeConfirm(); onSave(); };
        modal.onclick = (e) => { if (e.target === modal) closeConfirm(); };
        modal.classList.add('active');
    },
});

/** An empty tree: no person in it yet (stops at the first one, no pass over a big tree). */
function treeHasNoPerson(): boolean {
    for (const _ in DataManager.getData().persons) return false;
    return true;
}
