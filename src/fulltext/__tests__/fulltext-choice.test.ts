import { describe, it, expect, afterEach } from 'vitest';
import { getFtTypes, setFtTypes, toggleFtType, ftTypeShown, onFtTypes } from '../fulltext-choice.js';

afterEach(() => setFtTypes(null));

describe('the chosen types of the search of the tree (spec 165 §3)', () => {
    it('starts at All; an empty choice is All again', () => {
        expect(getFtTypes()).toBeNull();
        setFtTypes(['story', 'source']);
        expect([...getFtTypes()!].sort()).toEqual(['source', 'story']);
        setFtTypes([]);
        expect(getFtTypes()).toBeNull();
    });

    it('a chip turns its type on from All, off again, and the last one off is All', () => {
        toggleFtType('story');
        expect([...getFtTypes()!]).toEqual(['story']);
        toggleFtType('note');
        expect([...getFtTypes()!].sort()).toEqual(['note', 'story']);
        toggleFtType('story');
        expect([...getFtTypes()!]).toEqual(['note']);
        toggleFtType('note');
        expect(getFtTypes()).toBeNull();
    });

    it('a type is shown under All or when chosen', () => {
        expect(ftTypeShown('place')).toBe(true);
        setFtTypes(['story']);
        expect(ftTypeShown('story')).toBe(true);
        expect(ftTypeShown('place')).toBe(false);
        expect(ftTypeShown('place', null)).toBe(true);
    });

    it('listeners hear a change only, and stop after unsubscribing', () => {
        let heard = 0;
        const off = onFtTypes(() => { heard++; });
        setFtTypes(['story']);
        setFtTypes(['story']);
        expect(heard).toBe(1);
        setFtTypes(null);
        setFtTypes(null);
        expect(heard).toBe(2);
        off();
        setFtTypes(['note']);
        expect(heard).toBe(2);
    });
});
