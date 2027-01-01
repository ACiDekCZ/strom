import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    bookKey, forgetPortraitBook, notePortraitEdits, portraitPrint, portraitStep, readPortraitBook, receivedSource, sanitizePortraitRow,
    withPortraitFields, writePortraitBook, type PortraitBook, type PortraitChoice, type PortraitNote,
} from '../house-portrait-sync.js';
import { portraitWriteReply } from '../house-portrait-bridge.js';
import type { HouseId, HousePortraitSource, HouseUserData, TreeId } from '../types.js';

/* spec 145 T38, B1–B5: what is sent, what is taken, and what a device knows beside the tree. */

const H = 'lhota|12' as HouseId, H2 = 'lhota|13' as HouseId;
const TREE = 'tree_1' as TreeId;
const R1 = '11111111-1111-4111-8111-111111111111', R2 = '22222222-2222-4222-8222-222222222222';
const REV = 'a'.repeat(16), REV2 = 'b'.repeat(16);
const T1 = '2026-12-01T10:00:00.000Z', T2 = '2026-12-02T10:00:00.000Z';
const region = { x: 0.5, y: 0.5, w: 1, h: 1 };
const src = (more: Partial<HousePortraitSource> = {}): HousePortraitSource => ({ by: 'user', from: { kind: 'own' }, region, ...more });
const url = (t: string): string => `data:image/jpeg;base64,${btoa(t)}`;
const user = (t: string, more: Partial<HouseUserData> = {}): HouseUserData => ({ portrait: url(t), portraitSource: src(), ...more });
const auto = (t: string): HouseUserData => ({ portrait: url(t), portraitSource: src({ by: 'auto' }) });
const row = (more: Partial<PortraitChoice> = {}): PortraitChoice => ({
    rev: REV, at: T1, source: src(), portrait: { sha: 'c'.repeat(64), bytes: 1, width: 10, height: 10 }, ...more,
});
const print = (u: HouseUserData): string => portraitPrint(u)!;
const book = (): PortraitBook => ({ research: R1, houses: {} });

beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k),
        get length() { return kept.size; },
    });
});

describe('the book beside the tree (spec 145 T38)', () => {
    it('keeps the time, the rev and what waits; a house is there by a hash only; deleted with the tree', () => {
        const b = book();
        notePortraitEdits(b, {}, { [H]: user('a') }, T1);
        expect(writePortraitBook(TREE, b)).toBe(true);
        const text = localStorage.getItem(`strom-house-portraits:${TREE}`)!;
        expect(text).not.toContain('lhota');
        expect(readPortraitBook(TREE, R1)).toEqual({ research: R1, houses: { [bookKey(H)]: { print: print(user('a')), at: T1, send: true } } });
        forgetPortraitBook(TREE);
        expect(localStorage.length).toBe(0);
    });

    it('another research of the tree: nothing waits for it and nothing from the first one goes to it', () => {
        writePortraitBook(TREE, { research: R1, houses: { [bookKey(H)]: { rev: REV, print: print(user('a')), at: T1, send: true } } });
        const b = readPortraitBook(TREE, R2);
        expect(b.houses[bookKey(H)]).toEqual({ print: print(user('a')), at: T1, foreign: true });
        expect(portraitStep({ note: b.houses[bookKey(H)], user: user('a'), row: undefined, first: true })).toEqual({ do: 'none' });
        // Nor is it lost to what the new research has of the house.
        expect(portraitStep({ note: b.houses[bookKey(H)], user: user('a'), row: row(), first: true })).toEqual({ do: 'none' });
        // A person's new choice is the new research's.
        notePortraitEdits(b, { [H]: user('a') }, { [H]: user('b') }, T2);
        expect(portraitStep({ note: b.houses[bookKey(H)], user: user('b'), row: undefined, first: true })).toMatchObject({ do: 'send', at: T2 });
    });

    it('an unreadable book is a new one', () => {
        localStorage.setItem(`strom-house-portraits:${TREE}`, '{nonsense');
        expect(readPortraitBook(TREE, R1)).toEqual(book());
    });
});

