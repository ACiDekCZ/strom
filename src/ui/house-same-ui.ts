/**
 * "It is a person of the tree…" of a house's row (spec 145 T36): a small dialog over the house page — the people the
 * research suggests for the row with why (none chosen: the choice is the reader's), and any other person of the tree
 * the research knows (P…). The confirmed person goes to the research at once (`POST /houses/resident {same: true}`);
 * nothing is written to the person or to the tree. "Unlink" takes a row's person away again, whoever linked it.
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import { houseNamedTitle, houseTitle, type TreeHouse } from '../houses.js';
import { housePrivacyContext } from '../house-privacy.js';
import { houseFeature, linkHouseSame, unlinkHouseRow as postUnlink, type HouseHolder, type HouseResearch, type HouseResident } from '../house-bridge.js';
import { houseSameWhyText } from '../house-page.js';
import { PersonPicker } from '../person-picker.js';
import { personResearchRef } from '../verify.js';
import { shownNameOrEmpty } from '../person-name.js';
import type { HouseUserData, PersonId } from '../types.js';
import { runBusy } from './busy.js';
import { forgetHouseLinkSent, housePersonLabel } from './house-add-ui.js';
import { normalizeModal } from './modal-skeleton.js';
import { uiModule } from './module.js';

export const HOUSE_SAME_ID = 'house-same-modal';
const PICKER_ID = 'house-same-picker';

interface Open {
    opener: HTMLElement | null;
    picker: PersonPicker;
}
let open: Open | null = null;

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export const houseSameMethods = uiModule({
    /** Open the dialog for a row of the house off the tree. */
    showHouseSameDialog(house: TreeHouse, row: HouseHolder | HouseResident, research: HouseResearch): void {
        if (DataManager.housesReadOnly()) return;
        const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        this.closeHouseSameDialog();
        const S = strings.houses.same;
        const P = strings.houses.page;
        const pctx = housePrivacyContext(DataManager.getData(), new Date());
        const candidates = (row.candidates ?? []).flatMap(c => {
            const id = pctx.personOfRef(c.person);
            return id ? [{ id, why: houseSameWhyText(c.why, P.linkWhy) }] : [];
        });
        const people = DataManager.getAllPersons().filter(p => !p.isPlaceholder);
        const known = people.filter(p => !!personResearchRef(p));
        const years = [row.from, row.to].some(Boolean) ? `${row.from ?? ''}–${row.to ?? ''}` : '';
        const suggested = !candidates.length ? '' : `
            <fieldset class="house-split-which house-same-cands"><legend>${esc(S.suggested)}</legend>
                ${candidates.map(c => `<label><input type="radio" name="house-same-person" value="${esc(c.id)}"> <span>${esc(housePersonLabel(c.id))}${
                    c.why ? `<span class="sub">${esc(`${P.linkMatch} ${c.why}`)}</span>` : ''}</span></label>`).join('')}
            </fieldset>`;
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active house-same-overlay';
        overlay.id = HOUSE_SAME_ID;
        overlay.innerHTML = `
            <div class="modal form-modal modal--md house-same-modal" role="dialog" aria-modal="true" aria-labelledby="${HOUSE_SAME_ID}-title">
                <div class="modal-header">
                    <h2 id="${HOUSE_SAME_ID}-title">${esc(S.title)}</h2>
                    <button type="button" class="close-btn" aria-label="${esc(strings.buttons.close)}">&times;</button>
                </div>
                <div class="modal-content">
                    <p class="house-same-row"><strong>${esc(row.name)}</strong><span class="pm-date-hint">${
                        esc([houseNamedTitle(house), years].filter(Boolean).join(' · '))}</span></p>
                    ${suggested}
                    <div class="form-group">
                        <label id="house-same-other">${esc(S.other)}</label>
                        <div id="${PICKER_ID}" role="group" aria-labelledby="house-same-other"></div>
                        ${known.length < people.length ? `<div class="pm-date-hint">${esc(S.notSent)}</div>` : ''}
                    </div>
                    <p class="house-sub-note">${esc(S.note)}</p>
                </div>
                <div class="buttons">
                    <button type="button" class="secondary" data-dismiss>${esc(strings.buttons.cancel)}</button>
                    <button type="button" class="primary house-same-go" disabled>${esc(S.go)}</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);

        const go = overlay.querySelector<HTMLButtonElement>('.house-same-go')!;
        const radios = [...overlay.querySelectorAll<HTMLInputElement>('input[name="house-same-person"]')];
        let chosen: PersonId | null = null;
        const choose = (id: PersonId | null): void => { chosen = id; go.disabled = !id; };
        const picker = new PersonPicker({
            containerId: PICKER_ID,
            placeholder: strings.materials.attachPersonPh,
            showBirthYear: true,
            persons: known,
            onSelect: id => {
                for (const r of radios) r.checked = false;
                choose(id);
            },
        });
        // Another name being typed: the person picked before is no longer the choice.
        overlay.querySelector(`#${PICKER_ID} input`)?.addEventListener('input', () => {
            if (!radios.some(r => r.checked)) choose(null);
        });
        open = { opener, picker };
        for (const r of radios) {
            r.onchange = () => {
                // One choice at a time: the picker's person goes.
                picker.clear();
                choose(r.value as PersonId);
            };
        }
        const close = (): void => this.closeHouseSameDialog();
        overlay.querySelector<HTMLButtonElement>('.close-btn')!.onclick = close;
        overlay.querySelector<HTMLButtonElement>('[data-dismiss]')!.onclick = close;
        overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
        go.onclick = () => { if (chosen) void this.linkHouseRowSame(house, row, research, chosen, go); };
        if (radios.length) radios[0].focus();
        else picker.focusInput();
    },

    /** Close the dialog; the focus back to what opened it. */
    closeHouseSameDialog(): void {
        const was = open;
        open = null;
        was?.picker.destroy();
        const node = document.getElementById(HOUSE_SAME_ID);
        if (!node) return;
        node.remove();
        if (was?.opener?.isConnected) was.opener.focus({ preventScroll: true });
    },

    /** The row said to be this person: sent to the research; a refusal keeps the dialog open with its reason in a toast. */
    async linkHouseRowSame(house: TreeHouse, row: HouseHolder | HouseResident, research: HouseResearch, personId: PersonId,
        button: HTMLElement): Promise<void> {
        const b = this.houseResearchBridge();
        const person = DataManager.getPerson(personId);
        const ref = person ? personResearchRef(person) : null;
        if (!b || !person || !ref || !houseFeature(b.features, 'house.residentSame')) return;
        const r = await runBusy(button, () => linkHouseSame(b.base, research.id ?? research.key, row.id, ref, b.features),
            { label: strings.busy.sending, kind: 'write' });
        if (!r) return;
        if (!r.ok) { this.showToast(this.houseFamilyError(r), 6000); return; }
        this.closeHouseSameDialog();
        this.showToast(strings.houses.same.done(row.name, shownNameOrEmpty(person)), 5000);
        this.houseRowLinked(row.id, r.house);
        this.focusHouseRow(row.id);
        void this.loadHouseStates();
    },

    /**
     * "Unlink" of a row (spec 145 T36): the research forgets its person (one it never heard of: nothing to send), and so
     * does the tree's own link of the row ("Add to the tree…"), or the row would be offered to the research again.
     * The person, their residence and sources stay as they are.
     */
    async unlinkHouseRow(house: TreeHouse, row: HouseHolder | HouseResident, research: HouseResearch, button: HTMLElement): Promise<void> {
        const b = this.houseResearchBridge();
        if (!b || !houseFeature(b.features, 'house.residentSame') || DataManager.housesReadOnly()) return;
        let read: HouseResearch | null = null;
        if (row.person) {
            const r = await runBusy(button, () => postUnlink(b.base, research.id ?? research.key, row.id, b.features),
                { label: strings.busy.sending, kind: 'write' });
            if (!r) return;
            // Unlinked meanwhile elsewhere: the same end.
            if (!r.ok && r.code !== 'row-unlinked') { this.showToast(this.houseFamilyError(r), 6000); return; }
            if (r.ok) read = r.house ?? null;
        }
        const user = DataManager.getData().houses?.[house.id];
        if (user?.links?.[row.id]) {
            const { [row.id]: _gone, ...links } = user.links;
            const { links: _links, ...rest } = user;
            const next: HouseUserData = Object.keys(links).length ? { ...rest, links } : rest;
            const label = houseTitle(house);
            if (!DataManager.setHouseUserDataQuiet(house.id, next, strings.auditLog.houseChanged(label), true)) {
                DataManager.setHouseUserData(house.id, next, label);
            }
        }
        forgetHouseLinkSent(house.id, row.id);
        this.showToast(strings.houses.same.unlinked, 5000);
        this.houseRowLinked(row.id, read);
        this.focusHouseRow(row.id);
        void this.loadHouseStates();
    },
});
