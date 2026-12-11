/**
 * A result of the search of the tree opened where it was found (spec 165 §5):
 * a person focused as the search always did (or edited, "Edit ›", on the
 * field the match is in), a story in its dialog with the match marked, a
 * note in the editor of its owner (the field tinted), a source in its editor
 * (the transcript unfolded and tinted; its viewer in a copy to read only), a
 * material in the viewer, a research item in "What the research knows" with
 * the match marked, a place in Places, a line or a list in its own window.
 * The list closes; the query stays, so another result can be opened.
 *
 * Where the tree cannot change (a copy, view mode, a device to read only)
 * nothing is edited: a person's details open on the person's page with the
 * match marked, a source in its viewer.
 *
 * `markFound` wraps the matches of a shown text in `<mark class="ft-hit">`
 * (they stay while the dialog is open); `flashField` tints a form field
 * (`.ft-found`, 2.5 s) and brings it to the middle, never taking the focus.
 */

import { DataManager } from '../data.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import type { PartnershipId, PersonId } from '../types.js';
import type { FtHit } from '../fulltext/fulltext-search.js';
import type { FtFieldKey } from '../fulltext/fulltext-index.js';
import { parseQuery, type FtToken } from '../fulltext/fulltext-query.js';
import { matchRanges } from '../fulltext/fulltext-snippet.js';
import { storyPlainText } from '../story-text.js';
import { attachmentItem } from '../materials.js';
import { uiModule } from './module.js';
import { openImageViewer } from './image-viewer.js';
import { PERSON_PAGE_ID } from './person-page-ui.js';

/** How long a found field stays tinted. */
export const FT_FLASH_MS = 2500;

/** How long an opening waits for its dialog to show the field or the text. */
const SHOW_WAIT_MS = 2000;

const flashTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** Text the marks never go into. */
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'MARK', 'BUTTON', 'SVG']);

/** Open the closed `<details>` around an element (a transcript under "More", the basis of a story). */
function openAround(el: Element): void {
    for (let d = el.parentElement?.closest('details'); d; d = d.parentElement?.closest('details')) {
        if (!d.open) d.open = true;
    }
}

/**
 * Mark every match of the query in the text under `root` (`<mark class="ft-hit">`),
 * as the snippet does: folded (case, diacritics), a phrase whole. Form
 * fields, buttons and marks already there are left alone. Returns the marks.
 */
export function markFound(root: HTMLElement, toks: readonly FtToken[]): HTMLElement[] {
    if (!toks.some(t => t.t)) return [];
    const doc = root.ownerDocument;
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
            for (let el = node.parentElement; el && el !== root.parentElement; el = el.parentElement) {
                if (SKIP_TAGS.has(el.tagName.toUpperCase())) return NodeFilter.FILTER_REJECT;
            }
            return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        },
    });
    const texts: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n as Text);
    const marks: HTMLElement[] = [];
    for (const node of texts) {
        const text = node.nodeValue ?? '';
        const ranges = matchRanges(text, toks);
        if (!ranges.length) continue;
        const frag = doc.createDocumentFragment();
        let at = 0;
        for (const [a, b] of ranges) {
            if (a > at) frag.appendChild(doc.createTextNode(text.slice(at, a)));
            const mark = doc.createElement('mark');
            mark.className = 'ft-hit';
            mark.textContent = text.slice(a, b);
            frag.appendChild(mark);
            marks.push(mark);
            at = b;
        }
        if (at < text.length) frag.appendChild(doc.createTextNode(text.slice(at)));
        node.parentNode?.replaceChild(frag, node);
    }
    return marks;
}

/**
 * Tint a form field where the match is (`.ft-found` for 2.5 s; a mark cannot
 * go into an input) and bring it to the middle of its dialog. The focus stays
 * where it is.
 */
export function flashField(el: HTMLElement): void {
    openAround(el);
    const before = flashTimers.get(el);
    if (before) clearTimeout(before);
    el.classList.add('ft-found');
    el.scrollIntoView?.({ block: 'center' });
    flashTimers.set(el, setTimeout(() => {
        el.classList.remove('ft-found');
        flashTimers.delete(el);
    }, FT_FLASH_MS));
}

/** Is an element shown (laid out, not in a hidden part)? */
function shown(el: Element | null | undefined): el is HTMLElement {
    return !!el && el.getClientRects().length > 0;
}

