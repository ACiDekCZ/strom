/**
 * Frames of people and houses on a material's photo in the viewer (spec 188
 * §1): which frames the shown file has (the research's for a file it has,
 * the tree's otherwise), their labels, the block "In the photo" in the
 * viewer's panel (names in reading order, linked both ways with the frames
 * on the photo; a phone's collapsed sheet shows one line), and the frame's
 * small menu (Go to the person / Open the house; spec 188 §6 adds the rest
 * through `regionMenuRows`).
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { DataManager } from '../data.js';
import { Person, PersonId, PhotoRegion, PortraitCrop } from '../types.js';
import { rememberWhoMaybe } from '../photo-who.js';
import { strings } from '../strings.js';
import { MaterialItem, attachmentItem, cachedMaterialList, materialType } from '../materials.js';
import {
    RegionRefs, canPortraitFrom, houseFrameOn, materialRegions, portraitOtherFrames, rotateRegions, regionNumbers, regionOrder, regionPortraitCrop, sameRegionPortrait, shortName,
} from '../photo-regions.js';
import { regionPortraitStart } from '../portrait-candidates.js';

import { houseNamedTitle } from '../houses.js';
import { lifeYears } from '../dates.js';
import { placePersonId } from '../media.js';
import { materialPersonLabel } from '../media-uses.js';
import { nameWithoutYears } from '../materials-overview.js';
import { researchPersonRef } from '../research-link.js';
import { confirmAllProposals, dropAllProposals, pickOnTreeFile, proposalCounts, proposalMaybe, regionWithWho } from '../photo-region-pick.js';
import { BIG_GROUP_PROPOSALS } from './photo-regions-find-ui.js';
import { closeImageViewer, redrawViewerList } from './image-viewer.js';
import { RegionLabelNote, ViewerRegions, setViewerRegionHot, viewerRegionHot, viewerRegionsNumbered } from './photo-regions-layer.js';
import { regionWriteNote, regionsShown, regionsWriteFailures } from './photo-regions-pending.js';
import { endRegionMarking, refreshRegionMarking, regionMarkingOn, regionMarkingViewerRegions, regionScreenRect } from './photo-regions-edit.js';
import { viewerView } from './image-viewer.js';
import type { MaterialsContext } from './materials-ui.js';
import type { PortraitOtherFrame } from './portrait-editor.js';
import { shownName } from '../person-name.js';
import { uiModule } from './module.js';

/** Over this many names the block shows the first COLLAPSED_NAMES and "+ N more". */
const COLLAPSE_OVER = 10;
const COLLAPSED_NAMES = 8;
/** The phone's collapsed line: this many given names, then "+N". */
const LINE_NAMES = 4;
const MENU_ID = 'pr-region-menu';

export interface MaterialOnPhotoOpts {
    /** The item's frames (materialPhotoRegions). */
    regions: PhotoRegion[];
    /** All names shown ("+ N more" clicked). */
    expanded: boolean;
    expand: () => void;
    /** The frames can change here (Mark is offered); false: only to read (§12). */
    editable: boolean;
}

/** One row of a frame's menu (§6 adds its rows: portrait, change, delete; §4 the proposal's). */
export interface RegionMenuRow {
    id: string;
    label: string;
    run: () => void;
    danger?: boolean;
    /** A line before the row (the marking menu's "Delete frame", §2.3). */
    divider?: boolean;
}

/** Which frame of the item a page opened it for (spec 188 §8: a person's or a house's). */
export interface RegionHighlight {
    personId?: PersonId;
    houseId?: string;
}

/** The AI badge of the agent's proposals (§4), its title saying the subscription is used. */
function aiBadge(): HTMLElement {
    const ai = h('span', 'research-ai-badge', strings.research.aiBadge);
    ai.title = strings.research.aiCostHint;
    ai.setAttribute('aria-hidden', 'true');
    return ai;
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
}

function fullName(p: Pick<Person, 'firstName' | 'lastName'>): string {
    return `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim();
}

/** The panel's names marked as the frame shown hot on the photo. */
function markHot(id: string | null): void {
    document.querySelectorAll<HTMLElement>('#image-viewer-panel .mv-op-name.is-hot').forEach(b => b.classList.remove('is-hot'));
    if (!id) return;
    document.querySelectorAll<HTMLElement>(`#image-viewer-panel .mv-op-name[data-region="${CSS.escape(id)}"]`).forEach(b => b.classList.add('is-hot'));
}

function markNumbered(on: boolean): void {
    document.querySelectorAll<HTMLElement>('#image-viewer-panel .mv-onphoto').forEach(b => b.classList.toggle('is-num', on));
}

