/**
 * "Sources for houses" (spec 209 K5.1, K5.2) in "Research for this tree", under House history: a row saying where the
 * research looks for the history of houses, region by region (`/status.houses.regions`), and its window "Find
 * sources…": the regions chosen go to the research's queue (`POST /houses/regions`), one task each. No agent starts and
 * no terminal opens (the AI badge alone). On the computer only. With `house.sources` (spec 210) the window is "Sources
 * for houses" and each region leads to the list of its sources, the window's second level (`house-sources-ui.ts`).
 */

import { strings } from '../strings.js';
import type { LiveHouseRegion, LiveHouseRegions, LiveHouses } from '../research-link.js';
import { researchDeviceState } from '../research-link.js';
import { HOUSE_WRITE_TIMEOUT_MS, houseFeature, houseStatus, requestHouseRegions, type HouseRegionsResult } from '../house-bridge.js';
import { lastBridgeStatus } from './research-sync-ui.js';
import { regionFree, regionLongState, regionsCostText, regionsPreselected, regionsWaiting, regionsRowStatus } from './houses-regions-view.js';
import { researchBridgeActionLabel } from './research-open-mark.js';
import { normalizeModal } from './modal-skeleton.js';
import { runBusy } from './busy.js';
import { houseDiskFullText } from './house-write-said.js';
import { sourceLinkLabel } from './house-sources-view.js';
import { uiModule } from './module.js';

const esc = (s: string): string => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const HOUSE_REGIONS_DIALOG_ID = 'research-house-regions-modal';
const OPEN_ID = 'research-houses-regions-open';

/** The state a write gave, shown until the research's status says another one than before it (`was`). */
let written: { rid: string; was: string; regions: LiveHouseRegions } | null = null;

interface RegionsWindow {
    rid: string;
    picked: Set<string>;
    /** Picked before their task came to be meanwhile, and those no longer in the tree: out of the choice. */
    changed: Set<string>;
    gone: Set<string>;
    /** The names of the regions seen, for a sentence about one that is not in the list any more. */
    names: Map<string, string>;
    sending: boolean;
    err: string;
    /** The second level is open: this level's dialog, put aside as it was, with where its list was scrolled. */
    aside: { modal: HTMLElement; scroll: number } | null;
}

let open: RegionsWindow | null = null;

export interface RegionsNow {
    said: LiveHouses | null;
    regions: LiveHouseRegions | undefined;
    features: readonly string[];
    base: string | null;
    up: boolean;
}

