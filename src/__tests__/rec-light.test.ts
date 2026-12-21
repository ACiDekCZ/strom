/**
 * "⭐ Recommended" lit up once per opening of a file (spec 189 §11), after
 * the recipient's start closes when it is open (1221 §2).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flashRecLight, REC_BTN_ID, REC_HL_MS, requestRecLight, resetRecLight } from '../ui/rec-light.js';

class FakeClassList {
    private set = new Set<string>();
    add(c: string): void { this.set.add(c); }
    remove(c: string): void { this.set.delete(c); }
    contains(c: string): boolean { return this.set.has(c); }
}

const g = globalThis as { document?: unknown; sessionStorage?: unknown };
let btn: { classList: FakeClassList };
let modal: { classList: FakeClassList };
let session: Map<string, string>;
let refuse = false;
let had: { document: boolean; sessionStorage: boolean; doc?: unknown; ss?: unknown };

const flush = async (): Promise<void> => { await Promise.resolve(); await Promise.resolve(); };

beforeEach(() => {
    vi.useFakeTimers();
    had = { document: 'document' in g, sessionStorage: 'sessionStorage' in g, doc: g.document, ss: g.sessionStorage };
    btn = { classList: new FakeClassList() };
    modal = { classList: new FakeClassList() };
    session = new Map();
    refuse = false;
    g.document = {
        getElementById: (id: string) => (id === REC_BTN_ID ? btn : id === 'share-welcome-modal' ? modal : null),
    };
    g.sessionStorage = {
        getItem: (k: string) => { if (refuse) throw new Error('SecurityError'); return session.get(k) ?? null; },
        setItem: (k: string, v: string) => { if (refuse) throw new Error('SecurityError'); session.set(k, v); },
    };
    resetRecLight();
});

afterEach(() => {
    resetRecLight();
    vi.useRealTimers();
    if (had.document) g.document = had.doc; else delete g.document;
    if (had.sessionStorage) g.sessionStorage = had.ss; else delete g.sessionStorage;
});

describe('rec light', () => {
    it('lights at once without the start, for 4 s, once per opening', async () => {
        requestRecLight('k');
        expect(btn.classList.contains('is-hl')).toBe(false);
        await flush();
        expect(btn.classList.contains('is-hl')).toBe(true);
        expect(session.get('k')).toBe('1');
        vi.advanceTimersByTime(REC_HL_MS - 1);
        expect(btn.classList.contains('is-hl')).toBe(true);
        vi.advanceTimersByTime(1);
        expect(btn.classList.contains('is-hl')).toBe(false);
        expect(REC_HL_MS).toBe(4000);

        requestRecLight('k');
        await flush();
        expect(btn.classList.contains('is-hl')).toBe(false);
    });

    it('waits while the start is open and lights when it closes', async () => {
        modal.classList.add('active');
        requestRecLight('k');
        await flush();
        expect(btn.classList.contains('is-hl')).toBe(false);
        expect(session.has('k')).toBe(false);
        vi.advanceTimersByTime(REC_HL_MS * 3);
        expect(btn.classList.contains('is-hl')).toBe(false);

        modal.classList.remove('active');
        flashRecLight();
        expect(btn.classList.contains('is-hl')).toBe(true);
        expect(session.get('k')).toBe('1');
        vi.advanceTimersByTime(REC_HL_MS);
        expect(btn.classList.contains('is-hl')).toBe(false);

        // Nothing waits any more: another close does not light it again.
        flashRecLight();
        expect(btn.classList.contains('is-hl')).toBe(false);
    });

    it('a close with nothing waiting lights nothing; a repeated request in one step is one light', async () => {
        flashRecLight();
        expect(btn.classList.contains('is-hl')).toBe(false);
        requestRecLight('k');
        requestRecLight('k');
        await flush();
        expect(btn.classList.contains('is-hl')).toBe(true);
    });

    it('a refused sessionStorage: no light, no throw', async () => {
        refuse = true;
        expect(() => requestRecLight('k')).not.toThrow();
        await flush();
        expect(btn.classList.contains('is-hl')).toBe(false);
    });
});
