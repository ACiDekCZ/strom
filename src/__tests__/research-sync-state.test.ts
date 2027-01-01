/**
 * Where a research tree stands with its research (src/research-sync.ts), what
 * the bridge says about it (`accepts`, `inbox`), the header lines of a send and
 * the weight of the user's transcripts (`_STROM_VERIFIED`, `_STROM_READ`).
 */

import { describe, it, expect } from 'vitest';
import {
    researchSyncState, researchSyncWantsAttention, pendingSendFate, verifiedOffer, isOlderSource,
    researchReadSource, sourceReadingHash, unverifiedOlderSources, ResearchSyncInput, conflictTakeovers,
    heldConflicts, researchKeepsTakenBack, latestUndone, undoneLeftBehind, syncRefusalReason, unloadedWrittenSends, writtenConflictCount,
    newTieSendMode, ownWriteHeadTarget,
} from '../research-sync.js';
import { getStringsForLang } from '../strings.js';
import { sanitizeAccepts, sanitizeInbox, sanitizeLiveStatus, researchHeaderLines, stabilizeIds, sanitizeSyncReply } from '../research-link.js';
import { ResearchLink, ResearchSend, Source, StromData } from '../types.js';
import { STROM_DATA_VERSION } from '../version.js';
import { exportToGedcom } from '../ged-exporter.js';
import { parseGedcom, convertToStrom } from '../ged-parser.js';

const RID = '3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77';

function link(extra: Partial<ResearchLink> = {}): ResearchLink {
    return { id: RID, fingerprint: 'base', syncedAt: '2026-10-02T10:00:00Z', head: 'aaaaaaa', ...extra };
}

function sent(extra: Partial<ResearchSend> = {}): ResearchSend {
    return { fingerprint: 'fp-sent', at: '2026-10-02T14:32:00Z', changes: 6, head: 'aaaaaaa', state: 'pending', ...extra };
}

function input(extra: Partial<ResearchSyncInput> = {}): ResearchSyncInput {
    return {
        link: link(), capable: true, shown: true, matchesBase: true, current: 'fp-now',
        bridgeUp: true, safari: false, remoteHead: 'aaaaaaa', ...extra,
    };
}

describe('the state of a research tree', () => {
    it('none: no research, an older research (no accepts), a phone', () => {
        expect(researchSyncState(input({ link: undefined })).kind).toBe('none');
        expect(researchSyncState(input({ capable: false })).kind).toBe('none');
        expect(researchSyncState(input({ shown: false })).kind).toBe('none');
    });

    it('in sync / newer / bridge down', () => {
        expect(researchSyncState(input()).kind).toBe('inSync');
        expect(researchSyncState(input({ remoteHead: 'bbbbbbb' })).kind).toBe('newer');
        expect(researchSyncState(input({ bridgeUp: false })).kind).toBe('bridgeDown');
        // A newer version seen before the bridge went (or got stuck): it cannot be loaded now, only that is said.
        expect(researchSyncState(input({ remoteHead: 'bbbbbbb', bridgeUp: false })).kind).toBe('bridgeDown');
    });

    it('a send written with nothing taken while the tree still differs from the research\'s version: never "in sync" (N38)', () => {
        const none = link({ sent: sent({ state: 'written', changes: 0 }) });
        const st = researchSyncState(input({ link: none, matchesBase: false, current: 'fp-sent' }));
        expect(st.kind).toBe('notTaken');
        expect(st.sent?.changes).toBe(0);
        // The research's version again (loaded, or the edit undone): in step.
        expect(researchSyncState(input({ link: none, matchesBase: true, current: 'fp-sent' })).kind).toBe('inSync');
        // Edited since: a new send waits as any.
        expect(researchSyncState(input({ link: none, matchesBase: false, current: 'fp-later' })).kind).toBe('unsent');
        // Written with changes: in step as before; "only load": nothing to send.
        expect(researchSyncState(input({ link: link({ sent: sent({ state: 'written', changes: 2 }) }), matchesBase: false, current: 'fp-sent' })).kind).toBe('inSync');
        expect(researchSyncState(input({ link: none, matchesBase: false, current: 'fp-sent', sendOff: true })).kind).toBe('off');
    });

    it('the research\'s own write of this tree\'s send is not "newer"; moving past it is (loaded only when asked)', () => {
        const own = link({ sent: sent({ state: 'written', replyHead: 'ccccccc', ownBase: true }) });
        expect(researchSyncState(input({ link: own, matchesBase: false, current: 'fp-sent', remoteHead: 'ccccccc', ownHead: 'ccccccc' })).kind).toBe('inSync');
        expect(researchSyncState(input({ link: own, matchesBase: false, current: 'fp-sent', remoteHead: 'ddddddd', ownHead: 'ccccccc' })).kind).toBe('newer');
        // Edited since: unsent, not "unsent and newer".
        expect(researchSyncState(input({ link: own, matchesBase: false, current: 'fp-later', remoteHead: 'ccccccc', ownHead: 'ccccccc' })).kind).toBe('unsent');
        // A write that left a conflict: its version holds the research's value there — the conflict, not in sync.
        const conflicted = link({ sent: sent({ state: 'written', replyHead: 'ccccccc', ownBase: true, conflicts: 1 }) });
        expect(researchSyncState(input({ link: conflicted, matchesBase: false, current: 'fp-sent', remoteHead: 'ccccccc', ownHead: 'ccccccc' })).kind).toBe('writtenConflicts');
    });

    it('the version of a decision made here while it loads is not "newer" (spec 174 U4 K1.5); left for later, or moved past, it is', () => {
        const base = link({ head: 'aaaaaaa' });
        expect(researchSyncState(input({ link: base, matchesBase: true, remoteHead: 'bbbbbbb', ownLoading: true })).kind).toBe('inSync');
        expect(researchSyncState(input({ link: base, matchesBase: true, remoteHead: 'bbbbbbb' })).kind).toBe('newer');
        // Edited meanwhile: what waits to be sent, never "unsent and newer".
        expect(researchSyncState(input({ link: base, matchesBase: false, current: 'fp-later', remoteHead: 'bbbbbbb', ownLoading: true })).kind).toBe('unsent');
    });

    it('unsent, with the bridge down, together with a newer version', () => {
        expect(researchSyncState(input({ matchesBase: false })).kind).toBe('unsent');
        expect(researchSyncState(input({ matchesBase: false, bridgeUp: false })).kind).toBe('unsentBridgeDown');
        expect(researchSyncState(input({ matchesBase: false, remoteHead: 'bbbbbbb' })).kind).toBe('unsentAndNewer');
        // The bridge down: nothing to send to — the changes simply wait.
        expect(researchSyncState(input({ matchesBase: false, remoteHead: 'bbbbbbb', bridgeUp: false })).kind).toBe('unsentBridgeDown');
    });

    it('sent and waiting; "send, then load"; edits after the send are unsent again', () => {
        const pending = link({ sent: sent() });
        expect(researchSyncState(input({ link: pending, matchesBase: false, current: 'fp-sent' })).kind).toBe('sentPending');
        const thenLoad = link({ sent: sent({ thenLoad: true }) });
        expect(researchSyncState(input({ link: thenLoad, matchesBase: false, current: 'fp-sent' })).kind).toBe('waitThenLoad');
        expect(researchSyncState(input({ link: pending, matchesBase: false, current: 'fp-edited' })).kind).toBe('unsent');
    });

    it('written: in sync (or the newer version to load)', () => {
        const written = link({ sent: sent({ state: 'written' }) });
        expect(researchSyncState(input({ link: written, matchesBase: false, current: 'fp-sent' })).kind).toBe('inSync');
        expect(researchSyncState(input({ link: written, matchesBase: false, current: 'fp-sent', remoteHead: 'bbbbbbb' })).kind).toBe('newer');
    });

    it('rejected comes before refused, refused before unsent', () => {
        const rejected = link({ sent: sent({ state: 'discarded' }), refused: { reason: 'locked', at: '' } });
        expect(researchSyncState(input({ link: rejected, matchesBase: false, current: 'fp-other' })).kind).toBe('rejected');
        const refused = link({ refused: { reason: 'locked', at: '' } });
        const state = researchSyncState(input({ link: refused, matchesBase: false }));
        expect(state).toEqual({ kind: 'refused', core: 'refused', reason: 'locked' });
    });

    it('Safari: its own block whatever else is true', () => {
        expect(researchSyncState(input({ safari: true, matchesBase: false })).kind).toBe('safari');
    });

    it('a copy another window saved over: the reload before anything else (never a send)', () => {
        expect(researchSyncState(input({ stale: true, matchesBase: false, remoteHead: 'bbbbbbb' })).kind).toBe('stale');
        expect(researchSyncState(input({ stale: true, auto: true, matchesBase: false })).kind).toBe('stale');
        const rejected = link({ sent: sent({ state: 'discarded' }) });
        expect(researchSyncState(input({ stale: true, link: rejected, switched: true })).kind).toBe('stale');
    });

    it('the dot asks for the user only where there is something to do', () => {
        const lit = ['unsentBridgeDown', 'newer', 'unsentAndNewer', 'refused', 'rejected', 'autoPaused', 'autoBridgeDown', 'switched', 'stale'];
        // Sent by hand, "unsent" has the Send button in the toolbar (its ⋯ dot only where the button is not: CSS).
        const quiet = ['unsent', 'inSync', 'written', 'sentPending', 'waitThenLoad', 'bridgeDown', 'safari', 'none',
            'autoWaiting', 'sending', 'offerAuto', 'autoIntro'];
        for (const k of lit) expect(researchSyncWantsAttention(k as never)).toBe(true);
        for (const k of quiet) expect(researchSyncWantsAttention(k as never)).toBe(false);
    });
});

