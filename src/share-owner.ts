/**
 * "Only the changes" between the two sides of a named share (spec 179 K3.1).
 *
 * The owner: which of the tree's shares can get only the changes, the change
 * file against the share's latest baseline (protected as the share was), and
 * the baseline's step forward once the file is saved: the new state is kept
 * under `${exportId}#${seq}` (shareBaselineKey) while the file keeps the
 * share's exportId, so the relative's tree (its `receivedExportId`) finds it.
 * The next file of the same share follows that newest baseline.
 *
 * The relative: which tree a change file belongs to (its own share by
 * `receivedExportId`, the owner's tree by its shared export ids), a file of
 * another share of the same sender, and the baseline's step after Accept.
 *
 * No DOM; the tree's current data comes from the caller.
 */

import type { SharePhotos, ShareRecord, StromData, TreeId, TreeMetadata } from './types.js';
import { sharePacketMedia, type ShrinkOptions } from './share-photos.js';
import type { PrivacyMode } from './privacy.js';
import { TreeManager } from './tree-manager.js';
import {
    getBaselinePrivacy, getBaselineSavedAt, getBaselineSeq, getBaselineTreeId, listBaselines, loadBaseline, pruneShareBaselines,
    saveBaseline, shareBaselineKey,
} from './share-baselines.js';
import {
    applyChangePacket, buildProtectedChangePacket, isEmptyPacket, summarizeChangePacket,
    type ChangePacket, type ChangePacketMeta, type PacketSummary,
} from './share-diff.js';
import { protectForOutput } from './output-privacy.js';
import { safeFileName } from './filenames.js';

// ==================== THE OWNER ====================

/** Why only the changes cannot go to a share (ShareChoice.reason). */
export type ShareChoiceBlock = 'noBaseline' | 'privacyUnknown' | 'scope';

/** One share of the tree as the share dialog offers it (spec 179 K3.1). */
export interface ShareChoice extends ShareRecord {
    /** The number of change files sent to it so far (ShareRecord.seq, 0 when none). */
    seq: number;
    /** The baseline the next change file follows (shareBaselineKey). */
    baselineKey: string;
    /** Only the changes can go: the whole tree was shared, its newest baseline is kept and readable, its protection known. */
    hasBaseline: boolean;
    /** Why not, when `hasBaseline` is false. */
    reason?: ShareChoiceBlock;
}

/**
 * The tree's named shares, newest first, each with whether only the changes
 * can go to it: one read of the tree's baselines (listBaselines). A share of
 * a branch, a person's family tree or a list goes whole only (its next state
 * would need the scope worked out again). None in an older index.
 */
export async function listShareChoices(treeId: TreeId): Promise<ShareChoice[]> {
    const shares = TreeManager.getShares(treeId);
    if (!shares.length) return [];
    const baselines = new Map((await listBaselines(treeId)).map(b => [b.exportId, b]));
    return shares.slice().reverse().map(s => {
        const seq = s.seq ?? 0;
        const baselineKey = shareBaselineKey(s.exportId, seq);
        const b = baselines.get(baselineKey);
        const reason: ShareChoiceBlock | undefined = s.scope !== 'whole' ? 'scope'
            : !b?.usable ? 'noBaseline' : !b.privacy ? 'privacyUnknown' : undefined;
        return { ...s, seq, baselineKey, hasBaseline: !reason, ...(reason ? { reason } : {}) };
    });
}

/** The change file for a share, before it is saved (ownerChangePreview). */
export interface OwnerChangePreview {
    ok: true;
    share: ShareRecord;
    packet: ChangePacket;
    /** The file's text as it is saved. */
    json: string;
    /** Its size in bytes. */
    size: number;
    /** What it brings, counted as the relative's preview counts it (new, updated people, photos…). */
    summary: PacketSummary;
    /** Nothing the relative would take changed since the share (or its last change file): the button stays off. */
    empty: boolean;
    /** The share's protection, the file's too ("The same protection as the share of …"). */
    privacy: PrivacyMode;
    /** When the baseline the file follows was saved (the share, or its last change file), ms. */
    since: number;
    /** The tree as the file sends it (sharePacketMedia): the share's next baseline once the file is saved. */
    sent: StromData;
    /** The new and changed photos the file carries (spec 179 §4). */
    photoCount: number;
}

export type OwnerChangeResult = OwnerChangePreview | { ok: false; reason: 'noShare' | ShareChoiceBlock };

