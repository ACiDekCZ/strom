import { describe, it, expect } from 'vitest';
import { filesLeftAfterSend, FILES_TOLD_MAX } from '../files-told.js';
import { researchSyncState } from '../research-sync.js';
import type { ResearchLink } from '../types.js';

/** Changes of files the research was sent and took nothing of (0 changes, no reason, 1223). */
describe('filesLeftAfterSend', () => {
    const K = 'm1|', T = 'm1|title';
    it('nothing taken: kept; a send without files changes nothing', () => {
        const left = filesLeftAfterSend(undefined, [{ key: K, how: 'off' }], { nothing: true });
        expect(left).toEqual({ [K]: 'off' });
        expect(filesLeftAfterSend(left, [], { nothing: true })).toEqual(left);
        expect(filesLeftAfterSend(undefined, [], { nothing: true })).toBeUndefined();
    });
    it('put back as it was: as the research has it, its title with it', () => {
        expect(filesLeftAfterSend({ [K]: 'off' }, [{ key: K, how: 'add' }, { key: T, how: 'add' }], { nothing: true })).toBeUndefined();
        expect(filesLeftAfterSend({ [K]: 'add', [T]: 'add' }, [{ key: K, how: 'off' }], { nothing: true })).toBeUndefined();
    });
    it('a send that wrote: what it carried is told, files named clear all, other changes leave it', () => {
        expect(filesLeftAfterSend({ [K]: 'off' }, [], { nothing: false })).toEqual({ [K]: 'off' });
        expect(filesLeftAfterSend({ [K]: 'off' }, [], { nothing: false, files: true })).toBeUndefined();
        expect(filesLeftAfterSend({ [K]: 'add' }, [{ key: K, how: 'edit' }], { nothing: false })).toBeUndefined();
    });
    it('never above the limit', () => {
        const many = Array.from({ length: FILES_TOLD_MAX + 5 }, (_, i) => ({ key: `p${i}|m|`, how: 'add' as const }));
        expect(Object.keys(filesLeftAfterSend(undefined, many, { nothing: true })!)).toHaveLength(FILES_TOLD_MAX);
    });
});