export const houseRegionsMethods = uiModule({
    /** What the research says of the regions now (the last known when it does not run), with a write's reply first. */
    houseRegionsNow(rid: string): RegionsNow {
        const ctx = this.historyManageContext();
        const own = ctx?.researchId === rid ? ctx : null;
        const last = (own ? own.lastStatus : this.researchStatusOf(rid)) ?? lastBridgeStatus(rid);
        const said = houseStatus(last);
        if (written && (written.rid !== rid || (said?.regions && said.regions.rev !== written.was))) written = null;
        return {
            said, regions: written?.regions ?? said?.regions, features: last?.features ?? own?.features ?? [],
            base: own?.base ?? null, up: this.researchBridgeUp(rid),
        };
    },

    /**
     * The row at the end of House history, whether that is on or off; '' when there is nothing to say: an older
     * research, a device, a tree without a house in a town. The research off: its last known state, the button inactive.
     * `on`: House history as its switch shows it; off, the research finds no sources by itself.
     */
    researchHouseRegionsHtml(rid: string, on: boolean): string {
        const { regions, features, up } = this.houseRegionsNow(rid);
        if (!houseFeature(features, 'house.regions') || researchDeviceState()) return '';
        if (regions ? !regions.items.length && !regions.unknown.houses : up) return '';
        const R = strings.houses.regions;
        const status = regions ? regionsRowStatus(regions, new Date()) : R.stateUnknown;
        const off = !up || !regions?.items.length;
        return `<div class="research-houses-regions" id="research-houses-regions">
                <span class="settings-text"><span class="settings-name">${esc(R.title)}</span><span class="settings-desc">${esc(on ? R.desc : R.descOff)}</span></span>
                <p class="research-houses-regions-st" id="research-houses-regions-st">${esc(status)}</p>
                <button type="button" class="research-houses-regions-open" id="${OPEN_ID}" aria-haspopup="dialog" aria-describedby="research-houses-regions-st"${off ? ' disabled' : ''}${!up ? ` title="${esc(strings.treeSettings.offWhy)}"` : ''}>${houseFeature(features, 'house.sources') ? esc(R.open) : researchBridgeActionLabel(R.openOld, 'house-regions')}</button>
            </div>`;
    },

    /** The bridge was asked: up, or gone (its status listeners hear only of an answer). */
    houseRegionsBridgeChanged(): void {
        if (open) this.renderHouseRegions();
        // The row under the open window too: closing the window must not leave its button active.
        const button = document.getElementById(OPEN_ID) as HTMLButtonElement | null;
        if (button && !button.disabled) this.renderResearchHousesRow();
    },

    /** The window "Find sources for houses": the regions without sources ticked, nothing written until its button. */
    showHouseRegions(rid: string): void {
        this.closeHouseRegions();
        const { regions, features, up } = this.houseRegionsNow(rid);
        if (!up || !regions?.items.length) { this.renderResearchHousesRow(); return; }
        open = {
            rid, picked: new Set(regionsPreselected(regions.items)), changed: new Set(), gone: new Set(),
            names: new Map(), sending: false, err: '', aside: null,
        };
        const W = strings.houses.regions.w;
        const overlay = document.createElement('div');
        overlay.id = HOUSE_REGIONS_DIALOG_ID;
        overlay.className = 'modal-overlay active';
        overlay.innerHTML = `
            <div class="modal modal--md house-regions-window" role="dialog" data-dialog-kind="decision" aria-modal="true" aria-labelledby="house-regions-title">
                <div class="modal-header">
                    <h2 id="house-regions-title" tabindex="-1">${esc(houseFeature(features, 'house.sources') ? W.title : W.titleOld)}</h2>
                    <button type="button" class="close-btn" id="house-regions-x" aria-label="${esc(strings.buttons.close)}">&times;</button>
                </div>
                <p class="house-regions-intro">${esc(W.intro)}</p>
                <p class="house-regions-note">${esc(W.what)}</p>
                <p class="house-regions-note" id="house-regions-found" hidden>${esc(W.allFound)}</p>
                <h3 class="archives-group-title" id="house-regions-list-title">${esc(W.list)}</h3>
                <ul class="house-regions-list" id="house-regions-list" aria-labelledby="house-regions-list-title"></ul>
                <p class="house-regions-note" id="house-regions-unknown" hidden></p>
                <p class="house-regions-note" id="house-regions-off" hidden>${esc(W.offNote)}</p>
                <p class="house-regions-err" id="house-regions-meanwhile" role="status" hidden></p>
                <p class="house-regions-err" id="house-regions-err" role="alert" hidden></p>
                <div class="house-regions-foot" id="house-regions-foot">
                    <p class="house-regions-sum" id="house-regions-sum" aria-live="polite"></p>
                    <p class="house-regions-note" id="house-regions-queue" hidden></p>
                </div>
                <div class="buttons">
                    <button type="button" class="secondary" id="house-regions-cancel" data-dismiss>${esc(strings.buttons.cancel)}</button>
                    <button type="button" class="primary" id="house-regions-go">${researchBridgeActionLabel(W.go, 'house-regions')}</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        this.pushDialog(HOUSE_REGIONS_DIALOG_ID);
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);
        // What the button does and costs stays in sight above it, however long the list is.
        overlay.querySelector('.buttons')!.before(overlay.querySelector('#house-regions-foot')!);
        overlay.addEventListener('mousedown', e => { if (e.target === overlay && !open?.sending) this.closeHouseRegions(); });
        overlay.querySelector('#house-regions-x')!.addEventListener('click', () => this.dismissHouseRegions());
        overlay.querySelector('#house-regions-cancel')!.addEventListener('click', () => this.dismissHouseRegions());
        overlay.querySelector('#house-regions-go')!.addEventListener('click', () => { void this.submitHouseRegions(); });
        // Being sent: the choice stays as it was sent (the boxes keep the focus, so they are not disabled).
        overlay.addEventListener('click', e => { if (open?.sending && (e.target as HTMLElement).closest('.house-regions-row')) e.preventDefault(); });
        overlay.querySelector('#house-regions-list')!.addEventListener('click', e => {
            const link = (e.target as HTMLElement).closest<HTMLElement>('[data-sources]');
            if (!link) return;
            e.preventDefault();
            if (open && !open.sending) this.openHouseRegionSources(link.dataset.sources!);
        });
        overlay.querySelector('#house-regions-list')!.addEventListener('change', e => {
            const box = e.target as HTMLInputElement;
            const key = box.dataset.region;
            if (!open || !key) return;
            if (box.checked) open.picked.add(key); else open.picked.delete(key);
            open.err = '';
            this.renderHouseRegions();
        });
        this.renderHouseRegions();
        // Nothing is queued without a click: Cancel has the focus.
        overlay.querySelector<HTMLElement>('#house-regions-cancel')?.focus({ preventScroll: true });
    },

    /** Esc, ×, Cancel: nothing written; not while the choice is being sent. The second level goes back by steps. */
    dismissHouseRegions(): void {
        if (open?.aside) this.houseSourcesEscape();
        else if (!open?.sending) this.closeHouseRegions();
    },

    /** The second level (`modal`) in place of the regions, which wait as they are; null: no window to show it in. */
    showHouseRegionsAside(modal: HTMLElement): { rid: string } | null {
        const own = document.getElementById(HOUSE_REGIONS_DIALOG_ID)?.querySelector<HTMLElement>('.modal');
        if (!open || !own || open.aside || open.sending) return null;
        open.aside = { modal: own, scroll: own.querySelector('.modal-content')?.scrollTop ?? 0 };
        own.replaceWith(modal);
        return { rid: open.rid };
    },

    /** Back on the regions from the sources of `key`: its link has the focus; `err`: what is said there (the title has it). */
    backToHouseRegions(key: string, err = ''): void {
        const w = open;
        const now = document.getElementById(HOUSE_REGIONS_DIALOG_ID)?.querySelector<HTMLElement>('.modal');
        if (!w?.aside || !now) return;
        const { modal, scroll } = w.aside;
        w.aside = null;
        this.houseSourcesLeft();
        now.replaceWith(modal);
        w.err = err;
        this.renderHouseRegions();
        const content = modal.querySelector('.modal-content');
        if (content) content.scrollTop = scroll;
        const link = err ? null : modal.querySelector<HTMLElement>(`[data-sources="${CSS.escape(key)}"]`);
        (link ?? modal.querySelector<HTMLElement>('#house-regions-title'))?.focus({ preventScroll: !link });
        if (err) modal.querySelector('#house-regions-err')?.scrollIntoView({ block: 'nearest' });
    },

    closeHouseRegions(): void {
        open = null;
        this.houseSourcesLeft();
        const overlay = document.getElementById(HOUSE_REGIONS_DIALOG_ID);
        if (!overlay) return;
        overlay.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== HOUSE_REGIONS_DIALOG_ID);
        // The row is drawn anew with each status: the button there now (inactive without the research: the dialog's ×).
        const opener = document.getElementById(OPEN_ID) as HTMLButtonElement | null;
        (opener && !opener.disabled ? opener : document.getElementById('research-tree-settings-x'))?.focus({ preventScroll: true });
    },

    /** The window by the research's last status: a picked region whose task came to be meanwhile leaves the choice. */
    renderHouseRegions(): void {
        const overlay = document.getElementById(HOUSE_REGIONS_DIALOG_ID);
        const w = open;
        if (!overlay || !w || w.sending) return;
        // The tree became an archive, or its research waits for an agent: nothing to ask any more, and said so (not
        // when only another tree was opened).
        if (!this.researchHousesShown()) {
            const same = this.historyManageContext()?.researchId === w.rid;
            this.closeHouseRegions();
            if (same) this.showToast(strings.houses.regions.errClosed, 5000);
            return;
        }
        if (w.aside) { this.houseSourcesNews(); return; }
        const { said, regions, up, features } = this.houseRegionsNow(w.rid);
        const lists = houseFeature(features, 'house.sources');
        const W = strings.houses.regions.w;
        const items = (regions?.items ?? []).filter(r => !w.gone.has(r.key));
        for (const r of items) w.names.set(r.key, r.name);
        for (const key of [...w.picked]) {
            const r = items.find(i => i.key === key);
            if (r && regionFree(r)) continue;
            w.picked.delete(key);
            (r ? w.changed : w.gone).add(key);
        }
        for (const key of [...w.changed]) {
            const r = items.find(i => i.key === key);
            if (!r || regionFree(r)) w.changed.delete(key);
        }
        const now = new Date();
        const row = (r: LiveHouseRegion, i: number): string => {
            const free = regionFree(r);
            const on = w.picked.has(r.key);
            const state = w.changed.has(r.key) ? W.st.changed : regionLongState(r, now);
            return `<li${lists ? ' class="hrs-li"' : ''}><label class="house-regions-row${free ? '' : ' is-off'}">`
                + `<input type="checkbox" data-region="${esc(r.key)}" aria-labelledby="hrg-n${i}" aria-describedby="hrg-s${i}${on && r.state === 'found' ? ` hrg-a${i}` : ''}"${on ? ' checked' : ''}${free ? '' : ' disabled'}>`
                + `<span class="house-regions-text"><span class="house-regions-name" id="hrg-n${i}">${esc(r.name)}</span>`
                + `<span class="house-regions-state" id="hrg-s${i}">${esc(`${W.houses(r.houses, r.towns)} · ${state}`)}</span>`
                + `${on && r.state === 'found' ? `<span class="house-regions-again" id="hrg-a${i}">${esc(W.again)}</span>` : ''}</span></label>`
                + `${lists ? `<a class="link-button hrs-open" href="#" data-sources="${esc(r.key)}" aria-label="${esc(W.linkAria(r.name))}">${esc(sourceLinkLabel(r.sources))}</a>` : ''}</li>`;
        };
        const list = overlay.querySelector<HTMLElement>('#house-regions-list')!;
        const html = items.map(row).join('');
        if (list.dataset.drawn !== html) {
            const had = list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset : undefined;
            list.innerHTML = html;
            list.dataset.drawn = html;
            if (had) {
                const key = CSS.escape(had.region ?? had.sources ?? '');
                list.querySelector<HTMLElement>(`[data-${had.region ? 'region' : 'sources'}="${key}"]`)?.focus({ preventScroll: true });
            }
        }
        const say = (id: string, text: string): boolean => {
            const el = overlay.querySelector<HTMLElement>(`#${id}`)!;
            const news = el.textContent !== text;
            if (news) el.textContent = text;
            el.hidden = !text;
            return news && !!text;
        };
        const names = (keys: Iterable<string>): string => [...keys].map(k => w.names.get(k) ?? k).join(', ');
        const n = w.picked.size;
        const on = said?.on === true;
        const unknown = regions?.unknown;
        say('house-regions-found', items.length > 0 && items.every(r => r.state === 'found') ? W.allFound : '');
        say('house-regions-unknown', unknown?.houses ? W.unknown(unknown.houses, unknown.towns) : '');
        say('house-regions-sum', regions ? regionsCostText(n, regions.estimate) : W.none);
        say('house-regions-queue', n ? W.queue(n, on, regionsWaiting(items, w.picked)) : '');
        say('house-regions-off', on ? '' : W.offNote);
        const meanwhile = say('house-regions-meanwhile', [w.changed.size ? W.changed(names(w.changed)) : '', w.gone.size ? W.gone(names(w.gone)) : ''].filter(Boolean).join(' '));
        const refused = say('house-regions-err', up ? w.err : W.down);
        const go = overlay.querySelector<HTMLButtonElement>('#house-regions-go')!;
        const off = !n || !up;
        // A disabled button lets the focus go: it stays in the window.
        if (off && document.activeElement === go) overlay.querySelector<HTMLElement>('#house-regions-cancel')?.focus({ preventScroll: true });
        go.disabled = off;
        // Said under the list: seen in a low window too.
        if (refused || meanwhile) overlay.querySelector(refused ? '#house-regions-err' : '#house-regions-meanwhile')!.scrollIntoView({ block: 'nearest' });
    },

    /** The choice queued: the window closes and the row says so; refused, the window and the choice stay. */
    async submitHouseRegions(): Promise<void> {
        const w = open;
        const overlay = document.getElementById(HOUSE_REGIONS_DIALOG_ID);
        const go = overlay?.querySelector<HTMLButtonElement>('#house-regions-go');
        if (!w || !overlay || !go || w.sending || !w.picked.size) return;
        const { base, features, said } = this.houseRegionsNow(w.rid);
        const W = strings.houses.regions.w;
        if (!base) { w.err = this.houseRegionsRefusal(null); this.renderHouseRegions(); return; }
        const was = said?.regions?.rev ?? '';
        const lock = (on: boolean): void => {
            w.sending = on;
            overlay.querySelectorAll<HTMLButtonElement>('#house-regions-cancel, #house-regions-x').forEach(b => { b.disabled = on; });
            overlay.querySelectorAll<HTMLElement>('[data-region]').forEach(b => { if (on) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled'); });
        };
        w.err = '';
        this.renderHouseRegions();
        lock(true);
        const r = await runBusy(go, () => requestHouseRegions(base, [...w.picked], features),
            { label: strings.busy.sending, kind: 'write', timeoutMs: HOUSE_WRITE_TIMEOUT_MS + 5000 });
        lock(false);
        if (r?.ok) {
            if (r.regions && r.regions.rev !== was) written = { rid: w.rid, was, regions: r.regions };
            const names = (keys: string[]): string => keys.map(k => w.names.get(k) ?? k).join(', ');
            this.showToast(r.alive.length ? W.toastAlive(names(r.queued), names(r.alive)) : W.toast(r.queued.length), 5000);
            this.renderResearchHousesRow();
            if (open === w) this.closeHouseRegions();
            return;
        }
        if (r?.code === 'archive') {
            if (open === w) this.closeHouseRegions();
            this.researchHousesGone(w.rid);
            this.showToast(strings.houses.regions.errClosed, 5000);
            return;
        }
        if (r?.gone.length) for (const key of r.gone) { w.picked.delete(key); w.gone.add(key); }
        else w.err = this.houseRegionsRefusal(r ?? null);
        if (open !== w) return;
        this.renderHouseRegions();
    },

    /**
     * Why nothing was queued, and that the choice stays; null: no answer. Always the app's own words: the bridge's
     * sentence of a failed write is technical (a path), and the app's of a full disk speaks of unsent edits.
     */
    houseRegionsRefusal(r: Extract<HouseRegionsResult, { ok: false }> | null): string {
        const L = strings.live.waitingWrite;
        const { w: W, errNewer } = strings.houses.regions;
        const disk = r && houseDiskFullText(r);
        if (disk) return `${disk} ${W.kept}`;
        switch (r?.code) {
            case undefined: case 'network': case 'timeout': return `${L.failed} ${W.keptRetry}`;
            case 'busy': return `${L.busy} ${W.kept}`;
            case 'locked': return `${L.locked} ${W.kept}`;
            case 'newer': return `${errNewer} ${W.kept}`;
            case 'held': return `${r!.held ? this.researchWriteHeldText(r!.held, false).toast : L.writeFailed} ${W.kept}`;
            default: return `${L.writeFailed} ${W.kept}`;
        }
    },
});
