/**
 * Where a research tree stands with its research (Strom Research 1.12+):
 * in sync, changes the research does not have, sent and waiting in its inbox,
 * a newer version there, the bridge not running, a send refused or discarded.
 * Pure: the UI feeds it what it knows and shows the one state that matters most.
 */

import { ResearchLink, ResearchSend, ResearchSendMode, Source, StromData, Person, PersonId, ResearchConflict, ResearchWriteHeld } from './types.js';
import { ResearchInbox, LiveIntake, ResearchSendRecord, SyncAsk, SyncReply, SyncNotWritten, SyncPersonConflict, isDeletedAsk, LiveStatus, SYNC_BASE_FEATURE, WAITING_GROUPS_FEATURE } from './research-link.js';
import { DECIDE_HERE_FEATURE } from './research-decide.js';
import type { NotWrittenItem } from './research-changes.js';
import { SHARED_NUMBER_CODE, sharedFactsOf } from './shared-number.js';
import { ResearchHeldConflicts, trimHeldConflicts } from './research-device.js';
import { hasEntryFields } from './source-location.js';

/**
 * A send the research wrote vouches for its version (that version holds
 * everything the send carried) only when something was written and no
 * conflict was left: then the version may replace the tree without asking.
 * "Nothing written" may mean the research reads the copy's values as removed
 * there (a send taken back since, finding 35); a conflict keeps the research's
 * value in place of the user's (finding 29) — loading those over the tree
 * would drop the user's values without a word.
 */
export function researchSendVouches(sent: ResearchSend | undefined): boolean {
    return !!sent && sent.state === 'written' && (sent.changes !== 0 || !!sent.repeat) && !((sent.conflicts ?? 0) > 0);
}

/** Did `sent` go (written, or waiting to be) after the research's version was loaded here, with something to write (or over one that had)? */
function changedSinceLoad(sent: ResearchSend, syncedAt: string): boolean {
    if ((sent.changes === 0 && !sent.over) || (sent.state !== 'written' && sent.state !== 'pending')) return false;
    const sentAt = Date.parse(sent.at);
    const loadedAt = Date.parse(syncedAt);
    return !(Number.isFinite(sentAt) && Number.isFinite(loadedAt) && sentAt < loadedAt);
}

/**
 * The research's version loaded here is still what the research holds of this
 * tree: no send written (or waiting to be) since it was loaded. Its version
 * is no longer loaded after a write (only when asked), so once a send changed
 * something there, the tree going back to the old values is a change to send —
 * compared with the copy sent, never with the version before it (V-A). A later
 * send that wrote nothing changes nothing about it (`over`, 1222): something
 * added, sent, sent again and then deleted is a deletion to send.
 */
export function researchBaseStands(link: Pick<ResearchLink, 'sent' | 'syncedAt'>): boolean {
    const sent = link.sent;
    if (!sent || sent.state === 'undone') return true;
    return !changedSinceLoad(sent, link.syncedAt);
}

/** What a new send of the state `fingerprint` keeps of the tree's sends before it (ResearchSend.over, repeat). */
export function researchSendAfter(link: Pick<ResearchLink, 'sent' | 'syncedAt' | 'fingerprint'>, fingerprint: string): Pick<ResearchSend, 'over' | 'repeat'> {
    const before = link.sent;
    if (!before) return {};
    const over = !researchBaseStands(link) && (!!before.over || before.fingerprint !== link.fingerprint);
    const repeat = researchSendVouches(before) && before.fingerprint === fingerprint;
    return { ...(over ? { over: true as const } : {}), ...(repeat ? { repeat: true as const } : {}) };
}

/**
 * Why the research refused a send, in the app's words: by the stable `code`
 * of its `/sync` reply (`tree.large`, `tree.foreign` …), looked up in `words`
 * (strings.sync.refusedCodes). Its own sentence (`error`) is in the
 * research's language and never put into the app's; a code the app does not
 * know (a newer research) says no reason here: the generic words and the
 * technical details stand.
 */
export function syncRefusalReason(code: string, words: Readonly<Record<string, string>>): string {
    return code && Object.prototype.hasOwnProperty.call(words, code) ? words[code] : '';
}

/**
 * How changes go for a tree newly tied to a research, and the choice marked
 * recommended: an archive (or a research waiting for its agent) writes them
 * by itself, nobody there to review a send; with an agent by hand, a preview
 * first. A tie that has a choice keeps it (audit 017 a-D5).
 */
export function newTieSendMode(agentless: boolean): ResearchSendMode {
    return agentless ? 'auto' : 'manual';
}

export type ResearchSyncKind =
    | 'none' | 'inSync' | 'written' | 'unsent' | 'sentPending' | 'newer' | 'unsentAndNewer' | 'waitThenLoad'
    | 'bridgeDown' | 'unsentBridgeDown' | 'refused' | 'rejected' | 'safari'
    // Another window of this browser saved the tree since this one read it:
    | 'stale'
    // Sending by itself (ResearchLink.sendMode 'auto', the default):
    | 'autoWaiting' | 'sending' | 'autoBridgeDown' | 'autoPaused'
    // One-time notices:
    | 'switched' | 'offerAuto' | 'autoIntro'
    // Written, with conflicts left, and the research's version (their values in those places) not loaded:
    | 'writtenConflicts'
    // Data protection (3.9), over the state of the sends: the last send left changes unwritten; changes piled up
    // out of "only load" (nothing goes before the preview); the research's version loaded lately; only loading.
    | 'notWritten' | 'piled' | 'loaded' | 'off'
    // The last send was written with nothing taken, and the tree still differs from the research's version (N38).
    | 'notTaken'
    // Writes wait for something in the research (sealed elsewhere, files not downloaded, a full disk; 017 U7).
    | 'writeHeld'
    // A send left unfinished (being written, or "send, then load") and the research not running: it waits, no spinner (1216).
    | 'sendWaits';

