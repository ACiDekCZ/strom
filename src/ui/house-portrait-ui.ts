/**
 * A house's portrait by hand (spec 145 T14 §2, §4, §5, §9): the picker of
 * the house's pictures, the crop editor over the one chosen (or over a photo
 * of one's own), Edit portrait crop, Remove portrait, and asking the research
 * to take over a picture it knows only by its address.
 *
 * Done writes at once as one undo step ("changing the house: …") with the
 * toast "House portrait saved." and Undo; Remove the same with "House
 * portrait removed.". A portrait chosen here is the person's (`by: 'user'`):
 * the research's picture never replaces it on its own (§3). Removing it from a
 * house whose picture the research keeps remembers that (`portraitOff`, D4);
 * a portrait added again forgets it.
 *
 * The house page (its header, its ⋯) calls `pickHousePortrait`,
 * `editHousePortraitCrop`, `removeHousePortrait` and `askHousePicture`.
 */

import { DataManager } from '../data.js';
import { strings, getCurrentLanguage } from '../strings.js';
import type { HouseId, HousePortraitSource, HouseUserData, PortraitCrop } from '../types.js';
import { houseTitle } from '../houses.js';
import { houseGroupIds } from '../houses-view.js';
import {
    houseFeature, housePicture, requestHouseManual, requestHousePicture, requestHousePictureFind,
    type HousePictureWriteResult, type HousePoint, type HouseTasksWriteResult,
} from '../house-bridge.js';
import { housePictureRefusal } from '../house-portrait-auto.js';
import {
    housePortraitCandidates, type HousePortraitCandidate, type HousePortraitCandidates, type HousePortraitMaterialFile,
} from '../house-portrait-candidates.js';
import { cachedMaterialList, fileUrl } from '../materials.js';
import { housePanoramaLinks, housePersonPoint, houseWantsPortrait, pictureSrc } from '../house-page.js';
import type { TreeHouse } from '../houses.js';
import { WEB_PICTURE_TIMEOUT_MS } from '../web-pictures.js';
import { houseAlsoResearchOffered } from '../portrait-editor-model.js';
import { openPortraitEditor, PASTE_FIELDS, pastedImage, type PortraitSnapshotInput, type PortraitSnapshotResult, type SnapshotPick } from './portrait-editor.js';
import { pickImageFile } from './portrait-actions-ui.js';
import { houseMaterialError } from './house-material-ui.js';
import { runBusy } from './busy.js';
import { uiModule } from './module.js';

/** Where a portrait is cut from and who said so, as the picker or the editor hands it over. */
export interface HousePortraitPick {
    from: HousePortraitSource['from'];
    credit?: string;
    license?: string;
    /** The picture's original page (the Source link). */
    source?: string;
    /** A picture for private use (spec 145 T15): no known licence, outputs for others carry its link alone. */
    private?: true;
    /** A cut of the map (spec 145 T15: "View from above") or a snapshot of the street view (T28), not a photo. */
    view?: 'map' | 'street';
    /** The date a street snapshot shows: "2023" or "2023-06" (spec 145 T28 §3). */
    taken?: string;
}

/** The crop alone (of a stored source: without its author and picture). */
export function housePortraitCrop(src: PortraitCrop): PortraitCrop {
    const crop: PortraitCrop = { region: { ...src.region } };
    if (src.quarterTurns) crop.quarterTurns = src.quarterTurns;
    if (src.angle) crop.angle = src.angle;
    if (src.mirror) crop.mirror = true;
    return crop;
}

/**
 * A street snapshot as "Use as portrait?" saves it (spec 145 T28 §3): the tree's own picture for private use, its
 * credit by the source chosen ("Google Street View", "Mapy.com" or the name written for another), the address of
 * that link at the house (none for another) and the date it shows.
 */
