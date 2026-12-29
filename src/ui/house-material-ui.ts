/**
 * Own research and material of a house (spec 030 §7): "Attach material…" (the ⋯ menu of a row and the open row's
 * detail) opens a dialog for files, a memory with who told it and the name after the farm; the memory and the name
 * go through `POST /houses/material` (feature `house.material`), the files the usual way of a batch
 * (`PUT media/<sha256>` + `POST batch/<id>/done` with `house`). "Take over research from a file…" opens the
 * research's terminal (`do=import`, `house.import`; not on a device of the home network). The detail lists the
 * house's materials of `GET /houses/<key>`.
 */

import { researchBridgeActionLabel } from './research-open-mark.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { houseTitle, type TreeHouse } from '../houses.js';
import { formatPlaceDate } from '../place-identity.js';
import { fetchHouse, houseFeature, sendHouseMaterial, type HouseMaterial, type HouseMaterialBody, type HouseResearch, type HouseWriteResult } from '../house-bridge.js';
import { houseChatLink, houseImportLink, researchLinkMark } from '../research-link.js';
import { announcedResearchScheme } from '../research-device.js';
import { researchDeviceState } from '../research-link.js';
import { materialThumbs } from '../material-thumbs.js';
import { regionFocus } from '../photo-regions.js';
import type { PhotoRegion } from '../types.js';
import { researchActionLabel } from './research-open-mark.js';
import { showToast } from './toast.js';
import { uiModule } from './module.js';
import { houseDiskFullText, houseRefusalReason } from './house-write-said.js';
import type { HouseMenuItem } from './houses-ui.js';
import { giftFileHouseResearch } from '../gift-file-research.js';

const MATERIAL_ID = 'house-material-modal';
const esc = (s: string): string => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const IMAGE_RE = /\.(png|jpe?g|gif|webp|heic|heif|tiff?|bmp)$/i;

/** What the dialog sends of its fields: the memory with its witness only with consent, the name when changed. */
export function houseMaterialRequest(house: string, f: { memory: string; witness: string; consent: boolean; name: string; nameWas: string }): HouseMaterialBody | null {
    const memory = f.memory.trim();
    const name = f.name.trim();
    const witness = f.witness.trim();
    const body: HouseMaterialBody = {
        house: house as HouseMaterialBody['house'],
        ...(memory ? { memory: { text: memory, ...(f.consent && witness ? { witness } : {}), witnessConsent: f.consent && !!witness } } : {}),
        ...(name && name !== f.nameWas.trim() ? { name } : {}),
    };
    return body.memory || body.name ? body : null;
}

/** The sentence of a refused write (the same as other bridge writes where they have one); a failure in the app's words. */
export function houseMaterialError(r: Extract<HouseWriteResult, { ok: false }>, heldText: () => string, town = ''): string {
    const s = strings.houses;
    const W = strings.live.waitingWrite;
    const disk = houseDiskFullText(r);
    if (disk) return disk;
    switch (r.code) {
        case 'town': return s.errTown;
        // A house or town outside the research: the app's own words, never the bridge's sentence (spec 145 T31 §3.4).
        case 'unknown-house': return s.req.unknownToast;
        case 'town-same': return town ? s.req.townSame(town) : W.writeFailed;
        case 'archive': return s.errArchive;
        case 'invalid': return W.badBody;
        case 'held': return heldText();
        case 'locked': return W.locked;
        case 'busy': return W.busy;
        case 'network': case 'timeout': return W.failed;
        default: return houseRefusalReason(r) || W.writeFailed;
    }
}

/** The size of a photo's preview among a house's materials (the research's or one made here, the shared queue). */
export const HOUSE_MAT_THUMB_PX = 128;

