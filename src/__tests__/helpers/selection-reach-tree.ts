/**
 * A small invented tree for a selection partly out of view (spec 189 K1.13
 * §1): Tobiáš Tylšar in focus; the list "Soldiers of the First World War"
 * holds eleven people, of whom the Family view at four ancestor generations
 * draws three (Kašpar, Florián, Jeroným). The others are great-uncles and
 * their families on both sides, and Arnošt Mlynařík, who has no line to
 * anyone in the tree. Invented names and dates only.
 *
 *   Jan Tylšar ∞ Kateřina            Jeroným Ostruha ∞ Apolena
 *   ├ Kašpar ∞ Anna                  ├ Leopold ∞ Cecílie
 *   │ └ Florián ∞ Božena             │ └ Hynek
 *   │   └ Bohumil ∞ Marie ─┐         └ Terezie ∞ Josef Kubát
 *   ├ Kryštof ∞ Julie      │           └ Rozálie ∞ Karel Vrba
 *   │ └ Vojtěch            │             └ Marie
 *   ├ Ludmila ∞ Šimon Jasének          (Bohumil ∞ Marie → Tobiáš)
 *   │ └ Otakar
 *   └ Benedikt
 */

type P = Record<string, unknown>;

export interface ReachTree {
    persons: Record<string, P>;
    partnerships: Record<string, P>;
    defaultPersonId: string;
}

/** The eleven people of the list, in the order they were added to it. */
export const SOLDIERS = ['kaspar', 'jeronym', 'florian', 'krystof', 'benedikt', 'simon', 'leopold', 'hynek', 'vojtech', 'otakar', 'arnost'];
/** Drawn by the Family view of Tobiáš at four ancestor generations. */
export const SOLDIERS_DRAWN = ['kaspar', 'jeronym', 'florian'];
/** The people who connect them to Tobiáš. */
export const SOLDIERS_CONNECTORS = ['bohumil', 'marie', 'jan', 'ludmila', 'terezie', 'rozalie'];

