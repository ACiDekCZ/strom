/**
 * A conflict of the sources decided from the app (spec 177 U4): when the app
 * offers it (canDecideClaimsInApp), the bodies that go (a claim by its order
 * with their count, or a conclusion in words, always with a reason; never in
 * a bulk), the research's answers for them (the conclusion written, the claims
 * changed meanwhile, a reason missing), and why, by whom and when a conflict
 * was decided as the research file says it (3 _STROM_WHY, _BY, _AT,
 * _STROM_DEVICE under 2 DECI). Invented data only.
 */

import { describe, it, expect } from 'vitest';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import {
    canDecideClaimsInApp, decideRequestBody, decideBulkBody, decideReply, clipDecideText,
    DECIDE_CLAIMS_FEATURE, DECIDE_HERE_FEATURE, CLAIMS_MAX, NOTE_MAX,
} from '../research-decide.js';
import { graphemes } from '../text-clip.js';
import { ResearchConflict } from '../types.js';

const HEAD_A = 'a'.repeat(40);
const HEAD_B = 'b'.repeat(40);

const OPEN: ResearchConflict = {
    id: 'X0012', fact: 'BIRT', status: 'open',
    values: [{ value: '1812', sourceIds: ['S0001'] }, { value: '1813', sourceIds: ['S0002'] }],
};
const PERSON = { refn: 'P0001' };
const FEATURES = [DECIDE_HERE_FEATURE, DECIDE_CLAIMS_FEATURE];

describe('canDecideClaimsInApp: the gate', () => {
    it('an open conflict of the sources with two claims at least, the research deciding them from the app', () => {
        expect(canDecideClaimsInApp(OPEN, PERSON, FEATURES)).toBe(true);
        const three = { ...OPEN, values: [...OPEN.values, { value: '1811' }] };
        expect(canDecideClaimsInApp(three, PERSON, FEATURES)).toBe(true);
    });

    it('an older research (no decide.claims), none known, or another feature only: not here', () => {
        expect(canDecideClaimsInApp(OPEN, PERSON, [])).toBe(false);
        expect(canDecideClaimsInApp(OPEN, PERSON, null)).toBe(false);
        expect(canDecideClaimsInApp(OPEN, PERSON, undefined)).toBe(false);
        expect(canDecideClaimsInApp(OPEN, PERSON, [DECIDE_HERE_FEATURE])).toBe(false);
        // taken only with decide.here (the research's answer V8)
        expect(canDecideClaimsInApp(OPEN, PERSON, [DECIDE_CLAIMS_FEATURE])).toBe(false);
    });

    it('decided, made by an edit in the app, a kind of its own, one claim, too many or unknown ids: not here', () => {
        expect(canDecideClaimsInApp({ ...OPEN, status: 'decided' }, PERSON, FEATURES)).toBe(false);
        expect(canDecideClaimsInApp({ ...OPEN, take: true }, PERSON, FEATURES)).toBe(false);
        expect(canDecideClaimsInApp({ ...OPEN, values: [{ value: '1812', side: 'user' }, { value: '1813', side: 'research' }] }, PERSON, FEATURES)).toBe(false);
        expect(canDecideClaimsInApp({ ...OPEN, kind: 'user' }, PERSON, FEATURES)).toBe(false);
        expect(canDecideClaimsInApp({ ...OPEN, values: [OPEN.values[0]!] }, PERSON, FEATURES)).toBe(false);
        const many = Array.from({ length: CLAIMS_MAX + 1 }, (_, i) => ({ value: String(1800 + i) }));
        expect(canDecideClaimsInApp({ ...OPEN, values: many }, PERSON, FEATURES)).toBe(false);
        expect(canDecideClaimsInApp({ ...OPEN, id: 'nope' }, PERSON, FEATURES)).toBe(false);
        expect(canDecideClaimsInApp(OPEN, { refn: 'X' }, FEATURES)).toBe(false);
        expect(canDecideClaimsInApp(OPEN, {}, FEATURES)).toBe(false);
        expect(canDecideClaimsInApp(null, PERSON, FEATURES)).toBe(false);
    });
});