export interface ResearchSyncInput {
    /** The tree's tie to its research (none: not a research tree). */
    link: ResearchLink | undefined;
    /** The research said at least once what it takes (`accepts`): the new behaviour is on. */
    capable: boolean;
    /** The research row is offered here (a computer, links not switched off). */
    shown: boolean;
    /** The tree equals what the research last gave it (fingerprint like link.fingerprint). */
    matchesBase: boolean;
    /** Something was added, changed or taken off that the fingerprint does not count (a file, a house's name, a list …) and the research was not told (files-told.ts). */
    untold?: boolean;
    /** Files taken off here that the research still holds, no reason said (filesNotTaken): never in step. */
    filesLeft?: boolean;
    /** The tree's content fingerprint now (format of a send). */
    current: string;
    /** The bridge answered lately. */
    bridgeUp: boolean;
    /**
     * The bridge was asked in this page and does not run (or does not answer; not merely busy): a send left
     * unfinished waits for it, never a spinner without end (1216). Not asked yet: as before.
     */
    bridgeDown?: boolean;
    /** Safari: it never reaches the bridge. */
    safari: boolean;
    /** The research's head as last seen ('' = unknown). */
    remoteHead: string;
    /** The research's head right after the last send it wrote: that version is this tree's own, not newer. */
    ownHead?: string;
    /**
     * The research's head is the version of a decision made here whose loading is on its way (spec 174 U4 K1.5): not
     * a newer version meanwhile — the state stays as it was until the load ends (loaded, or left for later).
     */
    ownLoading?: boolean;
    /** Another window saved the tree since this one read it: nothing of it may be sent. */
    stale?: boolean;
    /** Changes go by themselves (sendMode 'auto'). */
    auto?: boolean;
    /** Nothing is sent (sendMode 'off'): changes stay in the app, the research's version loads when asked. */
    sendOff?: boolean;
    /** The research is an archive (no agent). */
    archive?: boolean;
    /** A send of this tree is on its way. */
    sending?: boolean;
    /** The quiet time ran out and the bridge was not there to take the changes. */
    autoDue?: boolean;
    /** The last send the research wrote (it outlives loading the new version). */
    written?: { at: string; changes: number | null; conflicts: number } | null;
    /** The research's version, read but not loaded, would take over values where conflicts are open (finding 40). */
    heldConflicts?: boolean;
    /** A send of this tree still has conflicts open in the research (its `/status.sends`), the last one or an earlier. */
    openConflicts?: boolean;
    /** The research switched between agent and archive since the user last saw it. */
    switched?: boolean;
    /** Sending by itself is offered (once): sent by hand, written a few times, not answered yet. */
    offerDue?: boolean;
    /** "Changes now go by themselves" is due as a block (no toolbar mark at this width). */
    introDue?: boolean;
    /** The last send was written with changes the research did not write (it stays the state until the next send). */
    notWritten?: boolean;
    /** Its list was seen ("What was written" opened): a newer version of the research outranks it (it may have settled them). */
    notWrittenSeen?: boolean;
    /** Out of "only load" with changes made meanwhile: the first send goes through the preview (link.previewDue). */
    piled?: boolean;
    /** The research's version was loaded within the hour and nothing edited since ("Restore the state before loading"). */
    loaded?: boolean;
    /** The research's status says writes would not go now (sealed elsewhere, files not downloaded; 017 U7). */
    held?: ResearchWriteHeld | null;
}

export interface ResearchSyncState {
    kind: ResearchSyncKind;
    /** The state without the one-time notices (what the toolbar mark shows). */
    core: ResearchSyncKind;
    /** The send shown (sentPending / waitThenLoad / rejected / sending). */
    sent?: ResearchSend;
    /** Why the bridge refused (refused / autoPaused). */
    reason?: string;
    /** The research switched mode and the user has not said "Got it": said beside this state (it outranks the notice). */
    switchedNote?: boolean;
    /** What holds the writes (writeHeld): from the refusal of a send, or said ahead by the status (`ahead`). */
    held?: ResearchWriteHeld;
    /** writeHeld said by the status before any send (no refusal yet). */
    ahead?: boolean;
}

/**
 * The one state to show, by priority (ZADANI_DEV_archiv-a-automatika 1.2, ZADANI_DEV_ochrana-dat-vyzkum 6):
 * the states of the sends, then over them what data protection adds (the toolbar keeps `core`).
 */
export function researchSyncState(input: ResearchSyncInput): ResearchSyncState {
    const st = sendsState(input);
    const k = st.kind;
    if (k === 'none') return st;
    // Not written: before every state but what has to come first (nothing may be sent, a send taken back, a send on its way).
    // A newer version of the research once the list was seen: that version to load (the research may have settled
    // what it did not write); not seen yet, the block offers to load it beside the list (its core stays `newer`).
    if (input.notWritten && input.link?.sent?.state === 'written' && !(k === 'newer' && input.notWrittenSeen)
        && !['safari', 'stale', 'unsentAndNewer', 'rejected', 'sending', 'writeHeld'].includes(k)) return { ...st, kind: 'notWritten' };
    if (input.piled && (k === 'unsent' || k === 'unsentBridgeDown' || k === 'autoWaiting')) return { ...st, kind: 'piled' };
    const quiet = k === 'inSync' || k === 'written';
    if (input.loaded && (quiet || k === 'offerAuto')) return { ...st, kind: 'loaded' };
    if (input.sendOff && quiet) return { ...st, kind: 'off' };
    return st;
}