export function houseStreetPick(s: PortraitSnapshotResult, links: readonly { id: string; url: string }[]): HousePortraitPick {
    const link = s.pick === 'other' ? undefined : links.find(l => l.id === (s.pick === 'mapy' ? 'mapy' : 'streetview'));
    const credit = s.pick === 'google' ? 'Google Street View' : s.pick === 'mapy' ? 'Mapy.com' : s.other.trim();
    return {
        from: { kind: 'own' }, private: true, view: 'street',
        ...(credit ? { credit } : {}), ...(link ? { source: link.url } : {}), ...(s.taken ? { taken: s.taken } : {}),
    };
}

/** A source chosen by a person: the crop, the picture and its author, licence and page. */
function userSource(pick: HousePortraitPick, crop: PortraitCrop): HousePortraitSource {
    return {
        by: 'user', from: pick.from, ...housePortraitCrop(crop),
        ...(pick.credit ? { credit: pick.credit } : {}),
        ...(pick.license ? { license: pick.license } : {}),
        ...(pick.source ? { source: pick.source } : {}),
        ...(pick.private ? { private: true as const } : {}),
        ...(pick.view ? { view: pick.view } : {}),
        ...(pick.taken ? { taken: pick.taken } : {}),
    };
}

/**
 * The house's entry after a portrait chosen and cut (§5): the portrait, its source by the person, the own photo
 * (made smaller) only for a photo of one's own; "removed" forgotten. Everything else of the house stays.
 * A street snapshot over a view from above keeps the view from above as the second picture (spec 145 T28 §1); the
 * view from above chosen as the portrait forgets it; another photo leaves it as it is.
 */
export function housePortraitAfterPick(user: HouseUserData | undefined, p: {
    portrait: string; crop: PortraitCrop; pick: HousePortraitPick; photo?: string;
}): HouseUserData {
    const next: HouseUserData = { ...(user ?? {}) };
    delete next.portraitOff;
    delete next.privateLeft;
    if (p.pick.view === 'street' && user?.portrait && user.portraitSource?.view === 'map') {
        next.topView = user.portrait;
        next.topViewSource = user.portraitSource;
    } else if (p.pick.view === 'map') {
        delete next.topView;
        delete next.topViewSource;
    }
    next.portrait = p.portrait;
    next.portraitSource = userSource(p.pick, p.crop);
    if (p.pick.from.kind === 'own' && p.photo) next.photo = p.photo;
    else delete next.photo;
    return next;
}

/**
 * The house's entry after its crop changed (Edit portrait crop): the same picture, a new crop chosen by the person
 * (`crop` null: cut within the finished square — the source's picture and author stay).
 */
export function housePortraitAfterRecrop(user: HouseUserData, portrait: string, crop: PortraitCrop | null): HouseUserData {
    const next: HouseUserData = { ...user, portrait };
    delete next.portraitOff;
    const src = user.portraitSource;
    if (src) {
        const { by: _by, from, credit, license, source } = src;
        next.portraitSource = userSource({
            from, credit, license, source, ...(src.private ? { private: true as const } : {}), ...(src.view ? { view: src.view } : {}),
            ...(src.taken ? { taken: src.taken } : {}),
        }, crop ?? housePortraitCrop(src));
    }
    return next;
}

/**
 * The house's entry after Remove portrait (§5): the portrait, its source and the own photo gone; "removed" kept
 * only when the research keeps a picture of the house (D4: the automatic portrait does not come back). A house that
 * keeps a view from above beside its street snapshot gets the view from above back as its portrait (spec 145 T28 O3).
 */
export function housePortraitAfterRemove(user: HouseUserData | undefined, hasResearchPicture: boolean): HouseUserData | undefined {
    if (!user) return hasResearchPicture ? { portraitOff: true } : undefined;
    if (user.topView && user.topViewSource) {
        const back: HouseUserData = { ...user, portrait: user.topView, portraitSource: user.topViewSource };
        for (const k of ['topView', 'topViewSource', 'photo', 'portraitOff', 'privateLeft'] as const) delete back[k];
        return back;
    }
    const next: HouseUserData = { ...user };
    delete next.privateLeft;
    delete next.portrait;
    delete next.portraitSource;
    delete next.photo;
    if (hasResearchPicture) next.portraitOff = true;
    else delete next.portraitOff;
    return Object.keys(next).length ? next : undefined;
}