/** What the change file says of its sender (the dialog's fields). */
export interface OwnerChangeMeta {
    senderName?: string;
    senderMessage?: string;
    treeName?: string;
    /** The photos of the file (spec 179 §4): only the new and changed ones, smaller, whole or none. Missing: whole. */
    photos?: SharePhotos;
    /** Shrinks a photo (tests); default the canvas. */
    shrink?: ShrinkOptions;
}

/**
 * The owner's change file for the share `exportId` (spec 179 K3.1): the tree
 * `current` (with its images, expandedData) against the share's newest
 * baseline, both sides through the share's protection, its photos only the
 * new and changed ones as `meta.photos` says (`sent`: the share's next
 * baseline); the people added
 * since go protected too (never whole, S11). Its number is the share's next
 * (ChangePacket.seq); it keeps the share's exportId and says when the share
 * was made. Nothing is stored.
 */
export async function ownerChangePreview(
    treeId: TreeId, exportId: string, current: StromData, meta: OwnerChangeMeta = {}, year: number = new Date().getFullYear(),
): Promise<OwnerChangeResult> {
    const share = TreeManager.getShares(treeId).find(s => s.exportId === exportId);
    if (!share) return { ok: false, reason: 'noShare' };
    if (share.scope !== 'whole') return { ok: false, reason: 'scope' };
    const key = shareBaselineKey(exportId, share.seq);
    const privacy = await getBaselinePrivacy(key);
    const base = await loadBaseline(key);
    if (!base) return { ok: false, reason: 'noBaseline' };
    if (!privacy) return { ok: false, reason: 'privacyUnknown' };
    const seq = (share.seq ?? 0) + 1;
    // Only the new and changed photos, as chosen; the share's smaller copies of unchanged ones are no change.
    const sentMedia = await sharePacketMedia(base, current, meta.photos ?? 'full', meta.shrink);
    const sent = sentMedia.data;
    const packet = buildProtectedChangePacket(base, sent, privacy, {
        baseExportId: exportId, seq, baseSharedAt: share.createdAt,
        ...(meta.senderName ? { senderName: meta.senderName } : {}),
        ...(meta.senderMessage ? { senderMessage: meta.senderMessage } : {}),
        ...(meta.treeName ? { treeName: meta.treeName } : {}),
    }, year, { addedWhole: false });
    const json = JSON.stringify(packet, null, 2);
    // Counted against the share as the relative has it: the baseline through the same protection.
    const summary = summarizeChangePacket(protectForOutput(base, privacy, 'sharePacket', { year }), packet);
    // The protected people's changes alone (heldBack) bring the relative nothing.
    const empty = isEmptyPacket({ ...packet, heldBack: undefined });
    const since = await getBaselineSavedAt(key) ?? Date.parse(share.createdAt);
    return { ok: true, share, packet, json, size: new Blob([json]).size, summary, empty, privacy, since, sent, photoCount: sentMedia.photos };
}

/** The change file's name: `{tree}-{recipient}.strom-changes.json`. */
export function ownerChangeFileName(treeName: string | undefined, shareName: string | undefined): string {
    const tree = safeFileName(treeName, 'strom');
    const who = safeFileName(shareName, '');
    return `${who ? `${tree}-${who}` : tree}.strom-changes.json`;
}

/**
 * After the change file `seq` of a share was saved: the share's next state is
 * the tree as it went (`current`, the share's protection kept), its baseline
 * under `${exportId}#${seq}`; the share's baselines before the previous one
 * go. The share's number moves even when the baseline cannot be kept
 * (encryption locked): the share then offers the whole file only. Returns
 * whether the baseline was kept.
 */
export async function advanceShareBaseline(
    treeId: TreeId, exportId: string, seq: number, current: StromData, privacy: PrivacyMode, now: number = Date.now(),
): Promise<boolean> {
    TreeManager.markShareSent(treeId, exportId, seq);
    const kept = await saveBaseline(treeId, shareBaselineKey(exportId, seq), current, now, privacy, seq, 'share');
    await pruneShareBaselines(treeId, exportId, seq);
    return kept;
}

// ==================== THE RELATIVE (and the owner receiving a reply) ====================

/** Where a change file goes (findPacketTarget). */
export type PacketTarget =
    /** `baseKey`: the baseline it follows; `fromOwner`: the owner's change file to the relative's tree. */
    | { kind: 'tree'; tree: TreeMetadata; baseKey: string; fromOwner: boolean }
    /** A tree of the same sender's other share: the file cannot be used ("belongs to another share"). */
    | { kind: 'otherShare'; tree: TreeMetadata; sharedAt: string; treeSharedAt: string }
    | { kind: 'none' };

