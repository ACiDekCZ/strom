/**
 * The sources of one region (spec 210 §1, §2, §6–§8, feature `house.sources`): the second level of the window "Sources
 * for houses" (`house-regions-ui.ts`), in the same dialog. The list is read from the research when the level opens and
 * again whenever the research's status says that a list changed; it is drawn anew only when it did, and the unfolded
 * row, the focus and what is in sight stay. The list applies by itself: nothing has to be set and no agent starts.
 */

import { strings } from '../strings.js';
import type { LiveHouseRegion } from '../research-link.js';
import { fetchHouseSources, type HouseSourcesList, type RegionSourceRow } from '../house-sources-bridge.js';
import { regionShortState } from './houses-regions-view.js';
import { sourceFacts, sourceGroups, sourceKindLabel, sourceMeta, sourcesNotes, type SourceGroup } from './house-sources-view.js';
import { MODAL_BACK_CHEVRON } from './modal-back.js';
import { attachScrollHint } from './modal-skeleton.js';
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
}

let level: SourcesLevel | null = null;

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
                <div class="hrs-head"><p class="house-regions-intro" id="house-sources-intro"></p></div>
                <p class="house-regions-note" id="house-sources-lang" hidden>${esc(S.langNote)}</p>
                <p class="house-regions-note" id="house-sources-default" hidden>${esc(S.default)}</p>
                <p class="house-regions-err" id="house-sources-building" role="status" hidden></p>
                <p class="house-regions-err" id="house-sources-down" role="status" hidden></p>
                <p class="house-regions-note" id="house-sources-loading" role="status" hidden></p>
                <p class="house-regions-err" id="house-sources-failed" role="alert" hidden></p>
                <div id="house-sources-list"></div>
            </div>
            <div class="house-regions-foot"><p class="house-regions-note" id="house-sources-foot"></p></div>
            <div class="buttons"><button type="button" class="primary" id="house-sources-done">${esc(S.backList)}</button></div>`;
        const shown = this.showHouseRegionsAside(modal);
        if (!shown) return;
        level = { rid: shown.rid, region: key, name: '', list: null, readFor: '', reading: false, failed: false, open: null };
        attachScrollHint(modal.querySelector('.modal-content')!, true);
        const back = (): void => this.backToHouseRegions(key);
        modal.querySelector('#house-sources-back')!.addEventListener('click', back);
        modal.querySelector('#house-sources-done')!.addEventListener('click', back);
        modal.querySelector('#house-sources-x')!.addEventListener('click', () => this.closeHouseRegions());
        modal.querySelector('.modal-content')!.addEventListener('click', e => {
            const el = (e.target as HTMLElement).closest<HTMLElement>('button');
            if (el?.dataset.source) this.toggleHouseSource(el.dataset.source);
            else if (el?.dataset.act === 'retry') void this.readHouseRegionSources();
        });
        this.houseSourcesNews();
        modal.querySelector<HTMLElement>('#house-sources-title')!.focus({ preventScroll: true });
    },

    /** The level is gone (back on the regions, the window closed): a reply still on its way finds nothing to change. */
    houseSourcesLeft(): void {
        level = null;
    },

    /** Esc: the unfolded source folds first, then back to the regions. */
    houseSourcesEscape(): void {
        if (level?.open) this.toggleHouseSource(level.open);
        else if (level) this.backToHouseRegions(level.region);
    },

    /** The research's status or its loss: the level drawn, the list read again when a list of a region changed. */
    houseSourcesNews(): void {
        const v = level;
        if (!v) return;
        // As the first level: the tree became an archive or another tree is open, and there is nothing to ask any more.
        if (!this.researchHousesShown()) {
            const same = this.historyManageContext()?.researchId === v.rid;
            this.closeHouseRegions();
            if (same) this.showToast(strings.houses.regions.errClosed, 5000);
            return;
        }
        const { regions, up } = this.houseRegionsNow(v.rid);
        this.renderHouseRegionSources();
        if (up && !v.reading && !v.failed && (!v.list || (regions?.rev ?? '') !== v.readFor)) void this.readHouseRegionSources();
    },

    /** The list read; one read before stays in sight when it cannot be, and is read again with the next change. */
    async readHouseRegionSources(): Promise<void> {
        const v = level;
        if (!v || v.reading) return;
        const { base, features, regions } = this.houseRegionsNow(v.rid);
        v.failed = false;
        v.reading = true;
        v.readFor = regions?.rev ?? '';
        this.renderHouseRegionSources();
        const r = base ? await fetchHouseSources(base, v.region, features) : null;
        if (level !== v) return;
        v.reading = false;
        if (r?.ok) this.takeHouseSources(r.list);
        else if (r?.code === 'region') { this.backToHouseRegions(v.region, strings.houses.regions.src.err.regionGone(this.houseSourcesName(v.region))); return; }
        else if (!v.list) v.failed = true;
        else v.readFor = '';
        this.renderHouseRegionSources();
    },

    /** A list the research gave: an unfolded source no longer in it folds. */
    takeHouseSources(list: HouseSourcesList): void {
        if (!level) return;
        level.list = list;
        if (level.open && !list.sources.some(s => s.id === level!.open)) level.open = null;
    },

    houseSourcesName(key: string): string {
        const known = level && this.houseRegionsNow(level.rid).regions?.items.find(r => r.key === key);
        if (level) level.name = known?.name ?? level.list?.region.name ?? level.name;
        return level?.name || key;
    },

    /** One unfolded source at a time; the focus stays on its row. */
    toggleHouseSource(id: string): void {
        if (!level) return;
        level.open = level.open === id ? null : id;
        this.renderHouseRegionSources();
        const row = dialog()?.querySelector<HTMLElement>(`[data-key="row:${CSS.escape(id)}"]`);
        row?.focus({ preventScroll: true });
        row?.closest('li')?.scrollIntoView({ block: 'nearest' });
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
        const html = v.list ? this.houseSourcesHtml(v.list, now) : '';
        const host = el.querySelector<HTMLElement>('#house-sources-list')!;
        if (host.dataset.drawn !== html) this.redrawHouseSources(host, html);
    },

    /** The list drawn anew under what is in it: the focus stays, and what is in sight stays where it is. */
    redrawHouseSources(host: HTMLElement, html: string): void {
        const scroller = host.closest<HTMLElement>('.modal-content')!;
        const had = host.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
        const key = had?.dataset.key;
        const top = scroller.getBoundingClientRect().top;
        // What the sight holds on to: the focused element, else the first row in sight.
        const held = had?.closest<HTMLElement>('li')?.querySelector<HTMLElement>('[data-source]')
            ?? [...host.querySelectorAll<HTMLElement>('[data-source]')].find(r => r.getBoundingClientRect().bottom > top);
        const anchor = held && scroller.scrollTop > 0 ? { key: held.dataset.key!, y: held.getBoundingClientRect().top } : null;
        const at = (k: string): HTMLElement | null => host.querySelector<HTMLElement>(`[data-key="${CSS.escape(k)}"]`);
        host.innerHTML = html;
        host.dataset.drawn = html;
        const row = anchor && at(anchor.key);
        if (row) scroller.scrollTop += row.getBoundingClientRect().top - anchor.y;
        if (key) at(key)?.focus({ preventScroll: true });
    },

    houseSourcesHtml(list: HouseSourcesList, now: Date): string {
        const S = strings.houses.regions.src;
        if (sourcesNotes(list).empty) {
            return `<p class="hrs-empty">${esc(S.emptyGuide(this.houseSourcesName(list.region.key)))}</p><p class="hrs-empty">${esc(S.emptyHow)}</p>`;
        }
        const { groups, off } = sourceGroups(list);
        const title = (text: string, n: number, id: string): string =>
            `<h3 class="archives-group-title" id="${id}">${esc(text)}${n ? ` <span class="hrs-n">· ${n}</span>` : ''}</h3>`;
        const rows = (all: RegionSourceRow[], id: string, cls = ''): string =>
            `<ul class="hrs-rows" aria-labelledby="${id}">${all.map(r => `<li${cls}>${this.houseSourceRowHtml(r, now)}</li>`).join('')}</ul>`;
        const group = (g: SourceGroup): string => {
            const id = `hrs-k-${g.kind ?? 'other'}`;
            return `<div class="hrs-group">${title(sourceKindLabel(g.kind), g.rows.length, id)}`
                + `${g.none ? `<p class="hrs-none"><span>${esc(g.none.text)}</span></p>` : rows(g.rows, id)}</div>`;
        };
        return groups.map(group).join('') + (off.length
            ? `<div class="hrs-group">${title(S.dropped, off.length, 'hrs-k-off')}<p class="house-regions-note">${esc(S.droppedNote)}</p>${rows(off, 'hrs-k-off', ' class="hrs-off"')}</div>` : '');
    },

    /** One source: two lines of its text and what it is; unfolded, the whole text and its facts. */
    houseSourceRowHtml(row: RegionSourceRow, now: Date): string {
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
        return `${button}<div class="hrs-detail" id="${id}"><dl class="hrs-facts">${facts}</dl></div>`;
    },
});
