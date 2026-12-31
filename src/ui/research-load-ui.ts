/**
 * "Load the research version?": before the research's version replaces a
 * tree, every value here it would change or remove, one row each (person ·
 * fact · here → from research), what it adds, and that a backup is saved.
 * Only loading from the research: said in amber that these values go, the
 * button "Load and overwrite". The last send left changes unwritten: said
 * the same way (they would go too). Resolves 'load', 'copy' or null.
 * After a conflict was decided for the research's value (`decided`): what
 * was decided first, its rows tagged "decided", the rest under it, and
 * "Later" (the value here stays for now) beside "Load".
 */

import { strings } from '../strings.js';
import { StromData, LifeEventType } from '../types.js';
import { isGender } from '../model-values.js';
import { diffSourceValues, diffValues, SourceValueChange, SourceValueField, ValueChange } from '../research-changes.js';
import { formatFlexDate } from '../dates.js';
import { diffLines } from '../line-diff.js';
import { DataManager } from '../data.js';
import { researchAutoState } from '../research-device.js';
import { uiModule } from './module.js';
import { normalizeModal } from './modal-skeleton.js';
import { returningThings, type DeletedField, type DeletedThing } from '../deleted-things.js';
import { deletedThingText, deletionsTakenByResearch } from './deleted-things-ui.js';
import { shownNameOrEmpty } from '../person-name.js';
import { currentTreeLoad } from './tree-load-progress.js';
import { filesNotTaken } from '../files-told.js';
import { researchHoldsMoreFiles } from '../research-link.js';

const LOAD_ID = 'research-load-modal';
/** Rows shown before "and N more". */
const ROWS_SHOWN = 8;

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function eventLabel(type: string | undefined): string {
    if (!type) return '';
    if (type === 'birth') return strings.events.types.birth;
    if (type === 'death') return strings.events.types.death;
    if (type === 'person') return '';
    return (strings.events.types as Record<string, string>)[type as LifeEventType] ?? type;
}

/** The fact a row is about, in words ("Birth · Place", "Occupation", "Citation · Birth"). */
function fieldLabel(row: ValueChange): string {
    const s = strings.sync;
    const e = strings.events;
    const birth = strings.events.types.birth;
    const death = strings.events.types.death;
    switch (row.field) {
        case 'name': return s.fieldName;
        case 'marriedSurname': return strings.labels.marriedSurname;
        case 'primaryName': return strings.person.primaryName;
        case 'gender': return s.fieldGender;
        case 'birthDate': return `${birth} · ${e.date}`;
        case 'birthPlace': return `${birth} · ${e.place}`;
        case 'deathDate': return `${death} · ${e.date}`;
        case 'deathPlace': return `${death} · ${e.place}`;
        case 'deathCause': return s.fieldCause;
        case 'notes': return s.fieldNote;
        case 'person': return s.fieldPerson;
        case 'parents': return strings.relationships.parents;
        case 'event': case 'eventValue': return eventLabel(row.of);
        case 'eventDate': return `${eventLabel(row.of)} · ${e.date}`;
        case 'eventPlace': return `${eventLabel(row.of)} · ${e.place}`;
        case 'citation': return s.fieldCitation(eventLabel(row.of));
        case 'marriageDate': return `${s.fieldMarriage} · ${e.date}`;
        case 'marriagePlace': return `${s.fieldMarriage} · ${e.place}`;
    }
}

/**
 * A note both versions have, line by line: kept lines as they are, removed
 * ones struck through, added or changed ones marked new (the whole old text
 * struck through read as if everything went, when the research only added a
 * paragraph). Null: not a note on both sides (its usual "here → there").
 */
