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
import { houseFeature, housePicture, requestHousePicture, type HousePictureWriteResult } from '../house-bridge.js';
import { housePictureRefusal } from '../house-portrait-auto.js';
import {
    housePortraitCandidates, type HousePortraitCandidate, type HousePortraitCandidates, type HousePortraitMaterialFile,
} from '../house-portrait-candidates.js';
import { cachedMaterialList, fileUrl } from '../materials.js';
import { pictureSrc } from '../house-page.js';
import { researchDeviceState } from '../research-link.js';
import { WEB_PICTURE_TIMEOUT_MS } from '../web-pictures.js';
import { houseAlsoResearchOffered } from '../portrait-editor-model.js';
import { openPortraitEditor } from './portrait-editor.js';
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
}

/** The crop alone (of a stored source: without its author and picture). */
export function housePortraitCrop(src: PortraitCrop): PortraitCrop {
    const crop: PortraitCrop = { region: { ...src.region } };
    if (src.quarterTurns) crop.quarterTurns = src.quarterTurns;
    if (src.angle) crop.angle = src.angle;
    if (src.mirror) crop.mirror = true;
    return crop;
}

/** A source chosen by a person: the crop, the picture and its author, licence and page. */
function userSource(pick: HousePortraitPick, crop: PortraitCrop): HousePortraitSource {
    return {
        by: 'user', from: pick.from, ...housePortraitCrop(crop),
        ...(pick.credit ? { credit: pick.credit } : {}),
        ...(pick.license ? { license: pick.license } : {}),
        ...(pick.source ? { source: pick.source } : {}),
    };
}

/**
 * The house's entry after a portrait chosen and cut (§5): the portrait, its source by the person, the own photo
 * (made smaller) only for a photo of one's own; "removed" forgotten. Everything else of the house stays.
 */
export function housePortraitAfterPick(user: HouseUserData | undefined, p: {
    portrait: string; crop: PortraitCrop; pick: HousePortraitPick; photo?: string;
}): HouseUserData {
    const next: HouseUserData = { ...(user ?? {}) };
    delete next.portraitOff;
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
        next.portraitSource = userSource({ from, credit, license, source }, crop ?? housePortraitCrop(src));
    }
    return next;
}

/**
 * The house's entry after Remove portrait (§5): the portrait, its source and the own photo gone; "removed" kept
 * only when the research keeps a picture of the house (D4: the automatic portrait does not come back).
 */
export function housePortraitAfterRemove(user: HouseUserData | undefined, hasResearchPicture: boolean): HouseUserData | undefined {
    if (!user) return hasResearchPicture ? { portraitOff: true } : undefined;
    const next: HouseUserData = { ...user };
    delete next.portrait;
    delete next.portraitSource;
    delete next.photo;
    if (hasResearchPicture) next.portraitOff = true;
    else delete next.portraitOff;
    return Object.keys(next).length ? next : undefined;
}

/** A picture over the network (the bridge's file, or a web picture without the referrer); null when it did not come. */
async function fetchPicture(url: string, web: boolean): Promise<Blob | null> {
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

function houseUser(id: HouseId): HouseUserData | undefined {
    return DataManager.getData().houses?.[id];
}

function formatAttached(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(getCurrentLanguage(), { day: 'numeric', month: 'numeric', year: 'numeric' });
}

export const housePortraitMethods = uiModule({
    /** The house's portrait can change here (a tree that can change, the house in the tree). */
    housePortraitCanEdit(houseId: HouseId): boolean {
        return !DataManager.housesReadOnly() && !!this.treeHouseOf(houseId);
    },

    /**
     * What the house's picker offers now (§2): the research's pictures of the house and its materials, the
     * research's ones counted while its bridge does not run, the take-over (D5). On a device through the gateway
     * the research's media do not come: nothing but the device's own photo.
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
            offered: !researchDeviceState() && (!!b || files.length > 0),
            images: research?.look?.images ?? [],
            files,
            bridgeUp: !!b && !!mc?.caps.bridgeUp && !!mc.base,
            source: houseUser(houseId)?.portraitSource,
            canTake,
            titleOf: sha => titles.get(sha),
            formatDate: formatAttached,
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
    }): Promise<boolean> {
        const house = this.treeHouseOf(houseId);
        if (!house || !this.housePortraitCanEdit(houseId)) return false;
        const before = houseUser(houseId);
        const b = this.houseResearchBridge();
        const own = input.pick.from.kind === 'own' && input.source instanceof Blob;
        const alsoResearch = houseAlsoResearchOffered({
            ownFile: own,
            houseMaterial: !!b && houseFeature(b.features, 'house.material') && this.batchAvailable(),
            canEdit: !DataManager.housesReadOnly(),
        });
        let result: Awaited<ReturnType<typeof openPortraitEditor>>;
        try {
            result = await openPortraitEditor({
                source: input.source,
                alsoResearch,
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
        // The tree may have changed while the editor was open (another window, a sync, read-only).
        const now = this.treeHouseOf(houseId);
        if (!now || !this.housePortraitCanEdit(houseId)) return false;
        const label = houseTitle(now);
        const next = housePortraitAfterPick(houseUser(houseId), {
            portrait: step.photo, crop: step.crop, pick: input.pick, ...(own && result.original ? { photo: result.original } : {}),
        });
        DataManager.runBatch(strings.undo.houseChange(label), () => DataManager.setHouseUserData(houseId, next, label),
            { text: strings.houses.portrait.saved });
        this.housePortraitChanged(houseId);
        if (alsoResearch && result.alsoResearch && input.source instanceof Blob) {
            const name = input.fileName || (input.source instanceof File ? input.source.name : '') || 'photo.jpg';
            const file = input.source instanceof File ? input.source : new File([input.source], name, { type: input.source.type || 'image/jpeg' });
            const key = this.houseResearchRow(now)?.key ?? now.id;
            // The whole photo the usual way: a batch of the house (spec 030 §7), as "Attach material to the house".
            this.showBatchDialog({ files: [{ file, path: name }], house: key, houseTitle: label });
        }
        return true;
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
        const has = hasResearchPicture ?? (!!b && !!housePicture(b.features, this.houseResearchRow(house)));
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
        const research = this.housePageResearch(house) ?? this.houseResearchRead(house);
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

    /** The house's portrait changed: its page and its row in the Houses list drawn again. */
    housePortraitChanged(houseId: HouseId): void {
        this.refreshHousePage();
        this.housesListPortraitChanged(houseId);
    },
});
