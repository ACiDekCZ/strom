/**
 * Witnesses of partners without a wedding's data (package 1222, D4): the
 * family has no `1 MARR` to carry them, so they go under `_STROM_WITNESSES`
 * and the couple stays partners. Invented text only.
 */

import { describe, it, expect } from 'vitest';
import { convertToStrom, parseGedcom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import type { Partnership, StromData } from '../types.js';

const person = (id: string, firstName: string, gender: string, partnerships: string[]) =>
    ({ id, firstName, lastName: 'Kvítek', gender, isPlaceholder: false, partnerships, parentIds: [], childIds: [] });
const couple = (participants: object[], more: object = {}): StromData => ({
    persons: { p1: person('p1', 'Bonifác', 'male', ['u1']), p2: person('p2', 'Otýlie', 'female', ['u1']), p3: person('p3', 'Jiljí', 'male', []) },
    partnerships: { u1: { id: 'u1', person1Id: 'p1', person2Id: 'p2', childIds: [], status: 'partners', participants, ...more } },
}) as unknown as StromData;
const round = (ged: string): { data: StromData; union: Partnership } => {
    const data = convertToStrom(parseGedcom(ged)).data;
    return { data, union: Object.values(data.partnerships)[0] };
};
const WHO = [{ id: 'a', role: 'witness', personId: 'p3', note: 'soused' }, { id: 'b', role: 'witness', name: 'Matouš Brambůrka', note: 'kovář' }];

describe('witnesses of partners without a wedding', () => {
    it('come back whole, and the couple stays partners', () => {
        const ged = exportToGedcom(couple(WHO)).content;
        expect(ged).toContain('1 _STROM_WITNESSES Y');
        expect(ged).not.toMatch(/^1 MARR/m);
        const { data, union } = round(ged);
        expect(union.status).toBe('partners');
        const jilji = Object.values(data.persons).find(p => p.firstName === 'Jiljí')!;
        expect(union.participants!.map(x => [x.role, x.personId ?? x.name, x.note])).toEqual([['witness', jilji.id, 'soused'], ['witness', 'Matouš Brambůrka', 'kovář']]);
        const again = exportToGedcom(data).content;
        expect(again.split('\n').filter(l => /_STROM_WITNESSES|_WITN|ASSO/.test(l)).length).toBe(3);
    });
    it('a wedding keeps them under its MARR; none: no line', () => {
        const wed = exportToGedcom(couple(WHO, { status: 'married', startDate: '1850' })).content;
        expect(wed).toMatch(/^1 MARR/m);
        expect(wed).not.toContain('_STROM_WITNESSES');
        expect(exportToGedcom(couple([])).content).not.toContain('_STROM_WITNESSES');
    });
    it('names and notes cut at the line limit come back as written', () => {
        for (const ch of ['🔴', '👨‍👩‍👧', '👍🏽', 'é', 'ř', '漢字', '@']) {
            for (let pad = 170; pad <= 254; pad += 3) {
                const note = `${'x'.repeat(pad)}${ch} konec ${ch}\n${'ř'.repeat(Math.floor(pad / 2))}${ch}`;
                const name = `Matouš ${'y'.repeat(pad)}${ch}z`;
                const { union } = round(exportToGedcom(couple([{ id: 'b', role: 'witness', name, note }])).content);
                expect(union.participants!.map(x => [x.name, x.note])).toEqual([[name, note]]);
            }
        }
    });
});
