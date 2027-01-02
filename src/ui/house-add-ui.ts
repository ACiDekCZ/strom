/**
 * "Add to the tree…" of a house's row off the tree (spec 145 T34 §3): a small dialog over the house page — the name
 * (two words split into the given name and the surname), the sex guessed from the name, the residence in the house
 * from–to, the relation to a person of the tree (the research's hypothesis preselected) and what is attached (the
 * row's sources as the residence's citations). One write is one undo step: the person, the relation, the residence
 * with its citations and the row's link (HouseUserData.links). The link goes to the research (`POST
 * /houses/resident`) once the person has its research id, after the tree is sent; until then it waits.
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { DataManager } from '../data.js';
import { AuditLogManager } from '../audit-log.js';
import { TreeRenderer } from '../renderer.js';
import { strings } from '../strings.js';
import { displayYear } from '../dates.js';
import { houseNamedTitle, houseTitle, type TreeHouse } from '../houses.js';
import { treeHousesOf } from '../tree-held.js';
import { housePrivacyContext } from '../house-privacy.js';
import { houseFeature, linkHouseResident, type HouseHolder, type HouseResearch, type HouseResident } from '../house-bridge.js';
import {
    HOUSE_ADD_RELATIONS, houseAddCandidates, houseAddPreset, houseAddSources, houseFactPlace, houseStayDate, splitRowName,
    type HouseAddRelation,
} from '../house-add.js';
import { personResearchRef } from '../verify.js';
import { shownNameOrEmpty } from '../person-name.js';
import { isGender } from '../model-values.js';
import type { Gender, PersonId } from '../types.js';
import { armGenderGuess, flushGenderGuess, type GenderGuessIds } from './gender-guess.js';
import { focusFirstInvalidDate } from './date-field-check.js';
import { normalizeModal } from './modal-skeleton.js';
import { uiModule } from './module.js';

export const HOUSE_ADD_ID = 'house-add-modal';

export const HOUSE_ADD_GENDER_IDS: GenderGuessIds = {
    name: 'house-add-first', select: 'house-add-gender', segment: 'house-add-gender-segment', note: 'house-add-gender-note',
};

/** What the dialog writes (read from its fields, or given by a test). */
export interface HouseAddInput {
    firstName: string;
    lastName: string;
    gender: Gender;
    from: string;
    to: string;
    /** The person of the tree the relation goes to (none: only the house). */
    personId: PersonId | null;
    relation: HouseAddRelation;
    /** A person of the tree the row is (the duplicate hint's "Use existing"): no new person is made. */
    existing?: PersonId;
}

interface Open {
    house: TreeHouse;
    row: HouseHolder | HouseResident;
    research: HouseResearch;
    opener: HTMLElement | null;
}
let open: Open | null = null;

/** Links the research has heard of (or refused for good) in this session, by bridge, house, row and person. */
const linkSent = new Set<string>();
/** When a link was last offered to the research: one waiting for the tree's send is asked again after a while. */
const linkTried = new Map<string, number>();
const LINK_RETRY_MS = 60_000;
let flushing = false;

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const el = <T extends HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;

/** The relation's word for the new person's sex ("sister" for a woman, "sibling" when not known). */
function relWord(rel: Exclude<HouseAddRelation, 'none'>, gender: Gender): string {
    const words = strings.houses.add.relOpt[rel];
    return gender === 'male' ? words[0] : gender === 'female' ? words[1] : words[2];
}

export function housePersonLabel(id: PersonId): string {
    const p = DataManager.getPerson(id);
    if (!p) return '';
    const year = displayYear(p.birthDate);
    return year ? `${shownNameOrEmpty(p)} (*${year})` : shownNameOrEmpty(p);
}

/** The relations a person of the tree may get to a new person: a parent only into a free slot. */
function relationsFor(personId: PersonId | null): HouseAddRelation[] {
    if (!personId) return ['none'];
    return [...HOUSE_ADD_RELATIONS.filter(r => r !== 'parent' || DataManager.parentSlotFree(personId)), 'none'];
}

