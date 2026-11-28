/**
 * The checks of houses in Data quality (spec 145 T9): numbers of one house overlapping in time, a house number
 * without a town, a house with history without a location (by hand or by the research); the report's row
 * Houses, the finding's actions and the overview's Consistency line. A fictional village Bělokamen.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import {
    validateTreeData, qualityFinding, qualityFindingKey, translateValidationType, setHouseResearchSource,
    type HouseResearchOf, type ValidationIssue,
} from '../validation.js';
import { dismissalFor, sanitizeQualityDismissed, visibleValidation } from '../quality-dismiss.js';
import { buildBuiltinReport, sanitizeHealthReports, type BuiltinFacts } from '../tree-health.js';
import { setLanguage, strings } from '../strings.js';
import { TreeManager } from '../tree-manager.js';
import type { HouseUserData, Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';

function person(id: string, first: string, last: string, gender: Person['gender'], o: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName: first, lastName: last, gender,
        isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...o,
    };
}

function union(id: string, a: string, b: string, o: Partial<Partnership> = {}): Partnership {
    return { id: id as PartnershipId, person1Id: a as PersonId, person2Id: b as PersonId, childIds: [], status: 'married', ...o };
}

/**
 * Bělokamen čp. 9 (1820–1850) and čp. 16 (1872–1915), the Prouzals over three generations; čp. 40 one man
 * for ten years (below the threshold). `late9` keeps someone at čp. 9 until 1880 (overlapping čp. 16 once
 * joined); `noTown` a residence 1851 with čp. 27 and no place.
 */
function village(o: { houses?: StromData['houses']; late9?: boolean; noTown?: boolean } = {}): StromData {
    const persons = [
        person('svatobor', 'Svatobor', 'Prouzal', 'male', {
            birthPlace: 'Bělokamen', birthAddress: 'čp. 9', birthDate: '1820-03-02',
            partnerships: ['u1' as PartnershipId], childIds: ['hostivit', 'dobroslava'] as PersonId[],
            ...(o.late9 ? { deathPlace: 'Bělokamen', deathAddress: 'čp. 9', deathDate: '1880' } : {}),
        }),
        person('radegunda', 'Radegunda', 'Prouzalová', 'female', {
            birthPlace: 'Mlýnkovice', birthDate: '1824',
            deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1890-11-01',
            partnerships: ['u1' as PartnershipId], childIds: ['hostivit', 'dobroslava'] as PersonId[],
        }),
        person('hostivit', 'Hostivít', 'Prouzal', 'male', {
            birthPlace: 'Bělokamen', birthAddress: 'čp. 9', birthDate: '1848',
            deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1910',
            parentIds: ['svatobor', 'radegunda'] as PersonId[],
            ...(o.noTown ? { events: [{ id: 'e-res', type: 'residence' as const, address: 'čp. 27', date: '1851' }] } : {}),
        }),
        person('dobroslava', 'Dobroslava', 'Prouzalová', 'female', {
            birthPlace: 'Bělokamen', birthAddress: 'čp. 9', birthDate: '1850',
            parentIds: ['svatobor', 'radegunda'] as PersonId[], partnerships: ['u2' as PartnershipId],
            childIds: ['radhost'] as PersonId[],
        }),
        person('dobromil', 'Dobromil', 'Kvitelka', 'male', {
            birthPlace: 'Mlýnkovice', birthDate: '1847',
            deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1915',
            partnerships: ['u2' as PartnershipId], childIds: ['radhost'] as PersonId[],
        }),
        person('radhost', 'Radhost', 'Kvitelka', 'male', {
            birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1875',
            parentIds: ['dobroslava', 'dobromil'] as PersonId[],
        }),
        person('hroznata', 'Hroznata', 'Trnovec', 'male', {
            birthPlace: 'Bělokamen', birthAddress: 'čp. 40', birthDate: '1900',
            events: [{ id: 'e-hroznata-res', type: 'residence', place: 'Bělokamen', address: 'čp. 40', date: '1910' }],
        }),
    ];
    return {
        persons: Object.fromEntries(persons.map(p => [p.id, p])) as StromData['persons'],
        partnerships: {
            u1: union('u1', 'svatobor', 'radegunda', { startDate: '1845', startPlace: 'Mlýnkovice', childIds: ['hostivit', 'dobroslava'] as PersonId[] }),
            u2: union('u2', 'dobromil', 'dobroslava', { startDate: '1872-05-04', startPlace: 'Bělokamen', address: 'čp. 16', childIds: ['radhost'] as PersonId[] }),
        } as StromData['partnerships'],
        ...(o.houses ? { houses: o.houses } : {}),
    };
}