function sendsState(input: ResearchSyncInput): ResearchSyncState {
    const { link } = input;
    if (!link || !input.capable || !input.shown) return { kind: 'none', core: 'none' };
    // A switch of mode is said beside a state of the sends, never in its place (A2 of the rc.19 round):
    // what was taken back, not written or left in conflict stays in sight. Alone, it is the block.
    const notice = (core: ResearchSyncState): ResearchSyncState => {
        if (input.switched) return { ...core, switchedNote: true };
        return core;
    };
    // Safari never reaches the bridge: nothing goes by itself and nothing can be sent.
    if (input.safari) return notice({ kind: 'safari', core: 'safari' });
    // A stale copy is never sent: before anything else, the reload that brings it up to date.
    if (input.stale) return { kind: 'stale', core: 'stale' };
    const auto = !!input.auto;
    const sent = link.sent;
    const st = (kind: ResearchSyncKind, extra: Partial<ResearchSyncState> = {}): ResearchSyncState =>
        notice({ kind, core: kind, ...extra });
    // What the research does not have: changed since its version and not the state sent.
    const unsent = !input.sendOff && (!!input.untold || (!input.matchesBase && input.current !== sent?.fingerprint));
    // Moved on since the version loaded here; "newer" (to load) only past the research's own write of
    // this tree's send — that one is nothing new (its version loads only when the user asks).
    const moved = !!input.remoteHead && !!link.head && input.remoteHead !== link.head;
    const newer = moved && input.remoteHead !== input.ownHead && !input.ownLoading;
    // A send the research took back waits for the user before anything else goes: a copy sent now
    // would carry what was taken back and write it there again (finding 43).
    if (sent?.state === 'undone') return st('rejected', { sent });
    if (unsent && newer && input.bridgeUp) return st('unsentAndNewer');
    if (sent?.state === 'discarded') return st('rejected', { sent });
    // Refused for what the research has to settle first: its sentence, the edits waiting (never sent again by itself).
    if (link.refused?.held) return st('writeHeld', { held: link.refused.held, reason: link.refused.reason });
    if (link.refused) return st(auto ? 'autoPaused' : 'refused', { reason: link.refused.reason });
    // Said by the status before sending: nothing would be written now (a newer version to load stays first).
    if (input.held && !input.sendOff && !input.sending && sent?.state !== 'pending' && (unsent || !newer)) {
        return st('writeHeld', { held: input.held, ahead: true });
    }
    if (unsent && auto && input.autoDue && !input.bridgeUp && !input.sending) return st('autoBridgeDown');
    if (unsent && !auto) return st(input.bridgeUp ? 'unsent' : 'unsentBridgeDown');
    // A send left unfinished (being written, or "send, then load") while the research does not run: it waits for
    // the research, no spinner — its answer is asked once the research runs (1216).
    const leftWaiting = !input.sending && !!input.bridgeDown && sent?.state === 'pending' && (!!sent.writing || !!input.archive || !!sent.thenLoad);
    // The research writing a send (a 202, an archive) is "sending", never "waiting for you".
    if (input.sending || (sent?.state === 'pending' && (sent.writing || input.archive) && !leftWaiting)) return st('sending', sent ? { sent } : {});
    if (leftWaiting) return st('sendWaits', { sent });
    if (unsent) return st('autoWaiting');
    if (sent?.state === 'pending' && sent.thenLoad) return st('waitThenLoad', { sent });
    if (sent?.state === 'pending') return st('sentPending', { sent });
    // Its version holds the research's values where the conflicts are: not "a newer version" to load,
    // the conflicts to decide (finding 40); loading it stays possible, asked.
    // Also after a later send that left none: the version still holds them (finding 40).
    // And while an earlier send's conflicts stay open there, after a later send that left none (R7 of the N1 round).
    if (moved && ((sent?.state === 'written' && (sent.conflicts ?? 0) > 0) || input.heldConflicts || input.openConflicts)) return st('writtenConflicts', sent ? { sent } : {});
    // Loading it needs the bridge: not running or stuck, only that is said (N4 of the final round).
    if (newer && input.bridgeUp) return st('newer');
    // The research took nothing of the last send and the tree is still that state, apart from its version:
    // what it lacks is still here, never "in sync" (N38). Not sent again by itself — the same copy would
    // bring the same answer; an edit makes it a new send, Send tries it again.
    if (!input.sendOff && sent?.state === 'written' && input.current === sent.fingerprint
        && (input.filesLeft || (sent.changes === 0 && !sent.repeat && !input.matchesBase))) {
        return st('notTaken', { sent });
    }
    const quiet: ResearchSyncState = !input.bridgeUp
        ? { kind: 'bridgeDown', core: 'bridgeDown' }
        : input.written ? { kind: 'written', core: 'written' } : { kind: 'inSync', core: 'inSync' };
    if (input.switched) return { ...quiet, kind: 'switched' };
    if (!auto && !input.sendOff && input.offerDue) return { ...quiet, kind: 'offerAuto' };
    if (auto && input.introDue) return { ...quiet, kind: 'autoIntro' };
    return quiet;
}

/**
 * A write of this app that leaves the tree as it is (the family's material:
 * assign, hide, a file sent) moved the research's head to `after`. `parent`:
 * the head the research wrote it on, as its answer says (it alone is sure —
 * nothing of anyone else's came in between); without it, `asked`: the head
 * the research said right before the write. Which head of the tie takes the
 * new one: the version the tree builds on ('base'), the tree's own last write
 * ('own'), or none — the tree was not in step with the research before the
 * write (a change made elsewhere meanwhile, by its agent or in a terminal,
 * is still said as a newer version), or nothing moved.
 */
export function ownWriteHeadTarget(link: Pick<ResearchLink, 'head' | 'sent'>, asked: string, after: string, parent = ''): 'base' | 'own' | null {
    const before = parent || asked;
    if (!before || !after || before === after) return null;
    if (link.head && link.head === before) return 'base';
    if (link.sent?.state === 'written' && link.sent.ownBase && link.sent.replyHead === before) return 'own';
    return null;
}

/** States that light the dot on ⋯ (the user has something to do). */
export function researchSyncWantsAttention(kind: ResearchSyncKind): boolean {
    return kind === 'unsentBridgeDown' || kind === 'newer' || kind === 'unsentAndNewer'
        || kind === 'refused' || kind === 'rejected' || kind === 'autoPaused' || kind === 'autoBridgeDown'
        || kind === 'switched' || kind === 'stale' || kind === 'writtenConflicts' || kind === 'notWritten' || kind === 'writeHeld';
}

