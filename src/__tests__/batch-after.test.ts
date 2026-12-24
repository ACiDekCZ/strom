/**
 * What happens with a batch after the upload (199): only what differs from the research's settings goes with
 * its close, and what is kept of it holds.
 */

import { describe, it, expect } from 'vitest';
import { batchAfterChange, batchAfterFields, batchAfterOn, sanitizeBatchAfter, sanitizeUnfinishedBatch, type BatchAfter } from '../batch.js';
import { parseDeviceDraft } from '../device/device-photos.js';

const OFF: BatchAfter = { auto: false, data: true, regions: false };
const AUTO_BOTH: BatchAfter = { auto: true, data: true, regions: true };

describe('the fields of batch/<id>/done', () => {
    it('nothing changed, or changed back: nothing is sent, the settings hold', () => {
        expect(batchAfterFields(undefined, OFF, true)).toEqual({});
        expect(batchAfterFields({ ...OFF }, OFF, true)).toEqual({});
        expect(batchAfterFields({ ...AUTO_BOTH }, AUTO_BOTH, true)).toEqual({});
    });

    it('an older research (no settings said) gets nothing whatever was chosen', () => {
        expect(batchAfterFields(AUTO_BOTH, null, true)).toEqual({});
    });

    it('when: sort, both ways; what is left to the settings', () => {
        expect(batchAfterFields({ ...OFF, auto: true }, OFF, true)).toEqual({ sort: true });
        expect(batchAfterFields({ ...AUTO_BOTH, auto: false }, AUTO_BOTH, true)).toEqual({ sort: false });
    });

    it('what: always the whole list, the details alone too', () => {
        expect(batchAfterFields({ ...AUTO_BOTH, regions: false }, AUTO_BOTH, true)).toEqual({ what: ['data'] });
        expect(batchAfterFields({ ...OFF, regions: true }, OFF, true)).toEqual({ what: ['data', 'regions'] });
        expect(batchAfterFields({ auto: true, data: false, regions: true }, OFF, true)).toEqual({ sort: true, what: ['regions'] });
    });

    it('no what to a research without batch.what', () => {
        expect(batchAfterFields({ auto: true, data: false, regions: true }, OFF, false)).toEqual({ sort: true });
    });
});

describe('the change against the settings', () => {
    it('the details left out are for the batch only: nothing to save', () => {
        expect(batchAfterChange({ ...AUTO_BOTH, data: false }, AUTO_BOTH)).toEqual({ when: false, what: true, any: true, saves: false });
        expect(batchAfterChange({ ...OFF, regions: true }, OFF)).toEqual({ when: false, what: true, any: true, saves: true });
        expect(batchAfterChange({ ...OFF, auto: true }, OFF)).toEqual({ when: true, what: false, any: true, saves: true });
    });

    it('said only by a research with all three features', () => {
        const all = ['intake.auto', 'material.sort.what', 'material.save.regions'];
        expect(batchAfterOn(all, 'intake.auto')).toBe(true);
        for (const f of all) expect(batchAfterOn(all.filter(x => x !== f), 'intake.auto')).toBe(false);
        expect(batchAfterOn(undefined, 'intake.auto')).toBe(false);
    });
});

describe('what is kept of a batch', () => {
    it('the choice goes with an unfinished batch and a device\'s batch; one that does not hold is left out', () => {
        const kept = { id: 'abcdefgh-1', name: 'Krabice', total: 2, done: 1, bytes: 10, startedAt: '' };
        expect(sanitizeUnfinishedBatch({ ...kept, after: { ...AUTO_BOTH, same: true } })?.after).toEqual({ ...AUTO_BOTH, same: true });
        expect(sanitizeUnfinishedBatch({ ...kept, after: { auto: 'yes' } })).toEqual(kept);
        expect(sanitizeUnfinishedBatch(kept)).toEqual(kept);
        expect(parseDeviceDraft({ treeId: 't', photos: [], after: OFF })?.after).toEqual(OFF);
        expect('after' in parseDeviceDraft({ treeId: 't', photos: [] })!).toBe(false);
        expect(sanitizeBatchAfter({ auto: true, data: false, regions: false })).toBeNull();
    });
});
