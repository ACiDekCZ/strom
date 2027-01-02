import { describe, it, expect } from 'vitest';
import { ownStringsSteps } from '../own-strings.js';
import { runToEnd } from '../steps.js';
import { parseGedcom, convertToStrom } from '../ged-parser.js';

describe('texts read from a file as strings of their own', () => {
    it('gives the same data, in the same order, every character kept', () => {
        const shared = { place: 'Nová Ves u Lesa 😀' };
        const make = () => ({
            persons: { b: { name: 'Žofie "Žofka" \\ \n\t', lone: 'x\ud83dy', empty: '', n: 1, none: undefined, nil: null }, a: shared },
            list: ['é', 'e\u0301', '漢字𠮷', shared, [true, 'Nová Ves u Lesa 😀']],
            map: new Map<string, unknown>([['z', 'one'], ['a', { deep: 'two' }]]),
            set: new Set(['q', 'p']),
            long: 'ab😀'.repeat(5000),
        });
        const data = make();
        const out = runToEnd(ownStringsSteps(data));
        expect(out).toBe(data);
        expect(out).toStrictEqual(make());
        expect(Object.keys(out.persons)).toEqual(['b', 'a']);
        expect([...out.map.keys()]).toEqual(['z', 'a']);
        expect([...out.set]).toEqual(['q', 'p']);
        expect(out.list[3]).toBe(out.persons.a);
    });

    it('a text cut at any place, a surrogate pair included, comes back whole', () => {
        const text = 'Anna 😀 e\u0301 漢𠮷 Nováková';
        for (let i = 0; i <= text.length; i++) {
            const [a, b] = runToEnd(ownStringsSteps([text.slice(0, i), text.slice(i)]));
            expect(a + b).toBe(text);
        }
    });

    it('lets the page go between the parts of a large tree', () => {
        const steps = ownStringsSteps(Array.from({ length: 50000 }, (_, i) => ({ id: `n${i}` })));
        let parts = 0;
        while (!steps.next().done) parts++;
        expect(parts).toBeGreaterThan(1);
    });

    it('an image that came beside the file is left as it is', () => {
        const seen: string[] = [];
        runToEnd(ownStringsSteps({ a: 'data:image/png;base64,AAAA', b: 'text' }, t => { seen.push(t); return t.startsWith('data:'); }));
        expect(seen).toEqual(['data:image/png;base64,AAAA', 'text']);
    });

    it('a converted file reads as before', () => {
        const ged = '0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Jana /Vymyšlená/\n1 SEX F\n1 BIRT\n2 DATE 3 MAR 1881\n2 PLAC Nová Ves u Lesa\n1 _CUSTOM neco delsiho tady\n0 TRLR\n';
        const { data, stats } = convertToStrom(parseGedcom(ged));
        const p = Object.values(data.persons)[0];
        expect([p.firstName, p.lastName, p.birthDate, p.birthPlace]).toEqual(['Jana', 'Vymyšlená', '1881-03-03', 'Nová Ves u Lesa']);
        expect(stats.totalPersons).toBe(1);
    });
});