/**
 * The tree a change file belongs to (spec 179 K3.1). The owner's change file
 * (it has a number, `seq`) goes to the tree saved from its share
 * (`receivedExportId`); a reply goes to the tree that made the share (its
 * shared export ids, then the tree its baseline was kept for), its baseline
 * the state after the owner's file it follows (`baseSeq`). A file of the
 * owner's that no tree here was saved from, while a tree of the same sender
 * (the open one, else the only one from that sender) was: another share.
 */
export async function findPacketTarget(packet: ChangePacket, activeTreeId: TreeId | null): Promise<PacketTarget> {
    const id = packet.baseExportId;
    const received = TreeManager.findTreeByReceivedExportId(id);
    if (received && packet.seq) return { kind: 'tree', tree: received, baseKey: id, fromOwner: true };
    const replyKey = shareBaselineKey(id, packet.baseSeq);
    // A reply: the tree that made the share first (the relative's own tree may know the share's id too).
    let tree = TreeManager.getTrees().find(t => t.receivedExportId !== id && (t.lastExportId === id || t.sharedExportIds?.includes(id)))
        ?? TreeManager.findTreeBySharedExportId(id);
    if (!tree) {
        const treeId = await getBaselineTreeId(replyKey) ?? await getBaselineTreeId(id);
        if (treeId) tree = TreeManager.getTreeMetadata(treeId as TreeId);
    }
    tree ??= received;
    if (tree) {
        const own = tree.receivedExportId === id;
        return { kind: 'tree', tree, baseKey: own ? id : replyKey, fromOwner: own && !!packet.seq };
    }
    if (!packet.baseSharedAt) return { kind: 'none' };
    const active = activeTreeId ? TreeManager.getTreeMetadata(activeTreeId) : null;
    let other: TreeMetadata | null = active?.receivedExportId ? active : null;
    if (!other) {
        const sender = packet.senderName?.trim();
        const same = sender ? TreeManager.getTrees().filter(t => t.receivedExportId && t.receivedFrom?.trim() === sender) : [];
        other = same.length === 1 ? same[0] : null;
    }
    if (!other) return { kind: 'none' };
    return { kind: 'otherShare', tree: other, sharedAt: packet.baseSharedAt, treeSharedAt: other.receivedAt ?? other.createdAt };
}

/**
 * The owner's change file already taken: its number is not above the one
 * the relative's baseline keeps (an older app's tree keeps none: never).
 */
export async function ownerPacketTaken(packet: ChangePacket, baseKey: string): Promise<boolean> {
    return !!packet.seq && packet.seq <= await getBaselineSeq(baseKey);
}

/**
 * After the relative took the owner's change file (Accept): the share's
 * state moves on — the baseline the file followed with the file applied,
 * under the same key, with the file's number and the share's protection.
 * The relative's next reply follows it (ChangePacket.baseSeq).
 */
export async function advanceReceivedBaseline(
    treeId: TreeId, baseKey: string, base: StromData, packet: ChangePacket, now: number = Date.now(),
): Promise<boolean> {
    if (!packet.seq) return false;
    const privacy = await getBaselinePrivacy(baseKey);
    return saveBaseline(treeId, baseKey, applyChangePacket(base, packet), now, privacy ?? undefined, packet.seq, 'received');
}

/** The relative's change file back to the owner (relativeBackPacket). */
export interface BackPacket {
    packet: ChangePacket;
    json: string;
    size: number;
    /** Counted against the share as it arrived (through the same protection). */
    summary: PacketSummary;
    /** Photos new or changed since the share the file carries. */
    photos: number;
    empty: boolean;
}

/**
 * The relative's "Only the changes" (spec 179 §1, K1.1): the tree against the
 * share's baseline with the share's protection, never one chosen here (the
 * Settings' default is not used). A share of unknown protection (an older
 * version): the data go as they arrived — what came protected is protected in
 * the tree already — and the people added here go whole (K1.2). Only the new
 * and changed photos go, as `photos` says (spec 179 §4).
 */
export async function relativeBackPacket(
    base: StromData, current: StromData, privacy: PrivacyMode | null, meta: ChangePacketMeta, photos: SharePhotos,
    year: number = new Date().getFullYear(),
): Promise<BackPacket> {
    const mode = privacy ?? 'full';
    const sent = await sharePacketMedia(base, current, photos);
    const packet = buildProtectedChangePacket(base, sent.data, mode, meta, year);
    const json = JSON.stringify(packet, null, 2);
    const summary = summarizeChangePacket(protectForOutput(base, mode, 'sharePacket', { year }), packet);
    return { packet, json, size: new Blob([json]).size, summary, photos: sent.photos, empty: isEmptyPacket(packet) };
}