const JOINED: Record<string, HouseUserData> = { 'belokamen|16': { name: 'U Prouzalů', merged: ['belokamen|9'] } };

const houseIssues = (data: StromData, research: HouseResearchOf = null): ValidationIssue[] =>
    validateTreeData(data, { houseResearch: research }).issues.filter(i => i.type.startsWith('house'));
const ofType = (issues: ValidationIssue[], type: string): ValidationIssue[] => issues.filter(i => i.type === type);

afterEach(() => {
    setLanguage('en');
    setHouseResearchSource(null);
    vi.restoreAllMocks();
});

describe('houseNumbersOverlap', () => {
    it('two numbers of a joined house overlapping by more than a year: to check, on the house', () => {
        const [issue, ...rest] = ofType(houseIssues(village({ houses: JOINED, late9: true })), 'houseNumbersOverlap');
        expect(rest).toEqual([]);
        expect(issue).toMatchObject({ severity: 'warning', houseId: 'belokamen|16', houseNumbers: ['čp. 9', 'čp. 16'] });
        expect(issue.personIds ?? []).toEqual([]);
        expect(issue.detail).toBe('čp. 9 (1820–1880) and čp. 16 (1872–1915)');
        expect(translateValidationType(issue.type)).toBe('House numbers overlap in time');
    });

    it('numbers one after the other, or the houses not joined: nothing', () => {
        expect(ofType(houseIssues(village({ houses: JOINED })), 'houseNumbersOverlap')).toEqual([]);
        expect(ofType(houseIssues(village({ late9: true })), 'houseNumbersOverlap')).toEqual([]);
    });

    it('the research\'s numbers count too', () => {
        const research: HouseResearchOf = h => h.id === 'belokamen|16'
            ? { located: true, numbers: [{ number: 'čp. 12', from: '1860', to: '1900' }] } : null;
        const [issue] = ofType(houseIssues(village(), research), 'houseNumbersOverlap');
        expect(issue).toMatchObject({ houseId: 'belokamen|16' });
        expect(issue.houseNumbers).toContain('čp. 12');
    });
});

describe('houseNumberNoTown', () => {
    it('a fact with a house number and no place: to check, at the person, the fact and its year', () => {
        const [issue, ...rest] = ofType(houseIssues(village({ noTown: true })), 'houseNumberNoTown');
        expect(rest).toEqual([]);
        expect(issue).toMatchObject({
            severity: 'warning', personIds: ['hostivit'], factRef: 'event:e-res', houseNumber: 'čp. 27', year: 1851,
            detail: 'the place is missing, no house is made',
        });
        expect(issue.subject).toBe('Residence 1851: čp. 27');
    });

    it('no number, or a place: nothing', () => {
        expect(ofType(houseIssues(village()), 'houseNumberNoTown')).toEqual([]);
    });
});

describe('houseNoLocation (the research\'s location)', () => {
    const noLoc = (data: StromData, research: HouseResearchOf): string[] =>
        ofType(houseIssues(data, research), 'houseNoLocation').map(i => i.houseId!);

    it('a house with history without a location: a lead; below the threshold not', () => {
        const issue = ofType(houseIssues(village()), 'houseNoLocation').find(i => i.houseId === 'belokamen|16')!;
        expect(issue.severity).toBe('info');
        expect(issue.subject?.replace(/\u00a0/g, ' ')).toBe('Bělokamen čp. 16');
        expect(issue.detail).toBe('1872–1915 · 5 people · no location set by hand or by the research');
        expect(noLoc(village(), null)).not.toContain('belokamen|40');
    });

    it('a location by hand: nothing', () => {
        const houses = { 'belokamen|16': { location: { lat: 49.5, lon: 15.2 } } } as unknown as StromData['houses'];
        expect(noLoc(village({ houses }), null)).toEqual(noLoc(village(), null).filter(id => id !== 'belokamen|16'));
    });

    it('the research does not know the house or did not place it: a lead; placed or does not say (older): nothing', () => {
        expect(noLoc(village(), () => null)).toContain('belokamen|16');
        expect(noLoc(village(), () => ({ located: false }))).toContain('belokamen|16');
        expect(noLoc(village(), () => ({ located: true }))).not.toContain('belokamen|16');
        expect(noLoc(village(), () => ({}))).not.toContain('belokamen|16');
    });

    it('the research\'s list not here: no lead (it may have placed the house)', () => {
        expect(noLoc(village(), 'unknown')).toEqual([]);
    });

    it('without options the registered source decides; a failing one counts as not known', () => {
        setHouseResearchSource(() => 'unknown');
        expect(ofType(validateTreeData(village()).issues, 'houseNoLocation')).toEqual([]);
        setHouseResearchSource(() => { throw new Error('bridge'); });
        expect(ofType(validateTreeData(village()).issues, 'houseNoLocation')).toEqual([]);
        setHouseResearchSource(null);
        expect(ofType(validateTreeData(village()).issues, 'houseNoLocation').length).toBeGreaterThan(0);
    });
});

