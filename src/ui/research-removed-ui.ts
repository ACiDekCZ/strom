/**
 * Whether a person comes back or goes (Strom Research `sync.removed`): a send
 * the research wrote asks it as a `fact: "PERSON"` conflict decidable by a
 * side. Two ways: the person removed by an earlier send of another window
 * and edited in this one (still here) — return to the tree or keep removed;
 * or removed here and edited elsewhere (not in this copy) — remove from the
 * tree or keep. One question per person (its fact conflicts go with it,
 * never a second one; asked again by a later send it is the same id), kept
 * until the research's status says it is decided. Decided by the research's
 * `conflict` link (it only asks to confirm); where there is none, its sides
 * and where it is decided. Once decided from this window, the research's
 * version loads: unasked when this window has nothing unsent (017 i), asked
 * first as any load over changes made here.
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import { TreeId, StromData, Person } from '../types.js';
import { TreeManager } from '../tree-manager.js';
import { LiveStatus, SyncPersonConflict, ResearchSendRecord, researchLinkMark } from '../research-link.js';
import { loadResearchCopy } from '../research-copy.js';
import { ResearchRemovedAsk, researchAutoState, patchResearchAutoState } from '../research-device.js';
import { conflictTakeovers, conflictsGoneThere, removedAskOpen, withoutAskedConflicts } from '../research-sync.js';
import { shownNameOrEmpty } from '../person-name.js';
import { uiModule } from './module.js';

/** The longest a question waits for a name read from the research (ms). */
const NAME_WAIT_MS = 5000;

/** The tree's person a research ref names. */
function personByRef(data: StromData | null | undefined, ref: string): Person | undefined {
    return data ? Object.values(data.persons ?? {}).find(p => !!p && p.refn?.trim() === ref) : undefined;
}