describe('sending by itself, the archive, one-time notices', () => {
    const auto = (extra: Partial<ResearchSyncInput> = {}) => input({ auto: true, matchesBase: false, ...extra });

    it('a new tie: by itself into an archive (or a research without its agent), by hand with an agent (audit 017 a-D5)', () => {
        expect(newTieSendMode(true)).toBe('auto');
        expect(newTieSendMode(false)).toBe('manual');
    });

    it('changes waiting quietly while the quiet time runs, the bridge up or not', () => {
        expect(researchSyncState(auto()).kind).toBe('autoWaiting');
        expect(researchSyncState(auto({ bridgeUp: false })).kind).toBe('autoWaiting');
        // Sent by hand the same tree asks for the Send button.
        expect(researchSyncState(input({ matchesBase: false })).kind).toBe('unsent');
    });

    it('"not running" only once the quiet time ran out without a bridge', () => {
        expect(researchSyncState(auto({ bridgeUp: false, autoDue: true })).kind).toBe('autoBridgeDown');
        // The bridge back: about to go, still quiet.
        expect(researchSyncState(auto({ bridgeUp: true, autoDue: true })).kind).toBe('autoWaiting');
    });

    it('sending; a send the research is still writing (202) or an archive is never "waiting for you"', () => {
        expect(researchSyncState(auto({ sending: true })).kind).toBe('sending');
        const writing = link({ sent: sent({ writing: true }) });
        expect(researchSyncState(input({ auto: true, link: writing, matchesBase: false, current: 'fp-sent' })).kind).toBe('sending');
        const pending = link({ sent: sent() });
        expect(researchSyncState(input({ auto: true, archive: true, link: pending, matchesBase: false, current: 'fp-sent' })).kind).toBe('sending');
        expect(researchSyncState(input({ auto: true, link: pending, matchesBase: false, current: 'fp-sent' })).kind).toBe('sentPending');
        // Sent by hand, the Send button shows the send (unsent stays the state).
        expect(researchSyncState(input({ matchesBase: false, sending: true })).kind).toBe('unsent');
    });

    it('a send left unfinished and the research not running: it waits, never a spinner without end (1216)', () => {
        const writing = link({ sent: sent({ writing: true }) });
        const thenLoad = link({ sent: sent({ thenLoad: true }) });
        const pending = link({ sent: sent() });
        const at = (extra: Partial<ResearchSyncInput>) => researchSyncState(input({ auto: true, matchesBase: false, current: 'fp-sent', ...extra }));
        // Asked and down: waiting, with what was sent.
        expect(at({ link: writing, bridgeDown: true }).kind).toBe('sendWaits');
        expect(at({ link: pending, archive: true, bridgeDown: true }).kind).toBe('sendWaits');
        expect(at({ link: thenLoad, bridgeDown: true })).toMatchObject({ kind: 'sendWaits', sent: { thenLoad: true } });
        // Not asked yet in this page, or running: as before.
        expect(at({ link: writing }).kind).toBe('sending');
        expect(at({ link: writing, bridgeUp: true }).kind).toBe('sending');
        expect(at({ link: thenLoad, bridgeUp: true }).kind).toBe('waitThenLoad');
        // A send going right now stays "sending"; one waiting in the research's inbox stays as it was.
        expect(at({ link: writing, bridgeDown: true, sending: true }).kind).toBe('sending');
        expect(at({ link: pending, bridgeDown: true }).kind).toBe('sentPending');
        // Edits after a send being written: they wait with it (before: the spinner of that send).
        expect(at({ link: writing, bridgeDown: true, current: 'fp-edited' }).kind).toBe('sendWaits');
    });

    it('written: the last write, after the new version loaded too', () => {
        const w = { at: '2026-10-02T14:32:00Z', changes: 6, conflicts: 0 };
        expect(researchSyncState(input({ auto: true, written: w })).kind).toBe('written');
        expect(researchSyncState(input({ auto: true, written: w, bridgeUp: false })).kind).toBe('bridgeDown');
        expect(researchSyncState(input({ auto: true })).kind).toBe('inSync');
    });

    it('a written send taken back in the research: its own warning, unchanged it is not sent again', () => {
        const undone = link({ fingerprint: '', sent: sent({ state: 'undone' }) });
        expect(researchSyncState(input({ auto: true, link: undone, matchesBase: false, current: 'fp-sent' })).kind).toBe('rejected');
        // Edited since: still waits for the user (a copy would write the send taken back again, finding 43),
        // the research's version newer or not.
        expect(researchSyncState(input({ auto: true, link: undone, matchesBase: false, current: 'fp-edited' })).kind).toBe('rejected');
        expect(researchSyncState(input({ auto: true, link: undone, matchesBase: false, current: 'fp-edited', remoteHead: 'bbbbbbb' })).kind).toBe('rejected');
        expect(researchSyncState(input({ link: undone, matchesBase: false, current: 'fp-edited', remoteHead: 'bbbbbbb' })).kind).toBe('rejected');
        expect(researchSyncWantsAttention('rejected')).toBe(true);
    });

    it('refused by itself: paused until sent again; discarded: unchanged it stays discarded', () => {
        const refused = link({ refused: { reason: 'locked', at: '' } });
        expect(researchSyncState(auto({ link: refused }))).toEqual({ kind: 'autoPaused', core: 'autoPaused', reason: 'locked' });
        const discarded = link({ sent: sent({ state: 'discarded' }) });
        expect(researchSyncState(input({ auto: true, link: discarded, matchesBase: false, current: 'fp-sent' })).kind).toBe('rejected');
    });

    it('a switch of mode is said beside a state of the sends (never in its place); alone, it is the block', () => {
        const st = researchSyncState(auto({ remoteHead: 'bbbbbbb', switched: true }));
        expect(st.kind).toBe('unsentAndNewer');
        expect(st.switchedNote).toBe(true);
        const undone = link({ fingerprint: '', sent: sent({ state: 'undone' }) });
        expect(researchSyncState(input({ auto: true, link: undone, matchesBase: false, current: 'fp-edited', switched: true })).kind).toBe('rejected');
        expect(researchSyncState(input({ switched: true })).kind).toBe('switched');
    });

    it('the offer to send by itself: due after a few sends by hand, until answered; never when sending by itself or not at all', () => {
        expect(researchSyncState(input({ offerDue: true })).kind).toBe('offerAuto');
        expect(researchSyncState(input({ archive: true, offerDue: true })).kind).toBe('offerAuto');
        expect(researchSyncState(input({ offerDue: false })).kind).toBe('inSync');
        expect(researchSyncState(input({ auto: true, offerDue: true })).kind).toBe('inSync');
        // Only loading: never offered; the quiet "not sent" line stands in the place of the state (the toolbar keeps in sync).
        expect(researchSyncState(input({ sendOff: true, offerDue: true }))).toMatchObject({ kind: 'off', core: 'inSync' });
        // Something to do comes first.
        expect(researchSyncState(input({ offerDue: true, remoteHead: 'bbbbbbb' })).kind).toBe('newer');
    });

    it('data protection over the state of the sends: not written, piled up, loaded, only loading — the toolbar keeps its state', () => {
        const written = link({ sent: sent({ state: 'written' }) });
        // Not written: before unsent and newer, until the next send; not over a send on its way or a stale copy.
        expect(researchSyncState(input({ link: written, notWritten: true }))).toMatchObject({ kind: 'notWritten', core: 'inSync' });
        expect(researchSyncState(input({ link: written, notWritten: true, matchesBase: false, current: 'fp-new' }))).toMatchObject({ kind: 'notWritten', core: 'unsent' });
        // A newer version: not seen yet, the block (its core `newer`: the block offers loading it); seen, that version (1211).
        expect(researchSyncState(input({ link: written, notWritten: true, remoteHead: 'bbbbbbb' }))).toMatchObject({ kind: 'notWritten', core: 'newer' });
        expect(researchSyncState(input({ link: written, notWritten: true, notWrittenSeen: true, remoteHead: 'bbbbbbb' })).kind).toBe('newer');
        expect(researchSyncState(input({ link: written, notWritten: true, notWrittenSeen: true })).kind).toBe('notWritten');
        // The research's own write of the send is nothing newer: the list stays.
        expect(researchSyncState(input({ link: written, notWritten: true, notWrittenSeen: true, remoteHead: 'bbbbbbb', ownHead: 'bbbbbbb' })).kind).toBe('notWritten');
        expect(researchSyncState(input({ link: written, notWritten: true, sending: true })).kind).toBe('sending');
        expect(researchSyncState(input({ link: written, notWritten: true, stale: true })).kind).toBe('stale');
        expect(researchSyncState(input({ notWritten: true })).kind).toBe('inSync');
        // Piled up out of only loading: in place of "not sent", the toolbar still has its Send.
        expect(researchSyncState(input({ piled: true, matchesBase: false, current: 'fp-new' }))).toMatchObject({ kind: 'piled', core: 'unsent' });
        expect(researchSyncState(input({ piled: true })).kind).toBe('inSync');
        // Loaded within the hour: over in sync and the offer, never over something to do.
        expect(researchSyncState(input({ loaded: true })).kind).toBe('loaded');
        expect(researchSyncState(input({ loaded: true, offerDue: true })).kind).toBe('loaded');
        expect(researchSyncState(input({ loaded: true, remoteHead: 'bbbbbbb' })).kind).toBe('newer');
        // Only loading: a real state of the research outranks the quiet line.
        expect(researchSyncState(input({ sendOff: true, remoteHead: 'bbbbbbb' })).kind).toBe('newer');
        expect(researchSyncState(input({ sendOff: true, matchesBase: false, current: 'fp-new' })).kind).toBe('off');
    });

    it('the first start of sending by itself as a block (no toolbar mark at this width)', () => {
        const st = researchSyncState(input({ auto: true, introDue: true }));
        expect(st.kind).toBe('autoIntro');
        expect(st.core).toBe('inSync');
        expect(researchSyncState(input({ introDue: true })).kind).toBe('inSync');
        expect(researchSyncState(auto({ introDue: true })).kind).toBe('autoWaiting');
    });
});