/** A changes-not-sent state (the ⋯ label and the data window say so). */
export function researchSyncUnsent(kind: ResearchSyncKind): boolean {
    return kind === 'unsent' || kind === 'unsentBridgeDown' || kind === 'unsentAndNewer' || kind === 'autoBridgeDown' || kind === 'notTaken';
}

/** "Send, then load" waits at most this long. */
export const THEN_LOAD_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** A send this recent is in the research's list of sends (it keeps a week's) when it has it at all. */
const UNLISTED_RECENT_MS = 24 * 60 * 60 * 1000;

/** A send closes this much before the research's intake time still counts as written by it (clock skew). */
const INTAKE_SKEW_MS = 5000;

/** What became of a pending send (see pendingSendFate). */
export interface SendFate {
    state: 'pending' | 'written' | 'discarded';
    /** When the user decided in the research ('' = unknown). */
    at: string;
    /** The user's words when discarding. */
    reason: string;
    /** "Nothing new": the research already had it all (0 changes). */
    nothing: boolean;
    /** Conflicts the write left, still open (null: not said), and whom they are about (research refs). */
    conflicts?: number | null;
    conflictPersons?: string[];
    /** Discarded because the research could not write it (`failed`). */
    failed?: boolean;
    /** Why it could not (`failed`): the research's stable code, said in the app's words; absent = not said. */
    reasonCode?: string;
    /** Written as a newer send of this tree that replaced this one (not this window's state). */
    inherited?: boolean;
    /** Still pending: the research's tries so far (busy, it tries again by itself); null: none said. */
    tries?: number | null;
    /**
     * The research lists its sends and none of them, nor its inbox, has this one, and nothing was written there
     * since (it stopped before it took it in): to go once more, never "discarded" (1216).
     */
    unknown?: boolean;
}

/**
 * What became of a pending send, from the research's status. Its own record
 * first (`sends`, found by the mark the /sync reply gave; a send replaced by a
 * newer one of the same app tree follows that one); without it, the inbox: still
 * there, written (an intake as new as the send, or the head moved without any
 * intake said), or discarded. Null: unknown (an older research).
 */
export function pendingSendFate(
    sent: ResearchSend,
    appTreeId: string,
    researchId: string,
    status: { inbox: ResearchInbox | null; head: string; lastIntake: LiveIntake | null; sends?: ResearchSendRecord[] | null }
): SendFate | null {
    const fate = (state: SendFate['state'], at = '', reason = '', nothing = false): SendFate => ({ state, at, reason, nothing });
    const ours = (tree: string): boolean => tree === appTreeId || tree === researchId;
    // Listed sends without this one, where the list would hold it (it keeps the latest: one older than this send
    // is there, or none at all and this one is of today): the research does not know it, unless something was
    // written there since.
    let unlisted = false;
    if (status.sends && sent.intake) {
        let rec = status.sends.find(r => r.intake === sent.intake);
        const sentAt = Date.parse(sent.at);
        unlisted = !rec && Number.isFinite(sentAt) && (status.sends.some(r => Date.parse(r.at) < sentAt)
            || (status.sends.length === 0 && Date.now() - sentAt < UNLISTED_RECENT_MS));
        let hops = 0;
        const sends = status.sends;
        const newerOfOurs = (from: ResearchSendRecord): ResearchSendRecord | undefined => sends
            .filter(r => ours(r.tree) && r.intake !== from.intake && r.at >= from.at)
            .sort((a, b) => (a.at < b.at ? 1 : -1))[0];
        // Not listed, but a newer send of this tree is: a send carries the whole tree, so that one tells (as replaced) —
        // never "discarded" because a slow or crowded list no longer names this one (1216).
        if (!rec && Number.isFinite(sentAt)) {
            const newer = sends.filter(r => ours(r.tree) && Date.parse(r.at) > sentAt).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
            if (newer) { rec = newer; hops++; unlisted = false; }
        }
        // Replaced by a newer send of this tree: that one tells.
        for (let hop = 0; rec?.state === 'replaced' && hop < 5; hop++) {
            hops++;
            const from: ResearchSendRecord = rec;
            const next = newerOfOurs(from);
            // Replaced, the newer one not listed (yet): still on its way, never "discarded" (1216).
            if (!next) return { ...fate('pending'), tries: from.tries };
            rec = next;
        }
        if (rec) {
            if (rec.state === 'pending' || rec.state === 'replaced') return { ...fate('pending'), tries: rec.tries };
            // Another send of this tree (another window) stands for this one: not our state.
            const inherited = hops > 0 && rec.sent !== sent.fingerprint ? { inherited: true } : {};
            // Taken back afterwards: written first (the undo is noticed on its own, see the UI).
            if (rec.state === 'written' || rec.state === 'undone') {
                return { ...fate('written', rec.decidedAt), conflicts: rec.conflicts, conflictPersons: rec.conflictPersons, ...inherited };
            }
            if (rec.state === 'nothing') return { ...fate('written', rec.decidedAt, '', true), ...inherited };
            if (rec.state === 'failed') return { ...fate('discarded', rec.decidedAt, rec.reason), failed: true, ...(rec.reasonCode ? { reasonCode: rec.reasonCode } : {}) };
            return fate('discarded', rec.decidedAt, rec.reason);
        }
    }
    if (!status.inbox && !unlisted) return null;
    // The research keeps one send per app tree (`_STROM_APP_TREE`); an entry
    // keyed by the research's id comes from a send that did not name the tree.
    const waiting = !!status.inbox?.trees.some(t => t.sent === sent.fingerprint && ours(t.tree));
    if (waiting) return fate('pending');
    const sentAt = Date.parse(sent.at);
    const intakeAt = status.lastIntake ? Date.parse(status.lastIntake.at) : NaN;
    if (Number.isFinite(intakeAt) && Number.isFinite(sentAt) && intakeAt >= sentAt - INTAKE_SKEW_MS) return fate('written', status.lastIntake!.at);
    if (!status.lastIntake && sent.head && status.head && status.head !== sent.head) return fate('written');
    // A research that lists its sends says a discard in its record: gone from the inbox without one is not
    // known to be discarded — it goes once more, as one the research did not take (1216).
    return unlisted || status.sends ? { ...fate('pending'), unknown: true } : fate('discarded');
}