/** A picture over the network (the bridge's file, or a web picture without the referrer); null when it did not come. */
export async function fetchPicture(url: string, web: boolean): Promise<Blob | null> {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), WEB_PICTURE_TIMEOUT_MS);
    try {
        const res = await fetch(url, {
            method: 'GET', mode: 'cors', credentials: 'omit', signal: ac.signal, ...(web ? { referrerPolicy: 'no-referrer' as const } : {}),
        });
        if (!res.ok) return null;
        const blob = await res.blob();
        if (!blob.size || (blob.type && !blob.type.startsWith('image/'))) return null;
        return blob;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/** The panorama link a person opened last at a house (spec 145 T15), the source of the snapshot pasted then. */
const panoramaOpened = new Map<HouseId, { id: string; label: string; url: string }>();

/** What lies over the enlargement, or over the map: a paste there is its own. */
const OVER_VIEWER = '.crop-overlay, [data-over-viewer]';
const OVER_MAP = '.crop-overlay, .mdlg-overlay, .modal-overlay.active, #research-changes-panel, .actions-menu-dropdown.active';

function houseUser(id: HouseId): HouseUserData | undefined {
    return DataManager.getData().houses?.[id];
}

function formatAttached(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(getCurrentLanguage(), { day: 'numeric', month: 'numeric', year: 'numeric' });
}

/** A picture on the clipboard (the Clipboard API, a person's paste), null none or no access. */
async function clipboardImage(): Promise<Blob | null> {
    try {
        const items = await navigator.clipboard?.read?.();
        for (const item of items ?? []) {
            const type = item.types.find(t => t.startsWith('image/'));
            if (type) return await item.getType(type);
        }
    } catch { /* no access, or nothing to read */ }
    return null;
}

export const housePortraitMethods = uiModule({
    /** The house's portrait can change here (a tree that can change, the house in the tree). */
    housePortraitCanEdit(houseId: HouseId): boolean {
        return !DataManager.housesReadOnly() && !!this.treeHouseOf(houseId);
    },

    /**
     * What the house's picker offers now (§2): the research's pictures of the house and its materials, the
     * research's ones counted while its bridge does not run, the take-over (D5). On a device the
     * research's media come through its gateway (spec 157 K3.4).
     */
    housePortraitPickerModel(houseId: HouseId): HousePortraitCandidates | null {
        const house = this.treeHouseOf(houseId);
        if (!house) return null;
        const b = this.houseResearchBridge();
        const row = b ? this.houseResearchRow(house) : null;
        const research = b ? this.housePageResearch(house) : null;
        const mc = this.materialsContext();
        const list = mc?.caps.list ? cachedMaterialList(mc.treeId) : null;
        const keys = new Set<string>(houseGroupIds(house));
        if (row) keys.add(row.key);
        const files: HousePortraitMaterialFile[] = (list?.files ?? [])
            .filter(f => !!f.sha && f.houses?.some(h => keys.has(h.key)))
            .map(f => ({ id: f.id, sha: f.sha, mime: f.mime ?? '', name: f.name, title: f.title, at: f.at, bytes: f.bytes }));
        const titles = new Map<string, string>();
        for (const f of list?.files ?? []) if (f.sha && f.title) titles.set(f.sha.toLowerCase(), f.title);
        const canTake = !!b && houseFeature(b.features, 'house.takePicture') && !DataManager.housesReadOnly()
            && !housePicture(b.features, row);
        return housePortraitCandidates({
            offered: !!b || files.length > 0,
            images: research?.look?.images ?? [],
            files,
            bridgeUp: !!b && !!mc?.caps.bridgeUp && !!mc.base,
            source: houseUser(houseId)?.portraitSource,
            canTake,
            titleOf: sha => titles.get(sha),
            formatDate: formatAttached,
            earlier: this.housePortraitRow(house)?.earlier ?? [],
        });
    },

    /**
     * "Add house portrait…" / "Change house portrait…" (the house page): the picker at `anchor` (by default the
     * focused element); a house without pictures to offer gets the file picker straight away.
     */
    pickHousePortrait(houseId: HouseId, opts: { change?: boolean; anchor?: HTMLElement | null } = {}): void {
        if (!this.housePortraitCanEdit(houseId)) return;
        const anchor = opts.anchor ?? (document.activeElement instanceof HTMLElement ? document.activeElement : document.body);
        this.openPortraitPicker({ kind: 'house', houseId, ...(opts.change ? { change: true } : {}) }, anchor, { where: 'page' });
    },

    /** "From the computer…" / "From this device…" for a house: the file picker, then the editor with the research switch. */
    housePortraitPickFile(houseId: HouseId): void {
        this.closePortraitPicker(false);
        pickImageFile(file => {
            void this.editHousePortraitNow(houseId, { source: file, pick: { from: { kind: 'own' } }, fileName: file.name });
        });
    },

    /** The picture of a picker's tile: the research's file over the bridge, a web picture without the referrer. */
    async housePortraitCandidateImage(c: HousePortraitCandidate): Promise<Blob | null> {
        if (c.image) return fetchPicture(c.image, true);
        const mc = this.materialsContext();
        const base = this.houseResearchBridge()?.base ?? mc?.base;
        if (!c.sha || !base) return null;
        return fetchPicture(fileUrl(base, c.sha), false);
    },

    /**
     * The crop editor over a house's picture, and its portrait written at once (§4, §5): one undo step and the
     * toast "House portrait saved." with Undo. A photo of one's own is kept made smaller (`photo`) and, with the
     * switch on, goes to the research as the house's material (the batch of the house). True when written.
     */
    async editHousePortraitNow(houseId: HouseId, input: {
        source: Blob | string;
        pick: HousePortraitPick;
        initial?: PortraitCrop;
        fileName?: string;
        /** Into the tree only (a panorama's snapshot, spec 145 T15): no "Also to the research". */
        treeOnly?: boolean;
        /** The saved toast's text (with its Undo), else "House portrait saved.". */
        savedText?: string;
        /**
         * "Use as portrait?" (spec 145 T28 §3): the editor's title, Save and its keys, the snapshot's source and date;
         * the portrait's source then comes from them (`links`: the street view's links at the house).
         */
        street?: { snapshot: PortraitSnapshotInput; links: readonly { id: string; url: string }[] };
    }): Promise<boolean> {
        const house = this.treeHouseOf(houseId);
        if (!house || !this.housePortraitCanEdit(houseId)) return false;
        const before = houseUser(houseId);
        const b = this.houseResearchBridge();
        const own = input.pick.from.kind === 'own' && input.source instanceof Blob;
        const alsoResearch = houseAlsoResearchOffered({
            ownFile: own && !input.treeOnly,
            houseMaterial: !!b && houseFeature(b.features, 'house.material') && this.batchAvailable(),
            canEdit: !DataManager.housesReadOnly(),
        });
        let result: Awaited<ReturnType<typeof openPortraitEditor>>;
        try {
            const PT = strings.houses.portrait;
            result = await openPortraitEditor({
                source: input.source,
                alsoResearch,
                ...(input.street ? { title: PT.useTitle, primaryLabel: PT.useSave, keysText: PT.useKeys, snapshot: input.street.snapshot } : {}),
                steps: [{
                    subject: { kind: 'house', house, ...(house.name ? { name: house.name } : {}) },
                    ...(input.initial ? { initial: input.initial } : {}),
                    ...(before?.portrait ? { current: before.portrait } : {}),
                }],
            });
        } catch (e) {
            console.error('House portrait failed:', e);
            this.showAlert(strings.personModal.photoError, 'error');
            return false;
        }
        const step = result?.steps[0];
        if (!result || !step) return false;
        const pick = input.street && result.snapshot ? houseStreetPick(result.snapshot, input.street.links) : input.pick;
        const now = this.houseSavePortrait(houseId, {
            photo: step.photo, crop: step.crop, pick, ...(own && result.original ? { original: result.original } : {}),
            savedText: input.savedText ?? strings.houses.portrait.saved,
        });
        if (!now) return false;
        if (alsoResearch && result.alsoResearch && input.source instanceof Blob) {
            const name = input.fileName || (input.source instanceof File ? input.source.name : '') || 'photo.jpg';
            const file = input.source instanceof File ? input.source : new File([input.source], name, { type: input.source.type || 'image/jpeg' });
            const key = this.houseResearchRow(now)?.key ?? now.id;
            // The whole photo the usual way: a batch of the house (spec 030 §7), as "Attach material to the house".
            this.showBatchDialog({ files: [{ file, path: name }], house: key, houseTitle: houseTitle(now) });
        }
        return true;
    },

    /**
     * A portrait a person chose and cut, written as one undo step (the toast `savedText` with Undo, else the step's
     * own "changing the house: …"); the house's open manual task closed (spec 145 T28 §5). The house when written
     * (the tree may have changed while the editor was open: another window, a sync, read-only), else null.
     */
    houseSavePortrait(houseId: HouseId, p: {
        photo: string; crop: PortraitCrop; pick: HousePortraitPick; original?: string; savedText?: string;
    }): TreeHouse | null {
        const now = this.treeHouseOf(houseId);
        if (!now || !this.housePortraitCanEdit(houseId)) return null;
        const label = houseTitle(now);
        const next = housePortraitAfterPick(houseUser(houseId), {
            portrait: p.photo, crop: p.crop, pick: p.pick, ...(p.original ? { photo: p.original } : {}),
        });
        DataManager.runBatch(strings.undo.houseChange(label), () => DataManager.setHouseUserData(houseId, next, label),
            p.savedText ? { text: p.savedText } : undefined);
        this.housePortraitChanged(houseId);
        // A portrait saved by a person, whichever way, closes the house's open manual task (spec 145 T28 §5).
        this.closeHouseManualTask(now);
        return now;
    },

    /**
     * "Edit portrait crop" (§3, §4): over the own photo the tree keeps, else over the research's picture (the bridge)
     * or the web picture; without any of them within the finished square. Saved as the person's choice (`by: 'user'`).
     */
    async editHousePortraitCrop(houseId: HouseId): Promise<void> {
        const house = this.treeHouseOf(houseId);
        const user = houseUser(houseId);
        if (!house || !user?.portrait || !this.housePortraitCanEdit(houseId)) return;
        const src = user.portraitSource;
        let source: Blob | string | null = user.photo ?? null;
        if (!source && src?.from.kind === 'research') {
            const base = this.houseResearchBridge()?.base;
            source = base ? await fetchPicture(fileUrl(base, src.from.sha), false) : null;
        } else if (!source && src?.from.kind === 'web') {
            const url = pictureSrc(src.from.url);
            source = url ? await fetchPicture(url, true) : null;
        }
        const squareOnly = !source;
        let result: Awaited<ReturnType<typeof openPortraitEditor>>;
        try {
            result = await openPortraitEditor({
                source: source ?? user.portrait,
                squareOnly,
                ...(squareOnly ? { onChooseAgain: () => this.housePortraitPickFile(houseId) } : {}),
                steps: [{
                    subject: { kind: 'house', house, ...(house.name ? { name: house.name } : {}) },
                    ...(!squareOnly && src ? { initial: housePortraitCrop(src) } : {}),
                }],
            });
        } catch (e) {
            console.error('House portrait failed:', e);
            this.showAlert(strings.personModal.photoError, 'error');
            return;
        }
        const step = result?.steps[0];
        if (!result || !step) return;
        const now = houseUser(houseId);
        const nowHouse = this.treeHouseOf(houseId);
        if (!now?.portrait || !nowHouse || !this.housePortraitCanEdit(houseId)) return;
        const label = houseTitle(nowHouse);
        const next = housePortraitAfterRecrop(now, step.photo, squareOnly ? null : step.crop);
        DataManager.runBatch(strings.undo.houseChange(label), () => DataManager.setHouseUserData(houseId, next, label),
            { text: strings.houses.portrait.saved });
        this.housePortraitChanged(houseId);
    },

    /**
     * "Remove portrait" (§5, D4): one undo step, the toast "House portrait removed." with Undo. `hasResearchPicture`:
     * the research keeps a picture of the house (by default as its list says), so the automatic portrait stays off.
     */
    removeHousePortrait(houseId: HouseId, hasResearchPicture?: boolean): void {
        const house = this.treeHouseOf(houseId);
        const user = houseUser(houseId);
        if (!house || !this.housePortraitCanEdit(houseId) || (!user?.portrait && !user?.portraitSource && !user?.photo)) return;
        const b = this.houseResearchBridge();
        // A removal goes to the person's other devices (spec 145 T38): it is said in the tree whatever the research keeps.
        const has = (hasResearchPicture ?? (!!b && !!housePicture(b.features, this.houseResearchRow(house)))) || !!this.housePortraitWhere();
        const label = houseTitle(house);
        const next = housePortraitAfterRemove(user, has);
        DataManager.runBatch(strings.undo.houseChange(label), () => DataManager.setHouseUserData(houseId, next, label),
            { text: strings.houses.portrait.removed });
        this.housePortraitChanged(houseId);
    },

    /**
     * "Take over the house picture" (§9, D5): the research takes the picture it knows only by its address and keeps
     * it (its task on top of the queue, through the bridge, no terminal). `el`: the button busy meanwhile.
     * True when the research took the request.
     */
    async askHousePicture(houseId: HouseId, el?: HTMLElement | null): Promise<boolean> {
        const house = this.treeHouseOf(houseId);
        const b = this.houseResearchBridge();
        if (!house || !b || !houseFeature(b.features, 'house.takePicture') || DataManager.housesReadOnly()) return false;
        const research = this.housePageResearch(house, false) ?? this.houseResearchRead(house);
        const ref = research?.id ?? this.houseResearchRow(house)?.key ?? this.houseRequestKey(house);
        const send = (): Promise<HousePictureWriteResult> => requestHousePicture(b.base, ref, b.features);
        const r: HousePictureWriteResult | undefined = el ? await runBusy(el, send, { label: strings.busy.sending, kind: 'write' }) : await send();
        if (!r) return false;
        if (!r.ok) {
            this.showToast(housePictureRefusal(r.code)
                ?? houseMaterialError(r, () => (r.held ? this.researchWriteHeldText(r.held, false).toast : '')), 6000);
            return false;
        }
        this.showToast(strings.houses.portrait.takeQueuedToast, 5000);
        void this.loadHouseStates();
        this.refreshHousePage();
        return true;
    },

    /**
     * The houses' references for the research and a person's pins of them (spec 145 T15, V13, T17): the research's
     * house where it has one, else the tree's request key. A point the research gave (any certainty) is not sent
     * back: the research knows it itself and would take it for a person's pin (no location task before the picture).
     * Only what is read already: no house's detail is asked of the bridge here (100+ reads at once held the request
     * itself in the browser's queue until its time ran out, 1220-app-145-t31-hromadne); the list's row has the id.
     */
    houseTaskRefs(houses: readonly TreeHouse[]): { refs: string[]; points: Record<string, HousePoint> } {
        const data = DataManager.getData();
        const refs: string[] = [];
        const seen = new Set<string>();
        const points: Record<string, HousePoint> = {};
        for (const house of houses) {
            const research = this.housePageResearch(house, false) ?? this.houseResearchRead(house);
            const row = this.houseResearchRow(house);
            const ref = research?.id ?? row?.id ?? row?.key ?? this.houseRequestKey(house);
            if (!ref || seen.has(ref)) continue;
            seen.add(ref);
            refs.push(ref);
            const p = housePersonPoint(data, house);
            if (p) points[ref] = { lat: p.lat, lon: p.lng };
        }
        return { refs, points };
    },

    /** A refusal of the research's write as a toast (the take-over's codes, a held write, the bridge's errors). */
    houseTasksRefused(r: Extract<HouseTasksWriteResult, { ok: false }>): void {
        this.showToast(housePictureRefusal(r.code)
            ?? houseMaterialError(r, () => (r.held ? this.researchWriteHeldText(r.held, false).toast : '')), 6000);
    },

    /**
     * "Look up house portrait" / "Look up portraits" (spec 145 T15): one task a house on top of the research's queue,
     * through the bridge (the agent's work, no terminal), with the points the tree knows. `el`: busy meanwhile.
     */
    async askHousePortraitFind(houseIds: readonly HouseId[], el?: HTMLElement | null): Promise<boolean> {
        const b = this.houseResearchBridge();
        if (!b || !houseFeature(b.features, 'house.findPicture') || DataManager.housesReadOnly()) return false;
        const houses = houseIds.map(id => this.treeHouseOf(id)).filter((h): h is TreeHouse => !!h);
        const { refs, points } = this.houseTaskRefs(houses);
        if (!refs.length) return false;
        const send = (): Promise<HouseTasksWriteResult> => requestHousePictureFind(b.base, refs, b.features, points);
        const r = el ? await runBusy(el, send, { label: strings.busy.sending, kind: 'write' }) : await send();
        if (!r) return false;
        if (!r.ok) { this.houseTasksRefused(r); return false; }
        const PT = strings.houses.portrait;
        this.showToast(refs.length === 1 ? PT.findQueuedToast : PT.findTownToast(r.tasks.length), 5000);
        void this.loadHouseStates();
        this.refreshHousePage();
        return true;
    },

    /** A panorama link opened at a house (its page): the source of a snapshot pasted afterwards. */
    housePanoramaOpened(houseId: HouseId, id: string, url: string, label: string): void {
        panoramaOpened.set(houseId, { id, url, label });
    },

    /**
     * The house's open manual task of a panorama snapshot closed in the research (spec 145 T28 §5): after every
     * portrait a person saved (Add / Change portrait…, Paste snapshot…, ⌘V / Ctrl+V, Go through the town's houses),
     * never after Edit crop, Remove or an automatic portrait. Only with `house.manualTask`, quietly: no toast, a
     * failure only to the console.
     */
    closeHouseManualTask(house: TreeHouse): void {
        const b = this.houseResearchBridge();
        if (!b || !houseFeature(b.features, 'house.manualTask') || DataManager.housesReadOnly()) return;
        const { refs } = this.houseTaskRefs([house]);
        if (!refs.length) return;
        void requestHouseManual(b.base, refs, b.features, { done: true }).then(r => {
            if (r && !r.ok) console.warn('The house\'s manual task could not be closed:', r);
        }, (e: unknown) => console.warn('The house\'s manual task could not be closed:', e));
    },

    /** The street view's link opened last at a house (`panoramaOpened`) as the snapshot's source: Mapy.com or Google. */
    houseSnapshotSource(houseId: HouseId, links: readonly { id: string }[]): SnapshotPick {
        return panoramaOpened.get(houseId)?.id === 'mapy' && links.some(l => l.id === 'mapy') ? 'mapy' : 'google';
    },

    /** "Paste snapshot…" (a click): the picture on the clipboard, else the toast and the file picker. */
    pickHouseSnapshot(load: (picture: Blob) => void): void {
        void clipboardImage().then(picture => {
            if (picture) { load(picture); return; }
            this.showToast(strings.houses.portrait.pasteNone, 5000);
            pickImageFile(file => load(file));
        });
    },

    /**
     * "Paste snapshot…" and ⌘V / Ctrl+V on the house's page (spec 145 T28 §3): a person's snapshot of the street view
     * at the house in "Use as portrait?" (the crop editor with the snapshot's source and date), saved into the tree
     * only as the portrait, a picture for private use. Its source is preselected by the street view opened last at the
     * house (Google by default). `blob`: the picture of a paste event; without it the clipboard is read (a click), and
     * with no picture there (or no access) the toast and the file picker. Saving closes the house's manual task.
     */
    async pasteHouseStreet(houseId: HouseId, blob?: Blob): Promise<void> {
        const house = this.treeHouseOf(houseId);
        if (!house || !this.housePortraitCanEdit(houseId)) return;
        const research = this.housePageResearch(house, false) ?? this.houseResearchRead(house) ?? null;
        const links = housePanoramaLinks(DataManager.getData(), house, research, getCurrentLanguage());
        const edit = async (picture: Blob, fileName: string): Promise<void> => {
            const user = houseUser(houseId);
            await this.editHousePortraitNow(houseId, {
                source: picture, fileName, treeOnly: true, savedText: strings.houses.portrait.streetSaved,
                pick: { from: { kind: 'own' }, private: true, view: 'street' },
                street: {
                    links,
                    snapshot: {
                        pick: this.houseSnapshotSource(houseId, links), mapy: links.some(l => l.id === 'mapy'),
                        ...(user?.portrait && user.portraitSource?.view === 'map' ? { keepTop: true } : {}),
                    },
                },
            });
        };
        if (blob) { await edit(blob, 'street.png'); return; }
        this.pickHouseSnapshot(picture => { void edit(picture, picture instanceof File ? picture.name : 'street.png'); });
    },

    /**
     * "Paste snapshot…" beside the street view's links outside the house's page (its bubble on the map, its
     * enlargement; 1222): in a tree that can be changed, while the house has no portrait or the view from above alone.
     */
    houseStreetPasteOffered(house: TreeHouse): boolean {
        return this.housePortraitCanEdit(house.id) && !DataManager.isBrowse() && !DataManager.isViewMode()
            && houseWantsPortrait(DataManager.getData(), house);
    },

    /**
     * ⌘V / Ctrl+V of a picture with "Paste snapshot…" shown in a house's enlargement or its bubble on the map (1222).
     * The button on top alone: never under an editor, a dialog, a menu or a panel, and never taken from a field.
     */
    onHouseStreetPaste(e: ClipboardEvent): void {
        if (e.defaultPrevented) return;
        const viewer = document.querySelector<HTMLElement>('#attachment-overlay.active');
        const shown = [...(viewer ?? document).querySelectorAll<HTMLElement>(viewer ? '[data-street-paste]' : '.map-popup [data-street-paste]')]
            .find(b => b.getClientRects().length > 0);
        const id = shown?.dataset.streetPaste;
        if (!shown || !id || document.querySelector(viewer ? OVER_VIEWER : OVER_MAP)) return;
        if (!viewer && (this.dialogStack.length
            || [...document.querySelectorAll('.context-menu')].some(m => m.getClientRects().length > 0))) return;
        if (e.target instanceof Element) {
            if (e.target.closest(PASTE_FIELDS)) return;
            const own = e.target.closest('[role="dialog"]');
            if (own && !own.contains(shown)) return;
        }
        const picture = pastedImage(e);
        if (!picture) return;
        e.preventDefault();
        void this.pasteHouseStreet(id, picture);
    },

    /** The house's portrait changed: its page and its row in the Houses list drawn again (its bubble on the map: misc.ts). */
    housePortraitChanged(houseId: HouseId): void {
        this.refreshHousePage();
        this.housesListPortraitChanged(houseId);
    },
});