describe('what became of a send', () => {
    const inbox = (sentFp: string, tree = 'tree_1') => ({ trees: [{ tree, at: '', changes: 6, sent: sentFp }], material: 0 });
    const state = (f: ReturnType<typeof pendingSendFate>) => f?.state ?? null;

    it('its own record in sends: pending / written / discarded with the user\'s words / nothing new', () => {
        const rec = (extra: Record<string, unknown>) => ({ intake: 'R1', at: '2026-10-02T14:32:05Z', changes: 6, tree: 'tree_1', sent: 'fp-sent', decidedAt: '', reason: '', state: 'pending', ...extra });
        const s = sent({ intake: 'R1' });
        const ask = (sends: unknown[]) => pendingSendFate(s, 'tree_1', RID, { inbox: null, head: 'aaaaaaa', lastIntake: null, sends: sends as never });
        expect(state(ask([rec({})]))).toBe('pending');
        expect(ask([rec({ state: 'written', decidedAt: '2026-10-02T15:00:00Z' })])).toEqual({ state: 'written', at: '2026-10-02T15:00:00Z', reason: '', nothing: false });
        expect(ask([rec({ state: 'discarded', decidedAt: '2026-10-02T15:10:00Z', reason: 'zkouška' })]))
            .toEqual({ state: 'discarded', at: '2026-10-02T15:10:00Z', reason: 'zkouška', nothing: false });
        expect(ask([rec({ state: 'nothing' })])?.nothing).toBe(true);
        // Replaced by a newer send of this tree: that one tells.
        expect(state(ask([rec({ state: 'replaced' }), rec({ intake: 'R2', at: '2026-10-02T14:40:00Z', state: 'written' })]))).toBe('written');
        // Written with conflicts still open; taken back afterwards still counts as written here (the undo is noticed on its own).
        const withConflicts = ask([rec({ state: 'written', conflicts: 1, conflictPersons: ['P0012'] })]);
        expect(withConflicts).toMatchObject({ state: 'written', conflicts: 1, conflictPersons: ['P0012'] });
        expect(state(ask([rec({ state: 'undone', decidedAt: '2026-10-03T09:00:00Z' })]))).toBe('written');
        // Not in the list, a newer send of this tree is (1216): that one tells.
        expect(state(ask([rec({ intake: 'R9' })]))).toBe('pending');
        // Not in the list, only another tree's send there and no inbox said: nothing known.
        expect(ask([rec({ intake: 'R9', tree: 'tree_9' })])).toBeNull();
    });

    it('several windows: a write inherited through "replaced", a send the research could not write, its tries', () => {
        const rec = (extra: Record<string, unknown>) => ({ intake: 'R1', at: '2026-10-02T14:32:05Z', changes: 6, tree: 'tree_1', sent: 'fp-sent', decidedAt: '', reason: '', state: 'pending', ...extra });
        const s = sent({ intake: 'R1' });
        const ask = (sends: unknown[]) => pendingSendFate(s, 'tree_1', RID, { inbox: null, head: 'aaaaaaa', lastIntake: null, sends: sends as never });
        // Replaced by another window's send of the same app tree (another state): written, but not ours.
        expect(ask([rec({ state: 'replaced' }), rec({ intake: 'R2', at: '2026-10-02T14:40:00Z', state: 'written', sent: 'fp-other' })]))
            .toMatchObject({ state: 'written', inherited: true });
        // The newer send carried the same state (this window sent it again): ours.
        expect(ask([rec({ state: 'replaced' }), rec({ intake: 'R2', at: '2026-10-02T14:40:00Z', state: 'written' })])?.inherited).toBeUndefined();
        // Written as it was: never inherited.
        expect(ask([rec({ state: 'written' })])?.inherited).toBeUndefined();
        // Failed: closed like a discard, with the research's reason, and said to be a failure.
        expect(ask([rec({ state: 'failed', reason: 'disk full', decidedAt: '2026-10-03T09:00:00Z' })]))
            .toMatchObject({ state: 'discarded', reason: 'disk full', failed: true });
        // Pending with tries: the research tries again by itself; without: maybe stuck.
        expect(ask([rec({ tries: 2 })])).toMatchObject({ state: 'pending', tries: 2 });
        expect(ask([rec({})])?.tries ?? null).toBeNull();
    });

    it('still in the inbox (named by the app tree, or by the research for an unnamed send)', () => {
        expect(state(pendingSendFate(sent(), 'tree_1', RID, { inbox: inbox('fp-sent'), head: 'aaaaaaa', lastIntake: null }))).toBe('pending');
        expect(state(pendingSendFate(sent(), 'tree_1', RID, { inbox: inbox('fp-sent', RID), head: 'aaaaaaa', lastIntake: null }))).toBe('pending');
        // Another copy's send with the same fingerprint is not ours.
        expect(state(pendingSendFate(sent(), 'tree_1', RID, { inbox: inbox('fp-sent', 'tree_2'), head: 'aaaaaaa', lastIntake: null }))).toBe('discarded');
    });

    it('written: an intake as new as the send; discarded: gone without one', () => {
        const empty = { trees: [], material: 0 };
        expect(state(pendingSendFate(sent(), 'tree_1', RID, { inbox: empty, head: 'bbbbbbb', lastIntake: { id: 'I0042', at: '2026-10-02T14:40:00Z' } }))).toBe('written');
        expect(state(pendingSendFate(sent(), 'tree_1', RID, { inbox: empty, head: 'aaaaaaa', lastIntake: { id: 'I0041', at: '2026-10-01T09:00:00Z' } }))).toBe('discarded');
        expect(state(pendingSendFate(sent(), 'tree_1', RID, { inbox: empty, head: 'aaaaaaa', lastIntake: null }))).toBe('discarded');
    });

    it('a send the research lists no record of while it lists older ones: unknown, to go once more (1216)', () => {
        const rec = (extra: Record<string, unknown>) => ({ intake: 'R0', at: '2026-10-02T10:00:00Z', changes: 2, tree: 'tree_1', sent: 'fp-old', decidedAt: '', reason: '', state: 'written', ...extra });
        const s = sent({ intake: 'R1', writing: true });
        const ask = (sends: unknown[], extra: Record<string, unknown> = {}) =>
            pendingSendFate(s, 'tree_1', RID, { inbox: { trees: [], material: 0 }, head: 'aaaaaaa', lastIntake: null, sends: sends as never, ...extra });
        expect(ask([rec({})])).toMatchObject({ state: 'pending', unknown: true });
        // Something written there since: written, as before.
        expect(state(ask([rec({})], { head: 'bbbbbbb' }))).toBe('written');
        // Still in the inbox: pending, known.
        expect(ask([rec({})], { inbox: inbox('fp-sent') })?.unknown).toBeUndefined();
        // Only newer records (this one fell out of the list): as before.
        expect(ask([rec({ at: '2026-10-03T10:00:00Z' })])?.unknown).toBeUndefined();
        // No inbox said, listed sends without it: still unknown, not "nothing known".
        expect(pendingSendFate(s, 'tree_1', RID, { inbox: null, head: 'aaaaaaa', lastIntake: null, sends: [rec({})] as never })).toMatchObject({ unknown: true });
    });

    it('never "discarded" without the research saying so: replaced with its successor not listed, not listed beside a newer send, failed with its code (1216)', () => {
        const rec = (extra: Record<string, unknown>) => ({ intake: 'R1', at: '2026-10-02T14:32:05Z', changes: 6, tree: 'tree_1', sent: 'fp-sent', decidedAt: '', reason: '', state: 'pending', ...extra });
        const s = sent({ intake: 'R1' });
        const ask = (sends: unknown[], extra: Record<string, unknown> = {}) =>
            pendingSendFate(s, 'tree_1', RID, { inbox: { trees: [], material: 0 }, head: 'aaaaaaa', lastIntake: null, sends: sends as never, ...extra });
        // Replaced, the newer one not in the list yet: still on its way.
        expect(ask([rec({ state: 'replaced' })])).toMatchObject({ state: 'pending' });
        // Not listed, a newer send of this tree is: that one tells (a send carries the whole tree).
        expect(ask([rec({ intake: 'R2', at: '2026-10-02T14:40:00Z', state: 'written', sent: 'fp-other' })])).toMatchObject({ state: 'written', inherited: true });
        expect(state(ask([rec({ intake: 'R2', at: '2026-10-02T14:40:00Z', state: 'pending' })]))).toBe('pending');
        // Another tree's newer send says nothing of this one.
        expect(state(ask([rec({ intake: 'R2', at: '2026-10-02T14:40:00Z', state: 'written', tree: 'tree_9' })]))).not.toBe('written');
        // Gone from the inbox of a research that lists its sends, nothing written: unknown (goes once more), not discarded.
        expect(ask([rec({ intake: 'R9', at: '2026-10-02T14:32:05Z', tree: 'tree_9' })])).toMatchObject({ state: 'pending', unknown: true });
        // Failed: the research's code kept, to be said in the app's words.
        expect(ask([rec({ state: 'failed', reason: 'no ids', reasonCode: 'tree.no-ids' })])).toMatchObject({ state: 'discarded', failed: true, reasonCode: 'tree.no-ids' });
    });

    it('an older research without an inbox: unknown', () => {
        expect(pendingSendFate(sent(), 'tree_1', RID, { inbox: null, head: 'bbbbbbb', lastIntake: null })).toBeNull();
    });
});

