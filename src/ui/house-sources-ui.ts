/**
 * The sources of one region (spec 210 §1, §2, §6–§8, feature `house.sources`): the second level of the window "Sources
 * for houses" (`house-regions-ui.ts`), in the same dialog. The list is read from the research when the level opens and
 * again whenever the research's status says that a list changed; it is drawn anew only when it did, and the unfolded
 * row, the focus and what is in sight stay. The list applies by itself: nothing has to be set and no agent starts.
 *
 * A person's changes (§3, §4) are written over the list as it was read: one refused because the list changed meanwhile
 * (the region's task writes to it too) is made once more over the new one, silently. The form is in
 * `house-source-form-ui.ts`; a source is excluded right in its row, with why (not needed).
 */

import { strings } from '../strings.js';
import type { LiveHouseRegion } from '../research-link.js';
import { HOUSE_READ_TIMEOUT_MS, HOUSE_WRITE_TIMEOUT_MS } from '../house-bridge.js';
import {
    SOURCE_WHY_MAX, fetchHouseSources, writeHouseSource, type HouseSourceRefusal, type HouseSourceWrite, type HouseSourcesList, type HouseSourcesResult,
    type RegionSourceRow,
} from '../house-sources-bridge.js';
import { regionShortState } from './houses-regions-view.js';
import {
    sourceActs, sourceApplies, sourceFacts, sourceGroupsIn, sourceKindLabel, sourceMeta, sourceName, sourceStateLabel, sourcesFilterHtml, sourcesNotes, type SourceGroup,
    type SourceState,
} from './house-sources-view.js';
import { houseDiskFullText } from './house-write-said.js';
import { runBusy } from './busy.js';
import { MODAL_BACK_CHEVRON } from './modal-back.js';
import { attachScrollHint } from './modal-skeleton.js';
import { stateFilterEmptyHtml } from './state-filter.js';
import { uiModule } from './module.js';

const esc = (s: string): string => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

interface SourcesLevel {
    rid: string;
    region: string;
    name: string;
    list: HouseSourcesList | null;
    /** `houses.regions.rev` the list was read for; '' has it read again with the next status. */
    readFor: string;
    reading: boolean;
    failed: boolean;
    /** The unfolded source. */
    open: string | null;
    /** The reason being written in the unfolded row; null: the source is not being excluded. */
    why: string | null;
    /** The state the list is narrowed to ('' all); it goes with the level. */
    filter: SourceState | '';
    /** A change is on its way: the list is neither read nor drawn under it. */
    writing: boolean;
    /** Goes up with each reading and change: a reading that began before a change is not taken. */
    turn: number;
    /** What the last change did, over the list. */
    said: string;
    /** Why a change did not go: in its row, or over the list ('' id) when the row is gone. */
    err: { id: string; text: string } | null;
    /** The form alone, over another dialog (a house's request, spec 210 §9): its research, and what it ended with. */
    over?: { base: string; features: readonly string[]; done: (saved: { id?: string; said: string } | null) => void };
}

/** How long a change may take: it, the list read again and the change once more. */
export const SOURCE_WRITE_LIMIT_MS = 2 * HOUSE_WRITE_TIMEOUT_MS + HOUSE_READ_TIMEOUT_MS + 5000;

export type SourceOutcome = { r: HouseSourcesResult; left?: false } | { left: true };
type SourceChange = HouseSourceWrite extends infer W ? W extends HouseSourceWrite ? Omit<W, 'region' | 'rev'> : never : never;

let level: SourcesLevel | null = null;

/** A button at rest while the research is off, with why. */
const off = (up: boolean): string => (up ? '' : ` disabled title="${esc(strings.houses.regions.src.err.offWhy)}"`);

const dialog = (): HTMLElement | null => document.getElementById('house-sources-window');

