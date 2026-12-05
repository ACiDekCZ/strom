/**
 * A living person an output protects carries no reliability (spec 167 §4, finding 1 of the check of
 * 167 U2): the HTML, the JSON, the app with its data, the GEDCOM, the person and family pages all take
 * the tree through applyLivingPrivacy, which leaves out the statuses, the research's origins, the
 * confirmations, the re-verifications and the imports of every protected person and of each union with
 * one; the deceased keep theirs. The fictional tree Jilmovi with Božena made a living person.
 */

import { describe, it, expect } from 'vitest';
import { cardSignalInfo, type CardSignalContext } from '../card-signals.js';
import { protectForOutput } from '../output-privacy.js';
import { CARD_SIGNAL_DEFAULTS } from '../settings.js';
import { applyLivingPrivacy, namedAsLiving, PRIVACY_ORDER, type PrivacyMode } from '../privacy.js';
import { outputFactMark, personFactMarks } from '../reliability.js';
import type { Partnership, Person, StromData } from '../types.js';
import { JILMOVI_IDS, JILMOVI_RESEARCH_OPTS, JILMOVI_UNION, jilmoviResearchTree } from './helpers/jilmovi-167.js';

const YEAR = 2026;

/** Jilmovi with Božena living (born 1988) and marked every way a fact can be. */
function livingBozena(): StromData {
    const data = jilmoviResearchTree();
    const { josef, bozena, vaclav } = JILMOVI_IDS;
    Object.assign(data.persons[josef], { birthDate: '1950-05-02', deathDate: '2015-03-11', events: [] });
    Object.assign(data.persons[bozena], {
        birthDate: '1988-04-01', deathDate: undefined, childIds: [],
        nameStatus: 'proven', birthStatus: 'proven',
        confirmed: { birth: { at: '2026-11-01', value: '1988-04-01' } },
        researchVerify: { birth: { checked: { result: 'proven', readers: 1, date: '2026-11-20' } } },
        importId: 'I1', importedValues: { birth: { from: 'I1', value: '1988-04-01' } },
    });
    data.persons[vaclav].parentIds = [josef];
    const u = data.partnerships[JILMOVI_UNION];
    Object.assign(u, { startDate: '2010-06-12', childIds: [], startStatus: 'proven', confirmed: { marriage: { at: '2026-11-01' } } });
    return data;
}

const RELIABILITY_FIELDS = [
    'nameStatus', 'marriedNameStatus', 'birthStatus', 'deathStatus', 'startStatus', 'endStatus',
    'researchOrigins', 'confirmed', 'researchVerify', 'importId', 'importedValues',
] as const;

const carried = (h: Person | Partnership | undefined): string[] =>
    h ? RELIABILITY_FIELDS.filter(f => (h as unknown as Record<string, unknown>)[f] !== undefined) : [];

const PROTECTING: PrivacyMode[] = PRIVACY_ORDER.filter(m => m !== 'full');

describe('a protected living person carries no reliability in any output (167 §4)', () => {
    for (const mode of PROTECTING) {
        for (const kind of ['html', 'share', 'gedcom', 'personPage', 'sharePacket'] as const) {
            it(`${kind} under ${mode}: nothing of hers nor of the union with her; the deceased keep theirs`, () => {
                const out = protectForOutput(livingBozena(), mode, kind, { year: YEAR });
                const bozena = out.persons[JILMOVI_IDS.bozena];
                expect(carried(bozena)).toEqual([]);
                if (bozena) for (const fact of ['name', 'birth']) expect(outputFactMark(out, bozena, fact, JILMOVI_RESEARCH_OPTS)).toBeNull();
                const u = out.partnerships[JILMOVI_UNION];
                expect(carried(u)).toEqual([]);
                // Josef died: his marks stay (the birth proven, with its readers).
                const josef = out.persons[JILMOVI_IDS.josef];
                expect(josef.birthStatus).toBe('proven');
                expect(josef.researchOrigins).toBeDefined();
                expect(personFactMarks(out, josef, JILMOVI_RESEARCH_OPTS).length).toBeGreaterThan(0);
            });
        }
    }

    it('"Full details": she keeps every mark (nothing protected)', () => {
        const out = protectForOutput(livingBozena(), 'full', 'html', { year: YEAR });
        expect(carried(out.persons[JILMOVI_IDS.bozena])).toEqual(expect.arrayContaining(['nameStatus', 'birthStatus', 'confirmed', 'importId']));
        expect(out.partnerships[JILMOVI_UNION].startStatus).toBe('proven');
    });

    it('a gift\'s living shown in full keep theirs; those it protects do not', () => {
        const shown = applyLivingPrivacy(livingBozena(), 'initials', YEAR, { keepDeceasedSources: true, fullIds: [JILMOVI_IDS.bozena] });
        expect(shown.persons[JILMOVI_IDS.bozena].birthStatus).toBe('proven');
        const hidden = applyLivingPrivacy(livingBozena(), 'initials', YEAR, { keepDeceasedSources: true, fullIds: [] });
        expect(carried(hidden.persons[JILMOVI_IDS.bozena])).toEqual([]);
    });

    it('a person kept to their name (houses, K1.4a) has no mark either', () => {
        const data = livingBozena();
        const copy = namedAsLiving(data.persons[JILMOVI_IDS.josef], 'initials', 'x');
        expect(carried(copy)).toEqual([]);
    });
});

describe('a file that protects its living: their cards carry no mark (167 §4, finding 1)', () => {
    const ctx = (data: StromData, shielded?: ReadonlySet<string>): CardSignalContext => ({
        data, unions: new Map(), treeHasSources: true, reliability: JILMOVI_RESEARCH_OPTS,
        settings: { ...CARD_SIGNAL_DEFAULTS, status: true }, research: new Map(), ...(shielded ? { shielded } : {}),
    });
    it('the protected living person: no mark though her card would have one; the deceased keep theirs', () => {
        const out = protectForOutput(livingBozena(), 'initials', 'html', { year: YEAR });
        const bozena = out.persons[JILMOVI_IDS.bozena];
        const josef = out.persons[JILMOVI_IDS.josef];
        expect(cardSignalInfo(bozena, ctx(out)).showStatus).toBe(true);
        const shielded = new Set<string>([JILMOVI_IDS.bozena]);
        expect(cardSignalInfo(bozena, ctx(out, shielded))).toMatchObject({ showStatus: false, status: null, evidence: null });
        expect(cardSignalInfo(josef, ctx(out, shielded)).showStatus).toBe(true);
    });
});
