/**
 * The family book's ancestor fan as an option (spec 169 U2 §1, §7): its part
 * after the family tree, off by default and outside the presets, the
 * generations 4–6, the centre (the main person, the chosen one, the person in
 * focus), the reasons and the note of a centre without parents, the estimate's
 * page and the memory per tree (an old entry: off and 5). Invented data.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';
import { setLanguage } from '../strings.js';
import {
    BOOK_FAN_DEFAULT, BOOK_PART_KEYS, applyBookPreset, bookFanCenter, bookPartAvailability, bookPresetOf, clampBookFanGenerations,
    defaultBookOptions, defaultBookParts, effectiveBookParts, estimateBook, type BookOptions,
} from '../book-options.js';
import { bookOptionsFromMemory, loadBookMemory, parseBookMemory, saveBookMemory, type StorageLike } from '../book-memory.js';

const NOW = new Date('2026-11-20T12:00:00Z');
const id = (s: string) => s as PersonId;

function p(pid: string, first: string, last: string, gender: 'male' | 'female', extra: Partial<Person> = {}): Person {
    return { id: id(pid), firstName: first, lastName: last, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra } as Person;
}
function u(uid: string, a: string, b: string, kids: string[]): Partnership {
    return { id: uid as PartnershipId, person1Id: id(a), person2Id: id(b), status: 'married', childIds: kids.map(id) } as Partnership;
}

/**
 * Radoslav Brslenák (1900–1970) ⚭ Ludmila (1902–1975); their son Kvido (1930–2000) ⚭ Radmila Mochnáčová
 * (1932–2001); their daughter Hedvika (* 1990, living) ⚭ Jaroš Vratičník (* 1988, living, parents unknown).
 * A placeholder `x` stands for an unknown person.
 */
function tree(): StromData {
    const persons = [
        p('g1', 'Radoslav', 'Brslenák', 'male', { birthDate: '1900', deathDate: '1970', partnerships: [id('u1') as never], childIds: [id('k')] }),
        p('g2', 'Ludmila', 'Brslenáková', 'female', { birthDate: '1902', deathDate: '1975', partnerships: [id('u1') as never], childIds: [id('k')] }),
        p('k', 'Kvido', 'Brslenák', 'male', { birthDate: '1930', deathDate: '2000', parentIds: [id('g1'), id('g2')], partnerships: [id('u2') as never], childIds: [id('h')] }),
        p('r', 'Radmila', 'Mochnáčová', 'female', { birthDate: '1932', deathDate: '2001', partnerships: [id('u2') as never], childIds: [id('h')] }),
        p('h', 'Hedvika', 'Brslenáková', 'female', { birthDate: '1990', parentIds: [id('k'), id('r')], partnerships: [id('u3') as never] }),
        p('j', 'Jaroš', 'Vratičník', 'male', { birthDate: '1988', partnerships: [id('u3') as never] }),
        { ...p('x', '', '', 'male'), isPlaceholder: true } as Person,
    ];
    return {
        version: 28,
        persons: Object.fromEntries(persons.map(x => [x.id, x])),
        partnerships: { u1: u('u1', 'g1', 'g2', ['k']), u2: u('u2', 'k', 'r', ['h']), u3: u('u3', 'j', 'h', []) },
        sources: {},
    } as unknown as StromData;
}

const opts = (o: Partial<BookOptions> = {}): BookOptions =>
    ({ ...defaultBookOptions('cs'), ...o, parts: { ...defaultBookParts(), fan: true, ...o.parts } });