describe('the bodies of a conflict of the sources', () => {
    it('a claim by its order with their count, the reason required and cut', () => {
        expect(decideRequestBody('conflict', { claim: 2, claims: 3, reasoning: '  věk při sňatku\n přesnější ' }))
            .toEqual({ claim: 2, claims: 3, reasoning: 'věk při sňatku přesnější' });
        // its words as shown go along whole (NFC, spaces collapsed), for the research to see a change meanwhile
        expect(decideRequestBody('conflict', { claim: 1, claims: 2, was: ' 12. 3.  1812 ', reasoning: 'r' }))
            .toEqual({ claim: 1, claims: 2, was: '12. 3. 1812', reasoning: 'r' });
        expect(decideRequestBody('conflict', { claim: 1, claims: 2, reasoning: '' })).toBeNull();
        expect(decideRequestBody('conflict', { claim: 1, claims: 2, reasoning: '   ' })).toBeNull();
        expect(decideRequestBody('conflict', { claim: 1, claims: 2 } as never)).toBeNull();
        for (const [claim, claims] of [[0, 2], [3, 2], [1.5, 2], [1, 0], [1, CLAIMS_MAX + 1], ['1', 2]] as const) {
            expect(decideRequestBody('conflict', { claim, claims, reasoning: 'r' } as never), `${claim}/${claims}`).toBeNull();
        }
    });

    it('a conclusion in words with the reason, both cut to 200 characters as a person sees them', () => {
        expect(decideRequestBody('conflict', { resolution: ' asi 1812–1813 ', reasoning: 'dvě matriky' }))
            .toEqual({ resolution: 'asi 1812–1813', reasoning: 'dvě matriky' });
        expect(decideRequestBody('conflict', { resolution: 'x', claims: 3, reasoning: 'r' })).toEqual({ resolution: 'x', claims: 3, reasoning: 'r' });
        expect(decideRequestBody('conflict', { resolution: '', reasoning: 'r' })).toBeNull();
        expect(decideRequestBody('conflict', { resolution: 'x', reasoning: '' })).toBeNull();
        // at the edge: emoji, a flag, a combining mark and CJK never torn
        const edge = 'a'.repeat(NOTE_MAX - 3) + '\u{1F468}‍\u{1F469}‍\u{1F467}' + '\u{1F1E8}\u{1F1FF}' + 'á̂' + '漢字';
        const body = decideRequestBody('conflict', { resolution: edge, reasoning: edge }) as { resolution: string; reasoning: string };
        expect(body.resolution).toBe(clipDecideText(edge));
        expect(graphemes(body.resolution)).toHaveLength(NOTE_MAX);
        expect(graphemes(edge).slice(0, NOTE_MAX).join('')).toBe(body.resolution);
        expect(body.reasoning).toBe(body.resolution);
    });

    it('never a claim and a conclusion together, nor with a side', () => {
        expect(decideRequestBody('conflict', { claim: 1, claims: 2, resolution: 'x', reasoning: 'r' })).toBeNull();
        expect(decideRequestBody('conflict', { take: 'user', claim: 1, claims: 2, reasoning: 'r' })).toBeNull();
        expect(decideRequestBody('conflict', { take: 'user', resolution: 'x', reasoning: 'r' })).toBeNull();
        // a side alone still as before
        expect(decideRequestBody('conflict', { take: 'user' })).toEqual({ take: 'user' });
    });

    it('never in a bulk', () => {
        expect(decideBulkBody([
            { kind: 'conflict', id: 'X0012', body: { claim: 1, claims: 2, reasoning: 'r' } },
            { kind: 'conflict', id: 'X0013', body: { take: 'user' } },
        ], '')).toBeNull();
    });
});

