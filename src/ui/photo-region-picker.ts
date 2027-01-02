/**
 * Who is in the frame (spec 188 §3): a small bubble by a frame on the photo
 * (a sheet over the keyboard on a phone) with Person | House, a search, the
 * suggested people or houses first, the rows' tags, and Unknown person /
 * Unknown house below. A click or Enter on a row gives the frame its person
 * or house at once; Esc (or Cancel) leaves the frame as it was — a frame just
 * drawn stays an unknown person. A person who has a frame on the photo
 * already is asked about first: Move the frame here (one undo step).
 *
 * The write (§3.2): the tree's file — the frame and, when the person is not
 * at the photo yet, today's link (addMediaPlace) as ONE undo step with the
 * toast "Photo assigned"; the research's file — only `POST /material/regions`
 * (the research assigns the photo itself, `assigned` in its answer). Deleting
 * a frame or changing its person takes nothing away.
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { treeHouses } from '../tree-held.js';
import { DataManager } from '../data.js';
import { PICK_SUGGESTED_MAX, PickTag, pickOnTreeFile, regionMoveHere, regionPickSuggestions, regionWithWho } from '../photo-region-pick.js';
import { Person, PersonId, PhotoRegion } from '../types.js';
import { strings } from '../strings.js';
import { MaterialItem, RegionsWriteAnswer, cachedMaterialList } from '../materials.js';
import { lifeYears } from '../dates.js';
import { mediaAt } from '../media.js';
import { filterAndSort } from '../person-picker.js';
import { TreeHouse, houseNamedTitle } from '../houses.js';
import { houseMatches } from '../houses-view.js';
import { houseFeature, sendHouseMaterial } from '../house-bridge.js';
import type { HouseId } from '../types.js';
import { researchPersonRef } from '../research-link.js';
import { materialDialog, MaterialDialog } from './material-actions-ui.js';
import { redrawViewerList } from './image-viewer.js';
import { refreshRegionMarking, regionMarkingOn, regionMarkingRegions } from './photo-regions-edit.js';
import { setViewerRegionHot } from './photo-regions-layer.js';
import { uiModule } from './module.js';

/** Rows a search shows at most. */
const PICK_FOUND_MAX = 50;
const PHONE = '(max-width: 640px)';
const RESEARCH_FILE = /^I\d{1,9}$/;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
}

