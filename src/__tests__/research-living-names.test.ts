/**
 * The names of the living in the research's texts (spec 163 U1, K1.4; 093
 * K6.4): a protected output's hypothesis texts name a protected living person
 * no more than the file does, and change no more of a deceased's text than
 * that — the cases of the check 1203-app-163-vyrez-opravy.
 */

import { describe, it, expect } from 'vitest';
import { livingNames, protectResearchRefs } from '../gift-research-trace.js';
import type { Gender, Person, PersonId, StromData } from '../types.js';

const OMITTED = 'living person (left out)';

function tree(people: [key: string, first: string, last: string, gender: Gender, extra?: Partial<Person>][]): StromData {
    const data = { version: 11, persons: {}, partnerships: {} } as unknown as StromData;
    for (const [key, firstName, lastName, gender, extra] of people) {
        const id = key as PersonId;
        data.persons[id] = { id, firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra };
    }
    return data;
}

/** The output as the protection writes it: `initials` shortened to initials without a number, `omitted` left out. */
function protect(source: StromData, initials: string[], omitted: string[] = []): StromData {
    const out = structuredClone(source);
    for (const key of initials) {
        const p = out.persons[key as PersonId];
        Object.assign(p, { firstName: `${p.firstName[0]}.`, lastName: `${p.lastName[0]}.` });
        delete p.refn;
        delete p.marriedSurname;
    }
    for (const key of omitted) delete out.persons[key as PersonId];
    return out;
}

const source = tree([
    ['thomas', 'Thomas', 'Berg', 'male', { refn: 'P0001', birthDate: '1790', deathDate: '1850' }],
    ['kmotra', 'Eva', 'Strand', 'female', { birthDate: '1810', deathDate: '1880' }],
    ['torvald', 'Torvald', 'Lunde', 'male', { refn: 'P0101', birthDate: '1790', deathDate: '1850' }],
    ['karel', 'Karel', 'Mrkvošil', 'male', { refn: 'P0020', birthDate: '1880', deathDate: '1950' }],
    // The living.
    ['will', 'Will', 'Mlynář', 'male', { refn: 'P0102', birthDate: '1970' }],
    ['halvar', 'Halvar', 'Lunde', 'male', { refn: 'P0103', birthDate: '1990' }],
    ['sarah', 'Sarah', 'Walsh', 'female', { refn: 'P0104', birthDate: '1948' }],
    ['zofie', 'Žofie', 'Mrkvošilová', 'female', { refn: 'P0105', birthDate: '1975' }],
    ['daniel', 'Daniel', 'Novák', 'male', { refn: 'P0106', birthDate: '1972' }],
    ['eva', 'Eva', 'Holm', 'female', { refn: 'P0107', birthDate: '1980' }],
]);
const LIVING = ['will', 'halvar', 'sarah', 'zofie', 'daniel', 'eva'];

