/**
 * A direction's own note (`directions.ownNote`): a person's, never the
 * agent's. Read with its lines, sent only to a research that keeps it, not in
 * the preview's body and never as `note`.
 */
import { describe, expect, it } from 'vitest';
import { cleanOwnNote, DIRECTION_OWN_NOTE_MAX, DIRECTIONS_OWN_NOTE_FEATURE, sanitizeDirections } from '../research-link.js';
import { directionCreateSent } from '../research-directions-write.js';

const body = { person: 'P0012', direction: 'ancestors' as const, ownNote: 'Because of the aunt.\nAsk in June.' };

describe('a direction\'s own note', () => {
    it('is read with its lines', () => {
        const d = { id: 'G0001', name: 'Ancestors', state: 'active' };
        expect(sanitizeDirections([{ ...d, ownNote: 'a\r\nb\u0000c' }])[0].ownNote).toBe('a\nb c');
        for (const bad of [undefined, '', ' \n', 5, {}]) expect(sanitizeDirections([{ ...d, ownNote: bad }])[0]).not.toHaveProperty('ownNote');
    });

    it('goes only to a research that keeps it, apart from the agent\'s note', () => {
        expect(directionCreateSent(body, [DIRECTIONS_OWN_NOTE_FEATURE])).toEqual(body);
        expect(directionCreateSent({ ...body, note: 'known' }, [])).toEqual({ person: 'P0012', direction: 'ancestors', note: 'known' });
        // The preview's body: no features said.
        expect(directionCreateSent(body)).not.toHaveProperty('ownNote');
    });

    it('is never longer than the research takes, no character cut in half', () => {
        for (const ch of ['😀', '𠮷', 'e\u0301', '漢']) {
            for (let pad = DIRECTION_OWN_NOTE_MAX - 3; pad <= DIRECTION_OWN_NOTE_MAX; pad++) {
                const text = 'x'.repeat(pad) + ch.repeat(3);
                const cut = cleanOwnNote(text);
                expect(cut.length).toBeLessThanOrEqual(DIRECTION_OWN_NOTE_MAX);
                expect(text.startsWith(cut)).toBe(true);
                expect(cut).not.toMatch(/[\uD800-\uDBFF]$/);
            }
        }
    });
});