export const houseAddMethods = uiModule({
    /** Open the dialog for a row of the house (the house page's "Add to the tree…"). */
    showHouseAddDialog(house: TreeHouse, row: HouseHolder | HouseResident, research: HouseResearch): void {
        if (DataManager.housesReadOnly()) return;
        const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        document.getElementById(HOUSE_ADD_ID)?.remove();
        open = { house, row, research, opener };
        const H = strings.houses;
        const A = H.add;
        const P = H.page;
        const data = DataManager.getData();
        const pctx = housePrivacyContext(data, new Date());
        const { first, last } = splitRowName(row.name);
        const candidates = houseAddCandidates(data, house, research, pctx, row);
        const family = row.family;
        const toPerson = pctx.personOfRef(family?.to);
        const isHolder = research.holders.some(h => h.id === row.id);
        const role = !isHolder && 'role' in row && row.role ? P.role[row.role] : '';
        const rowHint = [houseNamedTitle(house), isHolder ? P.colHolder : P.colResident, role].filter(Boolean).join(' · ');
        const gender = (g: Gender, label: string): string =>
            `<button type="button" class="segment-btn sel-opt" data-sel-form="seg" data-gender="${g}" aria-pressed="false">${esc(label)}</button>`;
        const relGroup = !candidates.length ? '' : `
            <div class="form-group">
                <label id="house-add-rel-label">${esc(A.rel)}</label>
                <div class="form-row" role="group" aria-labelledby="house-add-rel-label">
                    <div class="form-group half"><select id="house-add-person" aria-label="${esc(A.person)}">${
                        candidates.map(id => `<option value="${esc(id)}">${esc(housePersonLabel(id))}</option>`).join('')}</select></div>
                    <div class="form-group half"><select id="house-add-rel" aria-label="${esc(A.relKind)}"></select></div>
                </div>
                <div class="pm-date-hint rel-from" id="house-add-research" hidden><span class="rel-from-text"></span></div>
                <div class="pm-date-hint" id="house-add-sibling" hidden></div>
            </div>`;
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active house-add-overlay';
        overlay.id = HOUSE_ADD_ID;
        overlay.innerHTML = `
            <div class="modal form-modal modal--md house-add-modal" role="dialog" aria-modal="true" aria-labelledby="${HOUSE_ADD_ID}-title">
                <div class="modal-header">
                    <h2 id="${HOUSE_ADD_ID}-title">${esc(A.title)}</h2>
                    <button type="button" class="close-btn" aria-label="${esc(strings.buttons.close)}">&times;</button>
                </div>
                <div class="modal-content">
                    <div class="form-row">
                        <div class="form-group half">
                            <label for="house-add-first">${esc(strings.labels.firstName)}</label>
                            <input type="text" id="house-add-first" autocapitalize="words" autocomplete="off" value="${esc(first)}">
                        </div>
                        <div class="form-group half">
                            <label for="house-add-last">${esc(strings.labels.lastName)}</label>
                            <input type="text" id="house-add-last" autocapitalize="words" autocomplete="off" value="${esc(last)}">
                        </div>
                    </div>
                    <div class="pm-date-hint rel-from house-add-from"><span class="rel-from-text">${esc(A.from(houseTitle(house)))}</span></div>
                    <div class="form-group">
                        <label id="house-add-gender-label">${esc(strings.labels.gender)}</label>
                        <div class="gender-row">
                            <div class="segment sel-seg gender-segment" id="house-add-gender-segment" role="group" aria-labelledby="house-add-gender-label">
                                ${gender('male', strings.gender.male)}${gender('female', strings.gender.female)}${gender('unknown', strings.gender.unknown)}
                            </div>
                            <span class="pm-date-hint gender-note" id="house-add-gender-note" role="status" hidden></span>
                        </div>
                        <select id="house-add-gender" class="pm-hidden-select" tabindex="-1" aria-hidden="true">
                            <option value="male"></option><option value="female"></option><option value="unknown" selected></option>
                        </select>
                    </div>
                    <div id="duplicate-suggest-house" class="duplicate-suggest" style="display:none;"></div>
                    <div class="form-group">
                        <label id="house-add-stay-label">${esc(A.stay)}</label>
                        <div class="form-row house-add-stay" role="group" aria-labelledby="house-add-stay-label">
                            <div class="form-group half"><input type="text" class="flex-date" id="house-add-from" autocomplete="off" aria-label="${esc(A.stayFrom)}" placeholder="${esc(A.stayFrom)}" value="${esc(row.from ?? '')}"></div>
                            <div class="form-group half"><input type="text" class="flex-date" id="house-add-to" autocomplete="off" aria-label="${esc(A.stayTo)}" placeholder="${esc(A.stayTo)}" value="${esc(row.to ?? '')}"></div>
                        </div>
                        <div class="pm-date-hint house-add-row">${esc(rowHint)}</div>
                    </div>
                    ${relGroup}
                    <div class="form-group house-add-attach">
                        <label>${esc(A.attach)}</label>
                        <ul class="add-tree-srcs" id="house-add-srcs"></ul>
                    </div>
                </div>
                <div class="buttons">
                    <button type="button" class="secondary" data-dismiss>${esc(strings.buttons.cancel)}</button>
                    <button type="button" class="primary house-add-go">${esc(A.go)}</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);

        const close = (): void => this.closeHouseAddDialog();
        (overlay.querySelector('.close-btn') as HTMLButtonElement).onclick = close;
        (overlay.querySelector('[data-dismiss]') as HTMLButtonElement).onclick = close;
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
        overlay.querySelector<HTMLButtonElement>('.house-add-go')!.onclick = () => this.houseAddSubmit();

        // The sex: a segment over the hidden select, guessed from the given name as in Add relative.
        const select = el<HTMLSelectElement>('house-add-gender')!;
        overlay.querySelectorAll<HTMLButtonElement>('#house-add-gender-segment .segment-btn').forEach(btn => {
            btn.onclick = () => {
                select.value = btn.dataset.gender ?? 'unknown';
                select.dispatchEvent(new Event('change', { bubbles: true }));
            };
        });
        armGenderGuess(HOUSE_ADD_GENDER_IDS, true);
        select.addEventListener('change', () => this.houseAddSync());
        el('house-add-first')?.dispatchEvent(new Event('change'));

        // The relation: the hypothesis' person and relation preselected (a relative: none), the rest follows.
        const personSel = el<HTMLSelectElement>('house-add-person');
        if (personSel && toPerson && candidates.includes(toPerson)) personSel.value = toPerson;
        personSel?.addEventListener('change', () => this.houseAddSync());
        el<HTMLSelectElement>('house-add-rel')?.addEventListener('change', () => this.houseAddSync());
        for (const id of ['house-add-from', 'house-add-to']) el(id)?.addEventListener('input', () => this.houseAddSync());
        const preset = toPerson && personSel?.value === toPerson ? houseAddPreset(family?.relation) : null;
        this.houseAddSync(preset ?? 'none');
        this.initDuplicateSuggest('house');
        this.runDuplicateCheck('house');
        el<HTMLInputElement>('house-add-first')?.focus();
    },

    /**
     * The dialog's parts that follow its fields: the sex's segment, the relations for the person chosen (in the
     * words of the new person's sex; the one chosen kept while the person takes it), the research's sentence, the
     * sibling without parents and what is attached. `rel`: the relation to choose.
     */
    houseAddSync(rel?: HouseAddRelation): void {
        if (!open) return;
        const A = strings.houses.add;
        const P = strings.houses.page;
        const genderValue = el<HTMLSelectElement>('house-add-gender')?.value;
        const gender: Gender = isGender(genderValue) ? genderValue : 'unknown';
        document.querySelectorAll<HTMLButtonElement>('#house-add-gender-segment .segment-btn').forEach(btn => {
            const on = btn.dataset.gender === gender;
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-pressed', String(on));
        });
        const personSel = el<HTMLSelectElement>('house-add-person');
        const relSel = el<HTMLSelectElement>('house-add-rel');
        const personId = (personSel?.value || null) as PersonId | null;
        if (relSel) {
            const was = rel ?? (relSel.value as HouseAddRelation);
            const offer = relationsFor(personId);
            relSel.innerHTML = offer.map(r => `<option value="${r}">${esc(r === 'none' ? A.none : relWord(r, gender))}</option>`).join('');
            relSel.value = offer.includes(was) ? was : 'none';
        }
        const chosen = (relSel?.value ?? 'none') as HouseAddRelation;
        // The research's word of the hypothesis, under the relation of its own person.
        const research = el('house-add-research');
        const family = open.row.family;
        const toPerson = family ? housePrivacyContext(DataManager.getData(), new Date()).personOfRef(family.to) : null;
        if (research) {
            const show = !!family && !!toPerson && toPerson === personId;
            research.hidden = !show;
            const text = research.querySelector('.rel-from-text');
            if (text && family) {
                text.textContent = [`${A.byResearch} ${P.familyRel[family.relation]}`, family.certainty ? P.certainty[family.certainty] : '']
                    .filter(Boolean).join(' · ');
            }
        }
        // A sibling of one without parents: both get shared unknown parents (as Add sibling makes them).
        const sibling = el('house-add-sibling');
        if (sibling) {
            const p = personId ? DataManager.getPerson(personId) : undefined;
            const show = chosen === 'sibling' && !!p && p.parentIds.length === 0;
            sibling.hidden = !show;
            sibling.textContent = show && p ? A.siblingNoParents(shownNameOrEmpty(p)) : '';
        }
        // What is attached: the row's sources (and the hypothesis' ones, marked), and the residence itself.
        const list = el('house-add-srcs');
        if (list) {
            const srcs = houseAddSources(DataManager.getData(), open.row);
            const from = el<HTMLInputElement>('house-add-from')?.value.trim() ?? '';
            const to = el<HTMLInputElement>('house-add-to')?.value.trim() ?? '';
            const when = from || to ? `${from}–${to}` : '';
            list.innerHTML = [
                ...srcs.map(s => `<li>${esc(s.hypothesis ? `${s.label} ${A.hypothesis}` : s.label)}</li>`),
                `<li>${esc(A.residence(houseTitle(open.house), when))}</li>`,
            ].join('');
        }
    },

    /** Close the dialog; the focus back to what opened it (the row's action), else the page. */
    closeHouseAddDialog(): void {
        const node = document.getElementById(HOUSE_ADD_ID);
        const back = open?.opener ?? null;
        open = null;
        this.clearDuplicateSuggest('house');
        if (!node) return;
        node.remove();
        if (back?.isConnected) back.focus({ preventScroll: true });
    },

    /** "Add to the tree": the fields read and written; a date that does not read keeps the dialog open. */
    houseAddSubmit(existing?: PersonId): void {
        if (!open) return;
        flushGenderGuess(HOUSE_ADD_GENDER_IDS);
        const value = (id: string): string => el<HTMLInputElement>(id)?.value.trim() ?? '';
        const genderValue = el<HTMLSelectElement>('house-add-gender')?.value;
        const input: HouseAddInput = {
            firstName: value('house-add-first'), lastName: value('house-add-last'),
            gender: isGender(genderValue) ? genderValue : 'unknown',
            from: value('house-add-from'), to: value('house-add-to'),
            personId: (el<HTMLSelectElement>('house-add-person')?.value || null) as PersonId | null,
            relation: (el<HTMLSelectElement>('house-add-rel')?.value || 'none') as HouseAddRelation,
            ...(existing ? { existing } : {}),
        };
        if (!existing && !input.firstName && !input.lastName) { el<HTMLInputElement>('house-add-first')?.focus(); return; }
        if (houseStayDate(input.from, input.to) === null) {
            if (!focusFirstInvalidDate(document.getElementById(HOUSE_ADD_ID))) this.showToast(strings.personModal.invalidDate, 5000);
            return;
        }
        const { house, row } = open;
        const id = this.houseAddSave(house, row, input);
        if (!id) return;
        this.closeHouseAddDialog();
        if (!existing) this.offerDuplicateMerge('house', id);
        this.houseRowLinked(row.id);
        TreeRenderer.render();
        this.refreshSearch();
        void this.flushHouseLinks();
    },

    /** The duplicate hint's "Use existing": the row is that person of the tree (its residence, sources and link). */
    houseAddUseExisting(personId: string): void {
        if (!open || !DataManager.getPerson(personId as PersonId)) return;
        this.houseAddSubmit(personId as PersonId);
    },

    /** The duplicate hint's "It's the same person – don't add": the dialog and the page close, the person shown. */
    houseAddOpenPerson(personId: string): void {
        if (!DataManager.getPerson(personId as PersonId)) return;
        this.closeHouseAddDialog();
        this.closeHousePage({ restore: false });
        this.closeHouseParents();
        this.focusFromMap(personId);
    },

    /**
     * The write, one undo step: the person (or the one of the tree given), the residence in the house with the
     * row's sources as its citations (another page of a book: the tree's copy of it, made when missing), the row's
     * link (HouseUserData.links) and the relation (as Add relative makes it). The toast "{name} is in the tree."
     * with "Open person" and Undo. Returns the person, null when nothing was written.
     */
    houseAddSave(house: TreeHouse, row: HouseHolder | HouseResident, input: HouseAddInput): PersonId | null {
        if (DataManager.housesReadOnly()) return null;
        const date = houseStayDate(input.from, input.to);
        if (date === null) return null;
        const existing = input.existing ? DataManager.getPerson(input.existing) : undefined;
        if (input.existing && !existing) return null;
        const target = input.personId && DataManager.getPerson(input.personId) && input.personId !== input.existing ? input.personId : null;
        const relation: HouseAddRelation = target ? input.relation : 'none';
        if (relation !== 'none' && target) {
            const ok = existing ? this.canLinkRelation(target, existing.id, relation) : relation !== 'parent' || DataManager.parentSlotFree(target);
            if (!ok) { this.showLinkRefused(); return null; }
        }
        const data = DataManager.getData();
        const { place, address } = houseFactPlace(data, house);
        const sources = houseAddSources(data, row);
        const treeId = DataManager.getCurrentTreeId();
        let personId: PersonId | null = null;
        let name = '';
        const label = houseTitle(house);
        // The Undo toast's sentence, read when the batch is committed (after the person and its name are made).
        const toast = { text: '' };
        DataManager.runBatch(null, () => {
            AuditLogManager.beginBatch();
            const person = existing ?? DataManager.createPerson({ firstName: input.firstName, lastName: input.lastName, gender: input.gender }, false);
            personId = person.id;
            name = shownNameOrEmpty(person) || [input.firstName, input.lastName].filter(Boolean).join(' ');
            toast.text = strings.houses.add.done(name || '?');
            const ids = sources.map(s => s.id ?? (s.make ? DataManager.addSource(s.make)?.id : undefined)).filter((x): x is string => !!x);
            DataManager.addLifeEvent(person.id, {
                type: 'residence', place, ...(address ? { address } : {}), ...(date ? { date } : {}),
                ...(ids.length ? { sourceIds: [...new Set(ids)] } : {}),
            });
            const user = DataManager.getData().houses?.[house.id] ?? {};
            DataManager.setHouseUserData(house.id, { ...user, links: { ...user.links, [row.id]: { person: person.id, relation } } }, label);
            if (relation !== 'none' && target) {
                this.applyRelation(target, person.id, relation);
            } else {
                AuditLogManager.endBatch(treeId, existing ? 'house.edit' : 'person.create',
                    existing ? strings.auditLog.houseChanged(label) : strings.auditLog.createdPerson(name));
            }
        }, toast);
        if (!personId) return null;
        const id: PersonId = personId;
        this.addUndoToastLead(strings.houses.add.open, () => this.houseAddOpenPerson(id));
        return id;
    },

    /**
     * Tell the research of the rows taken into the tree (`POST /houses/resident`, feature `house.residentLink`):
     * each link whose person has its research id (P…, after the tree was sent) and whose house the research knows.
     * One the research does not know the person of yet (`person-unknown`) or could not be reached waits for the next
     * time; done, already linked or a row it no longer has: not again. Quiet: nothing in the page.
     */
    async flushHouseLinks(): Promise<void> {
        if (flushing || DataManager.housesReadOnly()) return;
        const b = this.houseResearchBridge();
        if (!b || !houseFeature(b.features, 'house.residentLink')) return;
        const data = DataManager.getData();
        const entries = Object.entries(data.houses ?? {}).filter(([, u]) => u.links && Object.keys(u.links).length);
        if (!entries.length) return;
        flushing = true;
        try {
            let houses: readonly TreeHouse[] | null = null;
            for (const [houseId, user] of entries) {
                for (const [rowId, link] of Object.entries(user.links ?? {})) {
                    const person = data.persons[link.person];
                    const ref = person ? personResearchRef(person) : null;
                    if (!ref) continue;
                    const key = `${b.base}|${houseId}|${rowId}|${ref}`;
                    if (linkSent.has(key)) continue;
                    const last = linkTried.get(key);
                    if (last !== undefined && Date.now() - last < LINK_RETRY_MS) continue;
                    houses ??= treeHousesOf(data);
                    const house = houses.find(h => h.id === houseId);
                    const row = house ? this.houseResearchRow(house) : null;
                    if (!house || !row) continue;
                    const item = this.houseResearchItem(this.housePageResearch(house, false), rowId);
                    if (item?.person === ref) { linkSent.add(key); continue; }
                    linkTried.set(key, Date.now());
                    const r = await linkHouseResident(b.base, row.id ?? row.key, rowId, ref, link.relation, b.features);
                    if (r.ok) {
                        linkSent.add(key);
                        this.houseRowLinked(rowId, r.house);
                    } else if (r.code === 'row-linked' || r.code === 'row-unknown' || r.code === 'invalid') {
                        linkSent.add(key);
                    }
                }
            }
        } finally {
            flushing = false;
        }
    },
});

/** A row's link was undone (spec 145 T36): linked to the same person later, the research hears of it again. */
export function forgetHouseLinkSent(houseId: string, rowId: string): void {
    const part = `|${houseId}|${rowId}|`;
    for (const key of [...linkSent]) if (key.includes(part)) linkSent.delete(key);
    for (const key of [...linkTried.keys()]) if (key.includes(part)) linkTried.delete(key);
}

/** Forget what was sent (tests). */
export function resetHouseAddState(): void {
    open = null;
    linkSent.clear();
    linkTried.clear();
    flushing = false;
}