describe('livingNames: the research texts of a protected output', () => {
    const scrub = livingNames(protect(source, LIVING), source, OMITTED);

    it('no false replacements: common words, small letters, a deceased of the same given name, the file\'s own surnames', () => {
        const text = 'otec byl mlynář, he will see; kmotra Eva Strand (1810), Adam a Eva; the Lunde farm, Torvald Lunde; Karel Mrkvošil a Mrkvošilovi';
        expect(scrub(text)).toBe(text);
    });

    it('a whole name, in either order, with or without diacritics, in its case forms', () => {
        expect(scrub('Will Mlynář, Mlynář Will, Lunde, Halvar')).toBe('W. M., W. M., H. L.');
        expect(scrub('Zofie Mrkvosilova a Žofii Mrkvošilové')).toBe('Ž. M. a Ž. M.');
        expect(scrub('dopis od Sarah Walsh')).toBe('dopis od S. W.');
    });

    it('a name word alone with a capital: possessive and declined forms; a given name a deceased of the file carries stays', () => {
        expect(scrub('Danielův statek, Walshová psala, Halvara viděli, Halvar\'s farm')).toBe('… statek, … psala, … viděli, …\'s farm');
        expect(scrub('Eva přišla')).toBe('Eva přišla');
        expect(scrub('Mlynář přišel, the Walshes')).toBe('… přišel, the …');
        expect(scrub('u Mlynářových, Novákovi, Novákova žena')).toBe('u …, …, … žena');
    });

    it('the numbers of the protected in free text: as the file names them, after the same name with no brackets', () => {
        expect(scrub('Halvar Lunde (P0103) still lives; P0103 was seen; P0101 and P0001 stay')).toBe('H. L. still lives; H. L. was seen; P0101 and P0001 stay');
        expect(scrub('Will (P0102) wrote')).toBe('… wrote');
        expect(scrub('Eva Holm (P0107), P0105')).toBe('E. H., Ž. M.');
    });

    it('a given name written short with the surname before the number: the name as the file writes it, once', () => {
        expect(scrub('H. Lunde (P0103) still lives; Lunde H. (P0103); T. Lunde (P0101)')).toBe('H. L. still lives; H. L.; T. Lunde (P0101)');
        const omit = livingNames(protect(source, [], LIVING), source, OMITTED);
        expect(omit('H. Lunde (P0103) still lives')).toBe('… still lives');
        // A surname no one of the file carries: the initial goes with it too, not "S. …".
        expect(scrub('S. Walsh (P0104) wrote; Walsh S. (P0104)')).toBe('S. W. wrote; S. W.');
        expect(omit('S. Walsh (P0104) wrote; Walsh S. (P0104); S. Walsh wrote')).toBe('… wrote; …; S. … wrote');
    });

    it('a person left out: the whole name as the omitted label, the number as "…"', () => {
        const omit = livingNames(protect(source, [], LIVING), source, OMITTED);
        expect(omit('Halvar Lunde (P0103) still lives')).toBe(`${OMITTED} still lives`);
        expect(omit('seen with P0103')).toBe('seen with …');
        expect(omit('kmotra Eva Strand, Eva přišla')).toBe('kmotra Eva Strand, Eva přišla');
    });

    it('nothing protected: the text as it is', () => {
        const same = livingNames(structuredClone(source), source, OMITTED);
        const text = 'Halvar Lunde (P0103), Walshová';
        expect(same(text)).toBe(text);
    });
});

describe('livingNames: a name of the file close to a living person\'s name covers no other word (spec 163 U1)', () => {
    const near = tree([
        ['rosa', 'Rosa', 'Rossi', 'female', { birthDate: '1820', deathDate: '1890' }],
        ['alma', 'Alma', 'Lind', 'female', { birthDate: '1830', deathDate: '1900' }],
        ['jana', 'Jana', 'Berg', 'female', { birthDate: '1840', deathDate: '1910' }],
        ['ivana', 'Ivana', 'Strand', 'female', { birthDate: '1850', deathDate: '1920' }],
        // The living.
        ['rose', 'Rose', 'Alm', 'female', { birthDate: '1978' }],
        ['jan', 'Jan', 'Holm', 'male', { birthDate: '1980' }],
        ['ivan', 'Ivan', 'Walsh', 'male', { birthDate: '1982' }],
    ]);
    const scrub = livingNames(protect(near, ['rose', 'jan', 'ivan']), near, OMITTED);

    it('a word of a living person only a case form of a name of the file goes ("Rose" × Rosa, "Alm" × Alma, Jan × Jana, Ivan × Ivana)', () => {
        expect(scrub('Rose psala; the Alm farm; Almová; Rose Alm')).toBe('… psala; the … farm; …; R. A.');
        expect(scrub('Jan přišel, Ivan psal, Ivanu, Ivanem')).toBe('… přišel, … psal, …, …');
    });

    it('the names of the file as the file writes them stay', () => {
        const text = 'Rosa Rossi, Rosa psala, Alma Lind, Alma, Jana Berg, Jana, Ivana Strand, Ivana';
        expect(scrub(text)).toBe(text);
    });
});

