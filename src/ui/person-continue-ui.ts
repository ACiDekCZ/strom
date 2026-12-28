/**
 * The person window that stays open after its first Save (spec 200):
 *
 * - "Save and continue" in New person: the person is saved as with Save (one
 *   undo step), the same window then edits it and its header says "Person
 *   saved · Undo". Undo — here or anywhere — turns it back into New person
 *   with everything filled in, the photo too.
 * - "Add and continue" in Add parent / partner / child / sibling: the
 *   relative with the link (and the wedding) is one undo step, then the
 *   relative's own edit window opens. What it was opened over (the
 *   relationships panel, another person's window under it, their unsaved
 *   changes) waits in a stash and comes back when the relative's closes.
 * - the photo circle of a new person and of a new relative: a click, a
 *   picture dropped on it or pasted while it has the focus.
 */

import type { Gender, PartnershipId, Person, PersonId, RelationContext, RelationType } from '../types.js';
import { DataManager } from '../data.js';
import { TreeRenderer } from '../renderer.js';
import { strings } from '../strings.js';
import { uiModule } from './module.js';
import { isGender, GENDERS } from '../model-values.js';
import { normalizeDateInput } from '../dates.js';
import { personInitials } from '../initials.js';
import { imageLoads } from '../image-loads.js';
import { imgSrcAttr } from '../image-src.js';
import { setNameForms, type NameForm } from '../name-forms.js';
import { NameFormsUI } from './name-forms-ui.js';
import { readFormFields, writeFormFields, type DraftField } from '../windows/window-drafts.js';
import { shownNameOrEmpty } from '../person-name.js';
import { holdPhotoModel, releasePhotoModel, setModelPhoto, type PhotoModel } from './person-photo-model.js';
import { openPortraitEditor } from './portrait-editor.js';
import type { PendingPortrait } from './portrait-actions-ui.js';
import { CAMERA_BADGE, PERSON_DETAIL_FIELDS } from './person-modal.js';
import { duplicateCandidate, setDuplicateCandidate } from './duplicate-suggest.js';
import { PERSON_GENDER_IDS, RELATION_GENDER_IDS } from './gender-guess.js';
import { shortcutKeys } from './relation-modal.js';
import { onAllDialogsClosed } from './dialog-focus.js';
import type { UIClass } from './index.js';

type Fields = Record<string, DraftField>;
type RelContext = RelationContext & { includePartner?: PersonId };

/** The person the open window was just created with, by one of the two "… and continue". */
export interface ContinuedPerson {
    id: PersonId;
    /** The undo step that created it: "Undo" is offered while it is the last one. */
    seq: number | null;
    /** The person the duplicate hint pointed at when it was saved (offered for a merge at the close). */
    candidate: PersonId | null;
    /** The portrait as chosen, its source, and the same portrait as the tree stores it. */
    photo: string | undefined;
    pending: PendingPortrait | null;
    stored: PhotoModel;
    /** A new relative: the short window as it was filled in. */
    kin: { context: RelContext; fields: Fields; boxes: boolean[]; ends: [string, string][] } | null;
    /** "More details" was open in the new person's form. */
    extended: boolean;
}

/** What a relative's window was opened over. */
export interface StashedWindow {
    stack: string[];
    person: {
        id: PersonId;
        fields: Fields;
        forms: NameForm[];
        snapshot: NonNullable<UIClass['personModalSnapshot']>;
        primaryDraft: UIClass['primaryNameDraft'];
        primaryInitial: UIClass['primaryNameInitial'];
        dismissed: string | null;
        photo: PhotoModel;
        scroll: number;
        dirty: boolean;
        continued: ContinuedPerson | null;
    } | null;
    panel: {
        personId: PersonId;
        returnTo: PersonId | null;
        pending: UIClass['pendingPartnershipChanges'];
        order: PartnershipId[] | null;
        manual: boolean | null;
        unions: Set<PartnershipId> | null;
        relationType: RelationType;
    } | null;
}

