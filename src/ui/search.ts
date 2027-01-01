/**
 * search UI methods. Extracted from the original UIClass;
 * see src/ui/module.ts for the composition pattern.
 */

import { DataManager, auditPersonName } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { TreePreview, TreeCompare } from '../tree-preview.js';
import {
    Person,
    PersonId,
    PartnershipId,
    PartnershipStatus,
    Gender,
    RelationType,
    RelationContext,
    StromData,
    TreeId,
    LastFocusedMarker
} from '../types.js';
import { LAST_FOCUSED } from '../model-values.js';
import { strings } from '../strings.js';
import { parseGedcom, convertToStrom, GedcomConversionResult } from '../ged-parser.js';
import {
    validateJsonImport,
    ValidationResult,
    MergerUI,
    getCurrentMergeInfo,
    listMergeSessionsInfo,
    deleteMergeSession,
    renameMergeSession
} from '../merge/index.js';
import { PersonPicker } from '../person-picker.js';
import { searchHousesOf, searchHousesKnown, warmSearchHouses } from '../house-search.js';
import { ftIndexFor, peekFtIndex, FT_TYPES } from '../fulltext/fulltext-index.js';
import { getFtTypes, onFtTypes, setFtTypes } from '../fulltext/fulltext-choice.js';
import { ftGroupLabel } from '../fulltext/fulltext-rows.js';
import { AppExporter } from '../export.js';
import { SettingsManager } from '../settings.js';
import { filterPersons, hasSearchCriteria, SearchCriteria } from '../search-filter.js';
import { personSearchIndex, type PersonSearchIndex, rowDetailMatches, rowNamesMatch, warmPersonSearch } from '../person-search-index.js';
import { ThemeMode, LanguageSetting, AppMode, AuditLog } from '../types.js';
import { CryptoSession, isEncrypted, encrypt, decrypt, EncryptedData } from '../crypto.js';
import { validateTreeData, ValidationResult as TreeValidationResult, ValidationIssue } from '../validation.js';
import * as CrossTree from '../cross-tree.js';
import { AuditLogManager } from '../audit-log.js';
import { uiModule } from './module.js';
import { isPhoneBar } from '../breakpoints.js';
import { shownName } from '../person-name.js';
import { shownYear } from '../dates.js';
import { openHeadMenu } from './table-view/table-headmenu.js';
import { listMenuEntries } from './person-list-add.js';
import { getSearchScope, onSearchScope } from '../search-scope.js';
import { toolbarScopeIds, toolbarScopeNote, toolbarScopeSource } from './search-scope-ui.js';
import { VIEW_STEP_EVENT } from '../windows/window-focus.js';
import { rethrowNotWhole } from '../whole-tree.js';

/** The toolbar follows the search scope and the view's changes once per page (initSearch runs again on a refresh). */
let scopeWired = false;
let scopeTimer: ReturnType<typeof setTimeout> | null = null;
/** The badge of the chosen types follows the choice once per page; it shows only while the list is closed. */
let typesWired = false;
let ftListOpen = false;

/** The data's revision (0 where the data manager has none yet). */
function dataRevision(): number {
    try { return DataManager.getRevision(); } catch { return 0; }
}

/** The open tree's people as the search reads them (null: no tree to read). */
function peopleIndex(): PersonSearchIndex | null {
    try { return personSearchIndex(); } catch (err) { rethrowNotWhole(err); return null; }
}

/** The phone top bar (≤640px, or a phone sideways): the search folds to a magnifier there. */
export function isPhoneToolbar(): boolean {
    return isPhoneBar();
}

/** A desktop or tablet bar too tight for the field: the search folds to the magnifier (fit step toolbar-squeeze-3). */
function isSearchFolded(): boolean {
    return !!document.querySelector('.toolbar.toolbar-squeeze-3');
}

/** Filters set in the filter panel (the years count as one). */
function activeFilterCount(c: SearchCriteria): number {
    return [c.lastName, c.place, c.birthFrom ?? c.birthTo, c.gender, c.living].filter(v => v !== undefined && v !== '').length;
}

