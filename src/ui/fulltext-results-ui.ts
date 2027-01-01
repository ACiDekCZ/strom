/**
 * The panel of all results of the search of the tree (spec 165 §2): the
 * frame of the Sources dialog, the query in a field that can be changed, the
 * type chips (the same choice as the toolbar's list), every group without a
 * limit (drawn 50 rows at a time as the panel scrolls), "Results to a list ›"
 * for the people and Close. On a phone it takes the whole screen (§6). Esc,
 * × and Close give the focus back to where the panel was opened from (the
 * toolbar's field); a result opened closes it where it was found (§5).
 * The research (§7) is asked beside the tree, its rows under the tree's
 * groups when it answers, every row it sent (FIND_LIMIT_PANEL of a type) and
 * its counts as it has them; its state a quiet line under the chips.
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import type { Person, PersonId } from '../types.js';
import { FT_TYPES, ftIndexFor, type FtType } from '../fulltext/fulltext-index.js';
import { searchFtAsync, searchFtType, type FtHit } from '../fulltext/fulltext-search.js';
import { ftQueryReady, parseQuery, type FtToken } from '../fulltext/fulltext-query.js';
import { ftHitSnippet } from '../fulltext/fulltext-snippet.js';
import { getFtTypes, onFtTypes, setFtTypes, toggleFtType, ftTypeShown } from '../fulltext/fulltext-choice.js';
import { FT_NARROWED, ftChipsHtml, ftFieldLabel, ftGroupHeadHtml, ftGroupLabel, ftHitKey, ftHitRowHtml } from '../fulltext/fulltext-rows.js';
import { FtResearchQuery, FIND_LIMIT_PANEL, findTotals, sortFindReply, type FindRow, type FindSorted } from '../research-find.js';
import { ftGroupHeadResHtml, ftResInresHtml, ftResKey, ftResNoteHtml, ftResRowHtml } from '../fulltext/fulltext-research-rows.js';
import { filterAndSort } from '../person-picker.js';
import { findHousesByQuery, searchHousesOf } from '../house-search.js';
import { houseTitle, type TreeHouse } from '../houses.js';
import { nameHtml } from '../person-name.js';
import { toolbarScopeIds } from './search-scope-ui.js';
import { openHeadMenu } from './table-view/table-headmenu.js';
import { listMenuEntries } from './person-list-add.js';
import { uiModule } from './module.js';
import { isPhoneBar } from '../breakpoints.js';
import { onResearchCameUp } from './research-came-up.js';
import { rethrowNotWhole } from '../whole-tree.js';

const MODAL_ID = 'ft-results-modal';
/** The rows drawn at a time (as the toolbar's list draws its people). */
export const FT_PANEL_BATCH = 50;

interface PanelState {
    query: string;
    toks: FtToken[];
    persons: Person[];
    personHits: Map<PersonId, FtHit>;
    houses: TreeHouse[];
    groups: Map<FtType, FtHit[]>;
    hits: Map<string, FtHit>;
    /** Rows drawn so far (every group's together; more as the panel scrolls). */
    shown: number;
    /** Rows there are in the chosen groups. */
    rows: number;
    selected: number;
    /** Where the focus goes back when the panel closes (the toolbar's field). */
    back: HTMLElement | null;
    abort: AbortController | null;
    timer: ReturnType<typeof setTimeout> | null;
    offTypes: () => void;
    /** The research's query (spec 165 §7; null: the panel asks none) and its rows drawn, by their key. */
    res: FtResearchQuery | null;
    resRows: Map<string, FindRow>;
}

let panel: PanelState | null = null;

