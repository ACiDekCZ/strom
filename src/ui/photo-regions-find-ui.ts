/**
 * "Find people and houses" on a research's photo (spec 188 §5): the agent's
 * task asked through the bridge (`POST /material/regions/find`, the AI badge,
 * no terminal), and what the photo's panel says while it waits in the queue,
 * runs, is done (its proposals, §4), found nothing or was refused.
 *
 * The state is the research's `regionsFind` of the file (GET /material), so it
 * outlives the viewer, going through the files and a reload; this page adds
 * only what the research cannot say: a request on its way and a refusal. While
 * a task of a photo lives, the research's status poll (pollResearchBridge, no
 * timer of its own) asks for the file again; a task done while the viewer is
 * closed or on another file says so in a toast with Show.
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import type { PhotoRegion } from '../types.js';
import {
    MaterialError, MaterialFile, MaterialItem, cachedMaterialList, fetchMaterial, findMaterialRegions, materialErrorText, materialFileItem, materialType,
    matRegionsFind, mergeAssignIntoCache, saveMaterialList,
} from '../materials.js';
import { researchDeviceAllows } from '../research-link.js';
import { proposalCounts } from '../photo-region-pick.js';
import { busySpinHtml } from './busy.js';
import { redrawViewerList } from './image-viewer.js';
import type { MaterialsContext } from './materials-ui.js';
import { uiModule } from './module.js';

/** Over this many proposals of people the panel says a large group may not be whole (§5). */
export const BIG_GROUP_PROPOSALS = 30;

/**
 * Why the research refused a search, as a reason after findRefused's colon: the app's own sentence by the refusal's
 * code (the research says it in English); the research's words only for a code the app does not know.
 */
export function regionsFindRefusalText(err: MaterialError, agent: boolean): string {
    const why = strings.materials.regions.findWhy;
    switch (err.kind) {
        case 'agent': return why.agent;
        case 'file': return why.file;
        case 'type': return why.notImage;
        case 'unknown': return err.said || materialErrorText(err, agent);
        default: return materialErrorText(err, agent);
    }
}

/** What this page knows of a photo's search besides the research's `regionsFind`. */
export interface RegionsFindLocal {
    /** The request on its way. */
    asking?: boolean;
    /** The research refused it: why. */
    refused?: string;
    /** Seen waiting or running here: done without proposals says "found nothing". */
    seen?: boolean;
    /** Its proposals confirmed or discarded here: nothing more said of the search. */
    settled?: boolean;
    /** The research's state last seen (a change to done says so once). */
    was?: string;
    /** The photo's title (the toast's words). */
    title?: string;
}

/** What the panel says of the search (null: nothing; the action offered as usual). */
export type RegionsFindShown =
    // The request on its way until the research takes the task (a busy bridge: tried again), never "the agent
    // looks" before it does (finding 5 of the check of spec 188).
    | { state: 'sending' }
    | { state: 'running' }
    | { state: 'queued'; ahead: number }
    | { state: 'done' }
    | { state: 'none' }
    | { state: 'refused'; reason: string }
    | null;

/**
 * The search's state for the panel: a request on its way and a refusal of
 * this page first, then the research's `regionsFind` (queued with how many
 * tasks before it, running, done: its proposals or "found nothing" when it
 * was seen live here or the photo has no frame at all).
 */
export function regionsFindShown(file: Pick<MaterialFile, 'regionsFind' | 'regions'> | null | undefined, local: RegionsFindLocal | undefined,
    regions: readonly PhotoRegion[]): RegionsFindShown {
    if (local?.asking) return { state: 'sending' };
    if (local?.refused) return { state: 'refused', reason: local.refused };
    const f = file?.regionsFind;
    if (!f) return null;
    if (f.state === 'queued') return { state: 'queued', ahead: f.ahead ?? 0 };
    if (f.state === 'running') return { state: 'running' };
    if (f.state !== 'done') return null;
    if (proposalCounts(regions).n) return { state: 'done' };
    if (local?.settled) return null;
    return local?.seen || !file?.regions?.length ? { state: 'none' } : null;
}