/** A material that is a photo: by its type, else by its file's extension. */
export function houseMaterialIsImage(m: HouseMaterial): boolean {
    return m.kind !== 'memory' && (/^image\//i.test(m.mime ?? '') || (!!m.file && IMAGE_RE.test(m.file)));
}

/**
 * A photo's preview in its row (spec 145 T15): `url` ready now, else `wanted` (on a computer with the research):
 * its ▣ waits for the queue (`data-sha`), which puts the picture in its place; without either the ▣ stays.
 */
export interface HouseMaterialThumb { url: string | null; wanted: boolean }

/** One row of the house's materials: icon (a photo's preview) | title · date + its file or source | kind. */
export function houseMaterialRowHtml(m: HouseMaterial, lang: Parameters<typeof formatPlaceDate>[1], thumb?: HouseMaterialThumb,
    frame?: Pick<PhotoRegion, 'x' | 'y' | 'w' | 'h'> | null): string {
    const s = strings.houses;
    const date = formatPlaceDate(m.at, lang);
    const memory = m.kind === 'memory';
    const image = houseMaterialIsImage(m);
    const title = memory ? (m.title ? `${s.memoryTitle}: ${m.title}` : s.memoryTitle)
        : m.kind === 'own-research' ? s.ownResearch : (m.title || m.file || s.matKind.file);
    // A photo with the house's frame (spec 188 §8): "house frame" after its file, the preview aimed at the frame.
    const sub = memory ? [s.familyMemory, m.witness ? s.witnessBy(m.witness) : s.witnessNone].join(' · ')
        : [m.file ?? '', frame ? strings.materials.regions.frameOfHouse : ''].filter(Boolean).join(' · ');
    const focus = frame ? regionFocus(frame) : undefined;
    const kind = memory ? s.matKind.text : image ? s.matKind.photo : s.matKind.file;
    const icon = memory ? '✎' : image ? '▣' : '▤';
    const sha = image && m.sha ? m.sha : null;
    const ic = sha && thumb?.url
        ? `<span class="ic ic--img" aria-hidden="true">${houseMaterialImgHtml(thumb.url, focus)}</span>`
        : sha && thumb?.wanted
            ? `<span class="ic" aria-hidden="true" data-sha="${esc(sha)}"${m.mime ? ` data-mime="${esc(m.mime)}"` : ''}${m.file ? ` data-name="${esc(m.file)}"` : ''}`
                + `${focus ? ` data-focus="${esc(focus)}"` : ''}>${icon}</span>`
            : `<span class="ic" aria-hidden="true">${icon}</span>`;
    return `<div class="house-mat" data-material="${esc(m.id)}">${ic}`
        + `<span class="t">${esc([title, date].filter(Boolean).join(' · '))}${sub ? `<span class="s">${esc(sub)}</span>` : ''}</span>`
        + `<span class="k">${esc(kind)}</span></div>`;
}

const houseMaterialImgHtml = (url: string, focus?: string): string =>
    `<img src="${esc(url)}" alt="" loading="lazy" decoding="async"${focus ? ` style="object-position:${esc(focus)}"` : ''}>`;

/** The houses' results read for their detail (materials, sensitive events): by key, with the list's rev they were read for. */
const detailRead = new Map<string, { rev: string; house: HouseResearch }>();
const detailLoading = new Set<string>();

const formatSize = (n: number, lang: string): string => n >= 1024 * 1024
    ? `${(n / (1024 * 1024)).toLocaleString(lang, { maximumFractionDigits: 1 })} MB`
    : `${Math.max(1, Math.round(n / 1024)).toLocaleString(lang)} kB`;

export const houseMaterialMethods = uiModule({
    /**
     * The research's groups of a house's ⋯ menu (spec 145 T31 §3.3), the row's and the page's alike: `main` the house's
     * main action (houseActionOf: research it, research it now, research it again; with its quiet second line); `sub`
     * its other research actions – look up the location (not while its research is queued or under way, nor once not
     * found), look up the portrait (not while its research is queued or under way), take over its picture (the page's
     * `page`), write its story (once researched), set the location by hand (not found, §3.5), discuss it with the
     * agent; `own` material and one's own research. `opener`: the focus back; `parent`: the dialog under the house's
     * page opened by "Set the location by hand…".
     */
    houseMenuResearchItems(house: TreeHouse, opener?: HTMLElement | null, opts: { page?: boolean; parent?: string } = {}):
        { main: HouseMenuItem[]; sub: HouseMenuItem[]; own: HouseMenuItem[] } {
        const b = this.houseResearchBridge();
        if (!b) return { main: [], sub: [], own: [] };
        const main: HouseMenuItem[] = [];
        const act = this.houseActionNow(house, 14);
        if (act) {
            main.push({ key: `act-${act.action}`, label: act.label, html: act.html, ...(act.note ? { note: act.note } : {}),
                run: () => this.runHouseAction(house, act.action, opener) });
        }
        const sub = this.houseSubItems(house, opener, opts);
        const own: HouseMenuItem[] = [];
        if (houseFeature(b.features, 'house.material')) own.push({ key: 'attach', label: strings.houses.attach, run: () => this.showHouseMaterialDialog(house) });
        // spec 030 §2.8: one's own research of houses taken over in the research's terminal (AI + terminal).
        if (houseFeature(b.features, 'house.import')) {
            own.push({
                key: 'import', label: strings.houses.import,
                html: researchActionLabel(strings.houses.import, researchLinkMark('house', { houseDo: 'import' }), { size: 14 }),
                run: () => this.openHouseImport(opener),
            });
        }
        return { main, sub, own };
    },

    /** A house's research actions besides its main one (houseMenuResearchItems' `sub`), in the menus' order. */
    houseSubItems(house: TreeHouse, opener?: HTMLElement | null, opts: { page?: boolean; parent?: string } = {}): HouseMenuItem[] {
        const b = this.houseResearchBridge();
        if (!b) return [];
        const row = this.houseResearchRow(house);
        const busy = row?.state === 'queued' || row?.state === 'running';
        const items: HouseMenuItem[] = [];
        // One house's location (drobnosti 18. 12.): a house without a point, as the town's "Look up house locations".
        if (this.houseLocateOffered(house)) {
            items.push({ key: 'locate', label: strings.houses.many.locateOne, html: this.houseLocateMenuLabel(), run: () => { void this.askHouseLocate(house, opener); } });
        }
        // spec 145 T15: looking up the portrait of a house without one (the AI badge alone); its research looks it up too.
        if (!busy && this.housePageFindOffered(house)) {
            items.push({ key: 'find-portrait', label: strings.houses.portrait.find, html: researchBridgeActionLabel(strings.houses.portrait.find, 'house-picture'),
                run: () => { void this.askHousePortraitFind([house.id], opener); } });
        }
        // spec 145 T14 §9: the research takes over the picture it knows only by its address (the house's page).
        if (opts.page && this.housePageTakeOffered(house)) {
            items.push({ key: 'take-picture', label: strings.houses.portrait.take, html: researchBridgeActionLabel(strings.houses.portrait.take, 'house-picture'),
                run: () => { void this.askHousePicture(house.id, opener); } });
        }
        // spec 145 T34 §4: the family of the house's people off the tree found, with its follow-up (the AI badge alone).
        if (this.houseFamilyFindOffered(house)) {
            items.push({ key: 'family-find', label: strings.houses.familyFind, html: researchBridgeActionLabel(strings.houses.familyFind, 'house-family-find'),
                note: strings.houses.familyFindNote, run: () => { void this.askHouseFamilyFind(house, opener); } });
        }
        // spec 145 T35 §6: the house's research one holder further back or forward (the AI badge alone), no dialog.
        for (const dir of ['past', 'future'] as const) {
            const year = this.houseExtendOffered(house, dir) ? this.houseExtendYear(house, dir) : null;
            if (year === null) continue;
            const P = strings.houses.page;
            const label = dir === 'past' ? P.extendPast : P.extendFuture;
            items.push({ key: `extend-${dir}`, label, html: researchBridgeActionLabel(label, 'house-extend'),
                note: dir === 'past' ? strings.houses.extendNotePast(year) : strings.houses.extendNoteFuture(year),
                run: () => { void this.extendHouse(house, opener, dir); } });
        }
        // spec 145 T4: the agent writes the house's story (the AI badge alone), once the house is researched.
        if (this.houseStoryPossible() && this.houseDone(house)) {
            items.push({ key: 'story', label: strings.houses.writeStory, html: this.houseStoryLabel(this.housePageResearch(house)),
                run: () => { void this.askHouseStory(house, opener); } });
        }
        // spec 145 T31 §3.5: the location the research did not find, set by hand on the house's map (no mark).
        if (this.houseLocateHandOffered(house)) {
            items.push({ key: 'locate-hand', label: strings.houses.req.locateHand, run: () => this.houseLocateByHand(house, opts.parent) });
        }
        // spec 145 T2: the agent's chat about the house in the research's terminal (AI + terminal).
        if (this.houseChatPossible()) items.push({ key: 'chat', label: strings.houses.discuss, html: this.houseChatLabel(), run: () => this.openHouseChat(house, opener) });
        return items;
    },

    /** "Take over research from a file…": the research's terminal (`do=import`). */
    openHouseImport(el?: HTMLElement | null): void {
        const b = this.houseResearchBridge();
        const url = b ? houseImportLink(b.researchId, announcedResearchScheme()) : null;
        if (url) void this.launchResearchLink(url, 'terminal', el ?? undefined);
    },

    /**
     * The research's whole result of a house that has materials or events in the list (read once per list
     * rev, the row drawn again when it comes); null until read or without them.
     */
    houseResearchOf(house: TreeHouse): HouseResearch | null {
        const b = this.houseResearchBridge();
        // A gift's app file (1220): the result it carries, as the package showed it.
        if (!b) return giftFileHouseResearch(house.id);
        const row = this.houseResearchRow(house);
        if (!b || !row || !(row.summary.materials || row.summary.events)) return null;
        const rev = this.houseStatesRev();
        const read = detailRead.get(row.key);
        if (read && read.rev === rev) return read.house;
        if (!detailLoading.has(row.key)) {
            detailLoading.add(row.key);
            void fetchHouse(b.base, row.key).then(r => {
                detailLoading.delete(row.key);
                if (!r.ok) return;
                detailRead.set(row.key, { rev, house: r.house });
                this.redrawHouseRow(house.id);
            });
        }
        return read?.house ?? null;
    },

    /** The research's result of a house read so far (no reading): what an output built now can use. */
    houseResearchRead(house: TreeHouse): HouseResearch | null {
        if (!this.houseResearchBridge()) return giftFileHouseResearch(house.id);
        const row = this.houseResearchRow(house);
        return row ? detailRead.get(row.key)?.house ?? null : null;
    },

    /** The materials of a house the research lists with some. */
    houseMaterialsOf(house: TreeHouse): HouseMaterial[] | null {
        const row = this.houseResearchRow(house);
        if (!row?.summary.materials) return null;
        return this.houseResearchOf(house)?.materials ?? null;
    },

    /**
     * The photos' previews among a house's materials can be had (spec 145 T15): on a computer with the research's
     * materials, through the shared queue of previews (the Materials window's: its cache, the research's preview or
     * one made here); the queue told the research and the tree. A device of the home network keeps the ▣.
     */
    houseMaterialThumbsOn(): boolean {
        if (researchDeviceState()) return false;
        const mc = this.materialsContext();
        if (!mc?.base || !mc.caps.bridgeUp) return false;
        materialThumbs().setEnv({ treeId: mc.treeId, base: mc.base, thumb: mc.caps.thumb, thumbKinds: !!mc.caps.thumbKinds, bridgeUp: mc.caps.bridgeUp });
        return true;
    },

    /** The ▣ of the Houses window waiting for its preview: the picture in its place when it comes, while still on screen. */
    houseMaterialThumbsWant(): void {
        const queue = materialThumbs();
        document.querySelectorAll<HTMLElement>('#houses-modal .house-mat .ic[data-sha]').forEach(el => {
            const sha = el.dataset.sha!;
            delete el.dataset.sha;
            queue.want({ sha, px: HOUSE_MAT_THUMB_PX, mime: el.dataset.mime, name: el.dataset.name },
                url => {
                    if (!url || !el.isConnected) return;
                    el.classList.add('ic--img');
                    el.innerHTML = houseMaterialImgHtml(url, el.dataset.focus);
                },
                () => el.isConnected);
        });
    },

    /** The detail's materials and its two links ('' without the features). */
    renderHouseMaterialsHtml(house: TreeHouse): string {
        const b = this.houseResearchBridge();
        if (!b) return '';
        const s = strings.houses;
        const mats = this.houseMaterialsOf(house);
        const thumbs = mats?.some(m => m.sha && houseMaterialIsImage(m)) ? this.houseMaterialThumbsOn() : false;
        const queue = materialThumbs();
        const thumbOf = (m: HouseMaterial): HouseMaterialThumb | undefined => thumbs && m.sha && houseMaterialIsImage(m)
            ? { url: queue.urlOf(m.sha, HOUSE_MAT_THUMB_PX), wanted: !queue.hasFailed(m.sha, HOUSE_MAT_THUMB_PX) } : undefined;
        const list = mats?.length ? `<h3 class="house-mats-h">${esc(s.materials)}</h3>`
            + `<div class="house-mats">${mats.map(m => houseMaterialRowHtml(m, getCurrentLanguage(), thumbOf(m),
                houseMaterialIsImage(m) ? this.houseMaterialFrame(house.id, m) : null)).join('')}</div>` : '';
        // The previews still to come: asked of the queue once the detail is in the window (it is drawn as text).
        if (thumbs && list.includes('data-sha=')) queueMicrotask(() => this.houseMaterialThumbsWant());
        const attach = houseFeature(b.features, 'house.material')
            ? `<button type="button" class="house-research-act house-attach">${esc(s.attach)}</button>` : '';
        const canImport = houseFeature(b.features, 'house.import');
        const imp = canImport
            ? `<button type="button" class="house-research-act house-import">${researchActionLabel(s.import, researchLinkMark('house', { houseDo: 'import' }))}</button>` : '';
        const acts = attach || imp ? `<div class="house-research-acts">${attach}${imp}</div>` : '';
        const note = canImport ? `<p class="house-research-note">${esc(s.importNote)}</p>` : '';
        return list + acts + note;
    },

    /**
     * Spec 145 T2: "Discuss with the agent" — only when the research says `house.chat` (it has its agent) and not on a
     * device of the home network (like the house's other terminal links); a read-only tree keeps it as the research allows.
     */
    houseChatPossible(): boolean {
        const b = this.houseResearchBridge();
        return !!b && houseFeature(b.features, 'house.chat');
    },

    /** The label of "Discuss with the agent" with its mark (AI + terminal). */
    houseChatLabel(): string {
        return researchActionLabel(strings.houses.discuss, researchLinkMark('house', { houseDo: 'chat' }), { size: 14 });
    },

    /** Opens the agent's chat about the house in the research's terminal (`do=chat`, the house by its key). */
    openHouseChat(house: TreeHouse, el?: HTMLElement | null): void {
        const b = this.houseResearchBridge();
        const url = b && this.houseChatPossible() ? houseChatLink(b.researchId, this.houseRequestKey(house), announcedResearchScheme()) : null;
        if (url) void this.launchResearchLink(url, 'terminal', el);
    },

    /** A click on the detail's links: true when handled. */
    houseMaterialClick(target: HTMLElement, house: TreeHouse): boolean {
        if (target.closest('.house-attach')) {
            this.showHouseMaterialDialog(house);
            return true;
        }
        const imp = target.closest<HTMLElement>('.house-import');
        if (imp) {
            this.openHouseImport(imp);
            return true;
        }
        return false;
    },

    /**
     * Material attached to a house elsewhere (a batch of the house, Link to…; 1128): its materials read again
     * when drawn next, the research's list of houses asked anew (a new rev redraws the windows).
     */
    houseMaterialsChanged(key: string): void {
        detailRead.delete(key);
        void this.loadHouseStates();
        this.refreshHousesWindow();
    },

    /** The dialog "Attach material to the house". */
    showHouseMaterialDialog(house: TreeHouse): void {
        const b = this.houseResearchBridge();
        if (!b || !houseFeature(b.features, 'house.material')) return;
        const s = strings.houses;
        const lang = getCurrentLanguage();
        const row = this.houseResearchRow(house);
        const key = row?.key ?? house.id;
        const nameWas = row?.name ?? house.name ?? '';
        const withFiles = this.batchAvailable();
        const sub = [houseTitle(house), nameWas ? `(${nameWas})` : ''].filter(Boolean).join(' ');
        const overlay = this.openHouseSubDialog(MATERIAL_ID, s.attachTitle, sub, `
            ${withFiles ? `<div class="house-drop">
                <span>${esc(s.drop)}</span>
                <button type="button" class="secondary house-pick-files">${esc(s.pick)}</button>
                <input type="file" class="house-files-input" multiple accept="image/*,application/pdf,text/plain,text/markdown,.md,.txt" hidden>
            </div>
            <div class="house-files" hidden></div>
            <p class="house-files-note" hidden></p>` : ''}
            <label class="house-fld"><span class="lb">${esc(s.memory)}</span><textarea class="house-memory" rows="4" maxlength="20000"></textarea></label>
            <div class="house-row2">
                <label class="house-fld"><span class="lb">${esc(s.teller)}</span><input type="text" class="house-witness" maxlength="200"></label>
                <label class="house-fld"><span class="lb">${esc(s.farmName)}</span><input type="text" class="house-farm-name" maxlength="200" value="${esc(nameWas)}"></label>
            </div>
            <label class="house-consent"><input type="checkbox" class="house-witness-consent">
                <span>${esc(s.nameTeller)}<span class="sub">${esc(s.nameTellerHint)}</span></span></label>
            <p class="house-material-err" role="alert" hidden></p>`, s.attachGo);
        overlay.querySelector('.modal')?.classList.replace('modal--sm', 'modal--md');
        overlay.querySelector('.modal')?.classList.add('house-material-modal');
        const go = overlay.querySelector('.house-sub-go') as HTMLButtonElement;
        const err = overlay.querySelector('.house-material-err') as HTMLElement;
        const memory = overlay.querySelector('.house-memory') as HTMLTextAreaElement;
        const witness = overlay.querySelector('.house-witness') as HTMLInputElement;
        const consent = overlay.querySelector('.house-witness-consent') as HTMLInputElement;
        const farm = overlay.querySelector('.house-farm-name') as HTMLInputElement;
        const files: File[] = [];
        const fields = () => ({ memory: memory.value, witness: witness.value, consent: consent.checked, name: farm.value, nameWas });
        const update = (): void => {
            go.disabled = !files.length && !houseMaterialRequest(key, fields());
        };
        const renderFiles = (): void => {
            const box = overlay.querySelector('.house-files') as HTMLElement | null;
            if (!box) return;
            box.hidden = !files.length;
            const note = overlay.querySelector('.house-files-note') as HTMLElement | null;
            if (note) { note.hidden = !files.length; note.textContent = files.length ? s.attachFiles(files.length) : ''; }
            // With files the dialog goes on to the batch's wizard (spec 030 §7, question 10).
            go.textContent = files.length ? s.attachGoFiles : s.attachGo;
            box.innerHTML = files.map((f, i) => `<div class="house-file"><span class="ic" aria-hidden="true">${f.type.startsWith('image/') ? '▣' : '▤'}</span>`
                + `<span class="n">${esc(f.name)}</span><span class="z">${esc(formatSize(f.size, lang))}</span>`
                + `<button type="button" class="house-file-x" data-i="${i}" aria-label="${esc(s.removeFile(f.name))}">×</button></div>`).join('');
            update();
        };
        const addFiles = (list: FileList | null): void => {
            for (const f of Array.from(list ?? [])) files.push(f);
            renderFiles();
        };
        const input = overlay.querySelector('.house-files-input') as HTMLInputElement | null;
        (overlay.querySelector('.house-pick-files') as HTMLButtonElement | null)?.addEventListener('click', () => input?.click());
        input?.addEventListener('change', () => { addFiles(input.files); input.value = ''; });
        const drop = overlay.querySelector('.house-drop') as HTMLElement | null;
        drop?.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
        drop?.addEventListener('dragleave', () => drop.classList.remove('is-over'));
        drop?.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('is-over'); addFiles(e.dataTransfer?.files ?? null); });
        overlay.querySelector('.house-files')?.addEventListener('click', (e) => {
            const x = (e.target as HTMLElement).closest<HTMLElement>('.house-file-x');
            if (!x) return;
            files.splice(Number(x.dataset.i), 1);
            renderFiles();
        });
        for (const el of [memory, witness, farm, consent]) el.addEventListener('input', update);
        consent.addEventListener('change', update);
        update();
        go.onclick = async () => {
            const body = houseMaterialRequest(key, fields());
            if (!body && !files.length) { err.textContent = s.attachEmpty; err.hidden = false; return; }
            go.disabled = true;
            err.hidden = true;
            if (body) {
                const r = await sendHouseMaterial(b.base, body, b.features);
                if (!r.ok) {
                    err.textContent = houseMaterialError(r, () => this.researchWriteHeldText(r.held!, false).toast);
                    err.hidden = false;
                    go.disabled = false;
                    return;
                }
                detailRead.delete(key);
            }
            this.closeHouseSubDialog(MATERIAL_ID);
            if (files.length) {
                // The files the usual way: a batch of the house (spec 030 §7, `batch/<id>/done` with `house`).
                this.showBatchDialog({ files: files.map(file => ({ file, path: file.name })), house: key, houseTitle: houseTitle(house) });
                if (body) showToast(s.attached);
            } else {
                showToast(s.attached);
            }
            void this.loadHouseStates();
            this.redrawHouseRow(house.id);
        };
        memory.focus();
    },
});