describe('what a person did is noted with its time', () => {
    const edit = (before: HouseUserData | undefined, after: HouseUserData | undefined, had?: PortraitNote): PortraitNote | undefined => {
        const b = book();
        if (had) b.houses[bookKey(H)] = had;
        notePortraitEdits(b, before ? { [H]: before } : {}, after ? { [H]: after } : {}, T2);
        return b.houses[bookKey(H)];
    };

    it('chosen, cut anew, removed: each to be sent, on the rev it knew', () => {
        expect(edit(undefined, user('a'))).toMatchObject({ at: T2, send: true });
        expect(edit(auto('a'), user('a'))).toMatchObject({ send: true });
        const had = { rev: REV, print: print(user('a')) };
        expect(edit(user('a'), user('a', { portraitSource: src({ region: { ...region, w: 0.5 } }) }), had)).toMatchObject({ rev: REV, at: T2, send: true });
        expect(edit(user('a'), { portraitOff: true }, had)).toEqual({ rev: REV, print: 'off', at: T2, send: true });
        expect(edit(user('a'), undefined, had)).toEqual({ rev: REV, print: 'none', at: T2, send: true });
    });

    it('the app\'s own portrait and another field of the house are no choice', () => {
        expect(edit(undefined, auto('a'))).toBeUndefined();
        expect(edit(auto('a'), auto('b'))).toBeUndefined();
        expect(edit(auto('a'), undefined)).toBeUndefined();
        expect(edit(user('a'), { ...user('a'), merged: [H2] } as HouseUserData)).toBeUndefined();
    });

    it('chosen and taken back before the research heard of it: as if it never was', () => {
        expect(edit(user('a'), undefined, { at: T1, send: true, print: print(user('a')) })).toBeUndefined();
    });

    it('a house renamed takes its note along, a house joined to another is not a removal', () => {
        const b = book();
        b.houses[bookKey(H)] = { rev: REV, print: print(user('a')) };
        notePortraitEdits(b, { [H]: user('a') }, { [H2]: user('a') }, T2, { moved: true });
        expect(b.houses).toEqual({ [bookKey(H2)]: { rev: REV, print: print(user('a')) } });

        const j = book();
        j.houses[bookKey(H)] = { rev: REV, print: print(user('a')) };
        notePortraitEdits(j, { [H]: user('a') }, { [H2]: user('a') }, T2);
        expect(j.houses).toEqual({ [bookKey(H2)]: { print: print(user('a')), at: T2, send: true } });
    });
});

describe('one house\'s next step', () => {
    const step = portraitStep;

    it('a choice that waits goes out with its time and base, again and again until it is taken (1)', () => {
        const note = { rev: REV, print: print(user('a')), at: T1, send: true as const };
        expect(step({ note, user: user('a'), row: row({ rev: REV2 }), first: false })).toEqual({ do: 'send', remove: false, at: T1, base: REV });
        expect(step({ note: { ...note, print: 'off' }, user: { portraitOff: true }, row: undefined, first: false })).toEqual({ do: 'send', remove: true, at: T1, base: REV });
        expect(step({ note: { ...note, refused: true }, user: user('a'), row: undefined, first: true })).toEqual({ do: 'none' });
        expect(step({ note: { print: print(user('a')), refused: true }, user: user('a'), row: row(), first: true })).toEqual({ do: 'none' });
    });

    it('chosen before this version: once from the computer, without a time; a phone waits (B4)', () => {
        expect(step({ note: undefined, user: user('a'), row: undefined, first: true })).toEqual({ do: 'send', remove: false });
        expect(step({ note: undefined, user: { portraitOff: true }, row: undefined, first: true })).toEqual({ do: 'send', remove: true });
        expect(step({ note: undefined, user: user('a'), row: undefined, first: false })).toEqual({ do: 'none' });
        expect(step({ note: undefined, user: auto('a'), row: undefined, first: true })).toEqual({ do: 'none' });
        expect(step({ note: undefined, user: undefined, row: undefined, first: true })).toEqual({ do: 'none' });
        // The list could not be read: nothing is guessed.
        expect(step({ note: undefined, user: user('a'), row: null, first: true })).toEqual({ do: 'none' });
    });

    it('once sent, or taken, nothing more goes out; a newer row is taken (3)', () => {
        const note = { rev: REV, print: print(user('a')) };
        expect(step({ note, user: user('a'), row: row(), first: true })).toEqual({ do: 'none' });
        expect(step({ note, user: user('a'), row: row({ rev: REV2 }), first: true })).toEqual({ do: 'take' });
    });

    it('a house the list does not name loses nothing (3)', () => {
        const note = { rev: REV, print: print(user('a')) };
        expect(step({ note, user: user('a'), row: undefined, first: true })).toEqual({ do: 'none' });
        expect(step({ note: undefined, user: auto('a'), row: undefined, first: true })).toEqual({ do: 'none' });
    });

    it('the row wins over an automatic one and over nothing; the same picture is only noted (3, B3)', () => {
        expect(step({ note: undefined, user: auto('a'), row: row(), first: true })).toEqual({ do: 'take' });
        expect(step({ note: undefined, user: undefined, row: row(), first: false })).toEqual({ do: 'take' });
        expect(step({ note: undefined, user: undefined, row: { rev: REV, at: T1, removed: true }, first: false })).toEqual({ do: 'take' });
        expect(step({ note: undefined, user: user('a'), row: row(), same: true, first: false })).toEqual({ do: 'adopt' });
        expect(step({ note: undefined, user: { portraitOff: true }, row: { rev: REV, at: T1, removed: true }, first: false })).toEqual({ do: 'adopt' });
    });

    it('two different choices of an unknown time: this one is given to the earlier ones once, then the row holds (4)', () => {
        expect(step({ note: undefined, user: user('a'), row: row(), same: false, first: false })).toEqual({ do: 'send', remove: false });
        expect(step({ note: { print: print(user('a')), given: true }, user: user('a'), row: row(), same: false, first: false })).toEqual({ do: 'take' });
    });
});