export function selectionReachTree(): ReachTree {
    const persons: Record<string, P> = {};
    const partnerships: Record<string, P> = {};
    const add = (id: string, firstName: string, lastName: string, gender: 'male' | 'female', birth: string, death?: string): void => {
        persons[id] = {
            id, firstName, lastName, gender, isPlaceholder: false, birthDate: birth, ...(death ? { deathDate: death } : {}),
            partnerships: [], parentIds: [], childIds: [],
        };
    };
    const union = (uid: string, a: string, b: string, children: string[]): void => {
        partnerships[uid] = { id: uid, person1Id: a, person2Id: b, childIds: children, status: 'married' };
        (persons[a].partnerships as string[]).push(uid);
        (persons[b].partnerships as string[]).push(uid);
        for (const c of children) {
            for (const p of [a, b]) {
                (persons[c].parentIds as string[]).push(p);
                (persons[p].childIds as string[]).push(c);
            }
        }
    };

    // The Tylšars
    add('jan', 'Jan', 'Tylšar', 'male', '1858', '1921');
    add('katerina', 'Kateřina', 'Tylšarová', 'female', '1862', '1930');
    add('kaspar', 'Kašpar', 'Tylšar', 'male', '1889', '1951');
    add('krystof', 'Kryštof', 'Tylšar', 'male', '1891', '1916');
    add('ludmila', 'Ludmila', 'Jasénková', 'female', '1892', '1968');
    add('benedikt', 'Benedikt', 'Tylšar', 'male', '1894', '1918');
    union('u-jan', 'jan', 'katerina', ['kaspar', 'krystof', 'ludmila', 'benedikt']);
    add('anna', 'Anna', 'Tylšarová', 'female', '1893', '1960');
    add('florian', 'Florián', 'Tylšar', 'male', '1915', '1986');
    union('u-kaspar', 'kaspar', 'anna', ['florian']);
    add('julie', 'Julie', 'Tylšarová', 'female', '1893', '1955');
    add('vojtech', 'Vojtěch', 'Tylšar', 'male', '1914', '1975');
    union('u-krystof', 'krystof', 'julie', ['vojtech']);
    add('simon', 'Šimon', 'Jasének', 'male', '1888', '1944');
    add('otakar', 'Otakar', 'Jasének', 'male', '1919', '1980');
    union('u-ludmila', 'simon', 'ludmila', ['otakar']);
    add('bozena', 'Božena', 'Tylšarová', 'female', '1918', '1999');
    add('bohumil', 'Bohumil', 'Tylšar', 'male', '1940', '2011');
    union('u-florian', 'florian', 'bozena', ['bohumil']);

    // The Ostruhas
    add('jeronym', 'Jeroným', 'Ostruha', 'male', '1857', '1938');
    add('apolena', 'Apolena', 'Ostruhová', 'female', '1860', '1931');
    add('leopold', 'Leopold', 'Ostruha', 'male', '1885', '1915');
    add('terezie', 'Terezie', 'Ostruhová', 'female', '1890', '1972');
    union('u-jeronym', 'jeronym', 'apolena', ['leopold', 'terezie']);
    add('cecilie', 'Cecílie', 'Ostruhová', 'female', '1888', '1950');
    add('hynek', 'Hynek', 'Ostruha', 'male', '1910', '1979');
    union('u-leopold', 'leopold', 'cecilie', ['hynek']);
    add('josef', 'Josef', 'Kubát', 'male', '1887', '1949');
    add('rozalie', 'Rozálie', 'Kubátová', 'female', '1918', '1990');
    union('u-terezie', 'josef', 'terezie', ['rozalie']);
    add('karel', 'Karel', 'Vrba', 'male', '1915', '1977');
    add('marie', 'Marie', 'Tylšarová', 'female', '1943');
    union('u-rozalie', 'karel', 'rozalie', ['marie']);

    add('tobias', 'Tobiáš', 'Tylšar', 'male', '1968');
    union('u-bohumil', 'bohumil', 'marie', ['tobias']);

    // No line to anyone
    add('arnost', 'Arnošt', 'Mlynařík', 'male', '1893', '1917');

    return { persons, partnerships, defaultPersonId: 'tobias' };
}

/**
 * The same tree with Veronika, a daughter of Jan Tylšar the view does not
 * draw, married twice without children: Dominik Řehoř (1914) and Hubert
 * Sláma (1925). A list of the two husbands reaches them only through her,
 * a step down from Jan and on to a partner of a marriage without children.
 */
export const CHILDLESS_HUSBANDS = ['dominik', 'hubert'];

export function childlessMarriagesTree(): ReachTree {
    const t = selectionReachTree();
    const person = (id: string, firstName: string, lastName: string, gender: 'male' | 'female', birth: string): void => {
        t.persons[id] = { id, firstName, lastName, gender, isPlaceholder: false, birthDate: birth, partnerships: [], parentIds: [], childIds: [] };
    };
    person('veronika', 'Veronika', 'Slámová', 'female', '1896');
    t.persons['veronika'].parentIds = ['jan', 'katerina'];
    for (const p of ['jan', 'katerina']) (t.persons[p].childIds as string[]).push('veronika');
    (t.partnerships['u-jan'].childIds as string[]).push('veronika');
    person('dominik', 'Dominik', 'Řehoř', 'male', '1890');
    person('hubert', 'Hubert', 'Sláma', 'male', '1892');
    for (const [uid, husband, year] of [['u-veronika-1', 'dominik', '1914'], ['u-veronika-2', 'hubert', '1925']] as const) {
        t.partnerships[uid] = { id: uid, person1Id: husband, person2Id: 'veronika', childIds: [], status: 'married', startDate: year };
        (t.persons[husband].partnerships as string[]).push(uid);
        (t.persons['veronika'].partnerships as string[]).push(uid);
    }
    return t;
}