describe('livingNames: the other forms of a living person\'s name (3.38.0 N1, spec 178 K11)', () => {
    const forms = tree([
        ['ota', 'Ota', 'Pokus', 'male', { refn: 'P0001', birthDate: '1900', deathDate: '1970' }],
        ['bert', 'Bert', 'Hrouda', 'male', { birthDate: '1890', deathDate: '1960', nameVariants: ['Bertík'] }],
        // The living: a nickname, the name after the farm, a Latin form; one nickname the deceased Bert carries too.
        ['zaneta', 'Žaneta', 'Pokusná', 'female', { refn: 'P0004', birthDate: '1975',
            nameVariants: ['Žanda', 'Mlynářova Žanetka', 'Joanna Experimentalis'] }],
        ['kuba', 'Jakub', 'Zkusmý', 'male', { birthDate: '1980', nameVariants: ['Bertík'] }],
    ]);
    const source = forms;
    const scrub = livingNames(protect(source, ['zaneta', 'kuba']), source, OMITTED);

    it('a nickname, the name after the farm and a Latin form as the whole name, in their case forms and either order', () => {
        expect(scrub('ptá se Žanda; podle Mlynářova Žanetka; ověřila Joanna Experimentalis; Experimentalis Joanna'))
            .toBe('ptá se Ž. P.; podle Ž. P.; ověřila Ž. P.; Ž. P.');
        expect(scrub('Řekla Žaneta Pokusná a Žanda, Žandě, Žandou; zařízení Telefon Žanda')).toBe('Řekla Ž. P. a Ž. P., Ž. P., Ž. P.; zařízení Telefon Ž. P.');
    });

    it('a word of a form alone as "…"; a form someone of the file carries stays; the deceased\'s texts otherwise as they are', () => {
        expect(scrub('Žanetka přišla, Experimentalis psal')).toBe('… přišla, … psal');
        expect(scrub('Bertík a Bert Hrouda, Ota Pokus')).toBe('Bertík a Bert Hrouda, Ota Pokus');
    });

    it('a person left out: each form as the omitted label', () => {
        const omit = livingNames(protect(source, [], ['zaneta']), source, OMITTED);
        expect(omit('ptá se Žanda, Joanna Experimentalis')).toBe(`ptá se ${OMITTED}, ${OMITTED}`);
    });
});

describe('livingNames: a Czech name softening its consonant (3.37/3.38 N1 of the check, "Jitce", "Jitčin")', () => {
    const soft = tree([
        ['jitka', 'Jitka', 'Nováková', 'female', { birthDate: '1975' }],
        ['olga', 'Olga', 'Hrubá', 'female', { birthDate: '1978' }],
    ]);
    const scrub = livingNames(protect(soft, ['jitka', 'olga']), soft, OMITTED);

    it('the dative and the possessive with the changed consonant go like the other forms', () => {
        expect(scrub('Jitce Novákové; Jitčin tablet; Jitčina sestra; Olze Hrubé; Olžin dopis')).toBe('J. N.; … tablet; … sestra; O. H.; … dopis');
    });

    it('words only close to them stay ("Jitro", "Olej")', () => {
        expect(scrub('Jitro, Olej, Jitkař')).toBe('Jitro, Olej, Jitkař');
    });
});