describe('what the bridge says', () => {
    it('accepts: the gate the other way round; null from an older research', () => {
        expect(sanitizeAccepts(undefined)).toBeNull();
        expect(sanitizeAccepts({ sync: { auto: 'additions' }, sources: true, verified: true, media: null }))
            .toEqual({ syncAuto: 'additions', sources: true, verified: true, media: false, mediaMaxBytes: null, mediaRegion: false, mediaTypes: null, mediaBatch: null, mediaEstimate: null, mode: 'agent', review: false });
        expect(sanitizeAccepts({ sync: { auto: 'everything' }, sources: 'yes' }))
            .toEqual({ syncAuto: 'off', sources: false, verified: false, media: false, mediaMaxBytes: null, mediaRegion: false, mediaTypes: null, mediaBatch: null, mediaEstimate: null, mode: 'agent', review: true });
    });

    it('accepts: how a send is written and the mode (Strom Research with the immediate write)', () => {
        expect(sanitizeAccepts({ mode: 'research', sync: { auto: 'write' } })).toMatchObject({ syncAuto: 'write', mode: 'agent', review: false });
        expect(sanitizeAccepts({ mode: 'archive', sync: { auto: 'mirror' } })).toMatchObject({ syncAuto: 'mirror', mode: 'archive', review: false });
        // "off": every send waits in the inbox (sync.review on, and every research before the immediate write).
        expect(sanitizeAccepts({ mode: 'research', sync: { auto: 'off' } })).toMatchObject({ mode: 'agent', review: true });
        expect(sanitizeAccepts({ mode: 'robot' })?.mode).toBe('agent');
    });

    it('accepts: a research waiting for its agent (agentHere: false) and when the mode was switched', () => {
        // Waiting for an agent: still a research (no archive), the flag kept.
        expect(sanitizeAccepts({ mode: 'research', agentHere: false, sync: { auto: 'mirror' } }))
            .toMatchObject({ mode: 'agent', agentHere: false, syncAuto: 'mirror', review: false });
        // Only `false` counts; an archive needs no flag; absent (older bridge, agent here): as before.
        expect(sanitizeAccepts({ mode: 'research', agentHere: 'no' })?.agentHere).toBeUndefined();
        expect(sanitizeAccepts({ mode: 'research', agentHere: true })?.agentHere).toBeUndefined();
        expect(sanitizeAccepts({ mode: 'archive', agentHere: false })?.agentHere).toBeUndefined();
        expect(sanitizeAccepts({ mode: 'research' })).not.toHaveProperty('agentHere');
        // The date of the last switch, when the bridge says (a date only).
        expect(sanitizeAccepts({ mode: 'archive', modeSince: '2026-10-10T08:00:00Z' })?.modeSince).toBe('2026-10-10T08:00:00Z');
        expect(sanitizeAccepts({ mode: 'archive', modeSince: 'yesterday' })).not.toHaveProperty('modeSince');
    });

    it('batches: a batch nobody sorts is kept (kept: true only), the state stays open or closed (K4.5)', () => {
        const batches = sanitizeLiveStatus({ tree: RID, features: ['batch.kept'], batches: [
            { id: 'b-12345678', name: 'Matriky', state: 'closed', kept: true, files: 5, sorted: 0 },
            { id: 'b-87654321', name: 'Fotky', state: 'whatever', files: 3, sorted: 1 },
            { id: 'b-11112222', name: 'Listy', state: 'kept', kept: 'yes', files: 2, sorted: 0 },
            { id: 'b-33334444', name: 'Nové', state: 'open', kept: true, files: 1, sorted: 0 },
        ] })?.batches;
        expect(batches?.map(b => b.state)).toEqual(['closed', 'closed', 'closed', 'open']);
        expect(batches?.map(b => b.kept)).toEqual([true, undefined, undefined, true]);
        expect(batches?.[1]).not.toHaveProperty('kept');
    });

    it('inbox: clean entries only', () => {
        const inbox = sanitizeInbox({
            trees: [
                { tree: 'tree_1700000000000_ab12c', at: '2026-10-02T14:32:05Z', changes: 6, sent: 'v2-1k3f-abc-def' },
                { tree: '<script>', at: 'x', changes: -1, sent: 'bad value!' },
                { tree: RID, at: 'nope', changes: 'many' },
            ],
            material: 2,
        });
        expect(inbox?.trees).toEqual([
            { tree: 'tree_1700000000000_ab12c', at: '2026-10-02T14:32:05Z', changes: 6, sent: 'v2-1k3f-abc-def' },
            { tree: RID, at: '', changes: null, sent: '' },
        ]);
        expect(inbox?.material).toBe(2);
        expect(sanitizeInbox('x')).toBeNull();
    });

    it('sends: known states only, the reason as plain text', () => {
        const sends = sanitizeLiveStatus({ tree: RID, sends: [
            { intake: 'R20261002143205123-a1b2', at: '2026-10-02T14:32:05Z', state: 'discarded', changes: 6, tree: 'tree_1', sent: 'v2-x', decidedAt: '2026-10-02T15:10:00Z', reason: 'zkouška\u0000' },
            { intake: 'R3', state: 'written', conflicts: [{ id: 'X0003', person: 'P0012', fact: 'BIRT' }, { id: 'X0004', family: 'F0007', person: 'P0013' }] },
            { intake: 'R4', state: 'undone', decidedAt: '2026-10-03T09:00:00Z' },
            { intake: 'R2', state: 'exploded' },
            { intake: 'bad mark', state: 'written' },
        ] })?.sends;
        expect(sends).toEqual([{ intake: 'R20261002143205123-a1b2', at: '2026-10-02T14:32:05Z', state: 'discarded', changes: 6, tries: null,
            tree: 'tree_1', sent: 'v2-x', decidedAt: '2026-10-02T15:10:00Z', reason: 'zkouška', conflicts: null, conflictPersons: [] },
            { intake: 'R3', at: '', state: 'written', changes: null, tries: null, tree: '', sent: '', decidedAt: '', reason: '', conflicts: 2, conflictPersons: ['P0012', 'P0013'], conflictIds: ['X0003', 'X0004'] },
            { intake: 'R4', at: '', state: 'undone', changes: null, tries: null, tree: '', sent: '', decidedAt: '2026-10-03T09:00:00Z', reason: '', conflicts: null, conflictPersons: [] }]);
        expect(sanitizeLiveStatus({ tree: RID })?.sends).toBeNull();
    });

    it('the status carries both; an older status has neither', () => {
        expect(sanitizeLiveStatus({ tree: RID })?.accepts).toBeNull();
        const status = sanitizeLiveStatus({ tree: RID, accepts: { sources: true }, inbox: { trees: [] } });
        expect(status?.accepts?.sources).toBe(true);
        expect(status?.inbox).toEqual({ trees: [], material: 0 });
    });
});