function fullName(p: Pick<Person, 'firstName' | 'lastName'>): string {
    return `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim();
}

/** The open picker's teardown (one at a time). */
let pickerOff: (() => void) | null = null;

export interface RegionPickerOpts {
    /** A frame just drawn (already an unknown person). */
    drawn: boolean;
    /** The agent's "Perhaps" (§4): first among the suggested; default the frame's own suggestion. */
    maybe?: { personId?: PersonId; houseId?: string };
    /** The picker closed (assigned or not). */
    done?: (assigned: boolean) => void;
}

export const photoRegionPickerMethods = uiModule({
    /**
     * Who is in the frame (§3.1): the bubble by the frame (`anchor`, its rect
     * on the screen), a sheet on a phone. A click or Enter on a row assigns;
     * Esc leaves the frame as it is.
     */
    openRegionPicker(item: MaterialItem, r: PhotoRegion, anchor: DOMRect, opts: RegionPickerOpts = { drawn: false }): void {
        pickerOff?.();
        const R = strings.materials.regions;
        const m = strings.materials;
        const ctx = this.materialsContext();
        const research = !!item.file && !!ctx?.caps.regions;
        const phone = window.matchMedia(PHONE).matches;
        const list = (): PhotoRegion[] => regionMarkingOn() && this.regionMarkingFor(item) ? regionMarkingRegions() : this.materialPhotoRegions(this.freshMaterialItem(item), ctx);
        const regions = list();
        const others = regions.filter(x => x.id !== r.id && x.state === 'confirmed');
        const framedBy = new Map<PersonId, PhotoRegion>();
        for (const x of others) if (x.kind === 'person' && x.personId) framedBy.set(x.personId, x);
        const persons = DataManager.getAllPersons().filter(p => !p.isPlaceholder);
        const maybePerson = opts.maybe?.personId ?? r.suggestPersonId ?? null;
        const maybeHouse = opts.maybe?.houseId ?? r.suggestHouseId ?? null;

        // The people the photo is at: its places (the tree's file) and the research's people of it.
        const atPhoto = (id: PersonId): boolean => {
            const att = item.attachment ? DataManager.getMedia(item.attachment.id) : undefined;
            if (att && mediaAt(att, { personId: id })) return true;
            const ref = researchPersonRef(DataManager.getPerson(id)?.refn);
            return !!ref && item.persons.includes(ref);
        };
        const refs = this.materialRegionRefs(item);
        const batchPeople: PersonId[] = [];
        if (item.batch && item.file && ctx) {
            for (const f of cachedMaterialList(ctx.treeId)?.files ?? []) {
                if (f.batch !== item.batch.id || f.id === item.file.id) continue;
                for (const ref of f.persons ?? []) {
                    const id = refs.person(ref);
                    if (id && !batchPeople.includes(id)) batchPeople.push(id);
                }
            }
        }
        const suggested = regionPickSuggestions({
            maybe: maybePerson,
            withoutFrame: this.materialPeopleWithoutFrame(item, regions),
            openedFor: this.materialViewerPerson(),
            batch: batchPeople,
            framed: new Set(framedBy.keys()),
            current: r.kind === 'person' ? r.personId ?? null : null,
        });
        // A research's file takes only people it knows (REFN): the others greyed, with today's sentence.
        const off = (p: Person): boolean => research && !researchPersonRef(p.refn);

        // Houses: those of the people on the photo first, then the tree's.
        const allHouses = treeHouses();
        const photoPeople = new Set<PersonId>([...framedBy.keys(), ...this.materialPeopleWithoutFrame(item, regions)]);
        const housesOfPeople = allHouses.filter(x => x.personIds.some(id => photoPeople.has(id)));
        const houseBridge = research ? this.houseResearchBridge() : null;
        const houseMaterial = !!houseBridge && houseFeature(houseBridge.features, 'house.material') && !!item.file && RESEARCH_FILE.test(item.file.id);
        /** The research's A… of a tree house (null: the research does not know it yet). */
        const houseRef = (x: TreeHouse): string | null => this.regionRefsBack(item).house(x.id);
        const houseOff = (x: TreeHouse): boolean => research && !houseMaterial && !houseRef(x);

        const dialog: MaterialDialog = materialDialog({
            title: R.pickTitle, modifier: phone ? 'pick' : 'bubble mdlg--pick',
            onClose: () => { finish(); },
        });
        const overlay = dialog.box.parentElement as HTMLElement;
        overlay.classList.add('pr-pick-overlay');
        if (!phone) overlay.classList.add('is-bubble');
        dialog.box.setAttribute('aria-label', R.pickTitle);
        dialog.box.dataset.region = r.id;

        let kind: 'person' | 'house' = r.kind === 'house' || (!maybePerson && !!maybeHouse) ? 'house' : 'person';
        let assigned = false;
        let busy = false;
        const seg = h('div', 'sel-seg mdlg-seg');
        seg.setAttribute('role', 'radiogroup');
        const input = h('input', 'mdlg-attach-search');
        input.type = 'search';
        input.autocomplete = 'off';
        const listEl = h('div', 'mdlg-pick-list');
        listEl.setAttribute('role', 'listbox');
        const note = h('p', 'mdlg-note');
        note.hidden = true;
        const pane = h('div', 'mdlg-pick-pane');
        pane.append(input, listEl, note);
        dialog.body.append(seg, pane);
        const unknown = h('button', 'link-button mdlg-pick-unknown');
        unknown.type = 'button';
        const cancel = h('button', 'mdlg-btn', strings.buttons.cancel);
        cancel.type = 'button';
        cancel.addEventListener('click', () => dialog.close());
        dialog.foot.classList.add('mdlg-pick-foot');
        dialog.foot.append(unknown, h('span', 'mdlg-pick-gap'), cancel);

        let rows: Array<{ el: HTMLButtonElement; run: () => void }> = [];
        let focus = -1;
        const setFocus = (i: number) => {
            rows.forEach((x, j) => x.el.classList.toggle('is-focus', j === i));
            focus = i;
            if (i >= 0) {
                rows[i].el.scrollIntoView?.({ block: 'nearest' });
                input.setAttribute('aria-activedescendant', rows[i].el.id);
            } else input.removeAttribute('aria-activedescendant');
        };
        let rowN = 0;
        const row = (name: string, years: string, tag: string, run: (() => void) | null, serif = true): HTMLButtonElement => {
            const b = h('button', `mdlg-pick${run ? '' : ' is-off'}${serif ? '' : ' is-sans'}`);
            b.type = 'button';
            b.id = `pr-pick-row-${++rowN}`;
            b.setAttribute('role', 'option');
            b.tabIndex = -1;
            b.title = name;
            b.append(h('span', 'nm', name));
            if (years) b.append(h('span', 'yr', years));
            if (tag) b.append(h('span', 'tag', tag));
            if (run) {
                const idx = rows.length;
                rows.push({ el: b, run });
                b.addEventListener('click', () => run());
                b.addEventListener('mousemove', () => { if (focus !== idx) setFocus(idx); });
            } else b.setAttribute('aria-disabled', 'true');
            return b;
        };
        const sub = (text: string) => h('div', 'mv-uses-sub mdlg-pick-sub', text);
        const tagText = (t: PickTag): string => ({
            noFrame: R.tagNoFrame, hasFrame: R.tagHasFrame, batch: R.tagBatch, openedFor: R.tagOpenedFor,
            maybe: R.tagMaybe, houseOfPeople: R.tagHouseOfPeople,
        })[t];

        const personRow = (p: Person, tag: PickTag | null): HTMLButtonElement => {
            const had = framedBy.get(p.id);
            const t = had ? tagText('hasFrame') : tag ? tagText(tag) : '';
            const greyed = off(p);
            if (greyed) note.textContent = ctx?.agent ? m.noRefnTreeResearch : m.noRefnTree;
            return row(fullName(p), lifeYears(p.birthDate, p.deathDate), t, greyed ? null : () => {
                if (had) askMove(p, had);
                else void assign({ personId: p.id });
            });
        };
        const houseRow = (x: TreeHouse, tag: PickTag | null): HTMLButtonElement => {
            const greyed = houseOff(x);
            return row(houseNamedTitle(x), '', tag ? tagText(tag) : '', greyed ? null : () => void assignHouse(x), false);
        };

        const draw = () => {
            rows = [];
            focus = -1;
            note.textContent = '';
            listEl.replaceChildren();
            const q = input.value.trim();
            if (kind === 'person') {
                if (!q) {
                    if (suggested.length) listEl.appendChild(sub(R.suggested));
                    for (const s of suggested) {
                        const p = DataManager.getPerson(s.id);
                        if (p) listEl.appendChild(personRow(p, s.tag));
                    }
                } else {
                    const tags = new Map(suggested.map(s => [s.id, s.tag]));
                    for (const p of filterAndSort(q, persons, DataManager.getData()).slice(0, PICK_FOUND_MAX)) {
                        listEl.appendChild(personRow(p, tags.get(p.id) ?? (atPhoto(p.id) && !framedBy.has(p.id) ? 'noFrame' : null)));
                    }
                }
            } else {
                const near = new Set(housesOfPeople.map(x => x.id));
                const maybeH = maybeHouse ? allHouses.find(x => x.id === maybeHouse) ?? this.treeHouseOf(maybeHouse) : null;
                if (!q) {
                    const firsts = [...(maybeH ? [maybeH] : []), ...housesOfPeople.filter(x => x.id !== maybeH?.id)]
                        .filter(x => x.id !== r.houseId).slice(0, PICK_SUGGESTED_MAX);
                    if (firsts.length) listEl.appendChild(sub(R.suggested));
                    for (const x of firsts) listEl.appendChild(houseRow(x, x.id === maybeH?.id ? 'maybe' : 'houseOfPeople'));
                    const rest = allHouses.filter(x => !firsts.some(f => f.id === x.id) && x.id !== r.houseId).slice(0, PICK_FOUND_MAX);
                    if (rest.length) listEl.appendChild(sub(R.housesOfTree));
                    for (const x of rest) listEl.appendChild(houseRow(x, null));
                } else {
                    for (const x of allHouses.filter(y => houseMatches(y, q)).slice(0, PICK_FOUND_MAX)) {
                        listEl.appendChild(houseRow(x, near.has(x.id) ? 'houseOfPeople' : null));
                    }
                }
            }
            if (!listEl.childElementCount && q) listEl.appendChild(h('p', 'mdlg-text mdlg-pick-none', kind === 'person' ? strings.search.noResults : m.attachNoHouses));
            note.hidden = !note.textContent;
            if (rows.length) setFocus(0);
        };

        const show = (next: 'person' | 'house') => {
            kind = next;
            seg.querySelectorAll<HTMLButtonElement>('.sel-opt').forEach(b => {
                const on = b.dataset.target === next;
                b.setAttribute('aria-checked', String(on));
                b.tabIndex = on ? 0 : -1;
            });
            input.value = '';
            input.placeholder = next === 'person' ? m.attachPersonPh : m.attachHousePh;
            input.setAttribute('aria-label', input.placeholder);
            unknown.textContent = next === 'person' ? R.unknownPerson : R.unknownHouse;
            pane.hidden = false;
            moveBox?.remove();
            moveBox = null;
            draw();
        };
        for (const t of ['person', 'house'] as const) {
            const b = h('button', 'sel-opt', m.attachTarget[t]);
            b.type = 'button';
            b.setAttribute('role', 'radio');
            b.dataset.target = t;
            b.dataset.selForm = 'seg';
            b.addEventListener('click', () => { show(t); input.focus(); });
            seg.appendChild(b);
        }
        input.addEventListener('input', draw);
        dialog.box.addEventListener('keydown', (e) => {
            if (moveBox) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                if (!rows.length) return;
                e.preventDefault();
                setFocus((focus + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length);
                return;
            }
            if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && seg.contains(e.target as Node)) {
                e.preventDefault();
                const next = kind === 'person' ? 'house' : 'person';
                show(next);
                seg.querySelector<HTMLElement>(`[data-target="${next}"]`)?.focus();
                return;
            }
            if (e.key === 'Enter' && focus >= 0 && (e.target === input || (e.target as HTMLElement).classList?.contains('mdlg-pick'))) {
                e.preventDefault();
                rows[focus].run();
            }
        });
        unknown.addEventListener('click', () => void assign({ unknown: kind }));

        // A person with a frame already: the sentence, Move the frame here / Back to the list; their frame lit.
        let moveBox: HTMLElement | null = null;
        const askMove = (p: Person, had: PhotoRegion) => {
            pane.hidden = true;
            seg.style.display = 'none';
            moveBox = h('div', 'mdlg-pick-move');
            const text = h('p', 'mdlg-text');
            const [pre, post] = R.hasFrame('\u0000').split('\u0000');
            text.append(pre ?? '', h('span', 'mdlg-pick-name', fullName(p)), post ?? '');
            const btns = h('div', 'mdlg-pick-btns');
            const move = h('button', 'mdlg-btn is-primary', R.moveHere);
            move.type = 'button';
            move.addEventListener('click', () => void assign({ personId: p.id }, had));
            const back = h('button', 'mdlg-btn', R.backToPick);
            back.type = 'button';
            back.addEventListener('click', () => {
                moveBox?.remove();
                moveBox = null;
                pane.hidden = false;
                seg.style.display = '';
                setViewerRegionHot(null, { pin: true });
                input.focus();
            });
            btns.append(move, back);
            moveBox.append(text, btns);
            dialog.body.appendChild(moveBox);
            setViewerRegionHot(had.id, { pin: true });
            move.focus();
        };

        /** Write the frame with its person, house or none (one write; the tree's link with it in one undo step). */
        const assign = async (who: { personId: PersonId } | { houseId: string; ref?: string } | { unknown: 'person' | 'house' }, moveFrom?: PhotoRegion, houseToast?: string) => {
            if (busy) return;
            const before = list();
            const cur = before.find(x => x.id === r.id) ?? r;
            const base = before.some(x => x.id === r.id) ? before : [...before, r];
            const after = moveFrom && 'personId' in who
                ? regionMoveHere(base, cur, moveFrom.id, who.personId)
                : base.map(x => x.id === r.id ? regionWithWho(cur, who) : x);
            const next = after.find(x => x.id === r.id)!;
            const unchanged = JSON.stringify(base) === JSON.stringify(after);
            assigned = !('unknown' in who);
            busy = true;
            dialog.close();
            if (unchanged) return;
            const person = 'personId' in who ? DataManager.getPerson(who.personId) : undefined;
            const name = person ? fullName(person) : '';
            if (research) {
                await this.writePhotoRegions(item, base, after, {
                    what: 'pick', region: next,
                    answer: (a: RegionsWriteAnswer) => {
                        const ref = researchPersonRef(person?.refn);
                        const toast = houseToast ?? (ref && a.assigned.includes(ref) ? R.assigned(name) : '');
                        if (toast) this.showToast(toast, 6000, { kind: 'materials' });
                    },
                });
            } else if (item.attachment) {
                const done = pickOnTreeFile(item.attachment.id, base, after, person?.id ?? null, { text: R.assigned(name) });
                if (done.linked) this.afterMediaChange();
            }
            refreshRegionMarking();
            if (!this.regionMarkingFor(item)) redrawViewerList();
        };

        /** A house: the research's material of it first when it takes material of houses (§3.2), then the frame. */
        const assignHouse = async (x: TreeHouse) => {
            if (!research) { void assign({ houseId: x.id }); return; }
            let ref = houseRef(x);
            let toast: string | undefined;
            if (houseMaterial && houseBridge) {
                const res = await sendHouseMaterial(houseBridge.base, { house: this.houseRequestKey(x) as HouseId, files: [item.file!.id] }, houseBridge.features);
                if (res.ok) {
                    ref = res.house?.id ?? ref;
                    this.houseMaterialsChanged(this.houseRequestKey(x));
                    toast = R.assignedHouse(houseNamedTitle(x));
                } else console.warn('Who is in the frame: the house did not take the file', res.code, res.bridgeCode);
            }
            if (!ref) { this.showToast(m.errGeneric, 6000, { kind: 'materials' }); dialog.close(); return; }
            void assign({ houseId: x.id, ref }, undefined, toast);
        };

        // On a phone: the sheet stays over the keyboard (its field on top).
        const vv = window.visualViewport;
        const fit = () => {
            if (!vv || !phone) return;
            const up = window.innerHeight - vv.height > 80;
            overlay.classList.toggle('kb-fit', up);
            overlay.style.setProperty('--kb-top', `${Math.round(vv.offsetTop)}px`);
            overlay.style.setProperty('--kb-h', `${Math.round(vv.height)}px`);
        };
        vv?.addEventListener('resize', fit);
        vv?.addEventListener('scroll', fit);

        // The bubble keeps inside the window as its list changes (a low window: a phone held sideways).
        const ro = !phone && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => place(dialog.box, anchor)) : null;

        const finish = () => {
            ro?.disconnect();
            vv?.removeEventListener('resize', fit);
            vv?.removeEventListener('scroll', fit);
            if (moveBox) setViewerRegionHot(null, { pin: true });
            pickerOff = null;
            opts.done?.(assigned);
        };
        pickerOff = () => dialog.close();

        show(kind);
        if (!phone) place(dialog.box, anchor);
        ro?.observe(dialog.box);
        fit();
        input.focus();
    },

    /** The person the viewer's materials were opened for (their section, the window filtered to them). */
    materialViewerPerson(): PersonId | null {
        return this.materialViewerOpenedFor() ?? this.materialContextPerson() ?? null;
    },
});

/** The bubble by the frame: right of it, else left; its top at the frame's, inside the screen; never over the frame when it fits. */
function place(box: HTMLElement, anchor: DOMRect): void {
    const w = box.offsetWidth || 360;
    const ht = box.offsetHeight || 320;
    const stage = document.getElementById('image-viewer-stage')?.getBoundingClientRect();
    const right = stage?.right ?? window.innerWidth;
    let left: number;
    if (anchor.right + 12 + w <= right - 8) left = anchor.right + 12;
    else if (anchor.left - 12 - w >= 8) left = anchor.left - 12 - w;
    // No room beside it inside the stage (a phone held sideways): at the window's edge away from the frame.
    else left = anchor.left + anchor.width / 2 < window.innerWidth / 2 ? Math.max(8, window.innerWidth - w - 8) : 8;
    const top = Math.max(8, Math.min(window.innerHeight - ht - 8, anchor.top));
    box.style.left = `${Math.round(left)}px`;
    box.style.top = `${Math.round(top)}px`;
}

/** Tests: the picker closed without its dialog. */
export function closeRegionPickerForTests(): void {
    pickerOff?.();
    pickerOff = null;
}