/** The main fields and the value each had when the window opened: only those typed in are put back. */
const SNAPSHOT_FIELDS = {
    'input-firstname': 'firstName', 'input-lastname': 'lastName', 'input-gender': 'gender',
    'input-birthdate': 'birthDate', 'input-birthplace': 'birthPlace', 'input-deathdate': 'deathDate',
    'input-deathplace': 'deathPlace', 'input-notes': 'notes', 'input-refn': 'refn', 'input-question': 'question',
    'input-emails': 'emails', 'input-occupation': 'occupation', 'input-residence': 'residence',
    'input-religion': 'religion', 'input-story-title': 'storyTitle', 'input-story': 'storyText',
} as const;

/** The relative's short window ← the edit window: what both have. */
const KIN_FIELDS = ['firstname', 'lastname', 'gender', 'birthdate', 'birthplace', 'deathdate', 'deathplace', 'is-deceased'];

const el = <T extends HTMLElement = HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;
const isOpen = (id: string): boolean => !!el(id)?.classList.contains('active');
const scrollBox = (): HTMLElement | null => document.querySelector<HTMLElement>('#person-modal .pm-modal > .modal-content');
const valueOf = (id: string): string => el<HTMLInputElement>(id)?.value.trim() ?? '';

let personWired = false;
let closedWired = false;
const circlesWired = new WeakSet<HTMLElement>();

/** The first picture of a drop or a paste. */
function pictureOf(files: FileList | null | undefined): File | null {
    return [...(files ?? [])].find(f => f.type.startsWith('image/')) ?? null;
}

function dragsPicture(dt: DataTransfer | null): boolean {
    return [...(dt?.items ?? [])].some(i => i.kind === 'file' && i.type.startsWith('image/'));
}

/** Fields written twice: one that follows another as it is typed (deceased by the death date) ends as it was. */
function putFields(root: ParentNode, fields: Fields): void {
    writeFormFields(root, fields);
    writeFormFields(root, fields);
}