describe('a tree without houses', () => {
    it('has no house finding and asks the research nothing', () => {
        const data = village();
        for (const p of Object.values(data.persons)) {
            delete p.birthAddress; delete p.deathAddress;
            p.events = [];
        }
        for (const u of Object.values(data.partnerships)) delete u.address;
        const source = vi.fn(() => null);
        setHouseResearchSource(source);
        expect(validateTreeData(data).issues.filter(i => i.type.startsWith('house'))).toEqual([]);
        expect(source).not.toHaveBeenCalled();
    });
});

describe('"Not an error" keys of house findings', () => {
    it('stay the same in every language', () => {
        const data = village({ houses: JOINED, late9: true, noTown: true });
        const keys = (): string[] => houseIssues(data).map(i => qualityFindingKey(qualityFinding(i))).sort();
        const en = keys();
        setLanguage('cs');
        expect(keys()).toEqual(en);
        setLanguage('de');
        expect(keys()).toEqual(en);
        expect(en.length).toBe(3);
        expect(en.some(k => k.includes('belokamen|16 · čp. 9 · čp. 16'))).toBe(true);
    });

    it('a house\'s mark is kept without people (the house\'s id), other marks still need people; shown by the house', async () => {
        const data = village({ houses: JOINED, late9: true });
        const overlap = ofType(houseIssues(data), 'houseNumbersOverlap')[0];
        const mark = dismissalFor(overlap, '2026-11-28T10:00:00Z');
        expect(mark).toMatchObject({ kind: 'houseNumbersOverlap', persons: [], subject: 'belokamen|16 · čp. 9 · čp. 16' });
        const kept = sanitizeQualityDismissed([mark, { kind: 'placeSpelling', persons: [], subject: 'Bělokamen' }, { kind: 'houseNoLocation', persons: [] }]);
        expect(kept).toEqual([mark]);
        expect(visibleValidation(validateTreeData(data, { houseResearch: null }), { qualityDismissed: kept }).issues.some(i => i.type === 'houseNumbersOverlap')).toBe(false);
        const { healthErrorsMethods } = await import('../ui/tree-health-errors-ui.js');
        const what = (healthErrorsMethods as unknown as { qualityMarkWhat(m: object, d: StromData): string }).qualityMarkWhat;
        expect(what.call(healthErrorsMethods, mark, data).replace(/\u00a0/g, ' ')).toBe('Bělokamen čp. 16 · čp. 9 · čp. 16');
    });

    it('keep the house\'s id when the house is renamed', () => {
        const key = (houses: StromData['houses']): string[] => ofType(houseIssues(village({ houses, late9: true })), 'houseNumbersOverlap')
            .map(i => qualityFindingKey(qualityFinding(i)));
        expect(key({ 'belokamen|16': { ...JOINED['belokamen|16'], name: 'Na Výsluní' } })).toEqual(key(JOINED));
    });
});