/** A search waits or runs (the tile's tag, the poll's reason to ask). */
export function regionsFindLive(file: Pick<MaterialFile, 'regionsFind'> | null | undefined): boolean {
    const s = file?.regionsFind?.state;
    return s === 'queued' || s === 'running';
}

/** "The agent proposed 14 people and 1 house" of a photo's proposals. */
export function regionsFindDoneText(regions: readonly PhotoRegion[]): string {
    const props = regions.filter(r => r.state === 'proposal');
    return strings.materials.regions.findDone(props.filter(r => r.kind === 'person').length, props.filter(r => r.kind === 'house').length);
}

/** The photos' searches known here (by the research's file id). */
const jobs = new Map<string, RegionsFindLocal>();

function job(id: string): RegionsFindLocal {
    let j = jobs.get(id);
    if (!j) { j = {}; jobs.set(id, j); }
    return j;
}

/** Asking for the files of live searches (one at a time). */
let polling = false;

export const photoRegionsFindMethods = uiModule({
    /**
     * "Find people and houses" offered for the item (§5): a picture of the
     * research (not a family tree file) that announces `material.regions.find`,
     * a research with its agent, the tree writable and the device allowing it;
     * whatever the setting of §9 says.
     */
    regionsFindOffered(item: MaterialItem, ctx: MaterialsContext | null): boolean {
        if (!ctx || !item.file || item.tree || item.origin === 'tree' || !ctx.agent) return false;
        if (materialType(item.mime, item.file.name ?? item.title) !== 'image') return false;
        if (!matRegionsFind(ctx.env) || DataManager.isReadOnly() || DataManager.isBrowse()) return false;
        return researchDeviceAllows('photo-regions-find');
    },

    /** What the panel says of the item's search now. */
    regionsFindState(item: MaterialItem, regions: readonly PhotoRegion[]): RegionsFindShown {
        if (!item.file) return null;
        const ctx = this.materialsContext();
        const file = (ctx ? cachedMaterialList(ctx.treeId)?.files.find(f => f.id === item.file!.id) : undefined) ?? item.file;
        return regionsFindShown(file, jobs.get(item.file.id), regions);
    },

    /**
     * The search's sentence above the panel's actions (§5): waiting in the
     * queue (how many before it, the queue's link), running (a spinner),
     * done (what it proposed), nothing found, refused (Try again).
     */
    regionsFindSentence(item: MaterialItem, state: RegionsFindShown, regions: readonly PhotoRegion[], up: boolean): HTMLElement | null {
        if (!state) return null;
        const R = strings.materials.regions;
        const p = document.createElement('p');
        p.className = `mv-find is-${state.state}`;
        p.setAttribute('role', 'status');
        const link = (text: string, run: () => void) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'link-button';
            b.textContent = text;
            b.addEventListener('click', run);
            p.append(' ', b);
        };
        switch (state.state) {
            case 'sending':
                p.innerHTML = busySpinHtml(12);
                p.append(R.findSending);
                break;
            case 'running':
                p.innerHTML = busySpinHtml(12);
                p.append(R.findRunning);
                break;
            case 'queued': {
                p.append(R.findQueued(state.ahead));
                const task = item.file ? this.regionsFindTask(item) : undefined;
                if (task) link(strings.agentTask.inQueue, () => this.showQueueTask(task));
                break;
            }
            case 'done': p.append(`${regionsFindDoneText(regions)}.`); break;
            case 'none': p.append(R.findNone); break;
            case 'refused':
                p.append(R.findRefused(state.reason));
                if (up) link(strings.materials.retry, () => void this.findPhotoRegions(item));
                break;
        }
        return p;
    },

    /** The research's task of the photo's search (T…), when it said one. */
    regionsFindTask(item: MaterialItem): string | undefined {
        const ctx = this.materialsContext();
        const file = (ctx ? cachedMaterialList(ctx.treeId)?.files.find(f => f.id === item.file?.id) : undefined) ?? item.file;
        return file?.regionsFind?.task || undefined;
    },

    /** The photo's proposals confirmed or discarded here: no more "found nothing" of its search. */
    regionsFindSettled(item: MaterialItem): void {
        if (!item.file) return;
        const j = job(item.file.id);
        j.settled = true;
        delete j.seen;
    },

    /**
     * Find people and houses (§5): the research's task for its agent, the
     * agent's proposals replaced (confirmed frames stay). No confirmation (one
     * photo costs little; the AI badge's title says it uses the subscription).
     */
    async findPhotoRegions(item: MaterialItem): Promise<void> {
        const mc = this.materialsContext();
        const id = item.file?.id;
        if (!mc?.base || !id || !this.regionsFindOffered(item, mc)) return;
        const j = job(id);
        if (j.asking) return;
        j.asking = true;
        j.seen = true;
        j.title = item.title;
        delete j.refused;
        delete j.settled;
        redrawViewerList();
        const head = await this.researchHeadBeforeWrite(mc.researchId);
        const res = await findMaterialRegions(mc.base, { ids: [id], replaceProposals: true });
        delete j.asking;
        if (!res.ok) {
            j.refused = regionsFindRefusalText(res.error, mc.agent);
            redrawViewerList();
            return;
        }
        if (res.value.head) this.researchTakeOwnWriteHead(mc.researchId, head, res.value.head, res.value.parent);
        const file = res.value.files.find(f => f.id === id);
        j.was = file?.regionsFind?.state ?? 'queued';
        if (res.value.files.length) await mergeAssignIntoCache(mc.treeId, res.value.files, {});
        this.agentTasksStale();
        redrawViewerList();
        this.mwTasksChanged();
    },

    /**
     * The research's status came (pollResearchBridge): while a photo's search
     * waits or runs, its file is asked again (its batch's list, else the whole
     * one); a search done says so — over the photo its proposals, elsewhere a
     * toast with Show.
     */
    async regionsFindPoll(): Promise<void> {
        const mc = this.materialsContext();
        if (polling || !mc?.base || !mc.caps.bridgeUp || !matRegionsFind(mc.env)) return;
        const list = cachedMaterialList(mc.treeId);
        const live = (list?.files ?? []).filter(f => regionsFindLive(f) || (jobs.get(f.id)?.was === 'queued' || jobs.get(f.id)?.was === 'running'));
        if (!live.length) return;
        polling = true;
        try {
            const batches = [...new Set(live.map(f => f.batch ?? ''))];
            const scopes = batches.length <= 3 && !batches.includes('') ? batches : [''];
            for (const batch of scopes) {
                const res = await fetchMaterial(mc.base, batch ? { batch, trees: mc.caps.trees } : { trees: mc.caps.trees });
                if (!res.ok) return;
                await saveMaterialList(mc.treeId, res.value, batch ? { kind: 'batch', batch } : { kind: 'all' });
            }
        } finally {
            polling = false;
        }
        const now = cachedMaterialList(mc.treeId);
        let changed = false;
        for (const f of live) {
            const fresh = now?.files.find(x => x.id === f.id);
            const j = job(f.id);
            const before = j.was ?? f.regionsFind?.state;
            const state = fresh?.regionsFind?.state;
            j.was = state;
            if (state === 'queued' || state === 'running') j.seen = true;
            if (state !== before) changed = true;
            if (state === 'done' && (before === 'queued' || before === 'running') && fresh) this.regionsFindDone(fresh);
        }
        if (changed) {
            this.mwTasksChanged();
            redrawViewerList();
        }
    },

    /** A search done: over the photo its proposals show by themselves; elsewhere a toast with Show (opens the photo). */
    regionsFindDone(file: MaterialFile): void {
        if (this.materialViewerShownFile() === file.id) return;
        const ctx = this.materialsContext();
        const list = ctx ? cachedMaterialList(ctx.treeId) : null;
        const item = materialFileItem(file, list ?? { batches: [] });
        const regions = this.materialPhotoRegions(item, ctx);
        const R = strings.materials.regions;
        const text = proposalCounts(regions).n ? regionsFindDoneText(regions) : R.findNone.replace(/[.!]+$/, '');
        this.showToast(R.findDoneToast(text, jobs.get(file.id)?.title ?? item.title), 8000, {
            kind: 'materials',
            action: { label: R.show, run: () => this.openMaterialItems([this.freshMaterialItem(item)], 0, { where: 'section' }) },
        });
    },
});

/** Tests: nothing known of any search. */
export function resetRegionsFindForTests(): void {
    jobs.clear();
    polling = false;
}