function memStorage(): StorageLike {
    const m = new Map<string, string>();
    return { getItem: k => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}

beforeAll(() => setLanguage('cs'));
afterAll(() => setLanguage('cs'));

describe('the fan as a part of the book (spec 169 §1)', () => {
    it('stands after the family tree, off by default, outside the presets', () => {
        expect(BOOK_PART_KEYS.indexOf('fan')).toBe(BOOK_PART_KEYS.indexOf('tree') + 1);
        expect(defaultBookParts().fan).toBe(false);
        expect(defaultBookParts(true).fan).toBe(false);
        expect(defaultBookOptions('cs').parts.fan).toBe(false);
        // A preset keeps the switch as it is; the switch does not make the options Custom.
        const on = opts();
        expect(applyBookPreset(on, 'research').parts.fan).toBe(true);
        expect(applyBookPreset(on, 'family').parts.fan).toBe(true);
        expect(applyBookPreset(defaultBookOptions('cs'), 'research').parts.fan).toBe(false);
        expect(bookPresetOf(on)).toBe('family');
        expect(bookPresetOf(defaultBookOptions('cs'))).toBe('family');
    });

    it('the generations: 4–6, else 5', () => {
        expect(BOOK_FAN_DEFAULT).toBe(5);
        expect(clampBookFanGenerations(undefined)).toBe(5);
        expect(clampBookFanGenerations('6')).toBe(5);
        expect(clampBookFanGenerations(Number.NaN)).toBe(5);
        expect(clampBookFanGenerations(2)).toBe(4);
        expect(clampBookFanGenerations(4)).toBe(4);
        expect(clampBookFanGenerations(6)).toBe(6);
        expect(clampBookFanGenerations(12)).toBe(6);
    });

    it('the centre: the main person of a book of one person, else the chosen one, else the person in focus; a house none', () => {
        const data = tree();
        expect(bookFanCenter(data, { selection: { kind: 'ancestors', person: id('k') }, fanCenter: id('h') })).toBe('k');
        expect(bookFanCenter(data, { selection: { kind: 'family', personId: id('h') } })).toBe('h');
        expect(bookFanCenter(data, { selection: { kind: 'tree' }, fanCenter: id('k') }, { focusId: id('h') })).toBe('k');
        expect(bookFanCenter(data, { selection: { kind: 'tree' } }, { focusId: id('h') })).toBe('h');
        // A remembered centre since deleted, or a placeholder: the person in focus, else none.
        expect(bookFanCenter(data, { selection: { kind: 'tree' }, fanCenter: id('gone') }, { focusId: id('h') })).toBe('h');
        expect(bookFanCenter(data, { selection: { kind: 'tree' }, fanCenter: id('x') })).toBeNull();
        expect(bookFanCenter(data, { selection: { kind: 'tree' } })).toBeNull();
        expect(bookFanCenter(data, { selection: { kind: 'house', place: 'Pastvinka', house: '7' }, fanCenter: id('h') })).toBeNull();
    });
});

describe('the fan\'s availability (spec 169 §1, §7)', () => {
    it('a book of a house: unavailable with its reason', () => {
        const a = bookPartAvailability(tree(), opts({ selection: { kind: 'house', place: 'Pastvinka', house: '7' } }), { now: NOW });
        expect(a.fan.available).toBe(false);
        expect(a.fan.reason).toBe('Kniha domu vějíř nemá: dům nemá jednu osobu ve středu.');
    });

    it('a book of one person without known parents: unavailable, the reason names the person', () => {
        const o = opts({ selection: { kind: 'ancestors', person: id('g1') }, privacy: 'full' });
        const a = bookPartAvailability(tree(), o, { now: NOW });
        expect(a.fan).toEqual({ available: false, reason: 'Radoslav Brslenák nemá známé rodiče.' });
        expect(effectiveBookParts(tree(), o, { now: NOW }).fan).toBe(false);
    });

    it('another book whose centre has no parents: available with a note (the name protected), not printed', () => {
        const o = opts({ fanCenter: id('j') });
        const a = bookPartAvailability(tree(), o, { now: NOW });
        expect(a.fan.available).toBe(true);
        expect(a.fan.note).toBe('J. V. nemá známé rodiče; vějíř se nevytiskne.');
        expect(effectiveBookParts(tree(), o, { now: NOW }).fan).toBe(false);
        const anon = bookPartAvailability(tree(), opts({ fanCenter: id('j'), privacy: 'omit' }), { now: NOW });
        expect(anon.fan.note).toBe('Žijící osoba nemá známé rodiče; vějíř se nevytiskne.');
    });

    it('a centre with parents: printed; no centre at all: available, not printed', () => {
        expect(effectiveBookParts(tree(), opts({ fanCenter: id('h') }), { now: NOW }).fan).toBe(true);
        expect(effectiveBookParts(tree(), opts(), { now: NOW, focusId: id('h') }).fan).toBe(true);
        expect(bookPartAvailability(tree(), opts(), { now: NOW }).fan).toEqual({ available: true, reason: '' });
        expect(effectiveBookParts(tree(), opts(), { now: NOW }).fan).toBe(false);
    });

    it('the estimate: one page more, "Vějíř předků" in the outline', () => {
        const data = tree();
        const on = estimateBook(data, opts({ fanCenter: id('h') }), { now: NOW });
        const off = estimateBook(data, opts({ fanCenter: id('h'), parts: { ...defaultBookParts(), fan: false } }), { now: NOW });
        expect(on.pages).toBeCloseTo(off.pages + 1, 0);
        expect(on.outline.some(l => l.startsWith('Vějíř předků'))).toBe(true);
        expect(off.outline.some(l => l.startsWith('Vějíř předků'))).toBe(false);
        // Not printed (a centre without parents): no page.
        const none = estimateBook(data, opts({ fanCenter: id('j') }), { now: NOW });
        expect(none.outline.some(l => l.startsWith('Vějíř předků'))).toBe(false);
    });
});

describe('the fan in the book\'s memory (spec 169 §1)', () => {
    it('an old entry: the fan off and 5 generations', () => {
        const old = parseBookMemory(JSON.stringify({
            preset: 'family', detail: 'normal', notes: false, research: false, privacy: 'initials', lang: 'cs',
            parts: { toc: true, tree: true, families: true, story: true, chart: true, history: true, sources: true, media: true,
                materials: true, smallRods: true, houses: false, index: true, houseIndex: false },
        }));
        const o = bookOptionsFromMemory('cs', old, { kind: 'tree' }, false, false, tree());
        expect(o.parts.fan).toBe(false);
        expect(clampBookFanGenerations(o.fanGenerations)).toBe(5);
        expect(o.fanCenter).toBeUndefined();
    });

    it('the switch, the generations and the centre are remembered; a centre since deleted is dropped', () => {
        const storage = memStorage();
        saveBookMemory(storage, 'T1', opts({ fanGenerations: 6, fanCenter: id('h') }));
        const mem = loadBookMemory(storage, 'T1');
        expect(mem?.parts?.fan).toBe(true);
        expect(mem?.fanGenerations).toBe(6);
        expect(mem?.fanCenter).toBe('h');
        const back = bookOptionsFromMemory('cs', mem, { kind: 'tree' }, false, false, tree());
        expect(back.parts.fan).toBe(true);
        expect(back.fanGenerations).toBe(6);
        expect(back.fanCenter).toBe('h');
        const pruned = tree();
        delete pruned.persons[id('h')];
        expect(bookOptionsFromMemory('cs', mem, { kind: 'tree' }, false, false, pruned).fanCenter).toBeUndefined();
        // A stored number out of range comes back clamped; a stored non-number is not kept.
        expect(parseBookMemory(JSON.stringify({ fanGenerations: 9 }))?.fanGenerations).toBe(6);
        const bad = parseBookMemory(JSON.stringify({ preset: 'family', fanGenerations: 'x', fanCenter: '' }));
        expect(bad).not.toHaveProperty('fanGenerations');
        expect(bad).not.toHaveProperty('fanCenter');
    });
});
