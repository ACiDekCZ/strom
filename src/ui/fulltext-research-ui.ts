/**
 * The research in the search of the tree (spec 165 §7): when it is asked and what its rows open. It is asked only
 * through the bridge of the open tree's research, when that bridge answers now and says `find`; never on a device
 * of the home network (the gateway refuses `/find`: its tree protects the living), never in view mode (spec 153:
 * no research action), never in a window without its own bridge (a satellite) — then the group "In the research"
 * is simply not there, nothing said. A row opens where it is: a task in the overview's Queue, a waiting task in
 * "Awaiting action", a house's story or history on the house's page (all in the app, no mark); any other record in
 * the research's terminal (`open&show=<ID>`), the line of its files as `open&grep=<query>` (the terminal mark).
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import { findFeature, parseLiveBridge } from '../research-link.js';
import { isBridgelessWindow, storedResearchBridge } from '../research-device.js';
import { houseTitle } from '../houses.js';
import type { FindRow } from '../research-find.js';
import type { PickerFtResearch } from '../person-picker.js';
import { uiModule } from './module.js';
import { lastBridgeStatus } from './research-sync-ui.js';

/** The marks under which switching the research on here lets the search ask it (spec 172 §8). */
const OFF_KINDS: ReadonlySet<string> = new Set(['off', 'starting', 'failed', 'old']);

export const fulltextResearchMethods = uiModule({
    /** The bridge's address when the search of the tree may ask the research now; null: no group, quietly. */
    ftResearchBase(): string | null {
        if (DataManager.isBrowse() || isBridgelessWindow()) return null;
        const id = this.activeResearchId()?.toLowerCase();
        if (!id || !this.researchBridgeUp(id)) return null;
        if (!findFeature(this.researchStatusOf(id)?.features)) return null;
        return parseLiveBridge(storedResearchBridge(id)?.base)?.base ?? null;
    },

    /**
     * The search of the tree finds in the tree alone because the research here is off (spec 172 §8): the mark
     * "Research off · Switch on" is shown. Not while it runs, not for a research known not to search (`find`),
     * not where it could not be asked anyway (a device, another computer, view mode, a window without a bridge).
     */
    ftResearchOff(): boolean {
        if (this.ftResearchBase()) return false;
        const treeId = DataManager.getCurrentTreeId() ?? '';
        const state = treeId ? this.researchLiveBadgeState(treeId) : null;
        if (!state || !OFF_KINDS.has(state.kind)) return false;
        // What it said last in this page (nothing said: a research that switches on here searches).
        const status = this.researchStatusOf(state.researchId) ?? lastBridgeStatus(state.researchId);
        return !status || findFeature(status.features);
    },

    /** The line "Searching the tree only." with the mark (spec 172 §8); '' when the research is not off. */
    ftResearchOffHtml(): string {
        if (!this.ftResearchOff()) return '';
        const F = strings.search.ft;
        const slot = this.researchLiveBadgeSlotHtml(DataManager.getCurrentTreeId() ?? '', F.researchOff, { inline: true });
        return `<span>${this.escapeHtml(F.treeOnly)}</span>${slot}`;
    },

    /** The tree's house of a research's house key (`<town>|<number>`), with its title; null: the tree does not know it. */
    ftResearchTreeHouse(key: string): { id: string; title: string } | null {
        const house = this.treeHouseOf(key);
        return house ? { id: house.id, title: houseTitle(house) } : null;
    },

    /** Open a row of the research where it is (spec 165 §7). */
    openFtResearchHit(row: FindRow, _query: string): void {
        const hit = row.hit;
        if (row.treeHouse) {
            this.openHouse(row.treeHouse.id, undefined, { section: hit.field === 'story' ? 'story' : 'timeline' });
            return;
        }
        if (hit.type === 'task' && hit.waiting) {
            this.openResearchOverview({ showWaiting: true });
            return;
        }
        if (hit.type === 'task') {
            this.openQueueSearch(hit.id);
            return;
        }
        const url = this.activeResearchLink('open', { show: hit.id });
        if (url) void this.launchResearchLink(url, 'terminal');
    },

    /** "In the research files: n lines › strom grep": the research's terminal searches its files for the query. */
    openFtResearchFiles(query: string): void {
        const url = this.activeResearchLink('open', { grep: query });
        if (url) void this.launchResearchLink(url, 'terminal');
    },

    /** What the toolbar's list and the panel of all results need to ask the research. */
    ftResearchHost(): PickerFtResearch {
        return {
            base: () => this.ftResearchBase(),
            treeHouse: (key) => this.ftResearchTreeHouse(key),
            open: (row, query) => this.openFtResearchHit(row, query),
            openFiles: (query) => this.openFtResearchFiles(query),
            offLine: () => this.ftResearchOffHtml(),
        };
    },
});
