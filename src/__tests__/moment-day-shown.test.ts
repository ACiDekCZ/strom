import { describe, expect, it } from 'vitest';
import { momentDayShown } from '../research-waiting-write.js';
import { undoBlockedText } from '../task-handover-accept.js';

const NOW = Date.parse('2026-12-27T12:00:00Z');

describe('the day of a moment the research sends', () => {
    it('is said as a day, never as it came', () => {
        for (const lang of ['cs', 'en', 'de', 'pl']) {
            expect(momentDayShown('2026-12-27T09:12:00Z', NOW, lang)).toBe(momentDayShown('2026-12-27', NOW, lang));
            expect(momentDayShown('2026-12-27T09:12:00Z', NOW, lang)).not.toMatch(/T|Z/);
        }
        expect(momentDayShown('2025-12-27T09:12:00Z', NOW, 'cs')).toContain('2025');
        expect(momentDayShown('kdysi', NOW, 'cs')).toBe('kdysi');
    });

    it('stands so in why an acceptance cannot be undone', () => {
        const said = undoBlockedText({ blocked: [{ id: 'P0007', name: 'Josef Vzorný', what: 'Narození změněno', at: '2026-12-27T09:12:00Z', by: { user: true, via: 'app' }, head: '91ac77e0' }] } as never, 'cs', iso => momentDayShown(iso, NOW, 'cs'));
        expect(said).toMatch(/Narození změněno; 27\. 12\., /);
        expect(said).not.toContain('T09');
    });
});
