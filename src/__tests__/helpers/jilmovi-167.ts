/**
 * The fictional tree "Jilmovi" of spec 167 (fact reliability in every output), shared by its tests:
 * Matěj Kedlubna (1850–1912) – his son Josef Kedlubna (* 1878 Bělokamen čp. 16, † 1941, buried in
 * Lipnovice) married 1903 in Lipnovice to Božena Kedlubnová-Bramborníková – their son Václav
 * Kedlubna (* 1904).
 *
 * `jilmoviResearchTree()`: a tree of the research that shows the origin. Josef: the name from the
 * family tree, the birth proven by two readers (cited S1) with an open conflict of its year, the
 * death and the burial from the family tree; the marriage confirmed by a person (cited S2). Božena:
 * the name from the family tree, the birth probable, the death with no step (no mark). Matěj and
 * Václav: from the family tree.
 *
 * `jilmoviPlainTree()`: the same people in a tree that does not know the origin, with two sources:
 * Josef's birth cites S1, the marriage S2; Božena's birth cites a source the tree no longer has.
 *
 * Every name and place is made up.
 */

import type { ImportRecord, LifeEvent, Partnership, PartnershipId, Person, PersonId, Source, StromData } from '../../types.js';
import type { OutputMarkOptions } from '../../reliability.js';

export const JILMOVI_IMPORT: ImportRecord = { id: 'I1', program: 'Family Tree Maker', fileDate: '12 MAR 2024', at: '2026-10-01' };

export const JILMOVI_IDS = {
    matej: 'p_jilm_matej' as PersonId,
    josef: 'p_jilm_josef' as PersonId,
    bozena: 'p_jilm_bozena' as PersonId,
    vaclav: 'p_jilm_vaclav' as PersonId,
};

export const JILMOVI_UNION = 'u_jilm_josef_bozena' as PartnershipId;

/** The research's tree with the origin (and the word `tree`, so `user` is a person's). */
export const JILMOVI_RESEARCH_OPTS: OutputMarkOptions = { researchTree: true, originFeature: true, treeOriginWord: true, treeHasSources: true };

/** A tree without the origin that has sources. */
export const JILMOVI_PLAIN_OPTS: OutputMarkOptions = { researchTree: false, originFeature: false, treeHasSources: true };

const SOURCES: Record<string, Source> = {
    S1: { id: 'S1', title: 'Matrika narozených Bělokamen 1870–1890' } as Source,
    S2: { id: 'S2', title: 'Matrika oddaných Lipnovice 1890–1910' } as Source,
};

const person = (id: PersonId, firstName: string, lastName: string, gender: 'male' | 'female', extra: Partial<Person> = {}): Person => ({
    id, firstName, lastName, gender, parentIds: [], childIds: [], partnerships: [], ...extra,
}) as unknown as Person;

const fromImport = { kind: 'import' as const, importId: 'I1' };

function build(research: boolean): StromData {
    const { matej, josef, bozena, vaclav } = JILMOVI_IDS;
    const burial: LifeEvent = { id: 'e_josef_burial', type: 'burial', date: '1941-03-14', place: 'Lipnovice' } as LifeEvent;
    const persons: Record<PersonId, Person> = {
        [matej]: person(matej, 'Matěj', 'Kedlubna', 'male', {
            birthDate: '1850', deathDate: '1912', childIds: [josef],
            ...(research ? { researchOrigins: { name: fromImport, birth: fromImport, death: fromImport } } : {}),
        }),
        [josef]: person(josef, 'Josef', 'Kedlubna', 'male', {
            birthDate: '1878-05-02', birthPlace: 'Bělokamen čp. 16', deathDate: '1941-03-11', parentIds: [matej], childIds: [vaclav],
            partnerships: [JILMOVI_UNION], events: [burial],
            ...(research ? {
                birthSourceIds: ['S1'],
                birthStatus: 'proven',
                researchOrigins: { name: fromImport, birth: { kind: 'research' }, death: fromImport, [`event:${burial.id}`]: fromImport },
                researchVerify: { birth: { checked: { result: 'proven', readers: 2, date: '2026-11-20' } } },
                research: { conflicts: [{ id: 'X0001', fact: 'BIRT', status: 'open', values: [{ value: '1879', sourceIds: ['S1'] }] }] },
            } : { birthSourceIds: ['S1'] }),
        }),
        [bozena]: person(bozena, 'Božena', 'Kedlubnová-Bramborníková', 'female', {
            birthDate: '1881', deathDate: '1950', childIds: [vaclav], partnerships: [JILMOVI_UNION],
            ...(research ? {
                birthStatus: 'probable',
                researchOrigins: { name: fromImport, birth: { kind: 'research' } },
            } : { birthSourceIds: ['S9'] }),
        }),
        [vaclav]: person(vaclav, 'Václav', 'Kedlubna', 'male', {
            birthDate: '1904', parentIds: [josef, bozena],
            ...(research ? { researchOrigins: { name: fromImport, birth: fromImport } } : {}),
        }),
    } as Record<PersonId, Person>;
    const union: Partnership = {
        id: JILMOVI_UNION, person1Id: josef, person2Id: bozena, childIds: [vaclav],
        startDate: '1903-02-10', startPlace: 'Lipnovice', sourceIds: ['S2'],
        ...(research ? { researchOrigins: { marriage: { kind: 'user' } } } : {}),
    } as unknown as Partnership;
    return {
        persons,
        partnerships: { [JILMOVI_UNION]: union } as Record<PartnershipId, Partnership>,
        sources: { ...SOURCES },
        ...(research ? { imports: [JILMOVI_IMPORT] } : {}),
    } as StromData;
}

/** The research's tree with the origin (see the header). */
export function jilmoviResearchTree(): StromData {
    return build(true);
}

/** The same people in a tree without the origin, with two sources (see the header). */
export function jilmoviPlainTree(): StromData {
    return build(false);
}
