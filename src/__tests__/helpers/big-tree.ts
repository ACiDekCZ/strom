/**
 * A synthetic family tree of any size (spec 160: the "whole = parts" tests of
 * trees stored in parts): founding couples, their children over generations,
 * each child marrying a partner from outside; birth dates and places, an
 * occupation, now and then a note and a source citation. Deterministic for a
 * seed. Only invented names.
 */
import type { StromData } from '../../types.js';
import { STROM_DATA_VERSION } from '../../version.js';

const GIVEN_M = ['Wendomar', 'Kesmar', 'Ulbrecht', 'Bralimir', 'Kvetomil', 'Hostivít', 'Jarohněv', 'Mstiboj', 'Radhost', 'Slavibor'];
const GIVEN_F = ['Lorvina', 'Pastela', 'Tovaska', 'Sefona', 'Ondrava', 'Jarvena', 'Krasava', 'Velena', 'Drahuna', 'Ostruna'];
const SURNAMES = ['Kroppwendt', 'Ulbernaskel', 'Vrastomil', 'Trubanec', 'Hlinovar', 'Zelvodny', 'Pelvorad', 'Brouskal', 'Zvonivec', 'Tlumivar'];
const PLACES = ['Wulpendorf', 'Horní Zvonivá', 'Dolní Bukvarov', 'Mrholín', 'Pazderov', 'Kořenná Lhota', 'Sklenná', 'Bučinov'];
const JOBS = ['rolník', 'kovář', 'tkadlec', 'mlynář', 'učitel', 'švec'];

export function bigTree(persons: number, seed = 160): StromData {
    let s = seed >>> 0 || 1;
    const rnd = (): number => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
    const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
    const people: Record<string, Record<string, unknown>> = {};
    const unions: Record<string, Record<string, unknown>> = {};
    const sources: Record<string, unknown> = {};
    for (let i = 0; i < 40; i++) sources[`s${i}`] = { id: `s${i}`, title: `Matrika ${pick(PLACES)} ${1700 + i * 5}`, excerpts: [] };
    let n = 0;
    let u = 0;
    const person = (male: boolean, surname: string, year: number): Record<string, unknown> => {
        const id = `p${(n++).toString(36)}`;
        const p: Record<string, unknown> = {
            id, firstName: pick(male ? GIVEN_M : GIVEN_F), lastName: male ? surname : surname + 'ová', gender: male ? 'male' : 'female',
            birthDate: `${1 + Math.floor(rnd() * 28)}.${1 + Math.floor(rnd() * 12)}.${year}`, birthPlace: pick(PLACES),
            occupation: pick(JOBS), partnerships: [], parentIds: [], childIds: [],
        };
        if (rnd() < 0.2) p.notes = `Zápis v matrice, svazek ${Math.floor(rnd() * 90)}, folio ${Math.floor(rnd() * 400)}.`;
        if (rnd() < 0.3) p.citations = [{ sourceId: `s${Math.floor(rnd() * 40)}`, page: `fol. ${Math.floor(rnd() * 300)}` }];
        people[id] = p;
        return p;
    };
    const couple = (a: Record<string, unknown>, b: Record<string, unknown>, year: number): Record<string, unknown> => {
        const id = `u${(u++).toString(36)}`;
        const c = { id, person1Id: a.id, person2Id: b.id, childIds: [], status: 'married', startDate: `${year}`, startPlace: pick(PLACES) };
        (a.partnerships as string[]).push(id);
        (b.partnerships as string[]).push(id);
        unions[id] = c;
        return c;
    };
    // Founding couples, then their descendants generation by generation until the count is reached.
    let wave: Array<{ c: Record<string, unknown>; year: number; surname: string }> = [];
    const founders = Math.max(1, Math.ceil(persons / 4000));
    for (let f = 0; f < founders && n + 2 <= persons; f++) {
        const surname = pick(SURNAMES);
        const year = 1650 + Math.floor(rnd() * 30);
        const a = person(true, surname, year);
        const b = person(false, pick(SURNAMES), year + 2);
        wave.push({ c: couple(a, b, year + 22), year: year + 25, surname });
    }
    while (n < persons && wave.length > 0) {
        const next: typeof wave = [];
        for (const { c, year, surname } of wave) {
            const kids = 2 + Math.floor(rnd() * 3);
            for (let k = 0; k < kids && n < persons; k++) {
                const male = rnd() < 0.5;
                const child = person(male, surname, year + k * 2);
                (child.parentIds as string[]).push(c.person1Id as string, c.person2Id as string);
                (c.childIds as string[]).push(child.id as string);
                (people[c.person1Id as string].childIds as string[]).push(child.id as string);
                (people[c.person2Id as string].childIds as string[]).push(child.id as string);
                if (n < persons && rnd() < 0.8) {
                    const partner = person(!male, pick(SURNAMES), year + k * 2 + 1);
                    const cc = male ? couple(child, partner, year + 24) : couple(partner, child, year + 24);
                    next.push({ c: cc, year: year + 27, surname: male ? surname : (partner.lastName as string) });
                }
            }
        }
        wave = next;
    }
    const first = Object.keys(people)[0];
    return {
        version: STROM_DATA_VERSION,
        persons: people,
        partnerships: unions,
        sources,
        defaultPersonId: first,
    } as unknown as StromData;
}