// ==================== WHAT A SEND DID NOT WRITE ====================

/** What of a send's answer is kept as not written (`ResearchAutoState.notWritten`) and how it is told. */
export interface ReplyNotWritten {
    /** The items kept (at most 50): the listed ones (taken back left out), then the skipped ones with a code. */
    items: NotWrittenItem[];
    /** How many were not written in all (0: nothing to keep; a send not written at once: 0). */
    count: number;
    /** Changes it counted but neither wrote nor named. */
    unexplained: number;
    /**
     * Nothing written and changes named (`sync.notWritten.codes`): "The research did not take N changes"
     * in place of "nothing new" and of "Written 0, not written N".
     */
    notTaken: boolean;
    /** Skipped changes told apart, as before ("skipped N"): all of them, or with codes those without one. */
    skippedApart: number;
}

const keptItem = (n: SyncNotWritten, why: string, sourceId: string, sourceIdOf?: (xref: string) => string): NotWrittenItem => {
    const citeIds = sourceIdOf && n.cites?.some(c => c.startsWith('@')) ? n.cites.map(c => c.startsWith('@') ? sourceIdOf(c) : '') : [];
    return {
        person: n.person, fact: n.fact, why, ...(n.kind ? { kind: n.kind } : {}), ...(why === 'removed' && n.removedBy ? { removedBy: n.removedBy } : {}),
        ...(n.name ? { name: n.name } : {}), ...(n.family ? { family: n.family } : {}),
        ...(n.source ? { source: n.source } : {}), ...(sourceId ? { sourceId } : {}), ...(n.place ? { place: n.place } : {}),
        ...(n.code ? { code: n.code } : {}), ...(Object.keys(n.params).length ? { params: n.params } : {}),
        ...(n.cites?.length ? { cites: n.cites } : {}), ...(citeIds.some(Boolean) ? { citeIds } : {}),
    };
};

/** A skipped change with a code, kept as a not-written item (what it is about from its params). */
const skippedItem = (x: SyncReply['skipped'][number]): NotWrittenItem => {
    const p = x.params;
    const family = x.family ?? p.family;
    const names = x.names ?? {};
    const item: NotWrittenItem = {
        person: x.person ?? p.person ?? '', fact: x.fact ?? p.fact ?? '', why: '',
        ...(family ? { family } : {}), ...(p.source ? { source: p.source } : {}), ...(p.place ? { place: p.place } : {}),
        code: x.code, ...(Object.keys(p).length ? { params: p } : {}), skipped: true,
    };
    const name = names[item.person] ?? '';
    if (name) item.name = name;
    if (x.code !== SHARED_NUMBER_CODE || item.person || item.family) return item;
    const facts = sharedFactsOf(p.facts, names);
    return facts.length ? { ...item, either: facts } : item;
};

/**
 * What a send's answer did not write: the items it names (`notWritten`, taken
 * back left out: it has its own word), with codes also what it skipped
 * (`skipped` with a `code`, the same list), and what it counted but did not
 * name. `written`: the send was written (or took nothing); `codes`: a research
 * with `sync.notWritten.codes`; `removedOn`: one with `sync.removed` (a
 * `removed` from any other is no reason); `sourceIdOf`: the app's source of a
 * sent file's xref; `asks`: the questions about deleted things counted in
 * `applied` (nothing of them is written yet).
 */
export function replyNotWritten(reply: SyncReply, o: { written: boolean; codes: boolean; removedOn: boolean; asks?: number; sourceIdOf?: (xref: string) => string }): ReplyNotWritten {
    const explained = reply.skipped.length + (reply.conflicts ?? 0)
        + (reply.notWritten.length ? reply.notWritten.length : reply.takenBack ?? 0);
    const unexplained = o.written && reply.applied !== null && reply.changes !== null ? reply.changes - reply.applied - explained : 0;
    const listed = reply.notWritten.filter(n => n.why !== 'takenBack');
    const skippedCoded = o.codes ? reply.skipped.filter(x => x.code) : [];
    const count = o.written ? listed.length + skippedCoded.length + Math.max(0, unexplained) : 0;
    const items = [
        ...listed.map(n => {
            const sourceId = n.source.startsWith('@') && o.sourceIdOf ? o.sourceIdOf(n.source) : '';
            return keptItem(n, n.why === 'removed' && !o.removedOn ? '' : n.why, sourceId, o.sourceIdOf);
        }),
        ...skippedCoded.map(skippedItem),
    ].slice(0, 50);
    const wrote = (reply.applied ?? reply.changes ?? 0) - (o.asks ?? 0);
    return {
        items, count, unexplained: Math.max(0, unexplained),
        notTaken: o.codes && count > 0 && wrote <= 0,
        skippedApart: o.codes ? reply.skipped.filter(x => !x.code).length : reply.skipped.length,
    };
}

/** The changes a write wrote: a question about something deleted here (`asks`) is counted in its `applied`, nothing of it is written yet. */
export function writtenOf(changes: number | null, asks: number): number | null {
    return changes === null ? null : Math.max(0, changes - asks);
}

/** What the research said about a write's conflicts (null count: it did not say). */
export interface KnownConflicts {
    /** Those between two values: the questions about deleted things are apart (`asks`). */
    conflicts: number | null;
    refs: string[];
    /** The conflicts' own ids, when the reply names them. */
    ids?: string[];
    /** How many questions about deleted things the write left (`gone`), beside them. */
    asks?: number;
    /** The write left the one question about the people its file does not have (`missing`): one of its changes, no conflict of it. */
    missing?: true;
    /** Whether people come back or go (asked on its own, one per person), and how many of the write's changes those questions are. */
    people?: { asks: number; changes: number };
}