function noteDiffHtml(row: { field: string; here: string; there: string }): string | null {
    if ((row.field !== 'notes' && row.field !== 'note' && row.field !== 'transcript') || !row.here || !row.there) return null;
    const lines = diffLines(row.here, row.there).map(part => {
        const text = esc(part.text);
        if (part.op === 'del') return `<del class="research-load-line research-load-line--del">${text}</del>`;
        if (part.op === 'add') return `<ins class="research-load-line research-load-line--add">${text}</ins>`;
        return `<span class="research-load-line research-load-line--same">${text}</span>`;
    });
    return `<div class="research-load-note">${lines.join('')}</div>`;
}

/** A source's own text as its row names it: "Source note", "Source · Title", "Source" for the whole one. */
function sourceFieldLabel(field: SourceValueField): string {
    const s = strings.sources;
    if (field === 'note') return strings.sync.nwWhat.sourceNote;
    if (field === 'source') return s.factRowLabel;
    const of = { title: s.fieldTitle, repository: s.fieldRepository, place: s.fieldReference, url: s.fieldUrl, recordDate: s.fieldRecordDate, transcript: s.fieldTranscript }[field];
    return `${s.factRowLabel} · ${of}`;
}

function valueText(row: ValueChange, value: string): string {
    if (!value) return row.field === 'person' ? '' : '–';
    if (row.field === 'gender') return isGender(value) ? strings.gender[value] : value;
    if (row.field === 'primaryName') return value === 'birth' ? strings.auditLog.primaryBirth : value === 'married' ? strings.auditLog.primaryMarried : value === 'both' ? strings.auditLog.primaryBoth : value;
    return row.date ? formatFlexDate(value) || value : value;
}

/** What comes back only with the images (stripMedia leaves it out). */
const OF_IMAGES: ReadonlySet<DeletedField> = new Set<DeletedField>(['photo', 'attachment', 'attachmentTitle', 'attachmentNote', 'attachmentDate', 'attachmentPlace', 'sourceExcerpt']);

/** At most this many of the things coming back are listed, then "+ N more". */
const RETURNING_SHOWN = 12;

/** Whose, and what of it comes back, a line each (at most RETURNING_SHOWN, then "+ N more"). */
function returningLines(things: readonly DeletedThing[], there: StromData): string[] {
    const whose = (t: DeletedThing): string => {
        const u = t.coupleId ? there.partnerships[t.coupleId] : undefined;
        const people = (u ? [u.person1Id, u.person2Id] : t.personId ? [t.personId] : []).map(id => there.persons[id]).filter(p => p && !p.isPlaceholder);
        if (people.length) return people.map(p => shownNameOrEmpty(p)).filter(Boolean).join(' & ');
        return t.sourceId ? there.sources?.[t.sourceId]?.title?.trim() ?? '' : '';
    };
    // Someone or a source back whole: its name is the value.
    const line = (t: DeletedThing): string => t.field === 'person' || t.field === 'source' ? deletedThingText(t) : [whose(t), deletedThingText(t)].filter(Boolean).join(' · ');
    const rest = things.length - RETURNING_SHOWN;
    return [...things.slice(0, RETURNING_SHOWN).map(line), ...(rest > 0 ? [strings.changes.more(rest)] : [])];
}

/** "Deleted here, kept by the research: …" as the load's dialog lists it. */
function returningHtml(things: readonly DeletedThing[], there: StromData): string {
    if (!things.length) return '';
    return `<div class="research-load-returning"><p>${esc(strings.deletedThings.returning)}</p><ul>`
        + returningLines(things, there).map(l => `<li>${esc(l)}</li>`).join('') + '</ul></div>';
}

/** The same as text, for the plain question before the load ("": nothing comes back). */
export function returningText(things: readonly DeletedThing[], there: StromData): string {
    return things.length ? [strings.deletedThings.returning, ...returningLines(things, there).map(l => `– ${l}`)].join('\n') : '';
}