describe('what the research says, read', () => {
    const raw = { house: H, id: 'A0001', rev: REV, at: T1, source: src({ view: 'street' }), private: true,
        portrait: { sha: 'c'.repeat(64), bytes: 5, width: 10, height: 10 }, earlier: [{ rev: REV2, at: null, source: src(), portrait: { sha: 'd'.repeat(64) } }, { rev: 'x' }] };

    it('a row with its earlier ones; a removed one; nonsense is no row', () => {
        expect(sanitizePortraitRow(raw)).toMatchObject({ house: H, id: 'A0001', rev: REV, at: T1, source: src({ view: 'street' }), earlier: [{ rev: REV2, at: null }] });
        expect(sanitizePortraitRow({ house: H, rev: REV, at: T1, removed: true, earlier: [] })).toEqual({ house: H, rev: REV, at: T1, removed: true, earlier: [] });
        for (const bad of [null, {}, { ...raw, rev: 'zz' }, { ...raw, portrait: { sha: 'zz' } }, { ...raw, house: '' }]) expect(sanitizePortraitRow(bad)).toBeNull();
    });

    it('a source the app does not know is for private use (5, B2); a known one stays as the other device said', () => {
        expect(receivedSource(src({ credit: 'Archiv', license: 'CC BY 4.0' }))).toEqual(src({ credit: 'Archiv', license: 'CC BY 4.0' }));
        expect(receivedSource({ ...src(), from: { kind: 'hologram' }, credit: 'Archiv' })).toMatchObject({ from: { kind: 'own' }, private: true, credit: 'Archiv' });
        expect(receivedSource({ ...src(), view: 'underground' })).toMatchObject({ private: true });
        expect(receivedSource(null)).toMatchObject({ by: 'user', private: true });
    });

    it('a refusal: later, unknown house, gone, or never', () => {
        expect(portraitWriteReply(503, { code: 'research.busy' })).toMatchObject({ ok: false, code: 'later' });
        expect(portraitWriteReply(423, { code: 'locked' })).toMatchObject({ code: 'later' });
        expect(portraitWriteReply(404, { code: 'house.unknown' })).toMatchObject({ code: 'unknown-house' });
        expect(portraitWriteReply(404, { code: 'portrait.unknown' })).toMatchObject({ code: 'unknown-portrait' });
        expect(portraitWriteReply(413, { code: 'portrait.large' })).toMatchObject({ code: 'refused' });
        expect(portraitWriteReply(200, { applied: 'current', rev: 'r', entry: raw })).toMatchObject({ ok: true, applied: 'current', entry: { rev: REV } });
        expect(portraitWriteReply(200, {})).toMatchObject({ ok: false, code: 'later' });
    });
});

it('the portrait\'s fields replaced, the rest of the house kept', () => {
    const was = { ...user('a', { portraitOff: undefined }), privateLeft: true, merged: [H2] } as unknown as HouseUserData;
    expect(withPortraitFields(was, { portraitOff: true })).toEqual({ merged: [H2], portraitOff: true });
    expect(withPortraitFields(user('a'), {})).toBeUndefined();
});