export const materialRegionsMethods = uiModule({
    /** The research's P… to the tree's person. */
    materialPersonRefs(): Map<string, PersonId> {
        const byRef = new Map<string, PersonId>();
        for (const p of DataManager.getAllPersons()) {
            const ref = researchPersonRef(p.refn);
            if (ref && !byRef.has(ref)) byRef.set(ref, p.id);
        }
        return byRef;
    },

    /** The research's P… / A… to the tree's person and house (the file's houses give the A…; `byRef`: the people worked out once for many items). */
    materialRegionRefs(item: MaterialItem, byRef?: ReadonlyMap<string, PersonId>): RegionRefs {
        const persons = byRef ?? this.materialPersonRefs();
        return {
            person: (ref) => persons.get(ref) ?? null,
            house: (ref) => {
                const mh = item.file?.houses?.find(x => x.id === ref);
                return mh ? this.treeHouseOf(mh.key)?.id ?? null : null;
            },
        };
    },

    /** The frames the viewer shows on the item (none: not a picture, or a picture without frames). */
    materialPhotoRegions(item: MaterialItem, ctx: MaterialsContext | null, byRef?: ReadonlyMap<string, PersonId>): PhotoRegion[] {
        if (item.tree || materialType(item.mime, item.file?.name ?? item.attachment?.name ?? item.title) !== 'image') return [];
        return materialRegions(item, { research: !!ctx?.caps.regions && !!item.file, refs: this.materialRegionRefs(item, byRef) });
    },

    /** The frames can change here: the tree's file as its other data, the research's with `material.regions` while it runs. */
    materialRegionsEditable(item: MaterialItem, ctx: MaterialsContext | null): boolean {
        if (DataManager.isReadOnly()) return false;
        if (item.file && ctx?.caps.regions) return !!ctx.caps.bridgeUp && !!ctx.base;
        return !!item.attachment && DataManager.canEditMedia(item.attachment.id);
    },

    /** A frame's label: whole and shortened (a person's name serif; a house, "?" and a proposal sans). */
    materialRegionName(item: MaterialItem, r: PhotoRegion): { full: string; short: string; serif: boolean } {
        const R = strings.materials.regions;
        if (r.kind === 'house') {
            const id = r.state === 'proposal' ? r.suggestHouseId : r.houseId;
            const house = id ? this.treeHouseOf(id) : null;
            const title = house ? houseNamedTitle(house) : '';
            if (r.state === 'proposal') return { full: title ? R.maybe(title) : R.propHouse, short: title ? R.maybe(title) : R.propHouse, serif: false };
            return { full: title || R.unknownHouse, short: title || R.unknownHouse, serif: false };
        }
        if (r.state === 'proposal') {
            const p = r.suggestPersonId ? DataManager.getPerson(r.suggestPersonId) : null;
            const name = p ? fullName(p) : '';
            return name ? { full: R.maybe(name), short: R.maybe(shortName(p!)), serif: true } : { full: R.propPerson, short: R.propPerson, serif: false };
        }
        const p = r.personId ? DataManager.getPerson(r.personId) : null;
        const name = p ? fullName(p) : '';
        if (p && name && name !== '?') return { full: name, short: shortName(p) || name, serif: true };
        // A person the tree does not hold yet: the research's name of them.
        const known = r.ref ? this.materialPersonKnownName(item, r.ref) : '';
        if (known) return { full: known, short: known.split(/\s+/)[0] ?? known, serif: true };
        return { full: R.unknownPerson, short: '?', serif: false };
    },

    /** The research's name of its P… (the remembered list's people), without years. */
    materialPersonKnownName(_item: MaterialItem, ref: string): string {
        const ctx = this.materialsContext();
        const known = ctx ? cachedMaterialList(ctx.treeId)?.people?.[ref] : undefined;
        return known ? nameWithoutYears(materialPersonLabel(known)) : '';
    },

    /** The frame a page opened the photo for (§8), by its person or house. */
    materialRegionHighlight(regions: readonly PhotoRegion[], hl: RegionHighlight | undefined): string | undefined {
        if (!hl) return undefined;
        const r = regions.find(x => x.state === 'confirmed' && ((hl.personId && x.personId === hl.personId) || (hl.houseId && x.houseId === hl.houseId)));
        return r?.id;
    },

    /** What the viewer draws over the item's photo (null: no frames). */
    materialViewerRegions(item: MaterialItem, ctx: MaterialsContext | null, opts: { highlight?: RegionHighlight } = {}): ViewerRegions | null {
        // Marking (§2): its frames, with the action in hand.
        if (this.regionMarkingFor(item)) return regionMarkingViewerRegions();
        const regions = this.materialShownRegions(item, ctx);
        if (!regions.length) return null;
        return {
            regions,
            name: (r) => this.materialRegionName(item, r),
            onPick: (r, anchor) => this.showRegionMenu(item, r, anchor),
            hot: (id) => markHot(id),
            editable: this.materialRegionsEditable(item, ctx),
            highlight: this.materialRegionHighlight(regions, opts.highlight),
            numbered: (on) => markNumbered(on),
            note: (r) => this.materialRegionNote(item, r, true),
        };
    },

    /** The frames shown: the stored ones with who is in a frame of the research's photo still being written (photo-regions-pending.ts). */
    materialShownRegions(item: MaterialItem, ctx: MaterialsContext | null): PhotoRegion[] {
        const stored = this.materialPhotoRegions(item, ctx);
        return item.file && ctx?.caps.regions ? regionsShown(item.file.id, stored) : stored;
    },

    /** A frame label's quiet note: "saving…", or "Not saved · Try again" (`clickable`: a click on the label tries again). */
    materialRegionNote(item: MaterialItem, r: PhotoRegion, clickable: boolean): RegionLabelNote | null {
        const note = item.file ? regionWriteNote(item.file.id, r.id) : null;
        if (!note) return null;
        const R = strings.materials.regions;
        if (note.state === 'saving') return { text: R.saving };
        return clickable
            ? { text: `${R.saveFailed} · ${strings.materials.retry}`, failed: true, retry: note.retry }
            : { text: R.saveFailed, failed: true };
    },

    /**
     * The frames of a tree's photo opened from a person's page (spec 188 §8,
     * the gallery's ⤢): the person's frame shown at once; to read only, its
     * menu Go to the person (their page) / Open the house. null: no frames.
     */
    pagePhotoRegions(attachmentId: string, hl: RegionHighlight): ViewerRegions | null {
        const att = DataManager.getMedia(attachmentId);
        if (!att?.regions?.length) return null;
        const item = attachmentItem(att, []);
        const regions = this.materialPhotoRegions(item, null);
        if (!regions.length) return null;
        const R = strings.materials.regions;
        return {
            regions,
            name: (r) => this.materialRegionName(item, r),
            onPick: (r, anchor) => {
                const rows: RegionMenuRow[] = [];
                if (r.state === 'confirmed' && r.kind === 'person' && r.personId && DataManager.getPerson(r.personId)) {
                    const id = r.personId;
                    rows.push({ id: 'goPerson', label: R.goPerson, run: () => { closeImageViewer(); this.showPersonPage(id); } });
                }
                if (r.state === 'confirmed' && r.kind === 'house' && r.houseId) {
                    const house = this.treeHouseOf(r.houseId);
                    if (house) rows.push({ id: 'openHouse', label: R.openHouse, run: () => this.openRegionHouse(house.id) });
                }
                this.showRegionMenu(item, r, anchor, rows);
            },
            hot: () => { /* no panel */ },
            editable: false,
            highlight: this.materialRegionHighlight(regions, hl),
        };
    },

    /** The frame a house's material is aimed at (§8): the research's file by its I… or SHA-256, its confirmed frame of the house. */
    houseMaterialFrame(houseId: string, m: { id: string; sha?: string }): PhotoRegion | null {
        const ctx = this.materialsContext();
        if (!ctx?.caps.regions) return null;
        const file = cachedMaterialList(ctx.treeId)?.files.find(f => f.id === m.id || (!!m.sha && f.sha === m.sha));
        if (!file?.regions?.length) return null;
        const item = { file } as MaterialItem;
        // The research's own frames (it takes them: caps.regions above), as the viewer reads them.
        return houseFrameOn(materialRegions(item, { research: !!ctx.caps.regions, refs: this.materialRegionRefs(item) }), houseId);
    },

    /** The people of the photo without a frame: its places (the tree's file) and the research's people of it. */
    materialPeopleWithoutFrame(item: MaterialItem, regions: readonly PhotoRegion[]): PersonId[] {
        const framed = new Set(regions.filter(r => r.state === 'confirmed' && r.personId).map(r => r.personId!));
        const out: PersonId[] = [];
        const add = (id: PersonId | undefined | null) => { if (id && !framed.has(id) && !out.includes(id) && DataManager.getPerson(id)) out.push(id); };
        const att = item.attachment ? DataManager.getMedia(item.attachment.id) : undefined;
        for (const place of att?.places ?? []) add(placePersonId(place));
        if (item.persons.length) {
            const refs = this.materialRegionRefs(item);
            for (const ref of item.persons) add(refs.person(ref));
        }
        return out;
    },

    /**
     * The block "In the photo" (§1.5): the confirmed people in reading order
     * (each a link, linked both ways with its frame), the houses and the
     * unknown people, the people of the photo without a frame (Mark, §2);
     * a phone's collapsed sheet only one line of given names.
     */
    materialOnPhotoBlock(item: MaterialItem, ctx: MaterialsContext | null, opts: MaterialOnPhotoOpts): HTMLElement | null {
        const failures = item.file && ctx?.caps.regions ? regionsWriteFailures(item.file.id) : [];
        if (!opts.regions.length && !failures.length) return null;
        const R = strings.materials.regions;
        const m = strings.materials;
        const confirmed = regionOrder(opts.regions.filter(r => r.state === 'confirmed'));
        const people = confirmed.filter(r => r.kind === 'person' && (r.personId || r.ref));
        const unknown = confirmed.filter(r => r.kind === 'person' && !r.personId && !r.ref);
        const houses = confirmed.filter(r => r.kind === 'house');
        const numbers = regionNumbers(opts.regions);
        const hot = viewerRegionHot();

        const block = h('section', 'mv-uses mv-onphoto');
        if (viewerRegionsNumbered()) block.classList.add('is-num');
        const head = h('div', 'mv-uses-head');
        head.appendChild(h('h3', 'mv-uses-title', R.onPhoto));
        head.appendChild(h('span', 'mv-uses-count', R.count(people.length, unknown.length, houses.length)));
        block.appendChild(head);

        // The agent's proposals (§4): how many (the unsure ones), Confirm all / Discard all where the frames change.
        const props = proposalCounts(opts.regions);
        if (props.n) {
            const row = h('p', 'mv-op-props');
            const lead = h('span', 'lead');
            lead.append(aiBadge(), ` ${R.propsRow(props.n, props.low)}`);
            row.appendChild(lead);
            if (opts.editable && !DataManager.isBrowse()) {
                const all = h('button', 'link-button mv-op-confirm-all', R.confirmAll);
                all.type = 'button';
                all.addEventListener('click', () => void this.confirmAllRegionProposals(item));
                const drop = h('button', 'link-button mv-op-drop-all', R.dropAll);
                drop.type = 'button';
                drop.addEventListener('click', () => void this.dropAllRegionProposals(item));
                row.append(all, drop);
            }
            block.appendChild(row);
            // A large group (§5): the agent may miss some and shift the back rows.
            if (props.people > BIG_GROUP_PROPOSALS) block.appendChild(h('p', 'mv-sentence is-muted mv-op-big', R.bigGroup));
        }

        const hover = (el: HTMLElement, id: string) => {
            el.dataset.region = id;
            if (id === hot) el.classList.add('is-hot');
            el.addEventListener('mouseenter', () => setViewerRegionHot(id));
            el.addEventListener('mouseleave', () => setViewerRegionHot(null));
            el.addEventListener('focus', () => setViewerRegionHot(id));
            el.addEventListener('blur', () => setViewerRegionHot(null));
        };
        const nameOf = (r: PhotoRegion): HTMLElement => {
            const label = this.materialRegionName(item, r);
            const p = r.personId ? DataManager.getPerson(r.personId) : null;
            const el = p ? h('button', 'mv-op-name') : h('span', 'mv-op-name mv-op-off');
            if (el instanceof HTMLButtonElement) {
                el.type = 'button';
                const id = p!.id;
                el.addEventListener('click', () => this.focusMaterialPerson(id));
            }
            const n = numbers.get(r.id);
            if (n !== undefined) el.appendChild(h('span', 'n', String(n)));
            el.append(label.full);
            hover(el, r.id);
            return el;
        };

        // A name being written to the research: "saving…" quietly after it.
        const saving = (r: PhotoRegion): HTMLElement | null => {
            const note = this.materialRegionNote(item, r, false);
            return note && !note.failed ? h('span', 'mv-op-saving', ` ${note.text}`) : null;
        };
        if (people.length) {
            const list = h('p', 'mv-op-names');
            const collapse = people.length > COLLAPSE_OVER && !opts.expanded;
            const shown = collapse ? people.slice(0, COLLAPSED_NAMES) : people;
            shown.forEach((r, i) => {
                if (i) list.append(', ');
                list.appendChild(nameOf(r));
                const note = saving(r);
                if (note) list.appendChild(note);
            });
            if (collapse) {
                const more = h('button', 'link-button mv-op-more', m.moreN(people.length - COLLAPSED_NAMES));
                more.type = 'button';
                more.setAttribute('aria-expanded', 'false');
                more.addEventListener('click', () => opts.expand());
                list.append(' ', more);
            }
            block.appendChild(list);
        }

        if (houses.length || unknown.length) {
            const line = h('p', 'mv-op-names');
            houses.forEach((r, i) => {
                if (i) line.append(' · ');
                const label = this.materialRegionName(item, r);
                const house = r.houseId ? this.treeHouseOf(r.houseId) : null;
                const el = house ? h('button', 'mv-op-name is-house') : h('span', 'mv-op-name is-house mv-op-off');
                if (el instanceof HTMLButtonElement) {
                    el.type = 'button';
                    const id = house!.id;
                    el.addEventListener('click', () => this.openRegionHouse(id));
                }
                const n = numbers.get(r.id);
                if (n !== undefined) el.appendChild(h('span', 'n', String(n)));
                el.append(label.full);
                hover(el, r.id);
                line.appendChild(el);
                const note = saving(r);
                if (note) line.appendChild(note);
            });
            if (unknown.length) {
                if (houses.length) line.append(' · ');
                line.appendChild(h('span', 'mv-op-unk mv-op-unk-sum', R.unknownN(unknown.length)));
                // Numbered (1.4): each unknown person with the number of its frame, as the names and houses.
                if (unknown.every(r => numbers.has(r.id))) {
                    unknown.forEach((r, i) => {
                        if (i) line.appendChild(h('span', 'mv-op-unk-sep', ' · '));
                        const el = h('span', 'mv-op-name mv-op-off mv-op-unk-one');
                        el.append(h('span', 'n', String(numbers.get(r.id))), R.unknownPerson);
                        hover(el, r.id);
                        line.appendChild(el);
                    });
                }
            }
            block.appendChild(line);
        }

        // A write the research refused: who it was, "Not saved · Try again" (the same write once more).
        for (const f of failures) {
            const p = h('p', 'mv-sentence mv-op-failed');
            if (f.who) p.append(h('span', 'mv-op-failed-who', f.who), ' · ');
            const what = h('span', 'mv-op-failed-what', `${R.saveFailed} · `);
            if (f.why) p.title = f.why;
            const again = h('button', 'link-button mv-op-retry', m.retry);
            again.type = 'button';
            again.addEventListener('click', () => f.retry());
            what.appendChild(again);
            p.appendChild(what);
            block.appendChild(p);
        }

        // The file was replaced or turned (§12): the frames may not fit; Done clears it for all (one step).
        if (opts.regions.some(r => r.stale)) {
            const p = h('p', 'mv-sentence is-muted mv-op-stale', `${regionsTurned.has(item.key) ? R.staleRotated : R.stale} `);
            if (opts.editable && !DataManager.isBrowse()) {
                const ok = h('button', 'link-button mv-op-stale-ok', R.staleOk);
                ok.type = 'button';
                ok.addEventListener('click', () => void this.regionsStaleOk(item));
                p.appendChild(ok);
            }
            block.appendChild(p);
        }

        // The people of the photo without a frame: Mark (§2) the first of them, when marking is here.
        const without = this.materialPeopleWithoutFrame(item, opts.regions);
        if (without.length) {
            const p = h('p', 'mv-sentence is-muted mv-op-noframe');
            p.append(`${R.noFrame} `);
            p.appendChild(h('span', 'mv-op-noframe-names', without.map(id => fullName(DataManager.getPerson(id)!)).join(', ')));
            const start = (this as unknown as { startRegionMarking?: (i: MaterialItem, o: { personId?: PersonId }) => void }).startRegionMarking;
            if (opts.editable && typeof start === 'function') {
                const mark = h('button', 'link-button mv-op-mark', R.markOne);
                mark.type = 'button';
                const first = without[0];
                mark.addEventListener('click', () => start.call(this, item, { personId: first }));
                p.append(' · ', mark);
            }
            block.appendChild(p);
        }

        // A phone's collapsed sheet: "In the photo: Bohumil, Marie, Jan, Bohumila +9" (a tap marks the frame).
        if (people.length) {
            const line = h('p', 'mv-op-line');
            line.appendChild(h('span', 'mv-op-line-lead', `${R.onPhotoLine} `));
            people.slice(0, LINE_NAMES).forEach((r, i) => {
                if (i) line.append(', ');
                const label = this.materialRegionName(item, r);
                const b = h('button', 'mv-op-name', label.short.split(/\s+/)[0] || label.full);
                b.type = 'button';
                b.dataset.region = r.id;
                if (r.id === hot) b.classList.add('is-hot');
                b.addEventListener('click', () => setViewerRegionHot(r.id, { pin: true }));
                line.appendChild(b);
            });
            if (people.length > LINE_NAMES) line.append(' ', h('span', 'mv-op-unk', `+${people.length - LINE_NAMES}`));
            block.appendChild(line);
        }
        return block;
    },

    /** A tree house's page from the viewer (as "Where used" does). */
    openRegionHouse(id: string): void {
        closeImageViewer();
        if (document.getElementById('materials-modal')) this.closeMaterials();
        this.openHouse(id);
    },

    /**
     * The rows of a confirmed frame's menu (§6): Go to the person / Open the
     * house, Use as portrait… (a person's frame a portrait may be cut from),
     * and where the frames can change Change person or house…, Delete frame.
     */
    regionMenuRows(item: MaterialItem, r: PhotoRegion): RegionMenuRow[] {
        const R = strings.materials.regions;
        // An agent's proposal (§4): confirm it, give it someone, or discard it (marking or not).
        if (r.state === 'proposal') return this.regionProposalRows(item, r);
        // Marking (§2.3): the selected frame's own menu.
        if (this.regionMarkingFor(item)) return this.regionMarkingMenuRows(item, r);
        const rows: RegionMenuRow[] = [];
        if (r.state !== 'confirmed') return rows;
        if (r.kind === 'person' && r.personId && DataManager.getPerson(r.personId)) {
            const id = r.personId;
            rows.push({ id: 'goPerson', label: R.goPerson, run: () => this.focusMaterialPerson(id) });
        }
        if (r.kind === 'house' && r.houseId) {
            const house = this.treeHouseOf(r.houseId);
            if (house) rows.push({ id: 'openHouse', label: R.openHouse, run: () => this.openRegionHouse(house.id) });
        }
        if (this.regionPortraitOffered(item, r)) {
            rows.push({ id: 'portrait', label: strings.materials.useAsPortrait, run: () => this.openRegionPortrait(item, r) });
        }
        const ctx = this.materialsContext();
        if (this.materialRegionsEditable(item, ctx) && !DataManager.isBrowse()) {
            rows.push({ id: 'changeWho', label: R.changeWho, run: () => this.openRegionPicker(item, r, regionScreenRect(r), { drawn: false }) });
            rows.push({
                id: 'deleteFrame', label: R.deleteFrame, danger: true, divider: true,
                run: () => {
                    const before = this.materialPhotoRegions(this.freshMaterialItem(item), this.materialsContext());
                    void this.writePhotoRegions(this.freshMaterialItem(item), before, before.filter(x => x.id !== r.id), { what: 'delete', region: r });
                },
            });
        }
        return rows;
    },

    /**
     * A proposal's menu (§4): Confirm: {name} when its "Perhaps" is the
     * tree's, Confirm as an unidentified person or house, Assign… (§3's
     * bubble with the "Perhaps" first), Discard proposal. Nothing where the
     * frames do not change: a proposal is only read there.
     */
    regionProposalRows(item: MaterialItem, r: PhotoRegion): RegionMenuRow[] {
        const R = strings.materials.regions;
        if (!this.materialRegionsEditable(item, this.materialsContext()) || DataManager.isBrowse()) return [];
        const rows: RegionMenuRow[] = [];
        const maybe = proposalMaybe(r);
        if (maybe) {
            const name = 'personId' in maybe
                ? (DataManager.getPerson(maybe.personId) ? fullName(DataManager.getPerson(maybe.personId)!) : '')
                : (this.treeHouseOf(maybe.houseId) ? houseNamedTitle(this.treeHouseOf(maybe.houseId)!) : '');
            if (name) rows.push({ id: 'confirmAs', label: R.confirmAs(name), run: () => void this.confirmRegionProposal(item, r, maybe) });
        }
        rows.push({
            id: 'confirmUnknown', label: r.kind === 'house' ? R.confirmUnknownHouse : R.confirmUnknown,
            run: () => void this.confirmRegionProposal(item, r, { unknown: r.kind }),
        });
        rows.push({
            id: 'assign', label: R.assignAct,
            run: () => this.openRegionPicker(item, r, regionScreenRect(r), { drawn: false, ...(maybe ? { maybe } : {}) }),
        });
        rows.push({
            id: 'dropProposal', label: R.dropOne, danger: true, divider: true,
            run: () => {
                const fresh = this.freshMaterialItem(item);
                const before = this.materialPhotoRegions(fresh, this.materialsContext());
                this.regionsFindSettled(fresh);
                void this.writePhotoRegions(fresh, before, before.filter(x => x.id !== r.id), { what: 'delete', region: r });
            },
        });
        return rows;
    },

    /**
     * A proposal confirmed (§4): with nobody, or with its "Perhaps" — the
     * frame written as §3's bubble writes it. A person with a frame elsewhere
     * on the photo, one a research's photo cannot name (no reference) and a
     * research's house go through the bubble (Move the frame here, the house's
     * material first), its "Perhaps" first.
     */
    async confirmRegionProposal(item: MaterialItem, r: PhotoRegion, who: { personId: PersonId } | { houseId: string } | { unknown: 'person' | 'house' }): Promise<void> {
        const R = strings.materials.regions;
        const fresh = this.freshMaterialItem(item);
        const before = this.materialPhotoRegions(fresh, this.materialsContext());
        const research = !!fresh.file && !!this.materialsContext()?.caps.regions;
        const person = 'personId' in who ? DataManager.getPerson(who.personId) : undefined;
        const elsewhere = person && before.some(x => x.id !== r.id && x.state === 'confirmed' && x.personId === person.id);
        if (('personId' in who && (!person || elsewhere || (research && !researchPersonRef(person.refn)))) || ('houseId' in who && research)) {
            this.openRegionPicker(fresh, r, regionScreenRect(r), { drawn: false, maybe: who as { personId?: PersonId; houseId?: string } });
            return;
        }
        const next = regionWithWho({ ...r, by: 'user' }, who);
        const after = before.map(x => x.id === r.id ? next : x);
        this.regionsFindSettled(fresh);
        const name = person ? fullName(person) : '';
        if (research) {
            await this.writePhotoRegions(fresh, before, after, {
                what: 'pick', region: next,
                undoToast: (a) => {
                    const ref = researchPersonRef(person?.refn);
                    // Assigned by the research with it: today's "Photo assigned" (the research's own assignment, no undo here).
                    if (ref && a.assigned.includes(ref)) { this.showToast(R.assigned(name), 6000, { kind: 'materials' }); return null; }
                    return { text: R.confirmedN(1) };
                },
                originals: [r],
            });
        } else if (fresh.attachment) {
            const done = pickOnTreeFile(fresh.attachment.id, before, after, person?.id ?? null, { text: person ? R.assigned(name) : R.confirmedN(1) });
            if (done.linked) this.afterMediaChange();
        }
        refreshRegionMarking();
        if (!this.regionMarkingFor(fresh)) redrawViewerList();
    },

    /** Confirm all (§4): every proposal a frame by the person, nobody in it — one write, one undo step. */
    async confirmAllRegionProposals(item: MaterialItem): Promise<void> {
        await this.allRegionProposals(item, 'confirm');
    },

    /** Discard all (§4): every proposal gone — one write, one undo step. */
    async dropAllRegionProposals(item: MaterialItem): Promise<void> {
        await this.allRegionProposals(item, 'drop');
    },

    async allRegionProposals(item: MaterialItem, how: 'confirm' | 'drop'): Promise<void> {
        const R = strings.materials.regions;
        const fresh = this.freshMaterialItem(item);
        const before = this.materialPhotoRegions(fresh, this.materialsContext());
        const props = before.filter(x => x.state === 'proposal');
        if (!props.length) return;
        const after = how === 'confirm' ? confirmAllProposals(before) : dropAllProposals(before);
        const toast = how === 'confirm' ? { text: R.confirmedN(props.length), note: R.confirmedNote } : { text: R.droppedN(props.length) };
        this.regionsFindSettled(fresh);
        const written = await this.writePhotoRegions(fresh, before, after, { toast, undoToast: () => toast, originals: props });
        // Confirmed without names: the names the agent proposed stay to be offered in Who is in the photos (199 §7).
        const treeId = DataManager.getCurrentTreeId();
        const fileId = fresh.file?.id ?? fresh.attachment?.id;
        if (written && how === 'confirm' && treeId && fileId) {
            rememberWhoMaybe(treeId, fileId, props.flatMap(x => x.suggestPersonId ? [{ region: x.id, person: x.suggestPersonId }] : []));
        }
        refreshRegionMarking();
        if (!this.regionMarkingFor(fresh)) redrawViewerList();
    },

    /**
     * "Use as portrait…" from a frame (§6): a confirmed person's frame a
     * portrait may be cut from (canPortraitFrom on the shown image's size),
     * the material a portrait of theirs may come from, and their portrait not
     * cut from this frame already.
     */
    regionPortraitOffered(item: MaterialItem, r: PhotoRegion): boolean {
        if (r.kind !== 'person' || !r.personId || DataManager.isBrowse()) return false;
        const { box } = viewerView();
        if (!canPortraitFrom(r, box.nw, box.nh)) return false;
        const ctx = this.materialsContext();
        if (!this.materialPortraitOffer(item, r.personId, ctx?.caps ?? null)) return false;
        const person = DataManager.getPerson(r.personId);
        return !(this.materialPortraitShown(item, r.personId) && person?.photoSource && sameRegionPortrait(person.photoSource, r, box.nw, box.nh));
    },

    /** "Use as portrait…" from a person's frame (§6): today's editor over the photo, its crop started from the frame. */
    openRegionPortrait(item: MaterialItem, r: PhotoRegion): void {
        if (r.kind !== 'person' || !r.personId) return;
        const { box } = viewerView();
        const initial = box.nw > 0 && box.nh > 0 ? regionPortraitCrop(r, box.nw, box.nh) : undefined;
        const id = r.personId;
        if (regionMarkingOn()) endRegionMarking();
        closeImageViewer();
        void this.useMaterialAsPortrait(id, item, initial ? { initial } : {});
    },

    /** Other people's confirmed frames on the photo with their names, dashed in the portrait editor (§6). */
    regionPortraitOthers(item: MaterialItem, personId: PersonId): PortraitOtherFrame[] {
        const regions = this.materialPhotoRegions(item, this.materialsContext());
        return portraitOtherFrames(regions, personId).flatMap(r => {
            const p = r.personId ? DataManager.getPerson(r.personId) : undefined;
            return p ? [{ x: r.x, y: r.y, w: r.w, h: r.h, name: shownName(p) }] : [];
        });
    },

    /** The crop a portrait of `personId` starts from when the photo has their frame (§6: the actions' Use as portrait…). */
    regionPortraitInitial(item: MaterialItem, personId: PersonId): PortraitCrop | undefined {
        const { box } = viewerView();
        const regions = this.materialPhotoRegions(item, this.materialsContext());
        const size = box.nw > 0 && box.nh > 0 ? { w: box.nw, h: box.nh } : undefined;
        return regionPortraitStart(item, personId, regions, size);
    },

    /**
     * A frame's menu at `anchor` (its frame, or its pinned label on touch): a
     * small menu over the viewer; a bottom sheet on a phone (48 px rows).
     */
    showRegionMenu(item: MaterialItem, r: PhotoRegion, anchor: DOMRect, only?: RegionMenuRow[]): void {
        this.closeRegionMenu();
        const rows = only ?? this.regionMenuRows(item, r);
        if (!rows.length) return;
        const title = this.materialRegionName(item, r).full;
        // Marking (§2.3): a head with the name and the frame's kind, the menu beside the frame (never over it).
        const marking = this.regionMarkingFor(item);
        const prop = r.state === 'proposal';
        const kind = prop ? strings.materials.regions.propHead
            : r.kind === 'house' ? strings.materials.regions.frameOfHouse : strings.materials.regions.frameOfPerson;
        if (window.matchMedia('(max-width: 640px)').matches) {
            const blocks: Array<{ rows: Array<{ label: string; run: () => void; danger?: boolean }>; divider?: boolean }> = [];
            for (const x of rows) {
                if (!blocks.length || x.divider) blocks.push({ rows: [], ...(x.divider ? { divider: true } : {}) });
                blocks[blocks.length - 1].rows.push({ label: x.label, run: x.run, danger: x.danger });
            }
            const sheetSub = marking || prop ? kind : this.regionMenuYears(r);
            this.presentMenuSheet(prop ? kind : title, blocks, { overlayClass: 'pr-menu-sheet', ...(sheetSub ? { subtitle: sheetSub } : {}) });
            const overlay = document.querySelector<HTMLElement>('.bottom-sheet-overlay.pr-menu-sheet');
            if (overlay) overlay.dataset.overViewer = '';
            return;
        }
        const menu = h('div', 'materials-item-menu pr-region-menu');
        menu.id = MENU_ID;
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', strings.materials.regions.frameAria(title));
        menu.dataset.overViewer = '';
        // A head: the name with the frame's kind while marking, else with the person's years (§6).
        // A proposal: "Agent's proposal" with its "Perhaps: …?" under it (§4).
        const sub = prop ? title : marking ? kind : this.regionMenuYears(r);
        if (marking || sub) {
            const head = h('div', 'materials-item-menu-head', prop ? kind : title);
            if (prop) head.prepend(aiBadge());
            if (sub) head.appendChild(h('small', '', sub));
            menu.appendChild(head);
        }
        for (const row of rows) {
            if (row.divider) menu.appendChild(h('div', 'materials-item-menu-divider'));
            const b = h('button', `materials-item-menu-row${row.danger ? ' is-danger' : ''}`, row.label);
            b.type = 'button';
            b.setAttribute('role', 'menuitem');
            b.dataset.action = row.id;
            b.addEventListener('click', (e) => {
                e.stopPropagation();
                this.closeRegionMenu();
                row.run();
            });
            menu.appendChild(b);
        }
        document.body.appendChild(menu);
        const w = menu.offsetWidth, ht = menu.offsetHeight;
        let left = Math.max(8, Math.min(window.innerWidth - w - 8, anchor.left));
        let top = anchor.bottom + 4 + ht > window.innerHeight - 8 ? Math.max(8, anchor.top - ht - 4) : anchor.bottom + 4;
        if (marking) {
            // Right of the frame, left of it at the edge; under or over it when neither side has room.
            const stageRight = document.getElementById('image-viewer-stage')?.getBoundingClientRect().right ?? window.innerWidth;
            if (anchor.right + 8 + w <= stageRight - 8) left = anchor.right + 8;
            else if (anchor.left - 8 - w >= 8) left = anchor.left - 8 - w;
            if (left === anchor.right + 8 || left === anchor.left - 8 - w) top = Math.max(8, Math.min(window.innerHeight - ht - 8, anchor.top));
        }
        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                this.closeRegionMenu();
                return;
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
                const i = items.indexOf(document.activeElement as HTMLElement);
                e.preventDefault();
                items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
            }
        };
        const onOutside = (e: MouseEvent) => { if (!menu.contains(e.target as Node)) this.closeRegionMenu(); };
        document.addEventListener('keydown', onKey, true);
        setTimeout(() => { if (menu.isConnected) document.addEventListener('mousedown', onOutside, true); }, 0);
        regionMenuOff = () => {
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('mousedown', onOutside, true);
        };
        menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    },

    /** "Done" under the frames that may not fit (§12): `stale` gone from all of them, one write (one undo step). */
    async regionsStaleOk(item: MaterialItem): Promise<boolean> {
        const fresh = this.freshMaterialItem(item);
        const before = this.materialPhotoRegions(fresh, this.materialsContext());
        if (!before.some(r => r.stale)) return false;
        const after = before.map(r => { if (!r.stale) return r; const { stale: _s, ...rest } = r; return rest as PhotoRegion; });
        const done = await this.writePhotoRegions(fresh, before, after);
        if (done) regionsTurned.delete(item.key);
        redrawViewerList();
        return done;
    },

    /**
     * The photo was turned clockwise by `quarterTurns` (§12): its frames turned
     * with it and marked `stale`, the block saying they may not fit after
     * turning. One write; false when nothing to turn or it was not written.
     */
    async turnPhotoRegions(item: MaterialItem, quarterTurns: number): Promise<boolean> {
        const fresh = this.freshMaterialItem(item);
        const before = this.materialPhotoRegions(fresh, this.materialsContext());
        if (!before.length || !(((Math.round(quarterTurns) % 4) + 4) % 4)) return false;
        const done = await this.writePhotoRegions(fresh, before, rotateRegions(before, quarterTurns));
        if (done) regionsTurned.add(item.key);
        redrawViewerList();
        return done;
    },

    /** A person's years under the frame menu's name (none for a house or an unknown person). */
    regionMenuYears(r: PhotoRegion): string {
        const p = r.kind === 'person' && r.personId ? DataManager.getPerson(r.personId) : null;
        return p ? lifeYears(p.birthDate, p.deathDate) : '';
    },

    closeRegionMenu(): void {
        document.getElementById(MENU_ID)?.remove();
        regionMenuOff?.();
        regionMenuOff = null;
    },
});

let regionMenuOff: (() => void) | null = null;
/** The photos (item keys) whose frames are stale from a turn here: the block says "after turning" (§12). */
const regionsTurned = new Set<string>();