export const researchLoadMethods = uiModule({
    /**
     * What the research's version (`there`, with this tree's ids) brings back of what was deleted here (nothing with
     * a research that takes no deletions over): listed before it loads, and never loaded quietly.
     */
    researchReturning(there: StromData, here: StromData = DataManager.getData()): DeletedThing[] {
        const treeId = DataManager.getCurrentTreeId();
        if (!treeId || !deletionsTakenByResearch(treeId)) return [];
        const base = this.researchChangesBase();
        return returningThings(here, there, base && base !== 'same' ? base.base : null, researchAutoState(treeId).deletedSent);
    },

    /**
     * Ask before the research's version (`there`, stabilized to this tree's
     * ids) replaces `here`. `off`: the tree only loads from the research;
     * `notWritten`: changes of the last send the research did not write.
     * `decided`: a decision brings this version — its sentence first, its
     * rows (`rows`) first and tagged, "Later" with what stays here (`later`).
     */
    askResearchLoad(treeName: string, versionDate: string, here: StromData, there: StromData,
        opts: { off?: boolean; notWritten?: number; images?: { label: string; detail: string; checked: boolean };
            decided?: { intro: string; later: string; rows: (row: ValueChange) => boolean };
            hypotheses?: ReadonlyArray<{ personName: string; text: string; inApp: boolean }> } = {}): Promise<{ choice: 'load' | 'copy'; images: boolean } | null> {
        document.querySelectorAll(`#${LOAD_ID}`).forEach(el => el.remove());
        // The load's progress toast goes while it is asked, and comes back after Load (waiting buttons §2.3).
        currentTreeLoad()?.pause();
        const s = strings.sync;
        const diff = diffValues(here, there, { parents: true });
        const decided = opts.decided;
        // The decided values first, the rest in their order.
        if (decided) diff.rows = [...diff.rows.filter(r => decided.rows(r)), ...diff.rows.filter(r => !decided.rows(r))];
        // The people of the value rows and of the hypotheses' rows (spec 074 DEV §5), each once.
        const rowNames = new Set(diff.rows.map(r => r.name));
        const people = new Set(diff.rows.map(r => r.personId)).size
            + new Set((opts.hypotheses ?? []).map(h => h.personName).filter(n => !rowNames.has(n))).size;
        const row = (r: ValueChange, first: boolean): string => {
            const here = valueText(r, r.here);
            const there = r.field === 'person' ? s.fieldPersonGone : valueText(r, r.there);
            return `<tr${first ? ' class="is-first"' : ''}>`
                + `<td class="research-load-who">${first ? esc(r.name) : ''}</td>`
                + `<td class="research-load-field">${esc(fieldLabel(r))}${decided?.rows(r)
                    ? ` <span class="research-load-conflict research-load-decided">${esc(s.conflictDecidedTag)}</span>`
                    : r.conflict ? ` <span class="research-load-conflict">${esc(s.conflictTag)}</span>` : ''}</td>`
                + `<td class="research-load-change">${noteDiffHtml(r)
                    ?? `<span class="research-load-here">${esc(here)}</span> <span aria-hidden="true">→</span> <span class="research-load-there">${esc(there)}</span>`}</td>`
                + '</tr>';
        };
        // A hypothesis decided (spec 074 DEV §5): its row first, "in the app" for one decided here.
        const hypoRows = (opts.hypotheses ?? []).map((h, i) => `<tr class="research-load-hypo${i === 0 ? ' is-first' : ''}">`
            + `<td class="research-load-who">${esc(h.personName)}</td>`
            + `<td class="research-load-field" colspan="2">${esc(h.text)}${h.inApp ? ` <span class="research-load-inapp">${esc(strings.research.hypoInApp)}</span>` : ''}</td>`
            + '</tr>');
        const rows = [...hypoRows, ...diff.rows.map((r, i) => row(r, i === 0 || diff.rows[i - 1].personId !== r.personId || diff.rows[i - 1].name !== r.name))];
        // The sources' own texts it replaces (a note edited here): under the source's title, after the people.
        const sourceRow = (r: SourceValueChange, first: boolean): string => {
            const text = (v: string): string => !v ? '–' : r.field === 'recordDate' ? formatFlexDate(v) || v : v;
            return `<tr${first ? ' class="is-first"' : ''}>`
                + `<td class="research-load-who research-load-who--source">${first ? esc(r.title) : ''}</td>`
                + `<td class="research-load-field">${esc(sourceFieldLabel(r.field))}</td>`
                + `<td class="research-load-change">${noteDiffHtml(r)
                    ?? `<span class="research-load-here">${esc(text(r.here))}</span> <span aria-hidden="true">→</span> <span class="research-load-there">${esc(r.field === 'source' ? s.fieldPersonGone : text(r.there))}</span>`}</td>`
                + '</tr>';
        };
        const ofSources = diffSourceValues(here, there);
        rows.push(...ofSources.map((r, i) => sourceRow(r, i === 0 || ofSources[i - 1].sourceId !== r.sourceId)));
        const more = Math.max(0, rows.length - ROWS_SHOWN);
        // After a decision: Later or Load, never a copy.
        const overwrite = !decided && (!!opts.off || (opts.notWritten ?? 0) > 0);
        const warn = [opts.off ? s.offOverwrite : '', (opts.notWritten ?? 0) > 0 ? s.loadOverNotWritten(opts.notWritten!) : ''].filter(Boolean);
        const added = diff.addedPersons + diff.addedFacts > 0 ? s.loadAdded(diff.addedPersons, diff.addedFacts) : '';
        // A number only added to sources' places: a sentence each, not a row at every citation (not counted as changes).
        const numbers = [diff.numbersAdded.image ? s.loadImageNumbers(diff.numbersAdded.image) : '',
            diff.numbersAdded.folio ? s.loadFolioNumbers(diff.numbersAdded.folio) : ''].filter(Boolean);
        // A file taken off here that the research did not take: the kept copy of its version has no files to tell it by (1223).
        // Without the images it does not come back: said only while they are to be loaded (1224).
        const things = this.researchReturning(there, here);
        const fileReturns = !things.length && filesNotTaken(researchAutoState(DataManager.getCurrentTreeId() ?? '').filesLeft)
            && researchHoldsMoreFiles(there, this.researchTreeWithWaiting(DataManager.getCurrentTreeId(), here));
        const returning = (images: boolean): string => returningHtml(images ? things : things.filter(t => !OF_IMAGES.has(t.field)), there)
            || (fileReturns && images ? `<p class="research-load-returning">${esc(strings.deletedThings.returning)}</p>` : '');
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = LOAD_ID;
        overlay.innerHTML = `
            <div class="modal modal--lg research-load${decided ? ' research-load--decided' : ''}" role="dialog" data-dialog-kind="decision" aria-modal="true" aria-labelledby="research-load-title">
                <div class="modal-header">
                    <div class="audit-log-heading">
                        <h2 id="research-load-title">${esc(s.loadTitle)}</h2>
                        <div class="audit-log-subtitle">${esc(s.loadSub(treeName, versionDate))}</div>
                    </div>
                </div>
                <div class="research-load-body">
                    ${decided ? `<p class="research-load-intro">${esc(decided.intro)}</p>` : ''}
                    ${warn.map(w => `<p class="research-load-warn">${esc(w)}</p>`).join('')}
                    ${rows.length ? `
                    <div class="research-load-table-wrap" id="research-load-table-wrap">
                        <table class="research-load-table">
                            <thead><tr><th>${esc(people ? s.loadColPerson(people) : strings.sources.factRowLabel)}</th><th>${esc(s.loadColField)}</th><th>${esc(s.loadColChange)}</th></tr></thead>
                            <tbody>${rows.map((r, i) => i < ROWS_SHOWN ? r : r.replace('<tr', '<tr data-more hidden')).join('')}</tbody>
                        </table>
                    </div>
                    ${more ? `<button type="button" class="link-button research-load-more" id="research-load-more" aria-expanded="false" data-more-label="${esc(s.loadMore(more))}">${esc(s.loadMore(more))}</button>` : ''}`
                    : opts.notWritten ? '' : `<p class="research-load-nothing">${esc(s.nothingOverwritten)}</p>`}
                    <div id="research-load-returns">${returning(opts.images?.checked ?? true)}</div>
                    ${numbers.map(n => `<p class="research-load-numbers">${esc(n)}</p>`).join('')}
                    ${added ? `<p class="research-load-added">${esc(added)}</p>` : ''}
                    ${opts.images ? `
                    <label class="research-load-images"><input type="checkbox" id="research-load-images"${opts.images.checked ? ' checked' : ''}>
                        <span>${esc(opts.images.label)} <span class="research-adopt-size">${esc(opts.images.detail)}</span></span></label>` : ''}
                    <p class="research-load-backup-narrow">${esc(decided ? decided.later : s.loadBackupNote)}</p>
                </div>
                <div class="buttons research-load-foot">
                    <span class="research-send-dialog-note research-load-backup">${esc(decided ? decided.later : s.loadBackupNote)}</span>
                    <button type="button" class="secondary" id="research-load-cancel" data-dismiss>${esc(decided ? strings.conflict.later : strings.buttons.cancel)}</button>
                    ${overwrite ? `<button type="button" class="secondary" id="research-load-copy">${esc(strings.research.openCopy)}</button>` : ''}
                    <button type="button" class="primary" id="research-load-ok">${esc(overwrite ? s.loadOverwrite : s.load)}</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        this.pushDialog(LOAD_ID);
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);
        const imagesBox = overlay.querySelector<HTMLInputElement>('#research-load-images');
        imagesBox?.addEventListener('change', () => {
            overlay.querySelector('#research-load-returns')!.innerHTML = returning(imagesBox.checked);
        });
        const moreBtn = overlay.querySelector<HTMLButtonElement>('#research-load-more');
        moreBtn?.addEventListener('click', () => {
            const open = moreBtn.getAttribute('aria-expanded') !== 'true';
            overlay.querySelectorAll<HTMLElement>('tr[data-more]').forEach(tr => { tr.hidden = !open; });
            moreBtn.setAttribute('aria-expanded', String(open));
            moreBtn.textContent = open ? s.loadHide : moreBtn.dataset.moreLabel ?? '';
            overlay.querySelector('#research-load-table-wrap')?.classList.toggle('is-open', open);
        });
        return new Promise(resolve => {
            const finish = (choice: 'load' | 'copy' | null): void => {
                const images = overlay.querySelector<HTMLInputElement>('#research-load-images')?.checked ?? false;
                this.closeResearchLoad();
                if (choice) currentTreeLoad()?.resume();
                resolve(choice ? { choice, images } : null);
            };
            this.researchLoadResolve = () => finish(null);
            (overlay.querySelector('#research-load-cancel') as HTMLButtonElement).onclick = () => finish(null);
            overlay.querySelector<HTMLButtonElement>('#research-load-copy')?.addEventListener('click', () => finish('copy'));
            (overlay.querySelector('#research-load-ok') as HTMLButtonElement).onclick = () => finish('load');
            (overlay.querySelector('#research-load-ok') as HTMLButtonElement).focus();
        });
    },

    /** Escape (the dialog's Cancel): nothing loads. */
    cancelResearchLoad(): void {
        const resolve = this.researchLoadResolve;
        if (resolve) resolve();
        else this.closeResearchLoad();
    },

    closeResearchLoad(): void {
        this.researchLoadResolve = null;
        document.querySelectorAll(`#${LOAD_ID}`).forEach(el => el.remove());
        this.dialogStack = this.dialogStack.filter(d => d !== LOAD_ID);
    },
});