describe('the header of a send', () => {
    it('names the app tree, the transcripts and the state sent', () => {
        const lines = researchHeaderLines({ id: RID, head: 'aaaaaaa', appTree: 'tree_1700000000000_ab12c', transcripts: 'evidence', sent: 'v2-1k3f-abc-def' });
        expect(lines).toEqual([
            `1 _STROM_TREE ${RID}`, '1 _STROM_HEAD aaaaaaa', '1 _STROM_APP_TREE tree_1700000000000_ab12c',
            '1 _STROM_TRANSCRIPTS evidence', '1 _STROM_SENT v2-1k3f-abc-def',
        ]);
    });

    it('leaves out what does not fit the research\'s rules', () => {
        const lines = researchHeaderLines({ id: RID, appTree: 'tree with spaces', sent: 'x'.repeat(65) });
        expect(lines).toEqual([`1 _STROM_TREE ${RID}`]);
    });
});

describe('lead or evidence: the user\'s transcripts', () => {
    const src = (extra: Partial<Source> = {}): Source => ({ id: 's1', title: 'Křestní matrika Čáslav', transcript: 'Anna, dcera Josefa', reference: 'fol. 112', ...extra });

    it('lead: the checkbox for every source of the user\'s with a transcript', () => {
        expect(verifiedOffer(src(), link(), true)).toBe('checkbox');
        expect(verifiedOffer(src({ transcript: '' }), link(), true)).toBe('none');
        expect(verifiedOffer(src(), link(), false)).toBe('none');
        expect(verifiedOffer(src(), undefined, true)).toBe('none');
    });

    it('evidence: older sources keep the checkbox until they change; new ones are covered by the tree', () => {
        const older = { s1: sourceReadingHash(src()) };
        const l = link({ transcripts: 'evidence', olderSources: older });
        expect(isOlderSource(src(), l)).toBe(true);
        expect(verifiedOffer(src(), l, true)).toBe('checkbox');
        expect(verifiedOffer(src({ transcript: 'Anna, dcera Josefa Fíška' }), l, true)).toBe('byTree');
        expect(verifiedOffer(src({ id: 's2' }), l, true)).toBe('byTree');
        // Already ticked: shown (it can be unticked).
        expect(verifiedOffer(src({ id: 's2', transcriptVerified: true }), l, true)).toBe('checkbox');
    });

    it('the research\'s own reading: no checkbox', () => {
        expect(researchReadSource(src({ readBy: 'research' }), link())).toBe(true);
        expect(researchReadSource(src({ readBy: 'user', refn: 'S0042' }), link())).toBe(false);
        expect(researchReadSource(src({ refn: 'S0042' }), link())).toBe(true);
        // Numbered by the research but sent from here: the user's reading.
        expect(researchReadSource(src({ refn: 'S0042' }), link({ sentSources: { s1: 'x' } }))).toBe(false);
        expect(verifiedOffer(src({ readBy: 'both' }), link(), true)).toBe('none');
    });

    it('the older unverified sources the dialog links to', () => {
        const data = { version: STROM_DATA_VERSION, persons: {}, partnerships: {}, sources: {
            s1: src(), s2: src({ id: 's2', transcriptVerified: true }), s3: src({ id: 's3' }),
        } } as unknown as StromData;
        const l = link({ transcripts: 'evidence', olderSources: { s1: sourceReadingHash(src()), s2: sourceReadingHash(src({ id: 's2' })) } });
        expect(unverifiedOlderSources(data, l).map(s => s.id)).toEqual(['s1']);
        expect(unverifiedOlderSources(data, link())).toEqual([]);
    });
});