/** The changes of a write's answer that are only questions about a person coming back or going, with that person's facts. */
export function personAskChanges(asks: readonly SyncPersonConflict[], conflictIds: readonly string[]): { ids: Set<string>; changes: number } {
    const ids = new Set(asks.flatMap(a => [a.id, ...a.facts]));
    return { ids, changes: Math.max(asks.length, conflictIds.filter(id => ids.has(id)).length) };
}

/** `known` with the questions about deleted things (`all`: what the write left to decide) counted apart. */
export function withAsksApart(known: KnownConflicts | undefined, all: readonly SyncAsk[] | undefined): KnownConflicts | undefined {
    const gone = (all ?? []).filter(isDeletedAsk);
    if (!known || known.conflicts === null || !gone.length) return known;
    const ids = new Set(gone.map(a => a.id));
    const others = new Set((all ?? []).filter(a => !isDeletedAsk(a)).map(a => a.person));
    const people = new Set(gone.map(a => a.person).filter(p => !!p && !others.has(p)));
    return {
        ...(known.people ? { people: known.people } : {}),
        conflicts: Math.max(0, known.conflicts - gone.length), asks: gone.length,
        refs: known.refs.filter(r => !people.has(r)), ...(known.ids ? { ids: known.ids.filter(id => !ids.has(id)) } : {}),
    };
}

/** `known` with the one question about the people a file does not have (`waiting.missing`), when the write left it. */
export function withMissingAsk(known: KnownConflicts | undefined, missing: unknown): KnownConflicts | undefined {
    return missing ? { ...(known ?? { conflicts: null, refs: [] }), missing: true } : known;
}

/** The same changes not written as said last time (nothing new to tell): each by its code, kind and what it names. */
export function sameNotWritten(before: readonly NotWrittenItem[] | undefined, now: readonly NotWrittenItem[]): boolean {
    if (!before || !now.length || before.length !== now.length) return false;
    const key = (n: NotWrittenItem): string => JSON.stringify([n.code ?? n.why, n.kind ?? '', n.params?.facts ? [n.params.facts, n.params.event ?? ''] : [n.person, n.family ?? '', n.fact, n.source ?? '', n.place ?? '']]);
    const keys = new Set(before.map(key));
    return now.every(n => keys.has(key(n)));
}

/**
 * What a send's record in `/status.sends` says it did not write (V5, read
 * only from a research with `sync.notWritten.codes`): its items (at most 50,
 * taken back left out), its skipped changes with a code, and those it
 * counted beyond the list (`notWrittenCount`) as not named. Null: it says none.
 */
export function sendRecordNotWritten(rec: ResearchSendRecord, removedOn: boolean): { items: NotWrittenItem[]; unexplained: number } | null {
    const all = rec.notWritten ?? [];
    const listed = all.filter(n => n.why !== 'takenBack');
    const skipped = (rec.skipped ?? []).filter(x => x.code);
    const beyond = Math.max(0, (rec.notWrittenCount ?? all.length) - all.length);
    if (!listed.length && !skipped.length && !beyond) return null;
    return {
        items: [...listed.map(n => keptItem(n, n.why === 'removed' && !removedOn ? '' : n.why, '')), ...skipped.map(skippedItem)].slice(0, 50),
        unexplained: beyond,
    };
}

// ==================== TRANSCRIPTS: LEAD OR EVIDENCE ====================

/** FNV-1a 32-bit. */
function fnv(text: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return (h >>> 0).toString(36);
}

/** What a reading of the entry consists of: its wording and its page (with its folio and image when it has them, spec 075). */
export function sourceReadingHash(src: Source): string {
    const page = hasEntryFields(src)
        ? [src.folio, src.image, src.reference].map(v => (v ?? '').trim()).join('\u0000')
        : (src.reference ?? '').trim();
    return fnv(`${(src.transcript ?? '').trim()}\u0000${page}`);
}

/** Every source with a transcript, by id → reading hash (what a send carries). */
export function sourceReadings(data: StromData): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [id, src] of Object.entries(data.sources ?? {})) {
        if (src?.transcript?.trim()) out[id] = sourceReadingHash(src);
    }
    return out;
}

/**
 * The research read this entry itself (its transcript is the research's):
 * the user's change is a second reading there, and "Transcription verified"
 * is not offered. Its own word when it says (`readBy`); otherwise an entry
 * with the research's number that the app never sent.
 */
export function researchReadSource(src: Source, link: ResearchLink | undefined): boolean {
    if (src.readBy === 'research' || src.readBy === 'both') return true;
    if (src.readBy === 'user') return false;
    if (!src.refn || !/^S\d+$/.test(src.refn)) return false;
    return !(link?.sentSources?.[src.id] || link?.olderSources?.[src.id]);
}

/** A source sent before the tree switched to evidence, unchanged since: the switch does not reach it. */
export function isOlderSource(src: Source, link: ResearchLink | undefined): boolean {
    if (link?.transcripts !== 'evidence') return false;
    const then = link.olderSources?.[src.id];
    return !!then && then === sourceReadingHash(src);
}

/** How the source editor offers "Transcription verified". */
export type VerifiedOffer =
    | 'none'        // not a research tree / no transcript / the research's own reading
    | 'checkbox'    // lead: always; evidence: an older source (or one already ticked)
    | 'byTree';     // evidence and a new or changed source: the tree setting covers it

export function verifiedOffer(src: Source, link: ResearchLink | undefined, capable: boolean): VerifiedOffer {
    if (!link || !capable || !src.transcript?.trim()) return 'none';
    if (researchReadSource(src, link)) return 'none';
    if (src.transcriptVerified) return 'checkbox';
    if (link.transcripts !== 'evidence') return 'checkbox';
    return isOlderSource(src, link) ? 'checkbox' : 'byTree';
}

/** Older sources with a transcript not yet verified (the link in Research for this tree). */
export function unverifiedOlderSources(data: StromData, link: ResearchLink | undefined): Source[] {
    if (link?.transcripts !== 'evidence') return [];
    return Object.values(data.sources ?? {}).filter(src =>
        !!src?.transcript?.trim() && !src.transcriptVerified && isOlderSource(src, link) && !researchReadSource(src, link));
}

