/**
 * An invented tree for the tests of the search of the tree (spec 165): the
 * Hroteks of Brodec, millers. Invented names and places only.
 */

import type { StromData, Person, PersonId, PartnershipId, Partnership } from '../../types.js';

export const VAVRINEC = 'vavrinec' as PersonId;
export const MARIE = 'marie' as PersonId;
export const JAN = 'jan' as PersonId;
export const TOMAS = 'tomas' as PersonId;
export const ELISKA = 'eliska' as PersonId;
export const KAREL = 'karel' as PersonId;
export const U1 = 'u1' as PartnershipId;

function person(id: PersonId, firstName: string, lastName: string, gender: 'male' | 'female', more: Partial<Person> = {}): Person {
    return { id, firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...more };
}

export function hrotekTree(): StromData {
    const vavrinec = person(VAVRINEC, 'Vavřinec', 'Hrotek', 'male', {
        birthDate: '1801-03-02', birthPlace: 'Brodec', deathDate: '1866-08-11', deathPlace: 'Brodec', deathCause: 'cholera',
        deathAddress: 'čp. 12',
        notes: 'Mlýn vyhořel roku 1842, Vavřinec ho postavil znovu.',
        refn: 'P0012',
        question: 'Kdo byl kmotrem při křtu Vavřince?',
        partnerships: [U1], childIds: [JAN],
        events: [
            { id: 'e-occ', type: 'occupation', note: 'Mlynář v Brodci', date: '1830' },
            { id: 'e-bapt', type: 'baptism', date: '1801-03-03', place: 'Kvělín', note: 'Křest u sv. Jiljí',
                participants: [{ id: 'pt1', role: 'godparent', name: 'Josef Talvenský', note: 'soused, kovář' }] },
            { id: 'e-buri', type: 'burial', date: '1866-08-13', place: 'Hřbitov v Talvíně' },
            { id: 'e-cust', type: 'custom', customLabel: 'Převzetí mlýna', date: '1828', place: 'Brodec' },
        ],
        story: { title: 'Mlynář z Brodce', text: 'Vavřinec převzal mlýn po otci.\nKdyž mlýn vyhořel, postavil nový – větší.', note: 'Podle vyprávění babičky' },
        research: {
            hypotheses: [{ id: 'H0022', title: 'Otec Vavřince byl mlynář v Talvíně', note: 'Matrika Talvín 1770–1800 nečtena' }],
            conflicts: [{ id: 'X0005', fact: 'BIRT', title: 'Rok narození Vavřince', status: 'open', values: [{ value: '1801' }, { value: '1802' }] }],
            searched: [{ title: 'Matrika N Kvělín 1795–1810' }],
            waits: [{ id: 'w1', title: 'Dopis do archivu v Talvíně', group: { name: 'Archiv Talvín' } }],
        },
    });
    const marie = person(MARIE, 'Marie', 'Quellmayerová', 'female', {
        marriedSurname: 'Hrotková', marriedFirstName: 'Mariana',
        birthDate: '1805', birthPlace: 'Talvín', deathDate: '1870', partnerships: [U1], childIds: [JAN],
    });
    const jan = person(JAN, 'Jan', 'Hrotek', 'male', {
        birthDate: '1830', deathDate: '1899', parentIds: [VAVRINEC, MARIE],
        events: [{ id: 'e-god', type: 'godparent', date: '1860', place: 'Kvělín',
            roleAt: { role: 'godparent', personId: TOMAS, eventType: 'baptism' } }],
    });
    const tomas = person(TOMAS, 'Tomáš', 'Talvenský', 'male', { birthDate: '1860', deathDate: '1931' });
    // Living (born 1990, no death): protected in a copy.
    const eliska = person(ELISKA, 'Eliška', 'Hrotková', 'female', {
        birthDate: '1990-05-01', birthPlace: 'Brodec', notes: 'Bydlí ve mlýně v Brodci.',
        events: [{ id: 'e-occ2', type: 'occupation', note: 'Mlynářka' }],
    });
    // Deceased (died 2001): not protected.
    const karel = person(KAREL, 'Karel', 'Hrotek', 'male', {
        birthDate: '1920', birthPlace: 'Brodec', deathDate: '2001', notes: 'Poslední mlynář v Brodci.',
        events: [{ id: 'e-occ3', type: 'occupation', note: 'Mlynář' }],
    });
    const u1: Partnership = {
        id: U1, person1Id: VAVRINEC, person2Id: MARIE, childIds: [JAN], status: 'married',
        startDate: '1825-11-20', startPlace: 'Talvín', note: 'Svatba u sv. Jakuba v Talvíně',
        events: [{ id: 'ce1', type: 'custom', customLabel: 'Ohlášky', place: 'Kvělín', note: 'Ohlášky třikrát v Kvělíně' }],
        participants: [{ id: 'pt2', role: 'witness', name: 'Matěj Kvělínský' }],
        story: { text: 'Vavřinec a Marie se poznali na poutí v Talvíně.' },
    };
    return {
        persons: { [VAVRINEC]: vavrinec, [MARIE]: marie, [JAN]: jan, [TOMAS]: tomas, [ELISKA]: eliska, [KAREL]: karel },
        partnerships: { [U1]: u1 },
        sources: {
            s1: { id: 's1', title: 'Matrika N Kvělín 1784–1830', repository: 'Archiv Talvín', callNumber: 'Kv-N-3',
                transcript: 'Vavřinec, syn mlynáře Jana Hrotka z Brodce, kmotr Josef Talvenský aus Großhof.' },
            s2: { id: 's2', title: 'Mlýny na Talvě', note: 'Kniha o mlýnech' },
        },
        media: {
            m1: { id: 'm1', name: 'mlyn.jpg', mimeType: 'image/jpeg', dataUrl: '', sizeBytes: 0,
                title: 'Mlýn U Mlýna 1910', note: 'Pohled na mlýn od řeky', places: [{ personId: VAVRINEC }] },
        },
        placeRecords: { L1: { id: 'L1', names: [{ name: 'Brodec' }, { name: 'Brodetz', lang: 'de' }], why: 'Matrika uvádí mlýn u Brodce' } },
        placeRefs: { brodec: 'L1' },
        placeAliases: { brodec: ['Brodecz'] },
        researchDirections: { complete: false, lines: [{ id: 'l1', name: 'Hrotkové mlynáři' }], branches: [] },
        personLists: [{ id: 'pl1', name: 'Mlynáři z Brodce', dynamic: false, personIds: [VAVRINEC], sort: 'name', updated: '2026-01-01' }],
    } as StromData;
}