export const researchRemovedMethods = uiModule({
    /**
     * Take in the "comes back or goes" a written send asked (`data`: the state
     * sent): which way by whether the person is in that state, named from it
     * or from the research's version kept here (a person removed here). The
     * same question asked before (its id) is replaced, never listed twice; another
     * window's question about the same person stays a question of its own.
     */
    async researchTakeRemovedAsks(treeId: TreeId, asks: readonly SyncPersonConflict[], data: StromData, intake: string, at: string): Promise<void> {
        if (!asks.length) return;
        let copy: StromData | null = null;
        if (asks.some(a => !personByRef(data, a.person))) {
            try { copy = await loadResearchCopy(treeId); } catch { /* named by its number then */ }
        }
        const kept = researchAutoState(treeId).removedAsk ?? [];
        const next = kept.filter(k => !asks.some(a => a.id === k.id));
        for (const a of asks) {
            const here = personByRef(data, a.person);
            const known = here ?? personByRef(copy, a.person);
            const prior = kept.find(k => k.id === a.id);
            next.push({
                id: a.id, person: a.person, name: (known ? shownNameOrEmpty(known) : '') || prior?.name || '',
                way: here ? 'back' : 'remove', user: a.user, research: a.research, facts: a.facts,
                intake: intake || prior?.intake || '', at, ...(prior?.taken ? { taken: prior.taken } : {}),
            });
        }
        patchResearchAutoState(treeId, { removedAsk: next.slice(-20) });
    },

    /**
     * Someone removed here whom neither the tree nor the kept copy of the research's version has (a copy not kept,
     * a person of another window): named from the version the research has now, which still holds them (1224).
     */
    async researchNameRemovedAsks(treeId: TreeId): Promise<void> {
        const nameless = (): ResearchRemovedAsk[] => this.researchRemovedAsks(treeId).filter(a => !a.name && !a.taken);
        if (!nameless().length || DataManager.getCurrentTreeId() !== treeId) return;
        const named = this.researchVersionRead(false).then(version => {
            if (!version || TreeManager.getTreeMetadata(treeId)?.research?.id !== version.header.treeId) return;
            const names = new Map(nameless().map(a => [a.id, personByRef(version.data, a.person)] as const));
            patchResearchAutoState(treeId, { removedAsk: this.researchRemovedAsks(treeId).map(a => {
                const p = names.get(a.id);
                return p ? { ...a, name: shownNameOrEmpty(p) } : a;
            }) });
        }).catch(() => { /* named by its number then */ });
        // The question never waits long for it.
        await Promise.race([named, new Promise(done => setTimeout(done, NAME_WAIT_MS))]);
    },

    /** The "comes back or goes" still open for a tree. */
    researchRemovedAsks(treeId: TreeId): ResearchRemovedAsk[] {
        return researchAutoState(treeId).removedAsk ?? [];
    },

    /** The conflicts asked as "comes back or goes" (the PERSON ones and their persons' facts): not among the conflicts to decide. */
    researchRemovedAskIds(treeId: TreeId): Set<string> {
        return new Set(this.researchRemovedAsks(treeId).flatMap(a => [a.id, ...a.facts]));
    },

    /** Sends' records of a tree without what is asked as "comes back or goes". */
    researchWithoutRemovedAsks(treeId: TreeId, records: readonly ResearchSendRecord[]): ResearchSendRecord[] {
        return withoutAskedConflicts(records, this.researchRemovedAskIds(treeId));
    },

    /**
     * Tell the "comes back or goes" a send just asked: by hand the question at
     * once (the first person; the others from the state block), by itself a
     * toast that stays, with Decide.
     */
    async tellResearchRemovedAsks(treeId: TreeId, auto: boolean): Promise<void> {
        await this.researchNameRemovedAsks(treeId);
        const asks = this.researchRemovedAsks(treeId).filter(a => !a.taken);
        if (!asks.length || DataManager.getCurrentTreeId() !== treeId) return;
        const k = strings.conflict.person;
        if (!auto) {
            await this.showResearchRemovedAsk(treeId, asks[0].id);
            return;
        }
        const a = asks[0];
        const name = a.name || a.person;
        this.showToast(a.way === 'back' ? k.backToast(name) : k.removeToast(name), Infinity, {
            closable: true, action: { label: k.decide, run: () => { void this.showResearchRemovedAsk(treeId, a.id); } },
        });
    },

    /**
     * The question for one person (the first open one without an id): its
     * two sides as the research words them, the choices as links into the
     * research — or, with no such link here, where it is decided.
     */
    async showResearchRemovedAsk(treeId: TreeId, id?: string): Promise<void> {
        await this.researchNameRemovedAsks(treeId);
        const asks = this.researchRemovedAsks(treeId);
        const a = (id ? asks.find(x => x.id === id) : undefined) ?? asks.find(x => !x.taken) ?? asks[0];
        if (!a || DataManager.getCurrentTreeId() !== treeId) return;
        const k = strings.conflict;
        const p = k.person;
        const back = a.way === 'back';
        const sides = [`${k.sideApp}: ${a.user || k.empty}`, `${k.sideResearch}: ${a.research || k.empty}`].join('\n');
        const take = (side: 'user' | 'research') => this.activeResearchLink('conflict', { conflict: a.id, conflictDo: 'decide', take: side });
        const viaLink = this.researchLinkAvailable('conflict') && !!take('user');
        const message = [back ? p.backAsk : p.removeAsk, sides, viaLink ? k.linkNote : k.remote].join('\n\n');
        // Either side is decided in the research's terminal: the mark of its link.
        const research = researchLinkMark('conflict', { conflictDo: 'decide' }) !== 'none';
        const choices = viaLink
            ? [{ id: 'user', label: back ? p.backTake : p.removeTake, research }, { id: 'research', label: back ? p.backKeep : p.removeKeep, research }]
            : [];
        const pick = await this.showChoice(message, back ? p.backTitle : p.removeTitle, choices, undefined,
            { subtitle: a.name || a.person, cancelLabel: viaLink ? k.later : p.close });
        if (pick !== 'user' && pick !== 'research') return;
        const url = take(pick);
        if (!url) return;
        // Asked from this window: its version loads once the research has it decided.
        patchResearchAutoState(treeId, { removedAsk: this.researchRemovedAsks(treeId).map(x => x.id === a.id ? { ...x, taken: pick } : x) });
        this.launchResearchLink(url, 'terminal');
        this.refreshResearchSyncUi();
    },

    /**
     * The research's status says which are decided: those go (their way
     * there, its version, is this tree's next load). One decided from this
     * window loads that version — the question ends where it was asked.
     */
    researchNoteRemovedSettled(treeId: TreeId, status: LiveStatus): void {
        const asks = this.researchRemovedAsks(treeId);
        if (!asks.length || !status.sends) return;
        // The person back by Undo and sent: the research closes the question by itself and lists it nowhere.
        const gone = new Set(conflictsGoneThere(asks.map(a => a.id), status));
        const done = asks.filter(a => removedAskOpen(a, status.sends) === false || gone.has(a.id));
        if (!done.length) return;
        const left = asks.filter(a => !done.includes(a));
        patchResearchAutoState(treeId, { removedAsk: left.length ? left : undefined });
        this.refreshResearchSyncUi();
        // Its version after the poll that saw it decided (a load asks the bridge, which would wait for this poll).
        if (done.some(a => a.taken) && DataManager.getCurrentTreeId() === treeId) {
            setTimeout(() => { if (DataManager.getCurrentTreeId() === treeId) void this.researchLoadRemovedDecided(treeId); }, 0);
        }
    },

    /**
     * The research's version after a "comes back or goes" decided from this
     * window (017 i): nothing here unsent — the tree is the research's version,
     * or what was sent and written there, nothing left unwritten — it loads
     * without asking (a backup first, "Restore the state before loading").
     * Anything else asks as any load: changes made here since, what the last
     * send left unwritten, a value here an open conflict there would replace.
     */
    async researchLoadRemovedDecided(treeId: TreeId): Promise<void> {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link || DataManager.getCurrentTreeId() !== treeId) return;
        const fps = this.researchSyncFingerprints(treeId, link);
        const sent = link.sent;
        const nw = researchAutoState(treeId).notWritten;
        const leftUnwritten = !!nw && nw.fingerprint === sent?.fingerprint && nw.items.length + nw.unexplained > 0;
        const nothingUnsent = fps.matchesBase || (!!sent && sent.state === 'written' && fps.current === sent.fingerprint && !leftUnwritten);
        if (nothingUnsent && !DataManager.isViewMode()) {
            const version = await this.researchVersionRead(true);
            if (DataManager.getCurrentTreeId() !== treeId) return;
            if (version && !conflictTakeovers(DataManager.getData(), this.researchVersionAsLoaded(version.data)).length) {
                if (!await this.ensureLocalUnlocked()) return;
                await this.applyResearch(version.data, version.header, { force: true, ...(version.header.head ? { head: version.header.head } : {}) });
                // An edit form open meanwhile shows the version loaded.
                this.syncPersonFormWithData();
                return;
            }
        }
        await this.researchLoadNewer();
    },
});