describe('GEDCOM: _STROM_VERIFIED and _STROM_READ', () => {
    const data = (extra: Partial<Source>): StromData => ({
        version: STROM_DATA_VERSION, persons: {}, partnerships: {},
        sources: { s1: { id: 's1', title: 'Křestní matrika Čáslav', transcript: 'Anna, dcera Josefa', ...extra } },
    } as unknown as StromData);

    it('a verified transcript goes out and comes back', () => {
        const ged = exportToGedcom(data({ transcriptVerified: true }), 'T').content;
        expect(ged).toMatch(/1 TEXT Anna, dcera Josefa\r?\n1 _STROM_VERIFIED Y/);
        const back = Object.values(convertToStrom(parseGedcom(ged)).data.sources ?? {})[0];
        expect(back.transcriptVerified).toBe(true);
    });

    it('no transcript, nothing verified', () => {
        const ged = exportToGedcom(data({ transcript: undefined, transcriptVerified: true }), 'T').content;
        expect(ged).not.toContain('_STROM_VERIFIED');
    });

    it('who read the entry, from a research file (only the three values)', () => {
        const ged = (who: string) => ['0 HEAD', '1 CHAR UTF-8', '0 @S1@ SOUR', '1 TITL Oddací matrika', '1 TEXT znění', `1 _STROM_READ ${who}`, '0 TRLR'].join('\n');
        const readBy = (who: string) => Object.values(convertToStrom(parseGedcom(ged(who))).data.sources ?? {})[0].readBy;
        expect(readBy('both')).toBe('both');
        expect(readBy('research')).toBe('research');
        expect(readBy('somebody')).toBeUndefined();
    });
});

describe('an entry made in the app comes back with the research\'s number', () => {
    it('keeps its id (title, archive, page and wording match)', () => {
        const previous = { version: STROM_DATA_VERSION, persons: {}, partnerships: {},
            sources: { s_app: { id: 's_app', title: 'Matrika', reference: 'fol. 3', transcript: 'Jan' } } } as unknown as StromData;
        const next = { version: STROM_DATA_VERSION, persons: {}, partnerships: {},
            sources: { s_new: { id: 's_new', title: 'Matrika', reference: 'fol. 3', transcript: 'Jan', refn: 'S0042' } } } as unknown as StromData;
        const stable = stabilizeIds(next, previous);
        expect(Object.keys(stable.sources ?? {})).toEqual(['s_app']);
        expect(stable.sources?.s_app.refn).toBe('S0042');
    });
});

describe('a write that left conflicts (finding 40)', () => {
    it('its version newer: the conflicts to decide, not "a newer version"; it wants attention', () => {
        const st = researchSyncState(input({ link: link({ sent: sent({ state: 'written', conflicts: 1 }) }), remoteHead: 'bbbbbbb' }));
        expect(st.kind).toBe('writtenConflicts');
        expect(researchSyncWantsAttention(st.kind)).toBe(true);
    });
    it('without conflicts: newer as before', () => {
        expect(researchSyncState(input({ link: link({ sent: sent({ state: 'written' }) }), remoteHead: 'bbbbbbb' })).kind).toBe('newer');
    });
});

describe('the bridge says its mode (or not)', () => {
    it('modeSaid only when the bridge names a mode', () => {
        expect(sanitizeAccepts({ mode: 'archive' })).toMatchObject({ mode: 'archive', modeSaid: true });
        expect(sanitizeAccepts({ mode: 'research' })).toMatchObject({ mode: 'agent', modeSaid: true });
        expect(sanitizeAccepts({ sources: true })?.modeSaid).toBeUndefined();
    });
});

describe('conflictTakeovers (finding 37)', () => {
    const person = (id: string, first: string, extra: Record<string, unknown> = {}) =>
        ({ id, firstName: first, lastName: 'Nováková', gender: 'female', partnerships: [], childIds: [], ...extra });
    const tree = (persons: Record<string, unknown>) => ({ version: STROM_DATA_VERSION, persons, partnerships: {} }) as unknown as StromData;
    const open = { research: { conflicts: [{ id: 'X0001', fact: 'NAME', status: 'open', values: [{ value: 'Marie' }, { value: 'Marianna' }] }] } };
    it('an open conflict over a value the user has: taken over', () => {
        expect(conflictTakeovers(tree({ p1: person('p1', 'Marianna') }), tree({ p1: person('p1', 'Marie', open) }))).toEqual(['p1']);
    });
    it('the same value, a value the research adds, or the conflict decided: none', () => {
        expect(conflictTakeovers(tree({ p1: person('p1', 'Marianna') }), tree({ p1: person('p1', 'Marianna', open) }))).toEqual([]);
        expect(conflictTakeovers(tree({ p1: person('p1', 'Marianna') }), tree({ p1: person('p1', 'Marianna', { ...open, birthDate: '1880' }) }))).toEqual([]);
        const decided = { research: { conflicts: [{ ...open.research.conflicts[0], status: 'decided' }] } };
        expect(conflictTakeovers(tree({ p1: person('p1', 'Marianna') }), tree({ p1: person('p1', 'Marie', decided) }))).toEqual([]);
    });
    it('no conflict there: the research may change it (written as sent)', () => {
        expect(conflictTakeovers(tree({ p1: person('p1', 'Marianna') }), tree({ p1: person('p1', 'Marie') }))).toEqual([]);
    });
});

describe('the research\'s conflicts from a version not loaded (finding 40)', () => {
    const person = (id: string, first: string, extra: Record<string, unknown> = {}) =>
        ({ id, firstName: first, lastName: 'Nováková', gender: 'female', partnerships: [], childIds: [], ...extra });
    const tree = (persons: Record<string, unknown>) => ({ version: STROM_DATA_VERSION, persons, partnerships: {} }) as unknown as StromData;
    const conflict = (user: string) => ({ research: { conflicts: [{ id: 'X0001', fact: 'NAME', status: 'open', values: [{ value: 'Marie' }, { value: user }] }] } });

    it('the conflict with the user\'s newer value is read, and whose values that version would take over', () => {
        const app = tree({ p1: person('p1', 'Marietta', conflict('Marianna')), p2: person('p2', 'Jan') });
        const research = tree({ p1: person('p1', 'Marie', conflict('Marietta')), p2: person('p2', 'Jan') });
        const held = heldConflicts(app, research, 'c1c1', 'c2c2');
        expect(held).toMatchObject({ base: 'c1c1', head: 'c2c2', takeovers: ['p1'] });
        expect(held.persons.p1[0].values.map(v => v.value)).toEqual(['Marie', 'Marietta']);
        expect(held.persons.p2).toBeUndefined();
    });

    it('the same conflicts as the tree has: nothing kept; one decided there: kept', () => {
        const same = tree({ p1: person('p1', 'Marie', conflict('Marianna')) });
        expect(heldConflicts(same, same, 'a', 'b')).toMatchObject({ persons: {}, takeovers: [] });
        const decided = tree({ p1: person('p1', 'Marie', { research: { conflicts: [{ ...conflict('Marianna').research.conflicts[0], status: 'decided' }] } }) });
        expect(heldConflicts(same, decided, 'a', 'b').persons.p1[0].status).toBe('decided');
    });

    it('a later send without a conflict: the written conflict stays the state while that version holds it', () => {
        const written = link({ sent: sent({ state: 'written', closedAt: '2026-10-02T14:33:00Z', conflicts: 0 }) });
        const base = { link: written, matchesBase: false, current: 'fp-sent', remoteHead: 'bbbbbbb' };
        expect(researchSyncState(input(base)).kind).toBe('newer');
        expect(researchSyncState(input({ ...base, heldConflicts: true })).kind).toBe('writtenConflicts');
    });
});