/** The user's values a conflict can be about: the name (the surname after marriage and the one the person goes by too), sex, birth and death. */
const CONFLICT_FIELDS: (keyof Person)[] = ['firstName', 'lastName', 'marriedSurname', 'marriedFirstName', 'primaryName', 'gender', 'birthDate', 'birthPlace', 'deathDate', 'deathPlace'];

/**
 * People whose value in the app the research's version would replace while a
 * conflict about them is still open there (finding 37): the version keeps the
 * research's value in that place, the user's stands only in the app. Such a
 * version is never taken without asking. `incoming` carries the app's ids
 * (stabilizeIds). Only values the app has: one the research adds is no
 * takeover.
 */
export function conflictTakeovers(previous: StromData, incoming: StromData): PersonId[] {
    const out: PersonId[] = [];
    for (const p of Object.values(incoming.persons ?? {})) {
        if (!p?.research?.conflicts?.some(c => c.status === 'open')) continue;
        const before = previous.persons?.[p.id];
        if (!before) continue;
        const replaced = CONFLICT_FIELDS.some(f => {
            const had = before[f];
            if (had === undefined || had === null || had === '') return false;
            return JSON.stringify(had) !== JSON.stringify(p[f] ?? null);
        });
        if (replaced) out.push(p.id);
    }
    return out;
}

/**
 * The research's conflicts as a version it did not load has them (finding 40):
 * per person, the research's list where it differs from the tree's (a conflict
 * that took the user's newer value, one decided there, a new one), and whose
 * values that version would take over. `incoming` carries the app's ids.
 */
export function heldConflicts(previous: StromData, incoming: StromData, base: string, head: string): ResearchHeldConflicts {
    const persons: Record<string, ResearchConflict[]> = {};
    for (const p of Object.values(incoming.persons ?? {})) {
        const before = p ? previous.persons?.[p.id] : undefined;
        if (!p || !before) continue;
        const theirs = p.research?.conflicts ?? [];
        const ours = before.research?.conflicts ?? [];
        if (theirs.length === 0 && ours.length === 0) continue;
        if (JSON.stringify(theirs) !== JSON.stringify(ours)) persons[p.id] = theirs;
    }
    return trimHeldConflicts({ base, head, persons, takeovers: conflictTakeovers(previous, incoming) });
}

/**
 * The research leaves out of a copy what a send taken back since its base
 * brought (`takenBack`): edits after an undo may go by themselves. Its bridge
 * says so in `features` (1.12.0-rc.20); without them, by its version
 * (1.12.0-rc.19). An older bridge would write the send taken back again
 * (finding 43), so there nothing goes until the user decides.
 */
