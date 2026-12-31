/**
 * A reply to an earlier share is still a reply (1210 C4): every file a tree
 * makes keeps its export id on the tree (sharedExportIds, the newest 50), so
 * a relative answering the first of two shares finds the tree. An index of
 * an older version (only lastExportId) keeps working. All data is invented.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../storage.js', () => ({
    StorageManager: {
        async init() {},
        async get() { return null; },
        set() { return Promise.resolve(); },
        async delete() {},
        async heldKeys(store: string, ids: string[]): Promise<Set<string>> {
            const all = new Set<string>(await (this as unknown as { keys(s: string): Promise<string[]> }).keys(store));
            return new Set(ids.filter(id => all.has(id)));
        },
        async keys() { return []; },
        async getAll() { return []; },
        async flush() {},
    },
}));

import { TreeManager, SHARED_EXPORT_IDS_KEPT } from '../tree-manager.js';
import { classifyShareFile } from '../share.js';
import type { EmbeddedDataEnvelope, StromData, TreeId, TreeMetadata } from '../types.js';

function meta(id: string, name: string, extra: Partial<TreeMetadata> = {}): TreeMetadata {
    return {
        id: id as TreeId, name, createdAt: '2026-01-01', lastModifiedAt: '2026-01-01',
        personCount: 0, partnershipCount: 0, sizeBytes: 0, ...extra,
    };
}

function resetTreeManager(trees: TreeMetadata[]): void {
    const tm = TreeManager as unknown as {
        index: { version: number; activeTreeId: TreeId | null; trees: TreeMetadata[] };
        initialized: boolean; saveQueues: Map<TreeId, Promise<void>>; unreadableTrees: Set<TreeId>;
    };
    tm.index = { version: 1, activeTreeId: trees[0]?.id ?? null, trees };
    tm.initialized = true;
    tm.saveQueues = new Map();
    tm.unreadableTrees = new Set();
}

const reply = (to: string): EmbeddedDataEnvelope => ({
    exportId: 'exp_reply', exportedAt: '', appVersion: '3.38.0', treeName: 'Klenovcovi',
    data: { persons: {}, partnerships: {} } as unknown as StromData, senderName: 'Bratranec', replyToExportId: to,
});

describe('a reply to an earlier share of the tree (C4)', () => {
    beforeEach(() => resetTreeManager([meta('t_own', 'Klenovcovi'), meta('t_other', 'Other')]));

    it('is recognised after another share of the same tree', () => {
        TreeManager.setLastExportId('t_own' as TreeId, 'exp_A');
        TreeManager.setLastExportId('t_own' as TreeId, 'exp_B');
        const kind = classifyShareFile(reply('exp_A'), id => TreeManager.findTreeBySharedExportId(id));
        expect(kind.kind).toBe('reply');
        if (kind.kind === 'reply') expect(kind.tree.id).toBe('t_own');
        // The last share still answers too.
        expect(TreeManager.findTreeBySharedExportId('exp_B')?.id).toBe('t_own');
        expect(TreeManager.getTreeMetadata('t_own' as TreeId)?.lastExportId).toBe('exp_B');
    });

    it('a tree of an older index (only lastExportId) keeps that id when it shares again', () => {
        resetTreeManager([meta('t_own', 'Klenovcovi', { lastExportId: 'exp_old' })]);
        expect(TreeManager.findTreeBySharedExportId('exp_old')?.id).toBe('t_own');
        TreeManager.setLastExportId('t_own' as TreeId, 'exp_new');
        expect(TreeManager.findTreeBySharedExportId('exp_old')?.id).toBe('t_own');
        expect(TreeManager.getTreeMetadata('t_own' as TreeId)?.sharedExportIds).toEqual(['exp_old', 'exp_new']);
    });

    it('keeps the newest ids only, each once', () => {
        for (let i = 0; i < SHARED_EXPORT_IDS_KEPT + 5; i++) TreeManager.setLastExportId('t_own' as TreeId, `exp_${i}`);
        TreeManager.setLastExportId('t_own' as TreeId, 'exp_10');
        const ids = TreeManager.getTreeMetadata('t_own' as TreeId)!.sharedExportIds!;
        expect(ids).toHaveLength(SHARED_EXPORT_IDS_KEPT);
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids[ids.length - 1]).toBe('exp_10');
        expect(TreeManager.findTreeBySharedExportId('exp_0')).toBeNull();
        expect(TreeManager.findTreeBySharedExportId(`exp_${SHARED_EXPORT_IDS_KEPT + 4}`)?.id).toBe('t_own');
    });

    it('an earlier share is not the tree\'s own file again (findTreeByExportId unchanged)', () => {
        TreeManager.setLastExportId('t_own' as TreeId, 'exp_A');
        TreeManager.setLastExportId('t_own' as TreeId, 'exp_B');
        expect(TreeManager.findTreeByExportId('exp_A')).toBeNull();
    });
});
