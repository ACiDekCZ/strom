/**
 * The optional reason of a decision made in the app (spec 174 U4 §4): its
 * count shows only from 160 characters, is full at 200, the field never takes
 * more, and what goes to the research is cut by clipDecideText on whole
 * characters. Invented data only.
 */

import { describe, it, expect } from 'vitest';
import { decideReasonCount, decideReasonHtml, updateDecideReasonCount, REASON_COUNT_FROM, REASON_LINES } from '../ui/decide-reason.js';
import { clipDecideText, decideRequestBody, NOTE_MAX } from '../research-decide.js';

describe('the count of the reason', () => {
    it('hidden below 160, shown from 160, full at 200', () => {
        expect(REASON_COUNT_FROM).toBe(160);
        expect(NOTE_MAX).toBe(200);
        expect(decideReasonCount(0)).toBeNull();
        expect(decideReasonCount(159)).toBeNull();
        expect(decideReasonCount(160)).toEqual({ text: '160 / 200', full: false });
        expect(decideReasonCount(199)).toEqual({ text: '199 / 200', full: false });
        expect(decideReasonCount(200)).toEqual({ text: '200 / 200', full: true });
        // Never more than the limit said (a pasted text is cut by maxlength anyway).
        expect(decideReasonCount(250)).toEqual({ text: '200 / 200', full: true });
    });

    it('grows from one line to three', () => {
        expect(REASON_LINES).toBe(3);
    });
});

describe('the field of the reason', () => {
    it('one row, maxlength 200, the count hidden while short, the text escaped', () => {
        const html = decideReasonHtml('c1', 'Podle "matriky" <Lipno> & fary');
        expect(html).toContain('id="prc-reason-c1"');
        expect(html).toContain('rows="1"');
        expect(html).toContain('maxlength="200"');
        expect(html).toContain('data-reason');
        expect(html).toContain('aria-describedby="prc-reason-c1-count"');
        expect(html).toMatch(/<span class="prc-count" id="prc-reason-c1-count" aria-live="polite" hidden><\/span>/);
        expect(html).toContain('Podle &quot;matriky&quot; &lt;Lipno&gt; &amp; fary');
        expect(html).not.toContain('<Lipno>');
        expect(html).not.toContain(' disabled');
    });

    it('long: the count shown; at the limit full; off while busy', () => {
        expect(decideReasonHtml('c1', 'a'.repeat(170))).toMatch(/<span class="prc-count" [^>]*>170 \/ 200<\/span>/);
        expect(decideReasonHtml('c1', 'a'.repeat(200))).toMatch(/<span class="prc-count prc-count--full" [^>]*>200 \/ 200<\/span>/);
        expect(decideReasonHtml('c1', '', { disabled: true })).toContain(' disabled');
    });

    it('the count again after typing, the field itself untouched', () => {
        const count = { hidden: true, textContent: '', classList: { on: false, toggle(_c: string, on: boolean) { this.on = on; } } };
        const field = { value: '', parentElement: { querySelector: () => count } } as unknown as HTMLTextAreaElement;
        updateDecideReasonCount(field);
        expect(count).toMatchObject({ hidden: true, textContent: '' });
        (field as { value: string }).value = 'b'.repeat(165);
        updateDecideReasonCount(field);
        expect(count).toMatchObject({ hidden: false, textContent: '165 / 200', classList: { on: false } });
        (field as { value: string }).value = 'b'.repeat(200);
        updateDecideReasonCount(field);
        expect(count).toMatchObject({ hidden: false, textContent: '200 / 200', classList: { on: true } });
    });
});

describe('what goes to the research: cut by clipDecideText', () => {
    it('the reason trimmed and flattened; empty goes as none', () => {
        expect(decideRequestBody('conflict', { take: 'user', reasoning: '  Podle\nmatriky  ' })).toEqual({ take: 'user', reasoning: 'Podle matriky' });
        expect(decideRequestBody('conflict', { take: 'user', reasoning: '   ' })).toEqual({ take: 'user' });
    });

    it('over 200 characters: cut to 200 on whole characters (an emoji never split)', () => {
        const long = 'x'.repeat(199) + '👨‍👩‍👧' + 'yyy';
        const cut = clipDecideText(long);
        expect(cut).toBe('x'.repeat(199) + '👨‍👩‍👧');
        const body = decideRequestBody('conflict', { take: 'research', reasoning: 'z'.repeat(260) }) as { reasoning: string };
        expect(body.reasoning).toBe('z'.repeat(200));
    });
});