export function researchKeepsTakenBack(version: string, features?: readonly string[] | null): boolean {
    if (features) return features.includes('sync.takenBack');
    const m = /^(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?/.exec(version.trim());
    if (!m) return false;
    const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const rc = m[4] === undefined ? Infinity : Number(m[4]);
    if (major !== 1) return major > 1;
    if (minor !== 12) return minor > 12;
    if (patch > 0) return true;
    return rc >= 19;
}

/**
 * Which send a reply's `undoneSince` names for "Send again": the latest of
 * them not written again since (`again` in the research's records); the list may name every send taken back after the
 * copy's base, in any order, never simply its last mark (finding B). Marks the
 * status does not list (it keeps only its last sends) count as older and still
 * taken back. Without the research's records, its last mark. '' = none.
 */
export function latestUndone(undoneSince: readonly string[], sends: readonly ResearchSendRecord[] | null | undefined,
    resent: readonly string[] = []): string {
    const rec = (intake: string) => sends?.find(r => r.intake === intake);
    const time = (intake: string): number => {
        const t = Date.parse(rec(intake)?.at ?? '');
        return Number.isFinite(t) ? t : -Infinity;
    };
    // The reply is now; the status may be older than the undo: only a send written again (`again`, or by
    // this app — `resent`) is left out, and with it every send taken back before it (R3 of the rc.49 round).
    const cut = resentCut(sends, resent);
    const open = undoneSince.filter(x => !rec(x)?.again && !resent.includes(x) && !(Number.isFinite(cut) && time(x) <= cut));
    if (open.length === 0) return '';
    if (!sends) return open[open.length - 1];
    if (open.every(x => time(x) === -Infinity)) return open[open.length - 1];
    return open.reduce((best, x) => (time(x) > time(best) ? x : best));
}

/**
 * The sends of this tree the research has taken back and nobody settled:
 * `undone`, not written again (`again`/`resent`, or by this app), and taken
 * back after `since` (the tree's last load of the research's version — a load
 * after the undo kept it). Newest first.
 */
export function openUndone(sends: readonly ResearchSendRecord[] | null | undefined, ours: (tree: string) => boolean,
    resent: readonly string[], since = ''): ResearchSendRecord[] {
    const after = Date.parse(since);
    const cut = resentCut(sends?.filter(r => ours(r.tree)), resent);
    return (sends ?? [])
        .filter(r => r.state === 'undone' && !r.again && !resent.includes(r.intake) && ours(r.tree)
            && (!Number.isFinite(after) || !(Date.parse(r.decidedAt || r.at) <= after))
            && !(Number.isFinite(cut) && Date.parse(r.at) <= cut))
        .sort((a, b) => (Date.parse(b.at || '') || 0) - (Date.parse(a.at || '') || 0));
}

/**
 * The written sends of this tree whose write the tree has not loaded yet:
 * decided after `since` (the tree's last load of the research's version).
 * A send written before that load is in the tree already, its conflicts with
 * it ("Waiting for you"): the research's version holds no value of the user's
 * over them any more (finding 40 is about a version not loaded), so they never
 * bring "Written, N conflicts" back when the research moves on (an update, its
 * agent's work) — the conflicts stay where they are, nothing new is told.
 */
export function unloadedWrittenSends(sends: readonly ResearchSendRecord[] | null | undefined, ours: (tree: string) => boolean,
    since = ''): ResearchSendRecord[] {
    const after = Date.parse(since);
    return (sends ?? []).filter(r => r.state === 'written' && ours(r.tree)
        && (!Number.isFinite(after) || !(Date.parse(r.decidedAt || r.at) <= after)));
}

/**
 * "Written, N conflicts": the conflicts the writes not loaded yet (unloadedWrittenSends) left open
 * in the research, each once — never every conflict open in the tree (those of writes loaded since,
 * or of the research's own work, wait under "Waiting for you"). By their ids when each record names
 * all of its own (less those decided here since, `settled`); else the largest single count (a later
 * send repeats a conflict still open, so a sum overcounts: R1 of the rc.49 round). 0: none open.
 */
export function writtenConflictCount(records: readonly ResearchSendRecord[], settled: ReadonlySet<string> | null): number {
    const open = records.filter(r => (r.conflicts ?? 0) > 0);
    if (open.length === 0) return 0;
    if (open.every(r => (r.conflictIds?.length ?? 0) === r.conflicts)) {
        const ids = new Set(open.flatMap(r => r.conflictIds!));
        return [...ids].filter(id => !settled?.has(id)).length;
    }
    return open.reduce((n, r) => Math.max(n, r.conflicts ?? 0), 0);
}

/**
 * Sends of this tree taken back before one written again (R3 of the rc.49 round keeps them out of
 * Send again: an older state): what they brought is here and not in the research, and a copy sent
 * now never writes it (the research leaves out what was taken back, `takenBack`). Said beside the
 * state, never a silent difference (the beta.70 round). Settled by loading the research's version
 * after them (`since`), or by their being written again. Newest first.
 */
export function undoneLeftBehind(sends: readonly ResearchSendRecord[] | null | undefined, ours: (tree: string) => boolean,
    resent: readonly string[], since = ''): ResearchSendRecord[] {
    const after = Date.parse(since);
    const cut = resentCut(sends?.filter(r => ours(r.tree)), resent);
    if (!Number.isFinite(cut)) return [];
    return (sends ?? [])
        .filter(r => r.state === 'undone' && !r.again && !resent.includes(r.intake) && ours(r.tree)
            && (!Number.isFinite(after) || !(Date.parse(r.decidedAt || r.at) <= after))
            && Date.parse(r.at) <= cut)
        .sort((a, b) => (Date.parse(b.at || '') || 0) - (Date.parse(a.at || '') || 0));
}

/**
 * The time of the newest send taken back and written again since (`again`,
 * or by this app — `resent`); -Infinity: none. A send taken back before it is
 * an older state of the tree, never offered to send again (R3 of the rc.49 round).
 */
function resentCut(sends: readonly ResearchSendRecord[] | null | undefined, resent: readonly string[]): number {
    let cut = -Infinity;
    for (const r of sends ?? []) {
        if (!r.again && !resent.includes(r.intake)) continue;
        const t = Date.parse(r.at);
        if (Number.isFinite(t) && t > cut) cut = t;
    }
    return cut;
}

/**
 * After a send taken back was written again: the latest other send of this
 * tree the research still has as taken back (see openUndone) and newer than
 * the one written again, or null — an older one is not offered (R3 of the rc.49 round).
 */
export function nextUndone(sends: readonly ResearchSendRecord[] | null | undefined, ours: (tree: string) => boolean,
    resent: readonly string[], since = ''): ResearchSendRecord | null {
    const left = openUndone(sends, ours, resent, since);
    return left[0] ?? null;
}

/**
 * Whether a person's "comes back or goes" (a PERSON conflict a send asked,
 * ResearchAutoState.removedAsk) is still open there, as `/status.sends`
 * says: listed by any send (asked again by a later one, the same id) —
 * open; its own send listing its conflicts without it, or none left — not;
 * that send not listed, or counting without naming them: not known (null).
 */
export function removedAskOpen(ask: { id: string; intake: string }, records: readonly ResearchSendRecord[] | null | undefined): boolean | null {
    if (!records) return null;
    if (records.some(r => r.conflictIds?.includes(ask.id))) return true;
    const own = ask.intake ? records.find(r => r.intake === ask.intake) : undefined;
    if (!own || own.conflicts === null) return null;
    if (own.conflicts === 0 || own.conflictIds?.length) return false;
    return null;
}

/**
 * The questions held here (`held`, research ids "X0007") that the research no longer has: it lists every
 * question decided by a side in `waiting` and names those a send left in `sends[].conflictIds`, so one in
 * neither is settled there — decided, or what was deleted came back by Undo and was sent. Only from a research
 * that says all of it (`waiting.groups`, `sync.base`, `decide.here`), and only when nothing was cut: a list
 * longer than read here, or a send counting more than it names, settles none.
 */
export function conflictsGoneThere(held: readonly string[], status: Pick<LiveStatus, 'features' | 'waiting' | 'waitingCut' | 'sends'>): string[] {
    if (!held.length || !status.sends || status.waitingCut) return [];
    if (![WAITING_GROUPS_FEATURE, SYNC_BASE_FEATURE, DECIDE_HERE_FEATURE].every(f => status.features?.includes(f))) return [];
    if (status.sends.some(r => (r.conflicts ?? 0) > (r.conflictIds?.length ?? 0))) return [];
    const there = new Set([...status.waiting.flatMap(w => w.kind === 'conflict' ? [w.id] : []), ...status.sends.flatMap(r => r.conflictIds ?? [])]);
    return [...new Set(held)].filter(id => !there.has(id));
}

/** Sends' records without the conflicts asked as "comes back or goes" (counted there, never among the conflicts to decide). */
export function withoutAskedConflicts(records: readonly ResearchSendRecord[], asked: ReadonlySet<string>): ResearchSendRecord[] {
    if (!asked.size) return [...records];
    return records.map(r => {
        const out = r.conflictIds?.filter(id => asked.has(id)).length ?? 0;
        if (!out || !r.conflictIds) return r;
        return { ...r, conflicts: Math.max(0, (r.conflicts ?? 0) - out), conflictIds: r.conflictIds.filter(id => !asked.has(id)) };
    });
}