function esc(s: string): string {
    return (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function modalEl(): HTMLElement | null {
    return document.getElementById(MODAL_ID);
}

// Spec 172 §8: switched on from the mark "Research off", the query typed is asked of the research as well, in the
// panel and in the toolbar's list; the query, the row chosen and the scroll stay, "In the research · n" comes.
onResearchCameUp(function () {
    this.ftResearchCameUp();
    this.toolbarSearchPicker?.ftResearchCameUp();
});

export const fulltextResultsMethods = uiModule({
    /** Open the panel of all results for a query; `types`: the chips chosen (the list's "Show all (n)" of a group). */
    showFtResults(query: string, opts: { types?: readonly FtType[] | null } = {}): void {
        const active = document.activeElement;
        const back = modalEl()?.contains(active) ? panel?.back ?? null
            : active instanceof HTMLElement && active !== document.body ? active
            : document.querySelector<HTMLElement>('#toolbar-search-picker .person-picker-input');
        this.closeFtResults({ restore: false });
        if (opts.types !== undefined) setFtTypes(opts.types);
        const S = strings.search;
        const overlay = document.createElement('div');
        overlay.className = `modal-overlay active${isPhoneBar() ? ' ft-full' : ''}`;
        overlay.id = MODAL_ID;
        overlay.innerHTML = `<div class="modal modal--lg ft-results" role="dialog" aria-modal="true" aria-labelledby="ft-results-title" data-dialog-kind="info" data-skeleton="done">`
            + `<div class="modal-header"><div class="audit-log-heading"><h2 id="ft-results-title">${esc(S.ft.panelTitle)}</h2>`
            + `<div class="audit-log-subtitle ft-results-sub"></div></div>`
            + `<button type="button" class="close-btn" aria-label="${esc(strings.buttons.close)}">&times;</button></div>`
            + `<div class="modal-content">`
            + `<input type="text" class="source-picker-search ft-results-query" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"`
            + ` aria-label="${esc(S.placeholderTree)}" placeholder="${esc(S.placeholderTree)}">`
            + `<div class="research-overview__filters person-picker-types" role="group" aria-label="${esc(S.ft.typesAria)}"></div>`
            + `<div class="person-picker-resnote" hidden></div>`
            + `<div class="person-picker-list" role="listbox" aria-label="${esc(S.ft.panelTitle)}"></div>`
            + `</div>`
            + `<div class="buttons"><button type="button" class="link-button ft-results-tolist" aria-haspopup="menu" hidden>${esc(S.toList)} ›</button>`
            + `<button type="button" class="secondary ft-results-close">${esc(strings.buttons.close)}</button></div>`
            + `</div>`;
        document.body.appendChild(overlay);
        const input = overlay.querySelector<HTMLInputElement>('.ft-results-query')!;
        input.value = query;
        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) this.closeFtResults(); });
        overlay.querySelector('.close-btn')?.addEventListener('click', () => this.closeFtResults());
        overlay.querySelector('.ft-results-close')?.addEventListener('click', () => this.closeFtResults());
        overlay.querySelector('.ft-results-tolist')?.addEventListener('click', (e) => this.ftResultsToList(e.currentTarget as HTMLElement));
        overlay.querySelector('.person-picker-types')?.addEventListener('click', (e) => {
            const chip = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-type]');
            if (!chip) return;
            const type = chip.dataset.type!;
            if (type === 'all') setFtTypes(null); else toggleFtType(type as FtType);
            overlay.querySelector<HTMLButtonElement>(`.person-picker-types [data-type="${type}"]`)?.focus();
        });
        overlay.querySelector('.person-picker-types')?.addEventListener('keydown', (e) => {
            const ev = e as KeyboardEvent;
            if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
            const chips = [...overlay.querySelectorAll<HTMLButtonElement>('.person-picker-types [data-type]')];
            const at = chips.indexOf(ev.target as HTMLButtonElement);
            if (at < 0) return;
            ev.preventDefault();
            const next = chips[(at + (ev.key === 'ArrowLeft' ? -1 : 1) + chips.length) % chips.length];
            chips.forEach(c => { c.tabIndex = c === next ? 0 : -1; });
            next.focus();
        });
        overlay.querySelector('.person-picker-resnote')?.addEventListener('click', (e) => {
            if (!(e.target as HTMLElement).closest('.person-picker-retry')) return;
            panel?.res?.retry();
            input.focus();
        });
        const list = overlay.querySelector<HTMLElement>('.person-picker-list')!;
        list.addEventListener('click', (e) => {
            const target = e.target as HTMLElement;
            // The line of the research's files: its terminal searches them for the query.
            if (target.closest('.person-picker-files')) {
                const query = panel?.query ?? '';
                this.closeFtResults({ restore: false });
                this.openFtResearchFiles(query);
                return;
            }
            const row = target.closest<HTMLElement>('[role="option"]');
            if (row) this.activateFtResultRow(row, { edit: !!target.closest('.person-picker-edit') });
        });
        overlay.querySelector('.modal-content')?.addEventListener('scroll', (e) => {
            const box = e.currentTarget as HTMLElement;
            if (!panel || box.scrollTop + box.clientHeight < box.scrollHeight - 160) return;
            if (panel.shown >= panel.rows) return;
            panel.shown += FT_PANEL_BATCH;
            this.drawFtResults();
        });
        input.addEventListener('input', () => {
            if (!panel) return;
            if (panel.timer) clearTimeout(panel.timer);
            panel.timer = setTimeout(() => { if (panel) { panel.timer = null; void this.searchFtResults(input.value.trim()); } }, 150);
        });
        input.addEventListener('keydown', (e) => {
            if (!panel) return;
            const rows = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (!rows.length) return;
                const step = e.key === 'ArrowDown' ? 1 : -1;
                panel.selected = (panel.selected + step + rows.length) % rows.length;
                if (panel.selected < 0) panel.selected = rows.length - 1;
                rows.forEach((r, i) => {
                    r.classList.toggle('selected', i === panel!.selected);
                    r.setAttribute('aria-selected', String(i === panel!.selected));
                });
                rows[panel.selected]?.scrollIntoView({ block: 'nearest' });
                // The last row drawn: the next ones come (the arrows walk every result).
                if (panel.selected === rows.length - 1 && panel.shown < panel.rows) {
                    panel.shown += FT_PANEL_BATCH;
                    this.drawFtResults();
                }
            } else if (e.key === 'Enter') {
                e.preventDefault();
                const row = rows[panel.selected] ?? rows[0];
                if (row) this.activateFtResultRow(row);
            }
        });
        panel = {
            query: '', toks: [], persons: [], personHits: new Map(), houses: [], groups: new Map(), hits: new Map(),
            shown: FT_PANEL_BATCH, rows: 0, selected: -1, back, abort: null, timer: null,
            offTypes: onFtTypes(() => this.drawFtResults()),
            res: null, resRows: new Map(),
        };
        const st = panel;
        // The research's answer (or none) draws the panel again; the tree's groups never wait for it.
        st.res = new FtResearchQuery({ limit: FIND_LIMIT_PANEL, onChange: () => { if (panel === st) this.drawFtResults(); } });
        this.clearDialogStack();
        this.pushDialog(MODAL_ID);
        void this.searchFtResults(query);
        input.focus();
    },

    /** Close the panel (Esc, ×, Close; `restore: false`: a result opened, the focus goes to it). */
    closeFtResults(opts: { restore?: boolean } = {}): void {
        const back = panel?.back ?? null;
        if (panel) {
            panel.abort?.abort();
            if (panel.timer) clearTimeout(panel.timer);
            panel.offTypes();
            panel.res?.stop();
            panel = null;
        }
        const had = !!modalEl();
        modalEl()?.remove();
        this.dialogStack = this.dialogStack.filter(id => id !== MODAL_ID);
        // The focus back to the field the panel came from (a phone keeps its keyboard closed).
        if (had && opts.restore !== false && back?.isConnected && !isPhoneBar()) back.focus({ preventScroll: true });
    },

    /** Search the whole query anew: the people, the houses, then every other group at once. */
    async searchFtResults(query: string): Promise<void> {
        const st = panel;
        if (!st) return;
        st.abort?.abort();
        const data = DataManager.getData();
        let rev = 0;
        try { rev = DataManager.getRevision(); } catch { rev = 0; }
        const toks = query ? parseQuery(query) : [];
        const narrow = toolbarScopeIds();
        st.query = query;
        st.toks = toks;
        st.shown = FT_PANEL_BATCH;
        st.selected = -1;
        st.groups = new Map();
        st.personHits = new Map();
        const all = Object.values(data.persons).filter(p => !p.isPlaceholder);
        const persons = query ? filterAndSort(query, all, data, true) : [];
        st.houses = [];
        if (query) {
            const houses = searchHousesOf(data, DataManager.getContentRevision());
            if (houses) st.houses = findHousesByQuery(houses.houses, query);
        }
        const ctrl = new AbortController();
        st.abort = ctrl;
        st.persons = narrow ? persons.filter(p => narrow.has(p.id)) : persons;
        // The research beside the tree (spec 165 §7): from a word of three characters, as the other types.
        const ready = !!query && ftQueryReady(toks);
        st.res?.set(ready ? query : '', ready ? this.ftResearchBase() : null);
        this.drawFtResults();
        if (!query) return;
        try {
            const index = await ftIndexFor(data, rev);
            if (panel !== st || ctrl.signal.aborted) return;
            const have = new Set<string>(persons.map(p => p.id));
            // The index's people only from a word of three characters, as the toolbar's list.
            for (const hit of ftQueryReady(toks) ? searchFtType(index, 'person', toks) : []) {
                const p = data.persons[hit.id as PersonId];
                if (!p || p.isPlaceholder || have.has(p.id)) continue;
                st.personHits.set(p.id, hit);
                persons.push(p);
            }
            st.persons = narrow ? persons.filter(p => narrow.has(p.id)) : persons;
            if (ftQueryReady(toks)) {
                const groups = await searchFtAsync(index, toks, { signal: ctrl.signal, available: t => t !== 'person' && t !== 'house' });
                if (panel !== st) return;
                for (const g of groups) {
                    const hits = narrow && FT_NARROWED.has(g.type) ? g.hits.filter(h => h.owners?.some(id => narrow.has(id))) : g.hits;
                    if (hits.length) st.groups.set(g.type, hits);
                }
            }
        } catch (err) {
            rethrowNotWhole(err);
            if (panel !== st) return;
        }
        this.drawFtResults();
    },

    /** Draw the panel: the subtitle, the chips, the groups of the chosen types, "Results to a list ›". */
    drawFtResults(): void {
        const st = panel;
        const overlay = modalEl();
        if (!st || !overlay) return;
        const F = strings.search.ft;
        const data = DataManager.getData();
        const chosen = getFtTypes();
        const counts = new Map<FtType, number>();
        if (st.persons.length) counts.set('person', st.persons.length);
        if (st.houses.length) counts.set('house', st.houses.length);
        for (const [t, hits] of st.groups) counts.set(t, hits.length);
        // The research's rows: a house's story and history under Stories and Houses, its own records in "In the research".
        const sorted = this.ftResearchSorted();
        const resStory = sorted?.story ?? [];
        const shownHouses = new Set(st.houses.map(h => h.id as string));
        const resHouse = (sorted?.house ?? []).filter(r => !shownHouses.has(r.treeHouse!.id));
        const withRes = new Set<FtType>();
        for (const [t, rows] of [['story', resStory], ['house', resHouse]] as const) {
            if (!rows.length) continue;
            counts.set(t, (counts.get(t) ?? 0) + rows.length);
            withRes.add(t);
        }
        const totals = sorted && st.res?.reply ? findTotals(st.res.reply, sorted) : null;
        if (sorted && totals && (totals.inres || sorted.files)) counts.set('inres', totals.inres);
        const note = overlay.querySelector<HTMLElement>('.person-picker-resnote');
        if (note) {
            const phase = st.res && st.res.query === st.query && (st.res.phase === 'pending' || st.res.phase === 'failed') ? st.res.phase : null;
            const noteHtml = st.query ? ftResNoteHtml(phase) : '';
            // The research off here (spec 172 §8): "Searching the tree only." with its mark, the mark kept as it is
            // drawn (it redraws itself on each answer of the bridge; its focus stays).
            const off = !noteHtml && !!st.query && ftQueryReady(st.toks) && this.ftResearchOff();
            if (off) {
                note.hidden = false;
                if (!note.querySelector(':scope > .research-live--badge')) note.innerHTML = this.ftResearchOffHtml();
            } else {
                note.hidden = !noteHtml;
                if (note.innerHTML !== noteHtml) note.innerHTML = noteHtml;
            }
        }
        let total = 0;
        for (const n of counts.values()) total += n;
        const sub = overlay.querySelector<HTMLElement>('.ft-results-sub');
        if (sub) sub.textContent = st.query ? F.panelSub(st.query, total) : '';
        const chips = overlay.querySelector<HTMLElement>('.person-picker-types');
        if (chips) {
            const show = !!st.query && (total > 0 || !!chosen);
            chips.hidden = !show;
            const html = show ? ftChipsHtml(counts, chosen, FT_TYPES) : '';
            if (chips.innerHTML !== html) chips.innerHTML = html;
        }
        st.hits.clear();
        st.resRows.clear();
        let html = '';
        // Every group whole, drawn as the panel scrolls: `left` rows more now.
        let left = st.shown;
        let rows = 0;
        for (const t of FT_TYPES) {
            const n = counts.get(t) ?? 0;
            // "In the research" with only the line of its files still shows it.
            if ((!n && !(t === 'inres' && counts.has(t))) || !ftTypeShown(t, chosen)) continue;
            if (t === 'inres') {
                // Every row the research sent, at once (at most FIND_LIMIT_PANEL of a type), under the tree's groups.
                if (left <= 0 || !sorted) { rows += n; continue; }
                const before = st.resRows.size;
                html += ftResInresHtml(sorted, st.toks, null, st.resRows, totals ?? undefined).html;
                const drawn = st.resRows.size - before;
                rows += drawn;
                left -= drawn;
                continue;
            }
            rows += n;
            if (left <= 0) continue;
            html += withRes.has(t) ? ftGroupHeadResHtml(t, ftGroupLabel(t), n, true) : ftGroupHeadHtml(t, n);
            const take = Math.min(n, left);
            left -= take;
            // The research's rows of a group come under the tree's own.
            const resRows: readonly FindRow[] = t === 'story' ? resStory : t === 'house' ? resHouse : [];
            const ownTake = Math.min(take, n - resRows.length);
            if (t === 'person') {
                html += st.persons.slice(0, take).map(p => this.ftResultPersonRow(p)).join('');
            } else if (t === 'house') {
                html += st.houses.slice(0, ownTake).map(h => `<div class="person-picker-house sel-opt" data-sel-form="row" role="option" aria-selected="false" data-house="${esc(h.id)}">`
                    + `<span class="person-picker-name">${esc(houseTitle(h))}</span>`
                    + `<div class="person-picker-dist">${esc(strings.houses.integration.statsPeople(h.persons))}</div></div>`).join('');
            } else {
                for (const hit of (st.groups.get(t) ?? []).slice(0, ownTake)) {
                    st.hits.set(ftHitKey(hit), hit);
                    html += ftHitRowHtml(hit, data, st.toks);
                }
            }
            for (const row of resRows.slice(0, take - ownTake)) {
                st.resRows.set(ftResKey(row), row);
                html += ftResRowHtml(row, st.toks);
            }
        }
        st.rows = rows;
        if (st.shown < rows) html += '<div class="person-picker-loading" aria-hidden="true">…</div>';
        if (!html && st.query) {
            let others = 0;
            for (const [t, n] of counts) if (!ftTypeShown(t, chosen)) others += n;
            html = others
                ? `<div class="person-picker-narrow-empty">${esc(F.typesNone(others))}</div>`
                : `<div class="person-picker-empty">${esc(F.nothing(st.query))}</div>`;
        }
        const list = overlay.querySelector<HTMLElement>('.person-picker-list');
        if (list) {
            list.innerHTML = html;
            // The row chosen with the arrows stays chosen as more rows come.
            const sel = st.selected >= 0 ? list.querySelectorAll<HTMLElement>('[role="option"]')[st.selected] : undefined;
            if (sel) { sel.classList.add('selected'); sel.setAttribute('aria-selected', 'true'); }
        }
        const toList = overlay.querySelector<HTMLElement>('.ft-results-tolist');
        if (toList) toList.hidden = !st.persons.length || !ftTypeShown('person', chosen) || DataManager.listsReadOnly();
    },

    /** A person's row of the panel: the name, the birth year, the field the index found it in. */
    ftResultPersonRow(p: Person): string {
        const year = p.birthDate ? p.birthDate.split('-')[0] : '';
        const hit = panel?.personHits.get(p.id);
        let match = '';
        if (hit && panel) {
            const label = ftFieldLabel(hit.fieldKey);
            const snip = ftHitSnippet(hit, panel.toks);
            if (snip) match = `<div class="person-picker-match">${label ? `${esc(label)} · ` : ''}${snip}</div>`;
        }
        // Found by a fact: "Edit ›" opens the editor on that field (spec 165 §5), never in a copy to read only.
        const edit = hit && !DataManager.isReadOnly()
            ? `<button type="button" class="link-button person-picker-houseact person-picker-edit" data-edit="${esc(p.id)}" tabindex="-1">${esc(strings.search.ft.edit)}</button>` : '';
        return `<div class="person-picker-item sel-opt" data-sel-form="row" role="option" aria-selected="false" data-id="${esc(p.id)}">`
            + `<span class="person-picker-name"><span class="person-picker-nm">${nameHtml(p)}</span>`
            + `${year ? ` <span class="birth-year">(*${esc(year)})</span>` : ''}</span>${match}${edit}</div>`;
    },

    /** A row of the panel chosen: the panel closes and the result opens where it was found. */
    activateFtResultRow(row: HTMLElement, how: { edit?: boolean } = {}): void {
        // A row of the research (spec 165 §7): opened where it is (the queue, the overview, the house, the terminal).
        const res = row.dataset.res ? panel?.resRows.get(row.dataset.res) : undefined;
        if (res) {
            const query = panel?.query ?? '';
            this.closeFtResults({ restore: false });
            this.openFtResearchHit(res, query);
            return;
        }
        const hit = row.dataset.hit ? panel?.hits.get(row.dataset.hit) : undefined;
        const personId = row.dataset.id as PersonId | undefined;
        const house = row.dataset.house;
        const toks = panel?.toks ?? [];
        const personHit = personId ? panel?.personHits.get(personId) : undefined;
        this.closeFtResults({ restore: false });
        if (hit) this.openFtHit(hit, { toks });
        else if (house) this.openHouse(house);
        else if (personId && how.edit) this.openFtPersonDetails(personId, personHit ?? null, toks);
        else if (personId) this.revealFtPerson(personId);
    },

    /** The research came up (spec 172 §8): the open panel's query asked of it too, nothing else drawn anew. */
    ftResearchCameUp(): void {
        const st = panel;
        if (!st || !st.query || !ftQueryReady(st.toks)) return;
        st.res?.set(st.query, this.ftResearchBase());
        this.drawFtResults();
    },

    /** The research's answer for the panel's query, sorted (null: none yet, or not this query's). */
    ftResearchSorted(): FindSorted | null {
        const st = panel;
        const res = st?.res;
        if (!st || !res || res.phase !== 'done' || !res.reply || res.query !== st.query) return null;
        return sortFindReply(res.reply, key => this.ftResearchTreeHouse(key));
    },

    /** "Results to a list ›": the people of the results (spec 084), the lists' menu. */
    ftResultsToList(anchor: HTMLElement): void {
        const st = panel;
        if (!st || !st.persons.length) return;
        const ids = st.persons.map(p => p.id);
        const query = st.query;
        const menu = openHeadMenu(anchor, '', '', listMenuEntries(this, ids, () => {
            this.closeFtResults({ restore: false });
            this.showNewPersonList({ source: 'search', personIds: ids, name: strings.lists.save.searchName(query) });
        }, strings.search.newFromResults(ids.length), true));
        menu.setAttribute('aria-label', strings.search.toList);
    },
});