describe('decideReply: the answers for a conflict of the sources', () => {
    it('200: the conclusion as written and the claim by its order', () => {
        expect(decideReply('conflict', 'X0012', 200, { decided: 'X0012', resolution: '1812', claim: 1, head: HEAD_A, parent: HEAD_B }))
            .toEqual({ ok: true, decided: 'X0012', resolution: '1812', claim: 1, head: HEAD_A, parent: HEAD_B, written: '' });
        expect(decideReply('conflict', 'X0012', 200, { decided: 'X0012', resolution: 'asi 1812–1813', head: HEAD_A, parent: HEAD_B }))
            .toEqual({ ok: true, decided: 'X0012', resolution: 'asi 1812–1813', head: HEAD_A, parent: HEAD_B, written: '' });
        // a claim that is none: not said
        expect(decideReply('conflict', 'X0012', 200, { decided: 'X0012', claim: 0 })).not.toHaveProperty('claim');
        expect(decideReply('conflict', 'X0012', 200, { decided: 'X0012', claim: 'two' })).not.toHaveProperty('claim');
    });

    it('409 conflict.changed, 400 conflict.needs-reasoning, 403 decide.link and an older gateway', () => {
        expect(decideReply('conflict', 'X0012', 409, { code: 'conflict.changed', text: 'Tvrzení se změnila', claims: ['1812', '1813', '1811'] }))
            .toEqual({ ok: false, code: 'conflict.changed', status: 409, reason: 'Tvrzení se změnila' });
        expect(decideReply('conflict', 'X0012', 400, { code: 'conflict.needs-reasoning' }))
            .toMatchObject({ ok: false, code: 'conflict.needs-reasoning', status: 400 });
        expect(decideReply('hypothesis', 'H0001', 409, { code: 'conflict.changed' })).toMatchObject({ code: 'busy' });
        expect(decideReply('conflict', 'X0012', 422, { code: 'conflict.by-side' })).toMatchObject({ code: 'conflict.no-edit' });
        expect(decideReply('conflict', 'X0012', 400, { code: 'decide.one-by-one' })).toMatchObject({ code: 'device.body' });
        expect(decideReply('conflict', 'X0012', 403, { code: 'decide.link' })).toMatchObject({ ok: false, code: 'decide.link' });
        expect(decideReply('conflict', 'X0012', 403, { code: 'device.computer-only' })).toMatchObject({ ok: false, code: 'device.computer-only' });
    });

    it('409 conflict.decided meanwhile: the resolution, by whom and when', () => {
        expect(decideReply('conflict', 'X0012', 409, {
            code: 'conflict.decided', decided: { resolution: '1813', by: 'terminal', at: '2026-12-07T09:00:00Z' },
        })).toMatchObject({ ok: false, code: 'conflict.decided', resolution: '1813', decided: { by: 'terminal', at: '2026-12-07T09:00:00Z', resolution: '1813' } });
    });
});

// ==================== THE FILE ====================

const HEAD = `0 HEAD
1 SOUR STROM_RESEARCH
2 VERS 1.42.0
1 GEDC
2 VERS 5.5.1
1 CHAR UTF-8
1 _STROM_TREE 2c8e4f61-9a3b-4d7e-8f10-6b5a4c3d2e19
0 @P0001@ INDI
1 NAME Eva /Málková/
1 SEX F
1 REFN P0001
2 TYPE strom-research
`;

function conflictsOf(body: string): ResearchConflict[] {
    const data = convertToStrom(parseGedcom(`${HEAD}${body}0 TRLR\n`)).data;
    return Object.values(data.persons)[0]!.research?.conflicts ?? [];
}

describe('the research file: why, by whom and when a conflict was decided', () => {
    const DECIDED = '1 _STROM_CONFLICT X0012\n2 TYPE BIRT\n2 STAT decided\n2 VAL 1812\n2 VAL 1813\n2 DECI 1812\n';

    it('reads 3 _STROM_WHY (its CONC and CONT joined), _BY, _AT and _STROM_DEVICE under 2 DECI', () => {
        const c = conflictsOf(`${DECIDED}3 _STROM_WHY věk při sňatku bývá\n4 CONC  přesnější\n4 CONT než při úmrtí\n3 _BY user\n3 _AT 2026-12-07\n3 _STROM_DEVICE Telefon Evy\n`)[0]!;
        expect(c.decision).toEqual({ value: '1812' });
        expect(c.decided).toEqual({ why: 'věk při sňatku bývá přesnější než při úmrtí', by: 'user', at: '2026-12-07', device: 'Telefon Evy' });
    });

    it('nothing said: none; a word that is none, a day that is none: dropped', () => {
        expect(conflictsOf(DECIDED)[0]).not.toHaveProperty('decided');
        expect(conflictsOf(`${DECIDED}3 _BY 42!\n3 _AT yesterday\n`)[0]).not.toHaveProperty('decided');
        expect(conflictsOf(`${DECIDED}3 _BY Agent\n3 _AT 2026-12-07T10:00:00Z\n`)[0]!.decided).toEqual({ by: 'agent', at: '2026-12-07' });
    });

    it('an open conflict says no decision, the decision\'s CONC still glues to its words', () => {
        expect(conflictsOf('1 _STROM_CONFLICT X0012\n2 TYPE BIRT\n2 STAT open\n2 VAL 1812\n2 VAL 1813\n2 DECI x\n3 _STROM_WHY y\n')[0]).not.toHaveProperty('decided');
        const c = conflictsOf('1 _STROM_CONFLICT X0012\n2 TYPE BIRT\n2 STAT decided\n2 VAL 1812\n2 VAL 1813\n2 DECI asi 18\n3 CONC 12\n3 _STROM_WHY dvě\n4 CONC  matriky\n')[0]!;
        expect(c.decision).toEqual({ value: 'asi 1812' });
        expect(c.decided).toEqual({ why: 'dvě matriky' });
    });
});