export const searchMethods = uiModule({
    initSearch(): void {
        const container = document.getElementById('toolbar-search-picker');
        if (!container) return;

        // Destroy existing picker if any
        if (this.toolbarSearchPicker) {
            this.toolbarSearchPicker.destroy();
        }

        ftListOpen = false;
        this.toolbarSearchPicker = new PersonPicker({
            containerId: 'toolbar-search-picker',
            // A pencil on every person's row: the editor at once (spec 178 §12).
            editButton: true,
            openOnFocus: true,
            onSelect: (personId) => {
                // The Table view selects the person's row and scrolls to it (the focus stays).
                if (TreeRenderer.getViewMode() === 'table') this.revealTablePerson(personId);
                else if (TreeRenderer.getViewMode() === 'map') {
                    // The map moves to the person's places when none is in view (spec 098 §4).
                    void TreeRenderer.setFocus(personId).then(() => this.revealMapPerson(personId));
                } else {
                    TreeRenderer.setFocus(personId);
                    ZoomPan.centerOnPerson(personId);
                    ZoomPan.highlightPerson(personId);
                }
                // Clear picker after selection. clear() empties the input
                // programmatically — no 'input' event fires — so the live
                // match-dimming must be dropped here, or it sticks around
                // with a visibly empty search box.
                this.toolbarSearchPicker?.clear();
                if (this.searchFilterTimer) clearTimeout(this.searchFilterTimer);
                this.applySearchFilter();
            },
            placeholder: strings.search.placeholderTree,
            filter: (p) => !p.isPlaceholder,
            searchDetails: true,
            // The map with the scope Selection: a person outside it says so, with a way to the whole tree.
            rowNote: (p) => this.mapSearchNote(p.id),
            // Whole tree / Direct line / In view (spec 137 §1–§2).
            scope: toolbarScopeSource(),
            // The group Houses above the people and "House ›" on a person found by a house number (spec 030 §15).
            houses: {
                of: (data) => {
                    let rev = 0;
                    try { rev = DataManager.getContentRevision(); } catch { rev = 0; }
                    return searchHousesOf(data, rev);
                },
                open: (id) => this.openHouse(id),
                warm: () => warmSearchHouses(DataManager.getData(), DataManager.getContentRevision()),
                none: data => searchHousesKnown(data, DataManager.getContentRevision())
                    && !searchHousesOf(data, DataManager.getContentRevision()).houses.length,
            },
            // The search of the tree: the other types under the people (spec 165 §1–§4).
            fulltext: {
                peek: () => peekFtIndex(DataManager.getData(), dataRevision()),
                build: () => ftIndexFor(DataManager.getData(), dataRevision()),
                open: (hit, how) => this.openFtHit(hit, how),
                showAll: (query, types) => this.showFtResults(query, { types }),
                canEdit: () => !DataManager.isReadOnly(),
                onOpen: (open) => { ftListOpen = open; this.updateFtBadge(); },
                // The research through its bridge (spec 165 §7): the group "In the research", a house's story and history.
                research: this.ftResearchHost(),
            },
        });
        container.querySelector('.person-picker-input')?.setAttribute('aria-label', strings.search.placeholderTree);
        this.wireSearchScope();
        if (!typesWired) {
            typesWired = true;
            onFtTypes(() => this.updateFtBadge());
        }

        // Live-highlight matches in the tree as the name query changes.
        const input = container.querySelector('.person-picker-input') as HTMLInputElement | null;
        if (input) {
            input.addEventListener('input', () => { this.scheduleSearchFilter(); this.updateFtBadge(); });
            // Phone: the focused field takes the whole bar (with Cancel); a
            // blur folds it back unless a query or a filter holds.
            input.addEventListener('focus', () => {
                if (isPhoneToolbar()) document.body.classList.add('search-open');
            });
            input.addEventListener('blur', () => {
                setTimeout(() => this.settleSearchAfterBlur(), 150);
            });
            input.addEventListener('keydown', (e) => {
                if (e.key !== 'Escape' || !document.body.classList.contains('search-open')) return;
                if (isPhoneToolbar()) {
                    e.preventDefault();
                    e.stopPropagation();
                    this.cancelSearch();
                } else if (isSearchFolded()) {
                    e.preventDefault();
                    e.stopPropagation();
                    this.foldSearch();
                }
            });
        }
    },

    /**
     * The search scope's changes (spec 137 §2.5, §4): a new scope highlights
     * and counts anew at once; a new centre or another view works the open
     * list and the highlight out again (debounced), while the search narrows.
     */
    wireSearchScope(): void {
        if (scopeWired) return;
        scopeWired = true;
        onSearchScope(() => {
            if (this.searchFilterTimer) clearTimeout(this.searchFilterTimer);
            this.applySearchFilter();
        });
        const later = () => {
            if (scopeTimer) clearTimeout(scopeTimer);
            scopeTimer = setTimeout(() => {
                scopeTimer = null;
                this.toolbarSearchPicker?.refreshScope();
                if (getSearchScope() !== 'tree') this.applySearchFilter();
            }, 150);
        };
        window.addEventListener('strom:focus-changed', later);
        window.addEventListener(VIEW_STEP_EVENT, later);
    },

    /** Phone: the magnifier opens the field over the whole bar, keyboard up. */
    openSearch(): void {
        document.body.classList.add('search-open');
        const input = document.querySelector<HTMLInputElement>('#toolbar-search-picker .person-picker-input');
        input?.focus();
    },

    /**
     * Esc in the field opened from the magnifier (a tight desktop or tablet
     * bar): the field folds back and the magnifier takes the focus. The
     * query and the filters stay (the magnifier then shows they hold).
     */
    foldSearch(): void {
        if (document.getElementById('search-filters')?.style.display !== 'none') this.toggleSearchFilters();
        this.toolbarSearchPicker?.hide();
        document.body.classList.remove('search-open');
        const mag = document.getElementById('search-open-btn');
        if (mag) mag.focus();
        else document.querySelector<HTMLInputElement>('#toolbar-search-picker .person-picker-input')?.blur();
        this.syncSearchState();
    },

    /** Phone "Cancel" (and Esc / Back): the query AND the filters go, the bar is at rest. */
    cancelSearch(): void {
        if (document.getElementById('search-filters')?.style.display !== 'none') this.toggleSearchFilters();
        this.clearSearchFilters();
        document.querySelector<HTMLInputElement>('#toolbar-search-picker .person-picker-input')?.blur();
        document.body.classList.remove('search-open');
        this.syncSearchState();
    },

    /** × in the field: the text only; the filters stay. */
    clearSearchText(): void {
        this.toolbarSearchPicker?.clear();
        // The choice of types holds until the search closes (spec 165 §3).
        setFtTypes(null);
        if (this.searchFilterTimer) clearTimeout(this.searchFilterTimer);
        this.applySearchFilter();
        this.updateFtBadge();
    },

    /**
     * The chosen types (spec 165 §3): "2 types" before the funnel and the
     * number on the magnifier while the list is closed and a query holds; the
     * funnel is off while the choice leaves People out (filters are for people).
     */
    updateFtBadge(): void {
        const chosen = getFtTypes();
        const query = document.querySelector<HTMLInputElement>('#toolbar-search-picker .person-picker-input')?.value.trim() ?? '';
        const show = !!chosen && !!query && !ftListOpen;
        const F = strings.search.ft;
        const badge = document.getElementById('search-types-badge');
        if (badge) {
            badge.hidden = !show;
            if (show && chosen) {
                badge.textContent = F.typesBadge(chosen.size);
                badge.title = F.typesBadgeTitle(FT_TYPES.filter(t => chosen.has(t)).map(t => ftGroupLabel(t)).join(', '));
            } else {
                badge.textContent = '';
                badge.removeAttribute('title');
            }
        }
        const mag = document.getElementById('search-open-badge');
        if (mag) {
            mag.hidden = !show;
            mag.textContent = show && chosen ? String(chosen.size) : '';
        }
        const funnel = document.getElementById('search-filter-toggle');
        if (funnel) {
            const off = !!chosen && !chosen.has('person');
            if (off) {
                funnel.setAttribute('aria-disabled', 'true');
                funnel.title = strings.search.filtersPersonsOnly;
            } else if (funnel.getAttribute('aria-disabled') === 'true') {
                funnel.removeAttribute('aria-disabled');
                funnel.title = strings.searchFilters.toggle;
            }
        }
    },

    /**
     * After the field lost focus: still inside the search (the funnel, the
     * filter sheet, Cancel) keeps it open; otherwise it folds to the
     * magnifier, or stays as the active field while a query or a filter holds.
     */
    settleSearchAfterBlur(): void {
        const active = document.activeElement;
        const filtersOpen = document.getElementById('search-filters')?.style.display !== 'none';
        if (!filtersOpen && !(active instanceof Element && active.closest('.search-container, .search-cancel-btn'))) {
            document.body.classList.remove('search-open');
        }
        this.syncSearchState();
    },

    /** body.search-active: a query or a filter holds (the phone keeps the field then). */
    syncSearchState(): void {
        document.body.classList.toggle('search-active', hasSearchCriteria(this.readSearchCriteria()));
    },

    /**
     * Refresh toolbar search picker (e.g., after data import)
     */
    refreshSearch(): void {
        // Keep the typed query across a refresh (save, undo, import) and
        // re-apply the highlight for the new data, so the search box and the
        // dimmed cards never disagree. A different tree starts clean: the
        // old query/filters (and their person ids) mean nothing there.
        const treeId = DataManager.getCurrentTreeId();
        const sameTree = this.searchTreeId === null || this.searchTreeId === treeId;
        this.searchTreeId = treeId;
        const oldInput = document.querySelector('#toolbar-search-picker .person-picker-input') as HTMLInputElement | null;
        const query = sameTree ? (oldInput?.value ?? '') : '';
        this.initSearch();
        if (this.searchFilterTimer) clearTimeout(this.searchFilterTimer);
        if (!sameTree) {
            this.clearSearchFilters();
            return;
        }
        const newInput = document.querySelector('#toolbar-search-picker .person-picker-input') as HTMLInputElement | null;
        if (newInput && query) newInput.value = query;
        this.applySearchFilter();
    },

    // ==================== SEARCH FILTERS + HIGHLIGHT ====================

    toggleSearchFilters(): void {
        const panel = document.getElementById('search-filters');
        const toggle = document.getElementById('search-filter-toggle');
        if (!panel) return;
        const show = panel.style.display === 'none';
        // The chosen types leave People out: the filters (for people) do not open.
        if (show && toggle?.getAttribute('aria-disabled') === 'true') return;
        panel.style.display = show ? '' : 'none';
        toggle?.classList.toggle('active', show);
        // Phone: the panel is a sheet from below (CSS) over a backdrop.
        document.body.classList.toggle('search-filters-open', show);
        if (show) {
            this.applySearchFilter();
            this.followKeyboardWithFilters(panel);
        } else {
            panel.style.bottom = '';
            // Closed ("Show n", ×): the keyboard goes; the field stays only while the search holds.
            const focused = document.activeElement;
            if (focused instanceof HTMLElement && panel.contains(focused)) focused.blur();
            this.settleSearchAfterBlur();
        }
    },

    /** Phone: the filter sheet's foot stays above the on-screen keyboard. */
    followKeyboardWithFilters(panel: HTMLElement): void {
        const vv = window.visualViewport;
        if (!vv || panel.dataset.keyboardWired) return;
        panel.dataset.keyboardWired = '1';
        const place = () => {
            if (panel.style.display === 'none' || !isPhoneToolbar()) { panel.style.bottom = ''; return; }
            const covered = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
            panel.style.bottom = covered ? `${covered}px` : '';
        };
        vv.addEventListener('resize', place);
        vv.addEventListener('scroll', place);
    },

    /** The filter sheet's "Clear filters": the fields only, the query stays. */
    clearFilterFields(): void {
        for (const id of ['filter-lastname', 'filter-place', 'filter-year-from', 'filter-year-to', 'filter-gender', 'filter-living']) {
            const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
            if (el) el.value = '';
        }
        if (this.searchFilterTimer) clearTimeout(this.searchFilterTimer);
        this.applySearchFilter();
    },

    /** Debounced (150 ms) re-application of the search filter + highlight. */
    scheduleSearchFilter(): void {
        if (this.searchFilterTimer) clearTimeout(this.searchFilterTimer);
        const timer = setTimeout(() => {
            const people = peopleIndex();
            if (!people || people.ready) { this.applySearchFilter(); return; }
            // The people are still being read (in short tasks, src/person-search-index.ts): the highlight waits, not the typing.
            const apply = (): void => { if (this.searchFilterTimer === timer) this.applySearchFilter(); };
            void warmPersonSearch().then(apply, apply);
        }, 150);
        this.searchFilterTimer = timer;
    },

    /** Read the current criteria from the search box + filter fields. */
    readSearchCriteria(): SearchCriteria {
        const val = (id: string) => (document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null)?.value.trim() ?? '';
        const num = (id: string) => { const v = val(id); return v ? parseInt(v, 10) : undefined; };
        const query = (document.querySelector('#toolbar-search-picker .person-picker-input') as HTMLInputElement | null)?.value.trim() ?? '';
        const living = val('filter-living');
        return {
            query: query || undefined,
            lastName: val('filter-lastname') || undefined,
            place: val('filter-place') || undefined,
            birthFrom: num('filter-year-from'),
            birthTo: num('filter-year-to'),
            gender: (val('filter-gender') || undefined) as SearchCriteria['gender'],
            living: (living || undefined) as SearchCriteria['living'],
        };
    },

    applySearchFilter(): void {
        const criteria = this.readSearchCriteria();
        const countEl = document.getElementById('search-result-count');
        // The scope narrows the results, the highlight and the counts (spec 137 §4); it is not a filter.
        const narrow = toolbarScopeIds();
        const note = narrow ? toolbarScopeNote() : null;
        const sheet = document.getElementById('search-filters-scope');
        if (sheet) {
            sheet.hidden = !note;
            sheet.textContent = note?.sheet ?? '';
        }
        if (!hasSearchCriteria(criteria)) {
            TreeRenderer.setHighlight(null);
            if (countEl) countEl.textContent = '';
            const all = narrow ? narrow.size : Object.values(DataManager.getData().persons).filter(p => !p.isPlaceholder).length;
            this.renderSearchSummary(null, criteria, all);
            return;
        }
        const people = criteria.query ? peopleIndex() : null;
        const index = people?.readable ? people : null;
        let ids = filterPersons(DataManager.getData(), criteria, undefined, index
            ? (p, q) => { const row = index.row(p); return rowNamesMatch(row, q) || rowDetailMatches(row, q); } : undefined);
        if (narrow) ids = ids.filter(id => narrow.has(id));
        TreeRenderer.setHighlight(new Set(ids));
        if (countEl) countEl.textContent = strings.searchFilters.resultCount(ids.length) + (note ? ` · ${note.foot}` : '');
        this.renderSearchSummary(ids.length, criteria, ids.length);
    },

    /**
     * The phone's search summary: the count after the query (null = none),
     * the funnel's badge of active filters, the filter sheet's "Show n"
     * (disabled at none) — and body.search-active.
     */
    renderSearchSummary(count: number | null, criteria: SearchCriteria, shown: number): void {
        const queryCount = document.getElementById('search-query-count');
        if (queryCount) queryCount.textContent = count === null ? '' : strings.search.resultCount(count);
        const filters = activeFilterCount(criteria);
        const badge = document.getElementById('search-filter-badge');
        if (badge) {
            badge.hidden = filters === 0;
            badge.textContent = filters ? String(filters) : '';
            if (filters) badge.setAttribute('aria-label', strings.searchFilters.activeCount(filters));
            else badge.removeAttribute('aria-label');
        }
        const show = document.getElementById('search-filters-show') as HTMLButtonElement | null;
        if (show) {
            show.textContent = shown ? strings.searchFilters.show(shown) : strings.searchFilters.none;
            show.disabled = shown === 0;
        }
        document.body.classList.toggle('search-active', hasSearchCriteria(criteria));
    },

    clearSearchFilters(): void {
        for (const id of ['filter-lastname', 'filter-place', 'filter-year-from', 'filter-year-to', 'filter-gender', 'filter-living']) {
            const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
            if (el) el.value = '';
        }
        this.toolbarSearchPicker?.clear();
        setFtTypes(null);
        TreeRenderer.setHighlight(null);
        const countEl = document.getElementById('search-result-count');
        if (countEl) countEl.textContent = '';
        this.applySearchFilter();
    },

    /**
     * Handle search results from URL parameter
     */
    handleSearchResults(results: import('../types.js').Person[], query: string): void {
        if (results.length === 0) {
            // No results - show info
            this.showAlert(`${strings.search.noResults}: "${query}"`, 'info');
        } else if (results.length === 1) {
            // Single result - auto focus and center
            TreeRenderer.setFocus(results[0].id);
            // Need to wait for render to complete before centering
            setTimeout(() => {
                ZoomPan.centerOnPerson(results[0].id);
                ZoomPan.highlightPerson(results[0].id);
            }, 100);
        } else {
            // Multiple results - show selection modal
            this.showSearchResultsModal(results, query);
        }
    },

    showSearchResultsModal(results: import('../types.js').Person[], query: string): void {
        // Use confirmation modal for search results
        // Fresh Cancel / OK pair — not whatever the last confirm left there.
        this.resetConfirmButtons();
        const modal = document.getElementById('confirmation-modal');
        const title = document.getElementById('confirm-title');
        const message = document.getElementById('confirm-message');
        const options = document.getElementById('confirm-options');
        const confirmBtn = document.getElementById('confirm-ok-btn');
        const cancelBtn = document.getElementById('confirm-cancel-btn');

        if (!modal || !title || !message || !options || !confirmBtn) return;

        title.textContent = strings.search.multipleResults;
        message.textContent = strings.search.selectPerson;

        // Build options from results
        options.innerHTML = '';
        for (const person of results.slice(0, 10)) {  // Max 10 in modal
            const birthYear = shownYear(person.birthDate);
            const opt = document.createElement('div');
            opt.className = 'confirm-option sel-opt';
            opt.dataset.selForm = 'tile';
            opt.innerHTML = `
                <input type="radio" name="search-result" value="${this.escapeHtml(person.id)}">
                <span>${this.escapeHtml(shownName(person, ''))} ${birthYear ? `(${this.escapeHtml(birthYear)})` : ''}</span>
            `;
            opt.onclick = () => {
                options.querySelectorAll('.confirm-option').forEach(o => o.classList.remove('selected'));
                opt.classList.add('selected');
                (opt.querySelector('input') as HTMLInputElement).checked = true;
            };
            options.appendChild(opt);
        }

        const close = () => {
            modal.classList.remove('active');
        };

        // Setup cancel button
        if (cancelBtn) {
            cancelBtn.onclick = close;
        }

        // Setup confirm button
        confirmBtn.onclick = () => {
            const selected = options.querySelector('input:checked') as HTMLInputElement;
            if (selected) {
                const personId = selected.value as PersonId;
                TreeRenderer.setFocus(personId);
                setTimeout(() => {
                    ZoomPan.centerOnPerson(personId);
                    ZoomPan.highlightPerson(personId);
                }, 100);
            }
            close();
        };

        // Close on overlay click
        modal.onclick = (e) => {
            if (e.target === modal) close();
        };

        // Results to a list › (spec 084 §4, §6): ALL the results, not only the ten shown; only where lists can change.
        const buttons = document.getElementById('confirm-buttons');
        if (buttons && !DataManager.listsReadOnly()) {
            const ids = results.map(p => p.id);
            const link = document.createElement('button');
            link.type = 'button';
            link.className = 'link-button search-to-list';
            link.setAttribute('aria-haspopup', 'menu');
            link.textContent = `${strings.search.toList} ›`;
            link.onclick = () => {
                const menu = openHeadMenu(link, '', '', listMenuEntries(this, ids, () => {
                    close();
                    this.showNewPersonList({ source: 'search', personIds: ids, name: strings.lists.save.searchName(query.trim()) });
                }, strings.search.newFromResults(ids.length), true));
                menu.setAttribute('aria-label', strings.search.toList);
            };
            buttons.prepend(link);
        }
        // Search everything › (spec 165 §2): the same query in the panel of all results of the tree.
        if (buttons && query.trim()) {
            const all = document.createElement('button');
            all.type = 'button';
            all.className = 'link-button search-everything';
            all.textContent = strings.search.ft.searchAll;
            all.onclick = () => {
                close();
                this.showFtResults(query.trim());
            };
            buttons.prepend(all);
        }

        modal.classList.add('active');
    },

    escapeHtml(text: string): string {
        // Must also escape quotes: callers interpolate into HTML attributes.
        return (text || '')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
});