describe('conflicts of a send whose write was loaded since (no "Written, N conflicts" after the research moves on)', () => {
    const rec = (intake: string, decidedAt: string, conflicts: number | null, tree = 'T1') =>
        ({ intake, at: decidedAt, state: 'written', changes: 11, tries: null, tree, sent: '', decidedAt, reason: '', conflicts, conflictPersons: [] }) as never;
    const ours = (t: string) => t === 'T1';
    const open = (sends: never[], since: string) => unloadedWrittenSends(sends, ours, since).reduce((n, r) => n + (r.conflicts ?? 0), 0);

    it('a send written before the tree loaded the research\'s version: its open conflicts are in the tree, not held there', () => {
        const sends = [rec('R1', '2026-10-19T20:43:38Z', 4)];
        // Not loaded since the write: the research's version holds its values over the user's.
        expect(open(sends, '2026-10-19T20:00:00Z')).toBe(4);
        // Loaded after it (and the research moved on since: an update, its agent's work): nothing held.
        expect(open(sends, '2026-10-20T08:00:00Z')).toBe(0);
        // No load known: counted as before.
        expect(open(sends, '')).toBe(4);
    });

    it('only written sends of this tree; a later write with conflicts still counts after an older load', () => {
        const sends = [rec('R1', '2026-10-19T20:43:38Z', 4), rec('R2', '2026-10-21T09:00:00Z', 2),
            { ...(rec('R3', '2026-10-21T09:05:00Z', 5) as object), state: 'undone' } as never, rec('R4', '2026-10-21T09:10:00Z', 7, 'T2')];
        expect(unloadedWrittenSends(sends, ours, '2026-10-20T08:00:00Z').map(r => r.intake)).toEqual(['R2']);
        expect(unloadedWrittenSends(null, ours, '2026-10-20T08:00:00Z')).toEqual([]);
    });

    it('the state: after the load, the research moving on is a newer version, not the old write\'s conflicts', () => {
        const loaded = link({ syncedAt: '2026-10-20T08:00:00Z', head: 'bbbbbbb' });
        const sends = [rec('R1', '2026-10-19T20:43:38Z', 4)];
        const base = { link: loaded, remoteHead: 'ccccccc', written: { at: '2026-10-19T20:43:34Z', changes: 11, conflicts: 4 } };
        expect(researchSyncState(input({ ...base, openConflicts: open(sends, loaded.syncedAt) > 0 })).kind).toBe('newer');
        // Before that load, the same write keeps them in sight.
        const before = link({ syncedAt: '2026-10-19T20:00:00Z', head: 'bbbbbbb' });
        expect(researchSyncState(input({ ...base, link: before, openConflicts: open(sends, before.syncedAt) > 0 })).kind).toBe('writtenConflicts');
    });
});

describe('"Written, N conflicts": the write\'s conflicts, each once (1021)', () => {
    const rec = (intake: string, conflicts: number | null, ids?: string[]) =>
        ({ intake, at: '2026-10-19T20:43:34Z', state: 'written', changes: 11, tries: null, tree: 'T1', sent: '', decidedAt: '2026-10-19T20:43:38Z',
            reason: '', conflicts, conflictPersons: [], ...(ids ? { conflictIds: ids } : {}) }) as never;

    it('counted by their ids, each once, less those decided here since', () => {
        const sends = [rec('R2', 2, ['X0004', 'X0002']), rec('R1', 2, ['X0002', 'X0003'])];
        expect(writtenConflictCount(sends, null)).toBe(3);
        expect(writtenConflictCount(sends, new Set(['X0003']))).toBe(2);
    });

    it('without all their ids: the largest single count, never the sum; none open: 0', () => {
        expect(writtenConflictCount([rec('R2', 4), rec('R1', 2, ['X0002', 'X0003'])], null)).toBe(4);
        expect(writtenConflictCount([rec('R1', 25, ['X0001'])], null)).toBe(25);
        expect(writtenConflictCount([rec('R1', 0), rec('R2', null)], null)).toBe(0);
        expect(writtenConflictCount([], null)).toBe(0);
    });

    it('the research\'s record names the conflicts\' ids', () => {
        const status = sanitizeLiveStatus({ tree: { id: RID }, sends: [{ intake: 'R1', state: 'written', conflicts: [{ id: 'X0002', person: 'P0003' }, { id: 'X0005' }] }] });
        expect(status?.sends?.[0]).toMatchObject({ conflicts: 2, conflictIds: ['X0002', 'X0005'] });
        expect(sanitizeLiveStatus({ tree: { id: RID }, sends: [{ intake: 'R1', state: 'written', conflicts: 2 }] })?.sends?.[0].conflictIds).toBeUndefined();
    });
});

describe('a research that leaves out what a send taken back brought (finding 43)', () => {
    it('Strom Research 1.12.0-rc.19 and later', () => {
        expect(researchKeepsTakenBack('1.12.0-rc.18')).toBe(false);
        expect(researchKeepsTakenBack('1.12.0-rc.19')).toBe(true);
        expect(researchKeepsTakenBack('1.12.0')).toBe(true);
        expect(researchKeepsTakenBack('1.12.1')).toBe(true);
        expect(researchKeepsTakenBack('1.13.0-rc.1')).toBe(true);
        expect(researchKeepsTakenBack('1.11.4')).toBe(false);
        expect(researchKeepsTakenBack('')).toBe(false);
    });
    it('by the bridge\'s features first (rc.20), its version only without them', () => {
        expect(researchKeepsTakenBack('1.12.0-rc.18', ['sync.again', 'sync.takenBack'])).toBe(true);
        expect(researchKeepsTakenBack('1.12.0', ['sync.again'])).toBe(false);
        expect(researchKeepsTakenBack('1.12.0-rc.19', null)).toBe(true);
        expect(sanitizeLiveStatus({ tree: { id: RID }, features: ['sync.again', 'sync.takenBack', 42, '<x>'] })?.features).toEqual(['sync.again', 'sync.takenBack']);
        expect(sanitizeLiveStatus({ tree: { id: RID } })?.features).toBeNull();
    });
    it('the reply says how many changes it left out', () => {
        expect(sanitizeSyncReply({ ok: true, takenBack: 2, undoneSince: ['R1'] })).toMatchObject({ takenBack: 2, undoneSince: ['R1'] });
        expect(sanitizeSyncReply({ ok: true }).takenBack).toBeNull();
    });
});

describe('the send taken back a reply names (finding B)', () => {
    const rec = (intake: string, at: string, state: string) => ({ intake, at, state, changes: 1, tries: null, tree: '', sent: '', decidedAt: '', reason: '', conflicts: null, conflictPersons: [] }) as never;
    it('the latest by the research\'s records, whatever the order; marks it does not list count as older', () => {
        const sends = [rec('R1', '2026-10-04T05:50:00Z', 'undone'), rec('R2', '2026-10-04T05:55:00Z', 'undone'), rec('R3', '2026-10-04T05:57:00Z', 'undone')];
        expect(latestUndone(['R3', 'R1', 'R2'], sends)).toBe('R3');
        expect(latestUndone(['R2', 'R1'], sends)).toBe('R2');
        expect(latestUndone(['R9', 'R1'], sends)).toBe('R1');
        expect(latestUndone(['R8', 'R9'], sends)).toBe('R9');
        expect(latestUndone(['R1', 'R2'], null)).toBe('R2');
        expect(latestUndone([], sends)).toBe('');
    });
    it('a send written again since (`again`) is not taken back any more, nor one taken back before it (R3 of the rc.49 round)', () => {
        const sends = [rec('R1', '2026-10-04T05:50:00Z', 'undone'), { ...(rec('R2', '2026-10-04T05:55:00Z', 'undone') as object), again: 'R4' } as never,
            rec('R5', '2026-10-04T06:00:00Z', 'undone')];
        expect(latestUndone(['R1', 'R2'], sends)).toBe('');
        expect(latestUndone(['R2'], sends)).toBe('');
        expect(latestUndone(['R1', 'R2', 'R5'], sends)).toBe('R5');
        // Written again by this app (`resent`) the same way.
        expect(latestUndone(['R1', 'R5'], [rec('R1', '2026-10-04T05:50:00Z', 'undone'), rec('R5', '2026-10-04T06:00:00Z', 'undone')], ['R5'])).toBe('');
        expect(sanitizeLiveStatus({ tree: { id: RID }, sends: [{ intake: 'R2', state: 'undone', again: 'R4' }] })?.sends?.[0].again).toBe('R4');
        expect(sanitizeLiveStatus({ tree: { id: RID }, sends: [{ intake: 'R2', state: 'undone', resent: true }] })?.sends?.[0].again).toBe('yes');
    });
    it('what Send again of a later send left behind: the older ones taken back, said until loaded after them (the beta.70 round)', () => {
        const mine = (r: object) => ({ ...r, tree: 'T1', decidedAt: '2026-10-04T06:10:00Z' }) as never;
        const sends = [mine(rec('R1', '2026-10-04T05:50:00Z', 'undone')), mine(rec('R2', '2026-10-04T05:55:00Z', 'undone')),
            { ...(rec('R9', '2026-10-04T05:56:00Z', 'undone') as object), tree: 'T2', decidedAt: '2026-10-04T06:10:00Z' } as never];
        const ours = (t: string) => t === 'T1';
        // Nothing written again: nothing left behind (the open one is offered as usual).
        expect(undoneLeftBehind(sends, ours, [])).toEqual([]);
        // R2 written again by this app: R1, older, left behind (another tree's never).
        expect(undoneLeftBehind(sends, ours, ['R2']).map((r: { intake: string }) => r.intake)).toEqual(['R1']);
        // Its version loaded after the undo: settled.
        expect(undoneLeftBehind(sends, ours, ['R2'], '2026-10-04T06:20:00Z')).toEqual([]);
        // Written again itself: not left behind.
        expect(undoneLeftBehind(sends, ours, ['R2', 'R1'])).toEqual([]);
    });
});