describe('the report\'s row Houses', () => {
    const facts = (houses: BuiltinFacts['houses']): BuiltinFacts => ({
        persons: 7, errors: { errors: 0, warnings: 0, traces: 0 }, noSource: 0, parts: 1,
        backup: null, ancestors: null, placesUnplaced: 0, ...(houses !== undefined ? { houses } : {}),
    });
    const NOW = new Date('2026-11-28T10:42:00Z');

    it('no row in a tree without houses (null) or from an older caller (absent)', () => {
        for (const f of [facts(null), facts(undefined)]) {
            expect(buildBuiltinReport(f, { kind: 'tree' }, NOW, 'hr').sources.map(s => s.id)).not.toContain('houses');
        }
    });

    it('found: to check and leads apart; all right; kept by the sanitizer', () => {
        const r = buildBuiltinReport(facts({ overlap: 1, noTown: 2, noLocation: 3 }), { kind: 'tree' }, NOW, 'hr');
        expect(r.sources.find(s => s.id === 'houses')).toEqual({ id: 'houses', state: 'found', count: 3, traces: 3 });
        const ok = buildBuiltinReport(facts({ overlap: 0, noTown: 0, noLocation: 0 }), { kind: 'tree' }, NOW, 'hr');
        expect(ok.sources.find(s => s.id === 'houses')).toMatchObject({ state: 'ok', count: 0 });
        expect(sanitizeHealthReports([r])?.[0]?.sources.find(s => s.id === 'houses')).toMatchObject({ count: 3, traces: 3 });
    });

    it('renders its words and the link to Data issues', async () => {
        const { treeHealthMethods } = await import('../ui/tree-health-ui.js');
        const fake = { escapeHtml: (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;') };
        const row = (src: object) => (treeHealthMethods as unknown as {
            healthSourceRow(r: unknown, s: object): { label: string; value: string; go: string };
        }).healthSourceRow.call(fake, {}, src);
        const found = row({ id: 'houses', state: 'found', count: 2, traces: 1 });
        expect(found.label).toBe('Houses');
        expect(found.value).toBe('2 to check, 1 lead');
        expect(found.go).toContain('data-sec="errors"');
        const ok = row({ id: 'houses', state: 'ok', count: 0, traces: 0 });
        expect(ok.value).toBe(strings.health.srcHousesOk);
        expect(ok.go).not.toContain('<button');
        setLanguage('cs');
        expect(row({ id: 'houses', state: 'found', count: 0, traces: 5 }).value).toBe('5 stop');
    });
});

describe('the actions of a house finding (Data issues)', () => {
    type Extra = { actionsHtml?: string } | null;
    const extraOf = async (issue: ValidationIssue, readOnly = false): Promise<Extra> => {
        const { healthErrorsMethods } = await import('../ui/tree-health-errors-ui.js');
        const fake = { escapeHtml: (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), healthReadOnly: () => readOnly };
        return (healthErrorsMethods as unknown as { houseCheckRowExtra(i: ValidationIssue, t: string): Extra })
            .houseCheckRowExtra.call(fake, issue, 't1');
    };
    const data = village({ houses: JOINED, late9: true, noTown: true });
    const issue = (type: string): ValidationIssue => ofType(houseIssues(data), type)[0];

    it('an overlap: House › on its numbers and Split the house… in the open tree', async () => {
        vi.spyOn(TreeManager, 'getActiveTreeId').mockReturnValue('t1' as ReturnType<typeof TreeManager.getActiveTreeId>);
        const html = (await extraOf(issue('houseNumbersOverlap')))!.actionsHtml!;
        expect(html).toContain('data-vq="openHouse" data-house="belokamen|16" data-section="numbers"');
        expect(html).toContain('data-vq="splitHouse"');
        expect(html).toContain(strings.houses.integration.splitHouse);
    });

    it('another tree than the open one, or read-only: no split', async () => {
        vi.spyOn(TreeManager, 'getActiveTreeId').mockReturnValue('t2' as ReturnType<typeof TreeManager.getActiveTreeId>);
        expect((await extraOf(issue('houseNumbersOverlap')))!.actionsHtml).not.toContain('splitHouse');
        vi.spyOn(TreeManager, 'getActiveTreeId').mockReturnValue('t1' as ReturnType<typeof TreeManager.getActiveTreeId>);
        expect((await extraOf(issue('houseNumbersOverlap'), true))!.actionsHtml).not.toContain('splitHouse');
    });

    it('no location: House › on its map; a number without a town: Edit… the fact (not read-only)', async () => {
        const noLoc = ofType(houseIssues(village()), 'houseNoLocation')[0];
        expect((await extraOf(noLoc))!.actionsHtml).toContain('data-section="map"');
        const edit = (await extraOf(issue('houseNumberNoTown')))!.actionsHtml!;
        expect(edit).toContain('data-vq="editHouseFact" data-person-id="hostivit" data-fact="event:e-res"');
        expect(await extraOf(issue('houseNumberNoTown'), true)).toBeNull();
    });
});

describe('Consistency in the overview', () => {
    it('names the house, a number without a town by its fact', async () => {
        const { consistencyFindingSubject } = await import('../ui/tree-overview.js');
        expect(consistencyFindingSubject({ type: 'houseNumbersOverlap', subject: 'Bělokamen čp. 16' })).toBe('House: Bělokamen čp. 16');
        expect(consistencyFindingSubject({ type: 'houseNumberNoTown', subject: 'Residence 1851: čp. 27' })).toBe('Residence 1851: čp. 27');
        setLanguage('cs');
        expect(consistencyFindingSubject({ type: 'houseNoLocation', subject: 'Bělokamen čp. 16' })).toBe('Dům: Bělokamen čp. 16');
    });
});