export const personContinueMethods = uiModule({
    // ---- NEW PERSON: SAVE AND CONTINUE ----
    /** The button of New person only; its title says its keys. */
    showSaveContinue(on: boolean): void {
        const btn = el<HTMLButtonElement>('btn-save-continue');
        if (!btn) return;
        btn.hidden = !on;
        btn.title = `${strings.personModal.saveContinueTitle} (${shortcutKeys()})`;
        btn.setAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter');
    },

    /** Once: Ctrl/⌘+Enter in New person = Save and continue; the circle takes a dropped or pasted picture. */
    setupPersonModalContinue(): void {
        const modal = el('person-modal');
        if (!modal || personWired) return;
        personWired = true;
        modal.addEventListener('keydown', (e: KeyboardEvent) => {
            if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.isComposing || e.repeat) return;
            if (this.currentId !== null || !modal.classList.contains('active')) return;
            e.preventDefault();
            e.stopPropagation();
            this.savePerson({ continue: true });
        }, true);
        this.wirePhotoCircle('pm-avatar', 'modal-title', () => !DataManager.isReadOnly() && (this.currentId === null || this.continuedNew?.id === this.currentId),
            file => this.portraitIntoPersonModal({ source: file, fileName: file.name, replace: true }));
    },

    /** A picture dropped on the circle, or pasted while it has the focus, goes into the portrait editor. */
    wirePhotoCircle(circleId: string, lineId: string, takes: () => boolean, take: (file: File) => Promise<void>): void {
        const circle = el(circleId);
        if (!circle || circlesWired.has(circle)) return;
        circlesWired.add(circle);
        // The header's line says "Drop for a portrait" meanwhile.
        let line: { text: string; display: string; rowHidden: boolean } | null = null;
        const mark = (on: boolean): void => {
            const text = el(lineId);
            circle.classList.toggle('is-drop', on);
            if (!text) return;
            const row = text.parentElement;
            if (on && !line) {
                line = { text: text.textContent ?? '', display: text.style.display, rowHidden: !!row?.hidden };
                text.textContent = strings.portrait.dropHere;
                text.style.display = '';
                if (row) row.hidden = false;
            } else if (!on && line) {
                text.textContent = line.text;
                text.style.display = line.display;
                if (row) row.hidden = line.rowHidden;
                line = null;
            }
        };
        const over = (e: DragEvent): void => {
            if (!takes() || !dragsPicture(e.dataTransfer)) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
            mark(true);
        };
        circle.addEventListener('dragenter', over);
        circle.addEventListener('dragover', over);
        circle.addEventListener('dragleave', (e) => {
            if (!circle.contains(e.relatedTarget as Node | null)) mark(false);
        });
        circle.addEventListener('drop', (e) => {
            mark(false);
            const file = takes() ? pictureOf(e.dataTransfer?.files) : null;
            if (!file) return;
            e.preventDefault();
            void take(file);
        });
        document.addEventListener('paste', (e) => {
            if (document.activeElement !== circle || !takes()) return;
            const file = pictureOf(e.clipboardData?.files);
            if (!file) return;
            e.preventDefault();
            void take(file);
        });
    },

    /** The new person is saved: the open window goes on as its edit window, where it was scrolled. */
    continueAsEdit(id: PersonId, pending: PendingPortrait | null): void {
        const top = scrollBox()?.scrollTop ?? 0;
        const extended = !!el('extended-fields')?.classList.contains('visible');
        this.startContinued(id, 'person', this.photoModel.value, pending, null, extended);
        if (!this.dialogStack.includes('person-modal')) this.dialogStack = ['person-modal'];
        TreeRenderer.render();
        this.showEditPersonModal(id);
        this.focusAfterContinue();
        const box = scrollBox();
        if (box) box.scrollTop = top;
    },

    startContinued(id: PersonId, hint: 'person' | 'relation', photo: string | undefined, pending: PendingPortrait | null, kin: ContinuedPerson['kin'], extended = false): void {
        this.continuedNew = {
            id, extended, seq: DataManager.lastUndoSeq(), candidate: duplicateCandidate(hint), photo, pending, kin,
            stored: holdPhotoModel({ value: DataManager.getPerson(id)?.photo || undefined, touched: false, key: null }),
        };
        setDuplicateCandidate(hint, null);
        if (closedWired) return;
        closedWired = true;
        // Every window closed some other way (the tree was switched, …): nothing waits any more.
        onAllDialogsClosed(() => {
            this.dropContinued();
            this.dropStash();
        });
    },

    /** On to what the saved person can have now: "+ source" at the birth, else the relationships. */
    focusAfterContinue(): void {
        const cite = document.querySelector<HTMLElement>('#birth-sources-group .fact-cite-btn:not(.source-quick)');
        const target = cite && cite.getClientRects().length > 0 ? cite : el('link-relationships');
        target?.focus({ preventScroll: true });
        const c = this.continuedNew;
        const person = c ? DataManager.getPerson(c.id) : null;
        const said = el('pm-saved-status');
        if (said) said.textContent = person ? strings.personModal.savedAnnounce(shownNameOrEmpty(person)) : '';
    },

    /** "· Person saved · Undo" in the header; Undo while the step that created the person is the last one. */
    renderSavedNote(): void {
        const c = this.continuedNew;
        const on = !!c && c.id === this.currentId && !!DataManager.getPerson(c.id);
        const undo = on && c.seq !== null && DataManager.lastUndoSeq() === c.seq;
        for (const id of ['pm-saved-sep', 'pm-saved-note']) { const n = el(id); if (n) n.hidden = !on; }
        for (const id of ['pm-undo-sep', 'pm-undo-link']) {
            const n = el(id);
            if (!n) continue;
            // The focus does not fall out of the window with it.
            if (!undo && document.activeElement === n) el('link-relationships')?.focus({ preventScroll: true });
            n.hidden = !undo;
        }
        if (!on) { const said = el('pm-saved-status'); if (said) said.textContent = ''; }
    },

    dropContinued(): void {
        releasePhotoModel(this.continuedNew?.stored);
        this.continuedNew = null;
    },

    /** The question on leaving with something not saved: what exactly would be lost. */
    personUnsavedMessage(): string {
        const S = strings.personModal;
        if (this.currentId === null) return this.photoModel.value ? S.unsavedNewPhoto : S.unsavedNew;
        return this.continuedNew ? S.unsavedAfterSave : S.unsavedMessage;
    },

    /** The window closed: the person is shown in the tree and offered what Save offers. */
    finishContinued(c: ContinuedPerson): void {
        releasePhotoModel(c.stored);
        const person = DataManager.getPerson(c.id);
        if (!person) {
            TreeRenderer.render();
            return;
        }
        const anchor = c.kin?.context.personId ?? null;
        this.revealAdded([c.id], anchor && DataManager.getPerson(anchor) ? anchor : null);
        const hint = c.kin ? 'relation' : 'person';
        setDuplicateCandidate(hint, c.candidate);
        this.offerDuplicateMerge(hint, c.id);
        if (!person.parentIds.length && !person.childIds.length && !person.partnerships.length) this.showFamilyOffer(c.id);
    },

    // ---- THE STEP TAKEN BACK ----
    /** After every commit, undo and redo: the person the window was opened with may be gone. */
    personModalTreeChanged(): void {
        const c = this.continuedNew;
        if (!c || this.currentId !== c.id || !isOpen('person-modal')) return;
        // Once the step itself is over (it may open the relationships panel with a session of its own).
        if (!DataManager.getPerson(c.id)) setTimeout(() => this.returnFromGonePerson(c.id), 0);
    },

    /** The person is gone (its creation undone, another tree under the window): the form comes back, filled in. */
    returnFromGonePerson(id: PersonId): void {
        const c = this.continuedNew;
        const modal = el('person-modal');
        if (!c || c.id !== id || this.currentId !== id || !modal || DataManager.getPerson(id)) return;
        if (isOpen('event-editor-modal')) this.forceCloseEventEditor();
        const fields = readFormFields(modal);
        const forms = NameFormsUI.read();
        const primary = this.primaryNameDraft;
        // More details open again when they were, or with something typed in them since.
        const extended = c.extended || !!el('extended-fields') && Object.values(readFormFields(el('extended-fields')!)).some(f => !!f.value?.trim());
        // The portrait it was saved with comes back with its source; another one as it is; a removed one stays removed.
        const same = !!this.photoModel.value && this.photoModel.value === c.stored.value;
        const photo = same ? c.photo : this.photoModel.value;
        const pending = same ? c.pending : null;
        this.dropContinued();
        if (c.kin && DataManager.getPerson(c.kin.context.personId)) {
            this.reopenKinWindow(c.kin, fields, photo, pending);
            return;
        }
        this.dialogStack = this.dialogStack.filter(d => d !== 'person-modal');
        this.showAddPersonModal();
        // Refused (the tree is locked now): nothing to fill in.
        if (this.currentId !== null) {
            this.forceCloseModal();
            return;
        }
        const segment = el(PERSON_GENDER_IDS.segment);
        if (segment && fields['input-gender']?.value !== 'unknown') segment.dataset.manual = '1';
        if (extended && !el('extended-fields')?.classList.contains('visible')) el('expand-details')?.click();
        putFields(modal, fields);
        const holder: Pick<Person, 'nameVariants' | 'nameFormKinds'> = {};
        setNameForms(holder, forms);
        NameFormsUI.fill(holder);
        this.primaryNameDraft = primary;
        this.refreshMarriedSurname();
        this.syncGenderSegment();
        if (photo) {
            setModelPhoto(this.photoModel, photo);
            this.pendingPortrait = pending;
            this.showPhotoModel();
        }
        this.updatePersonModalHeader(null, '');
        el('input-firstname')?.focus();
    },

    /** The relative's step taken back: where it was added from, the short window over it as it was filled in. */
    reopenKinWindow(kin: NonNullable<ContinuedPerson['kin']>, fields: Fields, photo: string | undefined, pending: PendingPortrait | null): void {
        this.forceCloseModal();
        if (isOpen('relationships-modal')) {
            this.closeDialogById('relationships-modal');
            this.pushDialog('relation-modal');
        } else {
            this.dialogStack = ['relation-modal'];
        }
        this.relationContext = { ...kin.context };
        this.showRelationModal();
        const modal = el('relation-modal');
        if (!modal || !isOpen('relation-modal')) return;
        const own: Fields = { ...kin.fields };
        for (const name of KIN_FIELDS) if (fields[`input-${name}`]) own[`rel-${name}`] = fields[`input-${name}`];
        // The stand-in name of a relative added without one is no name.
        if (own['rel-firstname']?.value === '?') own['rel-firstname'] = kin.fields['rel-firstname'];
        const segment = el(RELATION_GENDER_IDS.segment);
        if (segment && own['rel-gender']?.value !== 'unknown') segment.dataset.manual = '1';
        putFields(modal, own);
        const boxes = modal.querySelectorAll<HTMLInputElement>('input:not([id])');
        boxes.forEach((box, i) => {
            if (kin.boxes[i] === undefined || box.checked === kin.boxes[i]) return;
            box.checked = kin.boxes[i];
            box.dispatchEvent(new Event('change', { bubbles: true }));
        });
        for (const [union, end] of kin.ends) {
            const group = [...modal.querySelectorAll<HTMLElement>('.rel-prev-union')].find(g => g.dataset.partnershipId === union);
            if (group && group.dataset.end !== end) group.querySelector<HTMLElement>(`button[data-end="${end}"]`)?.click();
        }
        this.syncRelGenderSegment();
        if (photo) {
            setModelPhoto(this.relPhotoModel, photo);
            this.relPendingPortrait = pending;
        }
        this.updateRelationAvatar();
        el('rel-firstname')?.focus();
    },

    // ---- A NEW RELATIVE: PHOTO, ADD AND CONTINUE ----
    /** The short window's circle, empty for the next relative. */
    resetRelationPhoto(): void {
        releasePhotoModel(this.relPhotoModel);
        this.relPhotoModel = holdPhotoModel({ value: undefined, touched: false, key: null });
        this.relPendingPortrait = null;
        this.updateRelationAvatar();
    },

    /** The circle: the photo, or the initials with the camera; none when an existing person is linked. */
    updateRelationAvatar(): void {
        const circle = el<HTMLButtonElement>('rel-avatar');
        if (!circle) return;
        circle.hidden = this.linkMode;
        const value = valueOf('rel-gender');
        const gender: Gender = isGender(value) ? value : 'unknown';
        for (const g of GENDERS) circle.classList.toggle(g, g === gender);
        const photo = this.relPhotoModel.value;
        const label = photo ? strings.portrait.changePhoto : strings.attachments.addPhoto;
        circle.classList.toggle('has-camera', !photo);
        circle.setAttribute('aria-label', label);
        circle.title = label;
        circle.innerHTML = photo ? `<img ${imgSrcAttr(photo)} alt="">`
            : `<span class="pm-avatar-initials">${this.escapeHtml(personInitials(valueOf('rel-firstname'), valueOf('rel-lastname')) || '?')}</span>${CAMERA_BADGE()}`;
    },

    setupRelationPhoto(): void {
        const modal = el('relation-modal');
        if (!modal || circlesWired.has(modal)) return;
        circlesWired.add(modal);
        const follow = (e: Event): void => {
            if (['rel-firstname', 'rel-lastname', 'rel-gender'].includes((e.target as HTMLElement).id)) this.updateRelationAvatar();
        };
        modal.addEventListener('input', follow);
        modal.addEventListener('change', follow);
        this.wirePhotoCircle('rel-avatar', 'relation-title', () => !this.linkMode && !!this.relationContext, file => this.portraitIntoRelationModal(file));
    },

    async handleRelationPhotoInput(event: Event): Promise<void> {
        const input = event.target as HTMLInputElement;
        const file = input.files?.[0];
        input.value = '';
        if (file) await this.portraitIntoRelationModal(file);
    },

    /** A chosen file through the portrait editor into the circle; Add saves it with the relative. */
    async portraitIntoRelationModal(file: File): Promise<void> {
        const context = this.relationContext;
        if (!context) return;
        const current = this.relPhotoModel.value;
        const gender = valueOf('rel-gender');
        const person = {
            id: '' as PersonId, partnerships: [], parentIds: [], childIds: [],
            firstName: valueOf('rel-firstname'), lastName: valueOf('rel-lastname'),
            gender: isGender(gender) ? gender : 'unknown',
            birthDate: normalizeDateInput(valueOf('rel-birthdate')) || undefined,
            deathDate: normalizeDateInput(valueOf('rel-deathdate')) || undefined,
        } as unknown as Person;
        let result: Awaited<ReturnType<typeof openPortraitEditor>>;
        try {
            result = await openPortraitEditor({ source: file, steps: [{ person, ...(current ? { current } : {}) }] });
        } catch (e) {
            console.error('Photo processing failed:', e);
            this.showAlert(strings.personModal.photoError, 'error');
            return;
        }
        const step = result?.steps[0];
        if (!result || !step || this.relationContext !== context) return;
        setModelPhoto(this.relPhotoModel, step.photo);
        const pending: PendingPortrait | null = result.original
            ? { photo: step.photo, crop: step.crop, original: result.original, fileName: file.name } : null;
        this.relPendingPortrait = pending;
        this.updateRelationAvatar();
        el('rel-avatar')?.focus({ preventScroll: true });
        if (!pending) return;
        const meta = await this.preparePhotoOriginal(file, file.name || 'photo.jpg', 'portrait');
        if (meta && this.relPendingPortrait === pending) { pending.file = file; pending.originalMeta = meta; }
    },

    /** Inside the step that creates the relative: the photo of the circle with its source. */
    saveRelationPhoto(personId: PersonId): void {
        const photo = this.relPhotoModel.value;
        if (!photo) return;
        const pending = this.relPendingPortrait?.photo === photo ? this.relPendingPortrait : null;
        DataManager.updatePerson(personId, { photo, ...this.attachPendingPortrait(personId, pending) });
    },

    /** The short window as filled in, for "Undo" in the relative's window. */
    kinFormState(): { kin: NonNullable<ContinuedPerson['kin']>; photo: string | undefined; pending: PendingPortrait | null } {
        const modal = el('relation-modal')!;
        return {
            kin: {
                context: { ...this.relationContext! },
                fields: readFormFields(modal),
                boxes: [...modal.querySelectorAll<HTMLInputElement>('input:not([id])')].map(b => b.checked),
                ends: [...modal.querySelectorAll<HTMLElement>('.rel-prev-union')].filter(g => !!g.dataset.end)
                    .map(g => [g.dataset.partnershipId ?? '', g.dataset.end ?? ''] as [string, string]),
            },
            photo: this.relPhotoModel.value,
            pending: this.relPendingPortrait,
        };
    },

    /**
     * What the relative's window opens over, put aside before the relative is
     * created. The panel's own changes so far are saved as their step (so the
     * relative is a step of its own); the fields typed in it wait.
     */
    stashUnderRelative(): StashedWindow | null {
        const stack = this.dialogStack.filter(d => d !== 'relation-modal');
        const modal = el('person-modal');
        const snapshot = this.personModalSnapshot;
        const person: StashedWindow['person'] = stack.includes('person-modal') && this.currentId && modal && snapshot ? {
            id: this.currentId,
            fields: readFormFields(modal),
            forms: NameFormsUI.read(),
            snapshot,
            primaryDraft: this.primaryNameDraft,
            primaryInitial: this.primaryNameInitial,
            dismissed: this.marriedSuggestionDismissed,
            photo: holdPhotoModel(this.photoModel),
            scroll: scrollBox()?.scrollTop ?? 0,
            dirty: this.hasPersonModalChanges(true),
            continued: this.continuedNew,
        } : null;
        const panelId = stack.includes('relationships-modal') ? this.relationshipsPanelPersonId : null;
        const panel: StashedWindow['panel'] = panelId ? {
            personId: panelId,
            returnTo: this.returnToEditPersonId,
            pending: new Map(this.pendingPartnershipChanges),
            order: this.pendingMarriageOrder,
            manual: this.pendingMarriageManual,
            unions: this.relSessionUnions,
            relationType: this.relationContext!.relationType,
        } : null;
        if (!person && !panel) return null;
        if (panel && this.relSessionOwned) {
            this.relSessionOwned = false;
            DataManager.commitEditSession(null);
            for (const key of this.relPhotoDrops) imageLoads.drop(key);
            this.relPhotoDrops.clear();
        }
        return { stack, person, panel };
    },

    /** The relative was added: the short window gives way to the relative's edit window. */
    openRelativeAfterAdd(id: PersonId, stash: StashedWindow | null, state: ReturnType<UIClass['kinFormState']>): void {
        if (stash) {
            this.personStash.push(stash);
            // The panel waits in the stash: a person window in between is not its.
            this.pendingPartnershipChanges.clear();
            this.resetRelMarriageOrder();
            this.relationshipsPanelPersonId = null;
            this.returnToEditPersonId = null;
        }
        this.dialogStack = [];
        this.closeRelationModal({ reveal: false });
        this.continuedNew = null;   // the stashed window keeps its own
        this.startContinued(id, 'relation', state.photo, state.pending, state.kin);
        this.dialogStack = ['person-modal'];
        TreeRenderer.render();
        this.showEditPersonModal(id);
        this.setupPersonModalContinue();
        this.focusAfterContinue();
        const box = scrollBox();
        if (box) box.scrollTop = 0;
        this.refreshSearch();
    },

    dropStash(): void {
        for (const s of this.personStash) {
            releasePhotoModel(s.person?.photo);
            releasePhotoModel(s.person?.continued?.stored);
        }
        this.personStash = [];
    },

    /** Leave the open window for `next()` while others may wait under it (see leavePersonModalThen). */
    leaveOverStash(close: () => void, next: () => void, card: boolean): void {
        const stash = this.personStash;
        this.personStash = [];
        close();
        // A save the form refused: everything stays.
        if (isOpen('person-modal')) {
            this.personStash = stash;
            return;
        }
        const dirty = stash.some(s => s.person?.dirty || !!s.panel?.pending.size || !!s.panel?.order || s.panel?.manual != null);
        if (card || !dirty) next();
        this.personStash = stash;
        if (dirty && !(card && isOpen('person-modal'))) this.restoreStashedWindow();
        else if (!isOpen('person-modal')) this.dropStash();
    },

    /** A relative's window closed: the window it was added from comes back as it was left. */
    restoreStashedWindow(): void {
        const s = this.personStash.pop();
        if (!s) return;
        const p = s.person;
        const back = !!p && !!DataManager.getPerson(p.id);
        if (p && back) this.restorePersonForm(p);
        else if (p) {
            releasePhotoModel(p.photo);
            releasePhotoModel(p.continued?.stored);
        }
        const panel = s.panel;
        if (!panel || !DataManager.getPerson(panel.personId)) {
            this.dialogStack = back ? ['person-modal'] : [];
            if (!back) this.restoreStashedWindow();
            return;
        }
        if (back) this.closeDialogById('person-modal');
        this.showRelationshipsPanel(panel.personId, back && panel.returnTo !== null);
        this.dialogStack = s.stack.filter(d => d !== 'person-modal' || back);
        this.pendingMarriageOrder = panel.order;
        this.pendingMarriageManual = panel.manual;
        this.relSessionUnions = panel.unions;
        for (const [id, changes] of panel.pending) if (DataManager.getPartnership(id)) this.pendingPartnershipChanges.set(id, changes);
        this.refreshRelationshipsPanel();
        document.querySelector<HTMLElement>(`#relationships-content .rel-add-btn[data-rel-type="${panel.relationType}"]`)?.focus({ preventScroll: true });
    },

    /** The person's window with what was typed in it (fields left alone show the person as it is now). */
    restorePersonForm(p: NonNullable<StashedWindow['person']>): void {
        this.continuedNew = p.continued;
        this.showEditPersonModal(p.id);
        const modal = el('person-modal');
        if (!modal) return;
        const was: Record<string, string> = {};
        for (const [id, key] of Object.entries(SNAPSHOT_FIELDS)) was[id] = p.snapshot[key];
        const details = p.snapshot.details.split('\u0000');
        PERSON_DETAIL_FIELDS.forEach(([id], i) => { was[id] = details[i] ?? ''; });
        const typed: Fields = {};
        for (const [id, field] of Object.entries(p.fields)) {
            if (id in was && field.value === was[id]) continue;
            if (id === 'input-is-deceased' && field.checked === p.snapshot.deceased) continue;
            typed[id] = field;
        }
        putFields(modal, typed);
        if (JSON.stringify(p.forms) !== p.snapshot.nameVariants) {
            const holder: Pick<Person, 'nameVariants' | 'nameFormKinds'> = {};
            setNameForms(holder, p.forms);
            NameFormsUI.fill(holder);
        }
        this.marriedSuggestionDismissed = p.dismissed;
        if (p.primaryDraft !== p.primaryInitial) this.primaryNameDraft = p.primaryDraft;
        this.refreshMarriedSurname();
        this.syncGenderSegment();
        releasePhotoModel(p.photo);
        if (p.photo.touched) {
            this.photoModel = p.photo;
            this.showPhotoModel();
        }
        const box = scrollBox();
        if (box) box.scrollTop = p.scroll;
    },
});
