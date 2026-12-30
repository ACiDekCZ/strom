/**
 * The offer to correct the person's fact after a decided conflict (spec 196 K1.2): the research file's chosen value
 * (3 _STROM_VALUE under 2 DECI), when the offer is made (an event's date or place differing from the decision's
 * value; a date written otherwise is the same date, a place compared by its words), what goes to the research
 * (`POST /conflict/apply {conflict, value, expect}`) and the state each answer leaves. Invented data only.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { conflictFixFact, conflictFixRefusedText, conflictFixStateOf, conflictFixValues } from '../research-conflict-card.js';
import {
    applyConflict, conflictApplyDown, conflictApplyOffered, conflictApplyOfferedIn, setSourceRetractLookup, CONFLICT_APPLY_FEATURE,
} from '../source-retract.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { setLanguage, strings } from '../strings.js';
import type { Partnership, PartnershipId, Person, PersonId, ResearchConflict, StromData, TreeMetadata } from '../types.js';
// Static on purpose: importing a UI module inside a test spent its 5 s timeout under load (B083).
import { conflictDecideMethods } from '../ui/conflict-decide-ui.js';

const HEAD = `0 HEAD
1 SOUR STROM_RESEARCH
2 VERS 1.42.0
1 GEDC
2 VERS 5.5.1
1 CHAR UTF-8
1 _STROM_TREE 2c8e4f61-9a3b-4d7e-8f10-6b5a4c3d2e19
0 @P0001@ INDI
1 NAME Josef /Smrkovec/
1 SEX M
1 REFN P0001
2 TYPE strom-research
`;

function conflictsOf(body: string): ResearchConflict[] {
    const data = convertToStrom(parseGedcom(`${HEAD}${body}0 TRLR\n`)).data;
    return Object.values(data.persons)[0]!.research?.conflicts ?? [];
}

const DECIDED = '1 _STROM_CONFLICT X0007\n2 TYPE BIRT\n2 STAT decided\n2 VAL 12 MAR 1812\n2 VAL 1813\n2 DECI 1813 (S0001)\n';

describe('the research file: the chosen value of a decision', () => {
    it('reads 3 _STROM_VALUE under 2 DECI as written, beside why, by whom and when', () => {
        const c = conflictsOf(`${DECIDED}3 _STROM_WHY věk při sňatku\n3 _BY user\n3 _AT 2026-12-19\n3 _STROM_VALUE ABT 1813\n`)[0]!;
        expect(c.decided).toEqual({ why: 'věk při sňatku', by: 'user', at: '2026-12-19', value: 'ABT 1813' });
        // A place: one line, its spaces joined as every value read from the file.
        const p = conflictsOf('1 _STROM_CONFLICT X0004\n2 TYPE BIRT\n2 STAT decided\n2 VAL Lomnava\n2 VAL Velké  Smrkovišťany\n2 DECI Velké Smrkovišťany\n3 _STROM_VALUE Velké  Smrkovišťany \n')[0]!;
        expect(p.decided?.value).toBe('Velké Smrkovišťany');
    });

    it('an own conclusion without a value has none; an unknown _STROM_* under DECI is skipped', () => {
        expect(conflictsOf(`${DECIDED}3 _STROM_WHY asi 1812–1813\n`)[0]!.decided).toEqual({ why: 'asi 1812–1813' });
        const c = conflictsOf(`${DECIDED}3 _STROM_NEWER something\n4 CONC more\n3 _STROM_VALUE 1813\n`)[0]!;
        expect(c.status).toBe('decided');
        expect(c.decided).toEqual({ value: '1813' });
        // Only a decided conflict keeps what its decision says.
        expect(conflictsOf('1 _STROM_CONFLICT X0007\n2 TYPE BIRT\n2 STAT open\n2 VAL 1812\n2 VAL 1813\n2 DECI x\n3 _STROM_VALUE 1813\n')[0]).not.toHaveProperty('decided');
    });

    it('the app\'s data keep it (JSON, the tree saved and loaded again)', () => {
        const data = convertToStrom(parseGedcom(`${HEAD}${DECIDED}3 _STROM_VALUE 1813\n0 TRLR\n`)).data;
        const back = JSON.parse(JSON.stringify(data)) as StromData;
        expect(Object.values(back.persons)[0]!.research?.conflicts?.[0]?.decided?.value).toBe('1813');
    });
});

const PID = 'p1' as PersonId;
const WIFE = 'p2' as PersonId;

function person(over: Partial<Person> = {}, id = PID): Person {
    return { id, firstName: 'Josef', lastName: 'Smrkovec', gender: 'male', partnerships: [], parentIds: [], ...over } as unknown as Person;
}

function dataOf(p: Person, unions: Partnership[] = [], more: Person[] = []): Pick<StromData, 'persons' | 'partnerships'> {
    const persons = Object.fromEntries([p, ...more].map(x => [x.id, x]));
    return { persons, partnerships: Object.fromEntries(unions.map(u => [u.id, u])) } as unknown as Pick<StromData, 'persons' | 'partnerships'>;
}

function decided(fact: string, value: string | undefined, over: Partial<ResearchConflict> = {}): ResearchConflict {
    return {
        id: 'X0007', fact, status: 'decided', values: [{ value: 'a' }, { value: 'b' }],
        decision: { value: `${value ?? 'x'} (S0001)`, sourceIds: ['src1'] }, ...(value !== undefined ? { decided: { value } } : {}), ...over,
    };
}

describe('conflictFixValues: the person\'s fact and the decision\'s value', () => {
    it('a date written otherwise is the same date; another date is not', () => {
        const d = dataOf(person({ birthDate: '1813' }));
        expect(conflictFixValues(decided('BIRT', '1813'), 'date', PID, d)).toMatchObject({ same: true, now: '1813', to: '1813' });
        expect(conflictFixValues(decided('BIRT', '  1813 '), 'date', PID, d)?.same).toBe(true);
        const exact = dataOf(person({ birthDate: '1812-03-12' }));
        expect(conflictFixValues(decided('BIRT', '12 MAR 1812'), 'date', PID, exact)?.same).toBe(true);
        const other = conflictFixValues(decided('BIRT', 'ABT 1813'), 'date', PID, exact)!;
        expect(other.same).toBe(false);
        expect(other.now).toBe('12 Mar 1812');
        // What goes as `expect`: the fact in its GEDCOM form, as the imported file wrote it when it did.
        expect(other.expect).toBe('12 MAR 1812');
        const written = dataOf(person({ birthDate: '1812-03-12', gedcomDates: { '1812-03-12': '12 MAR 1812' } }));
        expect(conflictFixValues(decided('BIRT', '1813'), 'date', PID, written)?.expect).toBe('12 MAR 1812');
    });

    it('a place: the same after trimming and joining spaces; letters count', () => {
        const d = dataOf(person({ birthPlace: 'Velké  Smrkovišťany ' }));
        expect(conflictFixValues(decided('BIRT', 'Velké Smrkovišťany'), 'place', PID, d)?.same).toBe(true);
        const other = conflictFixValues(decided('BIRT', 'Velké Smrkovišťany u Lomnavy'), 'place', PID, d)!;
        expect(other).toMatchObject({ same: false, now: 'Velké Smrkovišťany', to: 'Velké Smrkovišťany u Lomnavy', expect: 'Velké  Smrkovišťany' });
        expect(conflictFixValues(decided('BIRT', 'velké smrkovišťany'), 'place', PID, d)?.same).toBe(false);
    });

    it('a fact missing: offered, nothing expected', () => {
        const v = conflictFixValues(decided('DEAT', '1880'), 'date', PID, dataOf(person()))!;
        expect(v).toMatchObject({ now: '', to: '1880', expect: '', same: false });
        expect(conflictFixValues(decided('BURI', 'Kozlotín'), 'place', PID, dataOf(person()))).toMatchObject({ now: '', expect: '', same: false });
    });

    it('another event of the person: the one of its kind; two of them: none (which one is not known)', () => {
        const one = dataOf(person({ events: [{ id: 'e1', type: 'burial', date: '1880', place: 'Lomnava' }] } as never));
        expect(conflictFixValues(decided('BURI', 'Kozlotín'), 'place', PID, one)).toMatchObject({ now: 'Lomnava', same: false });
        const two = dataOf(person({ events: [{ id: 'e1', type: 'burial', place: 'Lomnava' }, { id: 'e2', type: 'burial', place: 'Kozlotín' }] } as never));
        expect(conflictFixValues(decided('BURI', 'Kozlotín'), 'place', PID, two)).toBeNull();
    });

    it('a couple\'s wedding: its one union; more than one: none', () => {
        const u = { id: 'u1' as PartnershipId, person1Id: PID, person2Id: WIFE, childIds: [], startDate: '1835', startPlace: 'Lomnava' } as unknown as Partnership;
        const d = dataOf(person(), [u], [person({ firstName: 'Anna', gender: 'female' }, WIFE)]);
        const v = conflictFixValues(decided('MARR', '1836'), 'date', PID, d)!;
        expect(v).toMatchObject({ now: '1835', to: '1836', same: false });
        expect(v.union?.id).toBe('u1');
        const u2 = { ...u, id: 'u2' as PartnershipId, person2Id: 'p3' as PersonId };
        expect(conflictFixValues(decided('MARR', '1836'), 'date', PID, dataOf(person(), [u, u2]))).toBeNull();
    });

    it('nothing to offer: no value, open, not an event, a fact\'s whole, a value that is no date', () => {
        const d = dataOf(person({ birthDate: '1812' }));
        expect(conflictFixValues(decided('BIRT', undefined), 'date', PID, d)).toBeNull();
        expect(conflictFixValues({ ...decided('BIRT', '1813'), status: 'open' }, 'date', PID, d)).toBeNull();
        for (const fact of ['NAME', 'NPFX', 'NSFX', 'SEX', 'FAMC', 'PERSON', 'EVEN']) {
            expect(conflictFixFact(fact), fact).toBe(false);
            expect(conflictFixValues(decided(fact, '1813'), 'date', PID, d), fact).toBeNull();
        }
        expect(conflictFixValues(decided('BIRT', 'asi 1812–1813'), 'date', PID, d)).toBeNull();
        expect(conflictFixValues(decided('BIRT', '1813'), 'date', 'nobody' as PersonId, d)).toBeNull();
        for (const fact of ['BIRT', 'DEAT', 'MARR', 'DIV', 'CHR', 'BAPM', 'BURI']) expect(conflictFixFact(fact), fact).toBe(true);
    });
});

describe('researchConflictFixOffer: what the offer says', () => {
    afterEach(() => { vi.restoreAllMocks(); setLanguage('en'); });
    const offer = (c: ResearchConflict, data: StromData, how: string | null = 'bridge') => {
        vi.spyOn(DataManager, 'getData').mockReturnValue(data);
        vi.spyOn(DataManager, 'getPerson').mockImplementation(id => data.persons[id]);
        const self = { researchConflictFixHow: () => how };
        return conflictDecideMethods.researchConflictFixOffer.call(self as never, PID, c);
    };

    it('the values, the fact, the person, the chosen claim\'s source, how; the value and expect as they go', () => {
        setLanguage('cs');
        const data = { ...dataOf(person({ birthDate: '1812-03-12' })), sources: { src1: { id: 'src1', title: 'Matrika Kozlotín' } } } as unknown as StromData;
        const dates = { values: [{ value: '12 MAR 1812' }, { value: '1813' }] };
        expect(offer(decided('BIRT', ' 1813', dates), data)).toEqual({
            now: '12. 3. 1812', to: '1813', what: strings.events.types.birth, who: 'Josef Smrkovec', source: 'Matrika Kozlotín',
            how: 'bridge', value: '1813', expect: '12 MAR 1812',
        });
        // Each way it is made (§5) is said as it is; the research unable to correct it: none.
        for (const how of ['terminal', 'away', 'read', 'showcase']) expect(offer(decided('BIRT', '1813'), data, how)?.how).toBe(how);
        expect(offer(decided('BIRT', '1813'), data, null)).toBeNull();
        // The same date written otherwise: nothing to offer.
        expect(offer(decided('BIRT', '12 MAR 1812', dates), data)).toBeNull();
        // An own conclusion (no value): none.
        expect(offer(decided('BIRT', undefined), data)).toBeNull();
    });

    it('a couple: both partners; no source of the claim: none named', () => {
        const u = { id: 'u1' as PartnershipId, person1Id: PID, person2Id: WIFE, childIds: [], startPlace: 'Lomnava' } as unknown as Partnership;
        const data = { ...dataOf(person(), [u], [person({ firstName: 'Anna', lastName: 'Smrkovcová', gender: 'female' }, WIFE)]), sources: {} } as unknown as StromData;
        const o = offer(decided('MARR', 'Kozlotín', { decision: { value: 'Kozlotín' } }), data)!;
        expect(o.who).toBe(strings.conflict.fixCouple('Josef Smrkovec', 'Anna Smrkovcová'));
        expect(o.source).toBe('');
        expect(o).toMatchObject({ now: 'Lomnava', to: 'Kozlotín', expect: 'Lomnava' });
    });

    it('how: view mode reads only; the bridge with conflict.apply; its terminal while it does not run; else none', () => {
        const fixHow = conflictDecideMethods.researchConflictFixHow;
        const meta = { id: 't1', research: { id: 'ABC-1', fingerprint: '', syncedAt: '' } } as unknown as TreeMetadata;
        vi.spyOn(TreeManager, 'getActiveTreeMetadata').mockReturnValue(meta);
        vi.spyOn(DataManager, 'isReadOnly').mockReturnValue(false);
        const browse = vi.spyOn(DataManager, 'isBrowse').mockReturnValue(true);
        const self = { researchLinkAvailable: () => true };
        expect(fixHow.call(self as never)).toBe('read');
        browse.mockReturnValue(false);
        setSourceRetractLookup(() => ({ features: [CONFLICT_APPLY_FEATURE], bridgeUp: true, readOnly: false }));
        expect(fixHow.call(self as never)).toBe('bridge');
        setSourceRetractLookup(() => ({ features: [CONFLICT_APPLY_FEATURE], bridgeUp: false, readOnly: false }));
        expect(fixHow.call(self as never)).toBe('terminal');
        expect(fixHow.call({ researchLinkAvailable: () => false } as never)).toBeNull();
        // An older research (said its features without it): none, running or not.
        setSourceRetractLookup(() => ({ features: ['conflict.decide'], bridgeUp: true, readOnly: false }));
        expect(fixHow.call(self as never)).toBeNull();
        setSourceRetractLookup(() => ({ features: ['conflict.decide'], bridgeUp: false, readOnly: false }));
        expect(fixHow.call(self as never)).toBeNull();
        setSourceRetractLookup(() => null);
    });
});

describe('the offer made otherwise than through the bridge (DEV §5)', () => {
    afterEach(() => setLanguage('en'));
    const o = (how: string) => ({ now: 'Lomnava', to: 'Velké Smrkovišťany u Lomnavy', what: 'Birth place', who: 'Josef Smrkovec', source: '', how, value: 'x', expect: 'Lomnava' }) as never;
    const other = (how: string, where: 'card' | 'row' | 'review', off = '') =>
        conflictDecideMethods.researchConflictFixOtherHtml.call(conflictDecideMethods as never, 'X0004', o(how), where, off);
    it('the research not running here: the values, the sentence and the terminal\'s link (do=apply, its mark)', () => {
        setLanguage('cs');
        const card = other('terminal', 'card');
        expect(card).toContain('<b>Lomnava</b>');
        expect(card).toContain(`<p class="prc-line prc-line--info" role="status">${strings.conflict.fixDown}</p>`);
        expect(card).toMatch(/<button type="button" class="link-button prs-fix-link" data-conflict="X0004" data-do="apply" data-focus="fix">/);
        expect(card).toContain('research-open-mark');
        expect(card).not.toContain('data-fix=');
        const row = other('terminal', 'row');
        expect(row).toContain('Údaj osoby je jiný: Lomnava</span> <button');
        expect(row).toContain('data-do="apply"');
        // A card to review: the sentence; the link is its last action (researchConflictFixActionHtml).
        expect(other('terminal', 'review')).not.toContain('<button');
        // One correction at a time: off while another is confirmed.
        expect(other('terminal', 'row', ' disabled')).toContain('data-focus="fix" disabled>');
    });
    it('a device whose gateway does not correct: the values and where it is corrected, no action', () => {
        setLanguage('cs');
        expect(other('away', 'card')).toContain(`<p class="prc-line prc-line--info" role="status">${strings.conflict.fixAway}</p>`);
        expect(other('away', 'card')).not.toContain('<button');
        expect(other('away', 'row')).toContain(`Údaj osoby je jiný: Lomnava · ${strings.conflict.fixAway}`);
        expect(other('away', 'row')).not.toContain('<button');
    });
    it('view mode: the values only', () => {
        const card = other('read', 'card');
        expect(card).toContain('prc-fix-values');
        expect(card).not.toContain('<button');
        expect(card).not.toContain('prc-line');
        expect(other('read', 'row')).toBe(`
                    <p class="prs-fix"><span>${strings.conflict.fixDiffers('Lomnava').replace("'", '&#39;')}</span></p>`);
    });
});

describe('the gate: conflict.apply', () => {
    afterEach(() => { vi.restoreAllMocks(); setSourceRetractLookup(() => null); });
    const bridge = (over: Partial<{ features: string[] | null; bridgeUp: boolean; readOnly: boolean }> = {}) =>
        ({ features: [CONFLICT_APPLY_FEATURE], bridgeUp: true, readOnly: false, ...over });

    it('offered with the feature, the bridge running, the research writable, an app taking edits', () => {
        expect(conflictApplyOfferedIn(bridge(), false)).toBe(true);
        expect(conflictApplyOfferedIn(bridge({ bridgeUp: false }), false)).toBe(false);
        expect(conflictApplyOfferedIn(bridge({ readOnly: true }), false)).toBe(false);
        expect(conflictApplyOfferedIn(bridge({ features: ['conflict.keep'] }), false)).toBe(false);
        expect(conflictApplyOfferedIn(bridge(), true)).toBe(false);
        expect(conflictApplyOfferedIn(null, false)).toBe(false);
    });

    it('for the open tree: its research, a copy never; down when not heard to lack it', () => {
        const meta = { id: 't1', research: { id: 'ABC-1', fingerprint: '', syncedAt: '' } } as unknown as TreeMetadata;
        vi.spyOn(TreeManager, 'getActiveTreeMetadata').mockReturnValue(meta);
        vi.spyOn(DataManager, 'isReadOnly').mockReturnValue(false);
        setSourceRetractLookup(() => bridge());
        expect(conflictApplyOffered()).toBe(true);
        expect(conflictApplyDown()).toBe(false);
        setSourceRetractLookup(() => bridge({ bridgeUp: false, features: null }));
        expect(conflictApplyDown()).toBe(true);
        vi.spyOn(TreeManager, 'getActiveTreeMetadata').mockReturnValue({ ...meta, research: { ...meta.research!, copy: true } });
        expect(conflictApplyOffered()).toBe(false);
        expect(conflictApplyDown()).toBe(false);
    });
});

const BASE = 'http://127.0.0.1:5998/0123456789abcdef0123456789abcdef';

function fakeFetch(answers: [number, unknown, Record<string, string>?][]) {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const impl = async (url: string, init?: RequestInit): Promise<Response> => {
        calls.push({ url, body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
        const next = answers.shift();
        if (!next) throw new TypeError('connection refused');
        const [status, body, headers] = next;
        return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: headers ?? {} });
    };
    return { impl, calls };
}

describe('POST /conflict/apply and the state of each answer', () => {
    it('sends the conflict, the value and the fact as shown; written: its head (`rev` too)', async () => {
        const f = fakeFetch([[200, { ok: true, head: 'c0ffee000004', parent: 'c0ffee000003' }], [200, { ok: true, rev: 'c0ffee000005' }]]);
        const a = await applyConflict(BASE, 'X0007', '1813', '12 MAR 1812', { fetchImpl: f.impl });
        expect(f.calls[0]!.url).toMatch(/\/conflict\/apply(\?|$)/);
        expect(f.calls[0]!.body).toEqual({ conflict: 'X0007', value: '1813', expect: '12 MAR 1812' });
        expect(a).toEqual({ ok: true, head: 'c0ffee000004', parent: 'c0ffee000003' });
        expect(await applyConflict(BASE, 'X0007', '1813', '', { fetchImpl: f.impl })).toEqual({ ok: true, head: 'c0ffee000005', parent: '' });
        expect(f.calls[1]!.body).toEqual({ conflict: 'X0007', value: '1813', expect: '' });
    });

    it('a wrong id or no value: nothing sent', async () => {
        const f = fakeFetch([]);
        expect((await applyConflict(BASE, 'P0012', '1813', '', { fetchImpl: f.impl })).ok).toBe(false);
        expect((await applyConflict(BASE, 'X0007', '  ', '', { fetchImpl: f.impl })).ok).toBe(false);
        expect(f.calls).toHaveLength(0);
    });

    it('every answer as its state', async () => {
        const answer = async (status: number, body: unknown, headers?: Record<string, string>) =>
            conflictFixStateOf(await applyConflict(BASE, 'X0007', '1813', '1812', { fetchImpl: fakeFetch([[status, body, headers]]).impl, sleep: async () => {} }), '1813');
        expect(await answer(200, { ok: true, head: 'c0ffee000004' })).toEqual({ kind: 'done', to: '1813', loading: true });
        expect(await answer(409, { code: 'conflict.changed' })).toEqual({ kind: 'changed' });
        expect(await answer(404, { code: 'conflict.no-match' })).toEqual({ kind: 'gone' });
        expect(await answer(409, { code: 'conflict.open' })).toEqual({ kind: 'reopened' });
        expect(await answer(503, { code: 'research.busy' }, { 'Retry-After': '2' })).toEqual({ kind: 'retry', error: 'busy' });
        expect(await answer(400, { code: 'conflict.body', error: 'value  is not a date' })).toEqual({ kind: 'refused', reason: 'value is not a date' });
        expect(await answer(403, { code: 'device.computer-only' })).toEqual({ kind: 'refused', reason: '' });
        expect(await answer(401, { code: 'device.unpaired' })).toEqual({ kind: 'retry', error: 'pair' });
        // The research's own refusals (its answer of 20 Dec): a decision without a value, a research only to read —
        // said in the app's words (by reasonCode), never the bridge's English with its CLI command (1220).
        const noValue = await answer(409, { code: 'conflict.no-value', error: 'C0004 chose no date or place of a fact (x): change the fact with strom event edit' });
        expect(noValue).toEqual({ kind: 'refused', reason: 'C0004 chose no date or place of a fact (x): change the fact with strom event edit', why: 'noValue' });
        const sealed = await answer(403, { code: 'conflict.readonly', reasonCode: 'seal.other-key', error: 'sealed by another key' });
        expect(sealed).toEqual({ kind: 'refused', reason: 'sealed by another key', why: 'readonly', reasonCode: 'seal.other-key' });
        const plain = await answer(403, { code: 'conflict.readonly', error: 'nothing can be written into the research on this computer' });
        expect(plain).toEqual({ kind: 'refused', reason: 'nothing can be written into the research on this computer', why: 'readonly' });
        const odd = await answer(403, { code: 'conflict.readonly', reasonCode: 'toString', error: 'x' });
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            setLanguage(lang);
            const k = strings.conflict;
            const text = (s: unknown) => conflictFixRefusedText(s as { reason: string }, k);
            expect(text(noValue)).toBe(k.fixNoValue);
            expect(text(sealed)).toBe(k.fixReadonly['seal.other-key']);
            expect(text(plain)).toBe(k.fixReadonly.plain);
            expect(text(odd)).toBe(k.fixReadonly.plain);
            for (const code of ['fs.no-permission', 'fs.sandboxed', 'git.unwritable', 'needs-consent']) expect(k.fixReadonly[code]).toBeTruthy();
            for (const s of [noValue, sealed, plain]) expect(text(s)).not.toMatch(/strom event|chose no date|sealed by/);
        }
        setLanguage('en');
        // No answer at all (the bridge gone): to send again.
        expect(conflictFixStateOf(await applyConflict(BASE, 'X0007', '1813', '1812', { fetchImpl: fakeFetch([]).impl, sleep: async () => {} }), '1813'))
            .toEqual({ kind: 'retry', error: 'net' });
        expect(conflictFixStateOf(null, '1813')).toEqual({ kind: 'retry', error: 'net' });
    });
});