/** Call `then` once `find` gives a shown element (the dialog drawn), at most SHOW_WAIT_MS later. */
function whenShown(find: () => HTMLElement | null | undefined, then: (el: HTMLElement) => void): void {
    const until = Date.now() + SHOW_WAIT_MS;
    const tick = (): void => {
        const el = find();
        if (shown(el)) {
            // One more frame: a dialog that scrolls itself to the top on opening has done so.
            requestAnimationFrame(() => then(el));
            return;
        }
        if (Date.now() < until) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
}

/** Does a text hold a match of the query? */
function textMatches(text: string | undefined | null, toks: readonly FtToken[]): boolean {
    // As written (a file's name `_scan_.jpg`), or as the index reads a story or a note: "**14. ledna**" holds "narodila 14. ledna".
    return !!text && (matchRanges(text, toks).length > 0 || matchRanges(storyPlainText(text), toks).length > 0);
}

/** Does a field's value hold a match of the query? */
function valueMatches(el: Element, toks: readonly FtToken[]): boolean {
    const v = (el as HTMLInputElement).value;
    return typeof v === 'string' && textMatches(v, toks);
}

/**
 * Tint the fields under `root` that hold the match: the given ones first
 * (in their order), else any text field of the dialog; none: the match is
 * marked in the dialog's text (a chip, a list). False when nothing was found.
 */
export function revealInForm(root: HTMLElement, selectors: readonly string[], toks: readonly FtToken[]): boolean {
    const named = selectors.flatMap(s => [...root.querySelectorAll<HTMLElement>(s)]);
    let found = named.filter(el => valueMatches(el, toks));
    if (!found.length) {
        found = [...root.querySelectorAll<HTMLElement>('input[type="text"], input:not([type]), textarea')]
            .filter(el => !el.closest('[hidden]') && valueMatches(el, toks));
    }
    if (found.length) {
        found.forEach(el => flashField(el));
        // The first one in the middle (each flash scrolled; the last would win).
        found[0].scrollIntoView?.({ block: 'center' });
        return true;
    }
    const marks = markFound(root, toks);
    if (marks.length) {
        openAround(marks[0]);
        marks[0].scrollIntoView?.({ block: 'center' });
        return true;
    }
    return false;
}

/** Mark the match in the text under the roots once they show and bring the first mark into view. */
function revealInText(roots: () => HTMLElement[], toks: readonly FtToken[]): void {
    if (!toks.length) return;
    whenShown(() => roots().find(r => shown(r)), () => {
        let first: HTMLElement | undefined;
        for (const r of roots()) {
            const marks = markFound(r, toks);
            if (!first && marks.length) first = marks[0];
        }
        if (first) {
            openAround(first);
            first.scrollIntoView?.({ block: 'center' });
        }
    });
}

/** Tint the field of a form dialog once it shows. */
function revealFormOf(id: string, selectors: readonly string[], toks: readonly FtToken[]): void {
    if (!toks.length) return;
    whenShown(() => document.getElementById(id), root => { revealInForm(root, selectors, toks); });
}

/** The fields of the person's editor a field of the index is in (spec 165 §5, frame 5.1). */
function personEditorFields(key: FtFieldKey, ref: string | undefined): string[] {
    switch (key) {
        case 'name': return ['#input-firstname', '#input-lastname', '#input-married-surname', '#name-forms-rows .name-form-value'];
        case 'forms': return ['#input-lastname', '#input-married-surname', '#name-forms-rows .name-form-value'];
        case 'birth': return ['#input-birthdate', '#input-birthplace'];
        case 'death': return ['#input-deathdate', '#input-deathplace'];
        case 'cause': return ['#input-death-cause'];
        case 'address': return ref === 'death' ? ['#input-death-address'] : ['#input-birth-address'];
        case 'question': return ['#input-question'];
        case 'refn': return ['#input-refn'];
        case 'occupation': return ['#input-occupation'];
        case 'note': return ['#input-notes'];
        default: return [];
    }
}

/** The fields of the event editor a field is in (a person's event or a couple's). */
const EVENT_FIELDS: Readonly<Partial<Record<FtFieldKey, string[]>>> = {
    event: ['#input-event-custom-label', '#input-event-date', '#input-event-place'],
    role: ['#input-event-date', '#input-event-place'],
    occupation: ['#input-event-note'],
    note: ['#input-event-note'],
    cause: ['#input-event-cause'],
    address: ['#input-event-address'],
};

/** The fields of the source's editor a field of the index is in (frame 5.5: the transcript under "More", unfolded). */
const SOURCE_FIELDS: Readonly<Partial<Record<FtFieldKey, string[]>>> = {
    title: ['#input-source-title'],
    repository: ['#input-source-repository'],
    callNumber: ['#input-source-callnumber'],
    folio: ['#input-source-folio'],
    reference: ['#input-source-reference'],
    note: ['#input-source-note'],
    transcript: ['#input-source-transcript'],
};

/** The couple's id of a note document (`<coupleId>:<ref>`). */
function coupleOfNote(hit: FtHit): PartnershipId | null {
    return hit.ref ? hit.id.slice(0, hit.id.length - hit.ref.length - 1) as PartnershipId : null;
}

const present = (...els: (HTMLElement | null | undefined)[]): HTMLElement[] => els.filter((e): e is HTMLElement => !!e);

export const fulltextRevealMethods = uiModule({
    /** Focus a person as the toolbar's search does: the Table's row, the Map's places, the tree's card. */
    revealFtPerson(personId: PersonId): void {
        if (TreeRenderer.getViewMode() === 'table') this.revealTablePerson(personId);
        else if (TreeRenderer.getViewMode() === 'map') {
            void TreeRenderer.setFocus(personId).then(() => this.revealMapPerson(personId));
        } else {
            void TreeRenderer.setFocus(personId);
            ZoomPan.centerOnPerson(personId);
            ZoomPan.highlightPerson(personId);
        }
    },

    /**
     * A person's details where the match is: the editor with the field tinted
     * where the tree can change (an event's field in the event's editor, a
     * marriage in the relationships panel), the person's page with the match
     * marked in a copy to read only.
     */
    openFtPersonDetails(personId: PersonId, hit: FtHit | null = null, toks: readonly FtToken[] = []): void {
        const person = DataManager.getPerson(personId);
        if (!person) return;
        if (DataManager.isReadOnly()) {
            this.showPersonPage(personId);
            revealInText(() => present(document.querySelector<HTMLElement>(`#${PERSON_PAGE_ID} .modal-content`)
                ?? document.getElementById(PERSON_PAGE_ID)), toks);
            return;
        }
        const key = hit?.fieldKey;
        const ref = hit?.field;
        if (key === 'marriage' && ref && person.partnerships.includes(ref as PartnershipId)) {
            this.openFtCouple(personId, ref as PartnershipId, toks, ['.partnership-start-place', '.partnership-start-date']);
            return;
        }
        // An event's field: the event's editor (the occupation the editor shows in its own field stays there).
        const event = ref ? person.events?.find(e => e.id === ref) : undefined;
        const quick = key === 'occupation' && textMatches(this.latestQuickEvent(person, 'occupation', 'note')?.note, toks);
        if (event && key && !quick) {
            this.openEventEditorFor(personId, event.id);
            revealFormOf('event-editor-modal', EVENT_FIELDS[key] ?? [], toks);
            return;
        }
        this.clearDialogStack();
        this.pushDialog('person-modal');
        this.showEditPersonModal(personId);
        revealFormOf('person-modal', key ? personEditorFields(key, ref) : [], toks);
    },

    /** A couple in the relationships panel of a partner, its row's field tinted (the person's page to read only). */
    openFtCouple(personId: PersonId, coupleId: PartnershipId, toks: readonly FtToken[], fields: readonly string[] = []): void {
        if (DataManager.isReadOnly()) {
            this.openFtPersonDetails(personId, null, toks);
            return;
        }
        this.showRelationshipsPanel(personId);
        const sel = `[data-partnership-id="${CSS.escape(coupleId)}"]`;
        revealFormOf('relationships-modal', [...fields.map(f => `${f}${sel}`), `input${sel}`, `textarea${sel}`], toks);
    },

    /** Open a result of the search of the tree where it was found (spec 165 §5); `toks`: the query (default: the toolbar's). */
    openFtHit(hit: FtHit, how: { edit?: boolean; toks?: readonly FtToken[] } = {}): void {
        const data = DataManager.getData();
        const editable = !DataManager.isReadOnly();
        const toks = how.toks ?? parseQuery(this.ftToolbarQuery());
        switch (hit.type) {
            case 'person': {
                const id = hit.id as PersonId;
                if (!data.persons[id]) return;
                if (how.edit) this.openFtPersonDetails(id, hit, toks);
                else this.revealFtPerson(id);
                return;
            }
            case 'house':
                this.openHouse(hit.id);
                return;
            case 'story': {
                // A couple's story is in the dialog of each partner's story.
                const owner = hit.kind === 'couple' ? hit.owner : hit.ref as PersonId | undefined;
                if (!owner || !data.persons[owner]) return;
                this.openPersonStory(owner);
                revealInText(() => [...document.querySelectorAll<HTMLElement>(
                    '#person-story-modal :is(.story-reader-text, .story-reader-title)')], toks);
                return;
            }
            case 'note': {
                const couple = hit.kind === 'coupleEvent' || hit.kind === 'coupleNote' ? coupleOfNote(hit) : null;
                if (hit.kind === 'coupleEvent' && couple && hit.ref && editable && data.partnerships[couple]) {
                    this.showEditCoupleEventModal(couple, hit.ref);
                    revealFormOf('event-editor-modal', ['#input-event-note'], toks);
                    return;
                }
                if ((hit.kind === 'personStory' || hit.kind === 'coupleStory') && hit.owner && data.persons[hit.owner]) {
                    // The story's note is in "What the text is based on", unfolded.
                    this.openPersonStory(hit.owner);
                    revealInText(() => [...document.querySelectorAll<HTMLElement>('#person-story-modal .story-basis')], toks);
                    return;
                }
                if (!hit.owner || !data.persons[hit.owner]) return;
                if (couple && data.partnerships[couple]) {
                    this.openFtCouple(hit.owner, couple, toks, ['.partnership-note']);
                    return;
                }
                this.openFtPersonDetails(hit.owner, hit, toks);
                return;
            }
            case 'couple': {
                if (!hit.owner || !data.persons[hit.owner]) return;
                const u = data.partnerships[hit.id as PartnershipId];
                // A couple's event: its editor, the field tinted.
                if (editable && u && hit.field && u.events?.some(e => e.id === hit.field)) {
                    this.showEditCoupleEventModal(u.id, hit.field);
                    revealFormOf('event-editor-modal', EVENT_FIELDS[hit.fieldKey] ?? [], toks);
                    return;
                }
                this.openFtCouple(hit.owner, hit.id as PartnershipId, toks,
                    hit.fieldKey === 'address' ? ['.partnership-address'] : ['.partnership-start-place', '.partnership-end-place']);
                return;
            }
            case 'source': {
                if (!data.sources?.[hit.id]) return;
                if (editable && !this.sourcesReadOnly()) {
                    this.showEditSourceModal(hit.id);
                    revealFormOf('source-editor-modal', SOURCE_FIELDS[hit.fieldKey] ?? [], toks);
                } else {
                    this.showSourceViewer(hit.id, null, { readOnly: true });
                    revealInText(() => present(document.querySelector<HTMLElement>('#source-viewer-modal .modal-content')
                        ?? document.getElementById('source-viewer-modal')), toks);
                }
                return;
            }
            case 'media': {
                const m = data.media?.[hit.id];
                if (!m) return;
                // Found in the description: the material's details with the description tinted, where it can change.
                if (hit.fieldKey === 'mediaNote' && editable) {
                    this.openMaterialDetailsDialog(attachmentItem(m, null));
                    if (document.querySelector('.mdlg--details')) {
                        whenShown(() => document.querySelector<HTMLElement>('.mdlg--details'), root => { revealInForm(root, ['.mat-edit-note'], toks); });
                        return;
                    }
                }
                if (m.dataUrl && (m.mimeType ?? '').startsWith('image/')) { openImageViewer(m.dataUrl); return; }
                if (hit.owner && data.persons[hit.owner]) this.openFtPersonDetails(hit.owner, null, toks);
                return;
            }
            case 'research': {
                if (!hit.owner || !data.persons[hit.owner]) return;
                if (hit.kind === 'hypo' && hit.ref) this.showPersonResearchDialog(hit.owner, { hypo: { id: hit.ref } });
                else if (hit.kind === 'conflict' && hit.ref) this.showPersonResearchDialog(hit.owner, { conflict: hit.ref });
                else this.showPersonResearchDialog(hit.owner);
                const item = hit.kind === 'hypo' && hit.ref ? `[data-hypo="${CSS.escape(hit.ref)}"]`
                    : hit.kind === 'conflict' && hit.ref ? `[data-conflict-card="${CSS.escape(hit.ref)}"]` : '';
                revealInText(() => {
                    const dlg = document.getElementById('person-research-modal');
                    const one = item ? dlg?.querySelector<HTMLElement>(item) : null;
                    return present(one ?? dlg?.querySelector<HTMLElement>('.person-research-body') ?? dlg);
                }, toks);
                return;
            }
            case 'place':
                this.showPlacesManager(hit.id);
                return;
            case 'list':
                if (hit.kind === 'line' && hit.ref) this.openResearchDirection(hit.ref);
                else this.openPersonListsOverlay();
                return;
            default:
                return;
        }
    },

    /** The query in the toolbar's search field (what a result of its list was found by). */
    ftToolbarQuery(): string {
        return (document.querySelector('#toolbar-search-picker .person-picker-input') as HTMLInputElement | null)?.value.trim() ?? '';
    },
});