export const houseSourcesMethods = uiModule({
    /** From the regions to the sources of one: its name has the focus. */
    openHouseRegionSources(key: string): void {
        const S = strings.houses.regions.src;
        const modal = document.createElement('div');
        modal.id = 'house-sources-window';
        modal.className = 'modal modal--md house-regions-window';
        modal.dataset.level = 'sources';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'house-sources-title');
        modal.innerHTML = `
            <div class="modal-header">
                <div class="audit-log-heading">
                    <button type="button" class="modal-back archives-back" id="house-sources-back">${MODAL_BACK_CHEVRON}<span>${esc(S.back)}</span></button>
                    <h2 id="house-sources-title" tabindex="-1"></h2>
                    <div class="audit-log-subtitle" id="house-sources-sub"></div>
                </div>
                <button type="button" class="close-btn" id="house-sources-x" aria-label="${esc(strings.buttons.close)}">&times;</button>
            </div>
            <div class="modal-content">
                <div class="hrs-head"><p class="house-regions-intro" id="house-sources-intro"></p>
                    <button type="button" class="hrs-mini" id="house-sources-add" data-act="add" data-key="add" hidden>${esc(S.add)}</button></div>
                <p class="house-regions-note" id="house-sources-lang" hidden>${esc(S.langNote)}</p>
                <p class="house-regions-note" id="house-sources-default" hidden>${esc(S.default)}</p>
                <p class="house-regions-err" id="house-sources-building" role="status" hidden></p>
                <p class="house-regions-err" id="house-sources-down" role="status" hidden></p>
                <p class="house-regions-note" id="house-sources-loading" role="status" hidden></p>
                <p class="house-regions-err" id="house-sources-failed" role="alert" hidden></p>
                <p class="house-regions-err" id="house-sources-said" role="status"></p>
                <p class="house-regions-err" id="house-sources-err" role="alert"></p>
                <div id="house-sources-list"></div>
            </div>
            <div class="house-regions-foot"><p class="house-regions-note" id="house-sources-foot"></p></div>
            <div class="buttons"><button type="button" class="primary" id="house-sources-done">${esc(S.backList)}</button></div>`;
        const shown = this.showHouseRegionsAside(modal);
        if (!shown) return;
        level = { rid: shown.rid, region: key, name: '', list: null, readFor: '', reading: false, failed: false, open: null, why: null, filter: '', writing: false, turn: 0, said: '', err: null };
        attachScrollHint(modal.querySelector('.modal-content')!, true);
        const back = (): void => this.backToHouseRegions(key);
        modal.querySelector('#house-sources-back')!.addEventListener('click', back);
        modal.querySelector('#house-sources-done')!.addEventListener('click', back);
        modal.querySelector('#house-sources-x')!.addEventListener('click', () => this.closeHouseRegions());
        modal.querySelector('.modal-content')!.addEventListener('click', e => {
            const el = (e.target as HTMLElement).closest<HTMLElement>('button');
            if (el?.dataset.source) this.toggleHouseSource(el.dataset.source);
            else if (el?.dataset.stateFilter !== undefined) this.pickHouseSourcesFilter(el.dataset.stateFilter as SourceState | '');
            else if (el?.dataset.act) this.houseSourceAct(el.dataset.act, el);
        });
        modal.querySelector('.modal-content')!.addEventListener('input', e => {
            const field = e.target as HTMLInputElement;
            if (level && field.dataset.why !== undefined) level.why = field.value;
        });
        modal.querySelector('.modal-content')!.addEventListener('keydown', e => {
            const field = e.target as HTMLElement;
            if ((e as KeyboardEvent).key !== 'Enter' || (e as KeyboardEvent).isComposing || field.dataset.why === undefined) return;
            e.preventDefault();
            const go = field.closest('.hrs-detail')?.querySelector<HTMLButtonElement>('[data-act="drop-go"]');
            if (go && !go.disabled) go.click();
        });
        this.houseSourcesNews();
        modal.querySelector<HTMLElement>('#house-sources-title')!.focus({ preventScroll: true });
    },

    /** The level is gone (back on the regions, the window closed): a reply still on its way finds nothing to change. */
    houseSourcesLeft(): void {
        level = null;
        this.closeHouseSourceForm(true);
    },

    /**
     * "Add a source" over another dialog, without the regions' window: `list` as it was just read; `done` with the
     * source added (or the same one shown or restored) and what that means, or only why it cannot be; null: cancelled.
     */
    addHouseSourceOver(rid: string, list: HouseSourcesList, base: string, features: readonly string[],
        done: (saved: { id?: string; said: string } | null) => void): void {
        if (level) return;
        level = { rid, region: list.region.key, name: list.region.name, list, readFor: '', reading: false, failed: false, open: null, why: null, filter: '', writing: false, turn: 0, said: '', err: null,
            over: { base, features, done } };
        this.openHouseSourceForm('add', null, '', 'add');
    },

    /** No region's sources are being looked at or added to. */
    houseSourcesFree(): boolean {
        return !level;
    },

    /** The form over another dialog ended; true: it was one. */
    houseSourcesOver(saved: { id?: string; said: string } | null): boolean {
        const over = level?.over;
        if (!over) return false;
        this.houseSourcesLeft();
        over.done(saved);
        return true;
    },

    /** Esc: the reason being written, then the unfolded source, then back to the regions; not while a change is on its way. */
    houseSourcesEscape(): void {
        if (level?.writing) return;
        if (level?.why != null) this.houseSourceWhy(null);
        else if (level?.open) this.toggleHouseSource(level.open);
        else if (level) this.backToHouseRegions(level.region);
    },

    /** The research's status or its loss: the level drawn, the list read again when a list of a region changed. */
    houseSourcesNews(): void {
        const v = level;
        if (!v || v.over) return;
        // As the first level: the tree became an archive or another tree is open, and there is nothing to ask any more.
        if (!this.researchHousesShown()) {
            const same = this.historyManageContext()?.researchId === v.rid;
            this.closeHouseRegions();
            if (same) this.showToast(strings.houses.regions.errClosed, 5000);
            return;
        }
        const { regions, up } = this.houseRegionsNow(v.rid);
        this.renderHouseRegionSources();
        if (up && !v.reading && !v.writing && !v.failed && (!v.list || (regions?.rev ?? '') !== v.readFor)) void this.readHouseRegionSources();
    },

    /** The list read; one read before stays in sight when it cannot be, and is read again with the next change. */
    async readHouseRegionSources(): Promise<void> {
        const v = level;
        if (!v || v.reading || v.writing) return;
        const { base, features, regions } = this.houseRegionsNow(v.rid);
        v.failed = false;
        v.reading = true;
        v.readFor = regions?.rev ?? '';
        const turn = ++v.turn;
        this.renderHouseRegionSources();
        const r = base ? await fetchHouseSources(base, v.region, features) : null;
        if (level !== v || v.turn !== turn) return;
        v.reading = false;
        if (r?.ok) this.takeHouseSources(r.list);
        else if (r?.code === 'region') { this.backToHouseRegions(v.region, strings.houses.regions.src.err.regionGone(this.houseSourcesName(v.region))); return; }
        else if (r?.code === 'archive') { this.houseSourcesClosed(v.rid); return; }
        else if (!v.list) v.failed = true;
        else v.readFor = '';
        this.renderHouseRegionSources();
    },

    /** A list the research gave: an unfolded source no longer in it folds. */
    takeHouseSources(list: HouseSourcesList): void {
        if (!level) return;
        level.list = list;
        if (level.open && !list.sources.some(s => s.id === level!.open)) this.openHouseSource(null);
    },

    /** The tree became an archive meanwhile: nothing of its lists can be changed any more. */
    houseSourcesClosed(rid: string): void {
        this.closeHouseRegions();
        this.researchHousesGone(rid);
        this.showToast(strings.houses.regions.errClosed, 5000);
    },

    /** What the form writes over: the list and the region's name; null: the level is gone. */
    houseSourcesNow(): { list: HouseSourcesList; name: string } | null {
        return level?.list ? { list: level.list, name: this.houseSourcesName(level.region) } : null;
    },

    openHouseSource(id: string | null): void {
        if (!level) return;
        if (level.open !== id) { level.why = null; if (level.err?.id) level.err = null; }
        level.open = id;
    },

    /**
     * One change written over the list as it was read, `button` showing that it is on its way; `left`: the level is
     * gone meanwhile, or closed by the answer (the region or the tree's research is not what it was).
     */
    async sendHouseSource(change: SourceChange, button: HTMLElement): Promise<SourceOutcome> {
        const v = level;
        if (!v?.list || v.writing) return { left: true };
        v.writing = true;
        v.reading = false;
        v.turn++;
        v.said = '';
        v.err = null;
        this.sayHouseSources();
        const none: HouseSourcesResult = { ok: false, code: 'network', status: 0, reason: '' };
        const r = await runBusy(button, async () => {
            const { base, features } = v.over ?? this.houseRegionsNow(v.rid);
            if (!base) return none;
            const send = (): Promise<HouseSourcesResult> => writeHouseSource(base, { ...change, region: v.region, rev: v.list!.rev } as HouseSourceWrite, features);
            let sent = await send();
            for (let again = true; !sent.ok && (sent.code === 'changed' || sent.code === 'gone' || sent.code === 'duplicate'); again = false) {
                const code = sent.code;
                const now = await fetchHouseSources(base, v.region, features);
                if (now.ok) v.list = now.list;
                if (!now.ok || code !== 'changed' || !again) break;
                sent = 'id' in change && !now.list.sources.some(s => s.id === change.id) ? { ...sent, code: 'gone' } : await send();
            }
            return sent;
        }, { label: strings.busy.sending, kind: 'write', timeoutMs: SOURCE_WRITE_LIMIT_MS }) ?? none;
        v.writing = false;
        if (level !== v) return { left: true };
        if (r.ok) { v.failed = false; this.takeHouseSources(r.list); return { r }; }
        if (v.over && (r.code === 'region' || r.code === 'archive')) {
            this.houseSourcesOver({ said: r.code === 'region' ? strings.houses.regions.src.err.regionGone(this.houseSourcesName(v.region)) : strings.houses.regions.errClosed });
            return { left: true };
        }
        if (r.code === 'region') { this.backToHouseRegions(v.region, strings.houses.regions.src.err.regionGone(this.houseSourcesName(v.region))); return { left: true }; }
        if (r.code === 'archive') { this.houseSourcesClosed(v.rid); return { left: true }; }
        this.takeHouseSources(v.list);
        return { r };
    },

    /** What a change did, and the list as it is now; the focus on `key`, else on the nearest there is. */
    houseSourcesDone(said: string, ...keys: string[]): void {
        const v = level;
        if (v?.over) {
            const id = keys.find(k => k.startsWith('row:'))?.slice(4);
            this.houseSourcesOver(id ? { id, said } : null);
            return;
        }
        const el = dialog();
        if (!v || !el) return;
        v.said = said;
        v.err = null;
        // One source alone to be shown (added, changed) that the picked state would hide: all are shown again.
        if (v.filter && keys.length === 1 && keys[0]!.startsWith('row:') && !this.houseSourceShown(keys[0]!.slice(4))) v.filter = '';
        this.renderHouseRegionSources();
        for (const key of keys) {
            const at = el.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
            if (!at) continue;
            at.focus({ preventScroll: true });
            at.scrollIntoView({ block: 'nearest' });
            return;
        }
        (el.querySelector<HTMLElement>('.state-filter [aria-pressed="true"]') ?? el.querySelector<HTMLElement>('#house-sources-title'))?.focus({ preventScroll: true });
    },

    /** The source is in the list as it is narrowed now. */
    houseSourceShown(id: string): boolean {
        if (!level?.list) return false;
        const { groups, off } = sourceGroupsIn(level.list, level.filter, level.open);
        return off.some(s => s.id === id) || groups.some(g => g.rows.some(s => s.id === id));
    },

    /** The list narrowed to one state ('' all): an unfolded source folds, the choices stay where they are in sight. */
    pickHouseSourcesFilter(state: SourceState | ''): void {
        const v = level;
        const el = dialog();
        if (!v || !el || v.writing || v.filter === state) return;
        const scroller = el.querySelector<HTMLElement>('.modal-content')!;
        const top = scroller.scrollTop;
        this.openHouseSource(null);
        v.filter = state;
        this.renderHouseRegionSources();
        scroller.scrollTop = top;
        const chip = el.querySelector<HTMLElement>('.state-filter [aria-pressed="true"]') ?? el.querySelector<HTMLElement>('#house-sources-title');
        chip?.focus({ preventScroll: true });
        chip?.scrollIntoView({ block: 'nearest' });
    },

    /** §6: what comes of a source added or restored for the houses finished already. */
    houseSourceAfter(row: RegionSourceRow | undefined): string {
        const S = strings.houses.regions.src;
        return !row || row.invalid ? '' : ` ${row.who === 'person' ? S.donePerson : S.doneResearch}`;
    },

    /** Why a change did not go; `draft`: with what stays of the source being written. Always the app's own words. */
    houseSourcesRefusal(r: HouseSourceRefusal, kept: 'draft' | 'list'): string {
        const L = strings.live.waitingWrite;
        const E = strings.houses.regions.src.err;
        const draft = kept === 'draft';
        const and = (text: string, more: string): string => (draft ? `${text} ${more}` : text);
        const disk = houseDiskFullText(r);
        if (disk) return and(disk, E.keptDraft);
        switch (r.code) {
            case 'network': case 'timeout': return and(L.failed, E.keptDraft);
            case 'busy': return and(L.busy, E.keptRetry);
            case 'locked': return draft ? E.locked : L.locked;
            case 'newer': return draft ? E.newer : E.newerList;
            case 'held': return and(r.held ? this.researchWriteHeldText(r.held, false).toast : L.writeFailed, E.keptDraft);
            case 'gone': return draft ? E.gone : E.goneList;
            case 'changed': return draft ? E.changed : E.changedList;
            default: return and(L.writeFailed, E.keptRetry);
        }
    },

    houseSourceAct(act: string, button: HTMLElement): void {
        const v = level;
        if (act === 'retry') { void this.readHouseRegionSources(); return; }
        if (!v?.list || v.writing) return;
        if (act === 'add') { this.openHouseSourceForm('add', null, button.dataset.kind ?? '', button.dataset.key!); return; }
        const row = v.list.sources.find(s => s.id === v.open);
        if (!row) return;
        if (act === 'edit' || act === 'fix') this.openHouseSourceForm(act, row, row.kind ?? '', button.dataset.key!);
        else if (act === 'drop') this.houseSourceWhy('');
        else if (act === 'drop-cancel') this.houseSourceWhy(null);
        else if (act === 'drop-go') void this.dropHouseSource(row, button);
        else if (act === 'restore') void this.restoreHouseSource(row, button);
        else if (act === 'delete') void this.deleteHouseSource(row);
    },

    /** The reason of an exclusion, written in the row in place of its actions; null: not excluding any more. */
    houseSourceWhy(why: string | null): void {
        const v = level;
        if (!v?.open) return;
        v.why = why;
        v.err = null;
        this.renderHouseRegionSources();
        const at = dialog()?.querySelector<HTMLElement>(`[data-key="${CSS.escape(`${why === null ? 'drop' : 'why'}:${v.open}`)}"]`);
        at?.focus({ preventScroll: true });
        at?.closest('.hrs-detail')?.scrollIntoView({ block: 'nearest' });
    },

    /** Where the focus goes once a source leaves its group: the one after it, the one before it, the group's title. */
    houseSourceNeighbours(row: RegionSourceRow): string[] {
        const list = level?.list;
        if (!list) return [];
        const { groups, off } = sourceGroupsIn(list, level!.filter, row.id);
        const rows = sourceApplies(row) ? groups.find(g => g.kind === row.kind)?.rows ?? [] : off;
        const i = rows.findIndex(s => s.id === row.id);
        return [...[rows[i + 1], rows[i - 1]].filter(s => !!s).map(s => `row:${s!.id}`), `group:${sourceApplies(row) ? row.kind ?? 'other' : 'off'}`];
    },

    async dropHouseSource(row: RegionSourceRow, button: HTMLElement): Promise<void> {
        const near = this.houseSourceNeighbours(row);
        const why = (level?.why ?? '').trim();
        const out = await this.sendHouseSource({ op: 'drop', id: row.id, ...(why ? { why } : {}) }, button);
        if (out.left) return;
        if (!out.r.ok) { this.houseSourceFailed(row.id, out.r); return; }
        this.openHouseSource(null);
        this.houseSourcesDone(strings.houses.regions.src.drop.done, ...near);
    },

    async restoreHouseSource(row: RegionSourceRow, button: HTMLElement): Promise<void> {
        const near = level?.filter ? this.houseSourceNeighbours(row) : [];
        const out = await this.sendHouseSource({ op: 'restore', id: row.id }, button);
        if (out.left) return;
        if (!out.r.ok) { this.houseSourceFailed(row.id, out.r); return; }
        this.houseSourceRestored(row.id, ...near);
    },

    /** A source back in the list: folded, with the focus (`near`: where it goes when the picked state hides it). */
    houseSourceRestored(id: string, ...near: string[]): void {
        this.openHouseSource(null);
        const row = level?.list?.sources.find(s => s.id === id);
        this.houseSourcesDone(strings.houses.regions.src.drop.restored + this.houseSourceAfter(row), `row:${id}`, ...near);
    },

    async deleteHouseSource(row: RegionSourceRow): Promise<void> {
        const v = level;
        if (!v) return;
        const D = strings.houses.regions.src.drop;
        const yes = await this.showConfirm(D.deleteAsk(sourceName(row.text), this.houseSourcesName(v.region)), D.deleteTitle, { variant: 'danger', confirmLabel: D.deleteGo });
        // The list may have been drawn anew under the question: the row's button there now.
        const button = level === v ? dialog()?.querySelector<HTMLElement>(`[data-key="${CSS.escape(`delete:${row.id}`)}"]`) : null;
        if (!button) return;
        button.focus({ preventScroll: true });
        if (!yes) return;
        const near = this.houseSourceNeighbours(row);
        const out = await this.sendHouseSource({ op: 'delete', id: row.id }, button);
        if (out.left) return;
        if (!out.r.ok) { this.houseSourceFailed(row.id, out.r); return; }
        this.openHouseSource(null);
        this.houseSourcesDone(D.deleted, ...near);
    },

    /** A change that did not go: said in its row, which stays as it was; the row gone, over the list. */
    houseSourceFailed(id: string, r: HouseSourceRefusal): void {
        const v = level;
        if (!v) return;
        const there = !!v.list?.sources.some(s => s.id === id);
        v.err = { id: there ? id : '', text: this.houseSourcesRefusal(r, 'list') };
        this.renderHouseRegionSources();
        if (!there) dialog()?.querySelector<HTMLElement>('#house-sources-title')?.focus();
    },

    houseSourcesName(key: string): string {
        const known = level && this.houseRegionsNow(level.rid).regions?.items.find(r => r.key === key);
        if (level) level.name = known?.name ?? level.list?.region.name ?? level.name;
        return level?.name || key;
    },

    /** One unfolded source at a time; the focus stays on its row. */
    toggleHouseSource(id: string): void {
        if (!level) return;
        if (level.writing) return;
        this.openHouseSource(level.open === id ? null : id);
        this.renderHouseRegionSources();
        const row = dialog()?.querySelector<HTMLElement>(`[data-key="row:${CSS.escape(id)}"]`);
        // Folded, one the picked state hides is gone.
        (row ?? dialog()?.querySelector<HTMLElement>('.state-filter [aria-pressed="true"]'))?.focus({ preventScroll: true });
        row?.closest('li')?.scrollIntoView({ block: 'nearest' });
    },

    /** What was done or did not go, over the list. */
    sayHouseSources(): void {
        const v = level;
        const say = (id: string, text: string): void => {
            const p = dialog()?.querySelector<HTMLElement>(`#${id}`);
            if (p && p.textContent !== text) p.textContent = text;
        };
        say('house-sources-said', v?.said ?? '');
        say('house-sources-err', v?.err && !v.err.id ? v.err.text : '');
    },

    renderHouseRegionSources(): void {
        const v = level;
        const el = dialog();
        if (!v || !el) return;
        const S = strings.houses.regions.src;
        const now = new Date();
        const { regions, up } = this.houseRegionsNow(v.rid);
        const region: LiveHouseRegion | HouseSourcesList['region'] | undefined = regions?.items.find(r => r.key === v.region) ?? v.list?.region;
        const name = this.houseSourcesName(v.region);
        const say = (id: string, text: string): void => {
            const p = el.querySelector<HTMLElement>(`#${id}`)!;
            if (p.textContent !== text) p.textContent = text;
            p.hidden = !text;
        };
        const houses = region ? strings.houses.regions.w.houses(region.houses, region.towns) : '';
        const said = v.list && sourcesNotes(v.list);
        say('house-sources-title', name);
        say('house-sources-sub', region ? `${houses} · ${regionShortState(region, now)}` : '');
        say('house-sources-intro', S.intro(name));
        say('house-sources-foot', region ? S.foot(houses) : '');
        say('house-sources-lang', said?.supplied ? S.langNote : '');
        say('house-sources-default', said?.default ? S.default : '');
        say('house-sources-building', said?.building ? S.building : '');
        say('house-sources-down', !up && v.list ? S.err.down : '');
        say('house-sources-loading', v.reading && !v.list ? S.err.loading : '');
        const failed = el.querySelector<HTMLElement>('#house-sources-failed')!;
        failed.hidden = !(v.failed || (!up && !v.list && !v.reading));
        const failedHtml = failed.hidden ? '' : `${esc(S.err.loadFailed)} <button type="button" class="link-button" data-act="retry">${esc(strings.sync.retry)}</button>`;
        if (failed.innerHTML !== failedHtml) failed.innerHTML = failedHtml;
        // A change on its way: its button and the reason written stay as they are.
        if (v.writing) return;
        this.sayHouseSources();
        const add = el.querySelector<HTMLButtonElement>('#house-sources-add')!;
        add.hidden = !v.list;
        add.disabled = !up;
        add.title = up ? '' : S.err.offWhy;
        const html = v.list ? this.houseSourcesHtml(v.list, now, up) : '';
        const host = el.querySelector<HTMLElement>('#house-sources-list')!;
        if (host.dataset.drawn !== html) this.redrawHouseSources(host, html);
    },

    /** The list drawn anew under what is in it: the focus stays, and what is in sight stays where it is. */
    redrawHouseSources(host: HTMLElement, html: string): void {
        const scroller = host.closest<HTMLElement>('.modal-content')!;
        const had = host.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
        const key = had?.dataset.key;
        const state = had?.dataset.stateFilter;
        const top = scroller.getBoundingClientRect().top;
        // What the sight holds on to: the focused element, else the first row in sight.
        const held = had?.closest<HTMLElement>('li')?.querySelector<HTMLElement>('[data-source]')
            ?? [...host.querySelectorAll<HTMLElement>('[data-source]')].find(r => r.getBoundingClientRect().bottom > top);
        const anchor = held && scroller.scrollTop > 0 ? { key: held.dataset.key!, y: held.getBoundingClientRect().top } : null;
        const at = (k: string): HTMLElement | null => host.querySelector<HTMLElement>(`[data-key="${CSS.escape(k)}"]`);
        const caret = had instanceof HTMLInputElement ? [had.selectionStart, had.selectionEnd] as const : null;
        host.innerHTML = html;
        host.dataset.drawn = html;
        const why = host.querySelector<HTMLInputElement>('[data-why]');
        if (why) why.value = level?.why ?? '';
        const row = anchor && at(anchor.key);
        if (row) scroller.scrollTop += row.getBoundingClientRect().top - anchor.y;
        const back = key ? at(key) : state !== undefined ? host.querySelector<HTMLElement>(`[data-state-filter="${state}"]`) : null;
        back?.focus({ preventScroll: true });
        if (caret && back instanceof HTMLInputElement) back.setSelectionRange(caret[0], caret[1]);
    },

    houseSourcesHtml(list: HouseSourcesList, now: Date, up: boolean): string {
        const S = strings.houses.regions.src;
        if (sourcesNotes(list).empty) {
            return `<p class="hrs-empty">${esc(S.emptyGuide(this.houseSourcesName(list.region.key)))}</p><p class="hrs-empty">${esc(S.emptyHow)}</p>`;
        }
        const picked = level?.filter ?? '';
        const { groups, off: apart } = sourceGroupsIn(list, picked, level?.open);
        const A = strings.treeSettings.archives;
        const none = picked && !groups.length && !apart.length
            ? stateFilterEmptyHtml(A.source.filter.empty(sourceStateLabel(picked)), A.filter.clear) : '';
        const title = (text: string, n: number, id: string): string =>
            `<h3 class="archives-group-title" id="${id}" tabindex="-1" data-key="group:${id.slice('hrs-k-'.length)}">${esc(text)}${n ? ` <span class="hrs-n">· ${n}</span>` : ''}</h3>`;
        const rows = (all: RegionSourceRow[], id: string, cls = ''): string =>
            `<ul class="hrs-rows" aria-labelledby="${id}">${all.map(r => `<li${cls}>${this.houseSourceRowHtml(r, now, up)}</li>`).join('')}</ul>`;
        const group = (g: SourceGroup): string => {
            const id = `hrs-k-${g.kind ?? 'other'}`;
            const add = g.none?.add ? ` <button type="button" class="link-button" data-act="add" data-kind="${g.kind ?? ''}" data-key="add:${g.kind ?? ''}" aria-describedby="${id}"${off(up)}>${esc(S.add)}</button>` : '';
            return `<div class="hrs-group">${title(sourceKindLabel(g.kind), g.rows.length, id)}`
                + `${g.none ? `<p class="hrs-none"><span>${esc(g.none.text)}</span>${add}</p>` : rows(g.rows, id)}</div>`;
        };
        return sourcesFilterHtml(list, picked) + none + groups.map(group).join('') + (apart.length
            ? `<div class="hrs-group">${title(S.dropped, apart.length, 'hrs-k-off')}<p class="house-regions-note">${esc(S.droppedNote)}</p>${rows(apart, 'hrs-k-off', ' class="hrs-off"')}</div>` : '');
    },

    /** One source: two lines of its text and what it is; unfolded, the whole text and its facts. */
    houseSourceRowHtml(row: RegionSourceRow, now: Date, up: boolean): string {
        const S = strings.houses.regions.src;
        const unfolded = level?.open === row.id;
        const lang = row.lang ? ` lang="${esc(row.lang)}"` : '';
        const id = `hrs-d-${esc(row.id)}`;
        // The row's name says that it is a source; its text keeps its own language for a screen reader.
        const button = `<button type="button" class="hrs-row" data-source="${esc(row.id)}" data-key="row:${esc(row.id)}" aria-expanded="${unfolded}"${unfolded ? ` aria-controls="${id}"` : ''}>`
            + `<span class="hrs-t"><span class="hrs-text"${lang}>${esc(row.text)}</span><span class="sr-only">${esc(S.rowAria)}</span>`
            + `<span class="hrs-meta">${esc(sourceMeta(row, now))}</span></span><span class="hrs-chev" aria-hidden="true">›</span></button>`;
        if (!unfolded) return button;
        const facts = sourceFacts(row, now).map((f, i) => {
            const words = f.lang ? `<span lang="${esc(f.lang)}">${esc(f.text)}</span>` : esc(f.text);
            return `<dt>${esc(f.label)}</dt><dd>${f.href
                ? `<a href="${esc(f.href)}" target="_blank" rel="noopener noreferrer" data-key="url${i}:${esc(row.id)}">${esc(f.text)} ↗</a>` : words}</dd>`;
        }).join('');
        return `${button}<div class="hrs-detail" id="${id}"><dl class="hrs-facts">${facts}</dl>`
            + `${row.invalid && !row.dropped ? `<p class="house-regions-note">${esc(S.invalidFix)}</p>` : ''}${this.houseSourceActsHtml(row, up)}</div>`;
    },

    /** What can be done with the unfolded source, or the reason why it is being excluded; the research off: at rest. */
    houseSourceActsHtml(row: RegionSourceRow, up: boolean): string {
        const D = strings.houses.regions.src.drop;
        const id = esc(row.id);
        const button = (act: string, label: string, cls = 'hrs-mini'): string =>
            `<button type="button" class="${cls}" data-act="${act}" data-key="${act}:${id}"${off(up)}>${esc(label)}</button>`;
        const err = level?.err?.id === row.id ? `<p class="ferr" role="alert">${esc(level.err.text)}</p>` : '';
        const acts = sourceActs(row);
        if (level?.why != null && acts.includes('drop')) {
            return `<div class="hrs-why"><label>${esc(D.why)}<input type="text" maxlength="${SOURCE_WHY_MAX}" autocomplete="off" data-why data-key="why:${id}" aria-describedby="hrs-what"></label>`
                + `${button('drop-go', D.go)}<button type="button" class="hrs-mini" data-act="drop-cancel" data-key="drop-cancel:${id}">${esc(strings.buttons.cancel)}</button></div>`
                + `<p class="house-regions-note" id="hrs-what">${esc(D.what)}</p>${err}`;
        }
        const label = { edit: D.edit, fix: D.fix, drop: D.drop, restore: strings.houses.regions.src.restore, delete: D.delete };
        return (acts.length ? `<div class="hrs-acts">${acts.map(a => button(a, label[a])).join('')}</div>` : '') + err;
    },
});