describe('protectResearchRefs', () => {
    it('texts scrubbed, the links\' numbers filtered not renamed', () => {
        const src = structuredClone(source);
        src.persons['thomas' as PersonId].research = {
            hypotheses: [{
                id: 'H0001', title: 'Thomas is the grandfather of Halvar Lunde (P0103)', note: 'Mrkvošilovi a Walshová; otec byl mlynář', status: 'open',
                variants: [{ id: 'B', title: 'P0103 is a grandson', links: [{ kind: 'child', child: 'P0103', parents: ['P0001'] }, { kind: 'child', child: 'P0101', parents: ['P0001'] }] }],
            }],
        };
        const out = protectResearchRefs(protect(src, LIVING), src, OMITTED);
        const h = out.persons['thomas' as PersonId].research!.hypotheses![0];
        expect(h.title).toBe('Thomas is the grandfather of H. L.');
        expect(h.note).toBe('Mrkvošilovi a …; otec byl mlynář');
        expect(h.variants![0].title).toBe('H. L. is a grandson');
        expect(h.variants![0].links).toEqual([{ kind: 'child', child: 'P0101', parents: ['P0001'] }]);
    });

    /** A decided conflict of the deceased Thomas naming the living Halvar (spec 177: the reason, the device, the claims). */
    function withConflict(): StromData {
        const src = structuredClone(source);
        src.persons['thomas' as PersonId].research = {
            conflicts: [{
                id: 'X0007', fact: 'FAMC', title: 'Parents of Halvar Lunde', status: 'decided', child: 'P0103', kind: 'user',
                values: [
                    { value: 'Thomas Berg (P0001), says Halvar Lunde (P0103)', sourceIds: ['S0001'], side: 'research', parents: { family: 'F0003', persons: ['P0001', 'P0103'] } },
                    { value: '1850', asWritten: '1850 — Halvar\'s letter' },
                ],
                decision: { value: 'Thomas Berg (Halvar Lunde)', sourceIds: ['S0001'] },
                decided: { why: 'pravnuk Halvar Lunde to potvrdil, Walshová taky', by: 'app', at: '2026-12-08', device: 'Telefon Halvara' },
            }],
        } as never;
        return src;
    }

    it('a conflict\'s texts scrubbed (the question, the claims, the decision, why, the device); the words and numbers of the research as they are', () => {
        const src = withConflict();
        const out = protectResearchRefs(protect(src, LIVING), src, OMITTED);
        const c = out.persons['thomas' as PersonId].research!.conflicts![0];
        expect(c.title).toBe('Parents of H. L.');
        expect(c.values[0].value).toBe('Thomas Berg (P0001), says H. L.');
        expect(c.values[1].asWritten).toBe('1850 — …\'s letter');
        expect(c.decision!.value).toBe('Thomas Berg (H. L.)');
        expect(c.decided).toEqual({ why: 'pravnuk H. L. to potvrdil, … taky', by: 'app', at: '2026-12-08', device: 'Telefon …' });
        expect(c).toMatchObject({ id: 'X0007', fact: 'FAMC', status: 'decided', kind: 'user' });
        expect(c.values[0]).toMatchObject({ sourceIds: ['S0001'], side: 'research' });
        // The numbers of the protected are not in the file: the parent unknown, no child.
        expect(c.values[0].parents).toEqual({ family: 'F0003', persons: ['P0001'] });
        expect(c.child).toBeUndefined();
        expect(JSON.stringify(out)).not.toMatch(/Halvar|Lunde \(|Walsh|P0103/);
    });

    it('a conflict of a person left out of a cut, the living outside the cut named as left out', () => {
        const src = withConflict();
        const out = protectResearchRefs(protect(src, [], LIVING), src, OMITTED);
        const c = out.persons['thomas' as PersonId].research!.conflicts![0];
        expect(c.title).toBe(`Parents of ${OMITTED}`);
        expect(c.decided!.why).toBe(`pravnuk ${OMITTED} to potvrdil, … taky`);
    });

    it('no protection: the conflict as it is', () => {
        const src = withConflict();
        const out = protectResearchRefs(structuredClone(src), src, OMITTED);
        expect(out.persons['thomas' as PersonId].research).toEqual(src.persons['thomas' as PersonId].research);
    });
});
