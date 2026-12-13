import { describe, it, expect } from 'vitest';
import { QUEUE_ROW_LIT_MS, lightQueueRow, queueRowLit } from '../ui/queue-row-lit.js';

describe('a queue row lit after an answer (spec 185 §3)', () => {
    it('stays lit for 4 s, only the last task lit', () => {
        const t0 = Date.UTC(2026, 11, 13, 10, 0, 0);
        lightQueueRow('T0101', t0);
        expect(queueRowLit('T0101', t0 + 1)).toBe(true);
        expect(queueRowLit('T0102', t0 + 1)).toBe(false);
        expect(queueRowLit('T0101', t0 + QUEUE_ROW_LIT_MS - 1)).toBe(true);
        expect(queueRowLit('T0101', t0 + QUEUE_ROW_LIT_MS)).toBe(false);
        lightQueueRow('T0102', t0 + 100);
        expect(queueRowLit('T0101', t0 + 200)).toBe(false);
        expect(queueRowLit('T0102', t0 + 200)).toBe(true);
    });
});