describe('the numbers a send got (ids, rc.26)', () => {
    it('kept on people and sources without a number, never over one; the answer read', async () => {
        const { applySyncIds, sanitizeSyncReply } = await import('../research-link.js');
        const data = { version: STROM_DATA_VERSION, persons: {
            a: { id: 'a', firstName: 'Petr', lastName: 'V', gender: 'male', partnerships: [], parentIds: [], childIds: [] },
            b: { id: 'b', firstName: 'Jan', lastName: 'V', gender: 'male', refn: 'P0003', partnerships: [], parentIds: [], childIds: [] },
        }, partnerships: {}, sources: { s: { id: 's', title: 'Matrika' } } } as unknown as StromData;
        const xrefs = { persons: new Map([['a', '@I1@'], ['b', '@I2@']]), sources: new Map([['s', '@S1@']]) };
        const reply = sanitizeSyncReply({ ok: true, ids: { persons: { '@I1@': 'P0099', '@I2@': 'P0100', '@bad': 'P1' }, sources: { '@S1@': 'S0007' } } });
        const out = applySyncIds(data, xrefs, reply.ids!);
        expect(out.changed).toBe(2);
        expect(out.data.persons['a' as never].refn).toBe('P0099');
        expect(out.data.persons['b' as never].refn).toBe('P0003');
        expect(out.data.sources!.s.refn).toBe('S0007');
        expect(applySyncIds(out.data, xrefs, reply.ids!).changed).toBe(0);
    });
});

describe('a send refused, by its code', () => {
    /** The codes a `/sync` refusal carries (Strom Research: said() in core/live.ts). */
    const CODES = ['tree.large', 'tree.other-research', 'tree.foreign', 'tree.empty', 'adopt.busy', 'send.failed', 'research.link', 'sync.unfinished'];

    it('says why in the app\'s language for every code the research sends', () => {
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            const words = getStringsForLang(lang).sync.refusedCodes;
            for (const code of CODES) {
                const why = syncRefusalReason(code, words);
                expect(why, `${lang} ${code}`).not.toBe('');
                // A clause that goes after "Reason from the research:" (and the toast's colon).
                expect(why, `${lang} ${code}`).not.toMatch(/\.$/);
            }
        }
        expect(syncRefusalReason('tree.foreign', getStringsForLang('cs').sync.refusedCodes)).toBe(
            'tohle nevypadá jako rodokmen tohoto výzkumu; lze ho vyexportovat a načíst ve výzkumu jako jiný rodokmen');
        expect(getStringsForLang('cs').sync.refusedReason('tento strom patří jinému výzkumu')).toBe('Důvod od výzkumu: tento strom patří jinému výzkumu.');
    });

    it('a folder of the research that is a link leading out of it (`research.link`): the reason, the folder in the details', () => {
        const reply = sanitizeSyncReply({ ok: false, error: 'Složka /v/tree je odkaz', text: 'The folder /v/tree is a link', code: 'research.link', params: { folder: '/v/tree', to: '/w' } });
        expect(syncRefusalReason(reply.code, getStringsForLang('en').sync.refusedCodes)).toContain('nothing was saved');
        expect(reply.reason).toBe('/v/tree → /w');
    });

    it('an earlier large write left unfinished (`sync.unfinished`): what happened and where the way on is said', () => {
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            expect(syncRefusalReason('sync.unfinished', getStringsForLang(lang).sync.refusedCodes), lang).toContain('strom status');
        }
    });

    it('an unknown or missing code says no reason (a newer research): the generic words stand', () => {
        const words = getStringsForLang('en').sync.refusedCodes;
        expect(syncRefusalReason('tree.something-new', words)).toBe('');
        expect(syncRefusalReason('', words)).toBe('');
        expect(syncRefusalReason('toString', words)).toBe('');
        expect(sanitizeSyncReply({ ok: false, error: 'strom je moc velký', code: 'tree.large' }).code).toBe('tree.large');
    });
});

describe('the research\'s head after the app\'s own write (the family\'s material)', () => {
    it('in step before the write: the new head is the base', () => {
        expect(ownWriteHeadTarget(link(), 'aaaaaaa', 'bbbbbbb')).toBe('base');
    });
    it('in step with its own written send: the new head is that reply\'s', () => {
        const l = link({ sent: sent({ state: 'written', ownBase: true, replyHead: 'ccccccc' }) });
        expect(ownWriteHeadTarget(l, 'ccccccc', 'ddddddd')).toBe('own');
    });
    it('the research had moved on before: nothing is taken (its newer version stays offered)', () => {
        expect(ownWriteHeadTarget(link(), 'eeeeeee', 'fffffff')).toBeNull();
        expect(ownWriteHeadTarget(link({ sent: sent({ state: 'written', ownBase: false, replyHead: 'eeeeeee' }) }), 'eeeeeee', 'fffffff')).toBeNull();
    });
    it('the answer\'s parent decides: a commit of someone else\'s between the ask and the write is never absorbed', () => {
        // Asked right before: in step; the research wrote on another head (its agent committed meanwhile).
        expect(ownWriteHeadTarget(link(), 'aaaaaaa', 'fffffff', 'eeeeeee')).toBeNull();
        // Written right on the tree's head: taken, even when the asked head was older or unknown.
        expect(ownWriteHeadTarget(link(), '', 'bbbbbbb', 'aaaaaaa')).toBe('base');
        expect(ownWriteHeadTarget(link(), '1111111', 'bbbbbbb', 'aaaaaaa')).toBe('base');
        const l = link({ sent: sent({ state: 'written', ownBase: true, replyHead: 'ccccccc' }) });
        expect(ownWriteHeadTarget(l, 'ccccccc', 'ddddddd', 'eeeeeee')).toBeNull();
        expect(ownWriteHeadTarget(l, '', 'ddddddd', 'ccccccc')).toBe('own');
        // A write that wrote nothing (parent === head): nothing moved.
        expect(ownWriteHeadTarget(link(), 'aaaaaaa', 'aaaaaaa', 'aaaaaaa')).toBeNull();
    });
    it('no head before or after, or the same: nothing', () => {
        expect(ownWriteHeadTarget(link(), '', 'bbbbbbb')).toBeNull();
        expect(ownWriteHeadTarget(link(), 'aaaaaaa', '')).toBeNull();
        expect(ownWriteHeadTarget(link(), 'aaaaaaa', 'aaaaaaa')).toBeNull();
    });
});
