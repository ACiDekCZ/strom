/**
 * Deciding from the app (spec 174 U4): the bodies as they go (a reason cut to
 * 200 characters as a person sees them — fuzzed at the edge with emoji, flags,
 * combining marks and CJK —, several at once at most 50, none twice), the
 * research's answers typed for every code it gives (decided meanwhile by
 * whom, on which device and when), a bulk's answer per item, and several
 * decided on a device whose gateway takes no bulk: one by one, answered the
 * same. Invented data only.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import {
    clipDecideText, decideRequestBody, decideBulkBody, decideReply, decideBulkReply, postDecideBulk, postDecide,
    DecideBulkItem, DecideTarget, DECIDE_BULK_MAX, NOTE_MAX, NOTE_CODE_POINTS_MAX,
} from '../research-decide.js';
import { graphemes } from '../text-clip.js';

const HEAD_A = 'a'.repeat(40);
const HEAD_B = 'b'.repeat(40);
const HEAD_C = 'c'.repeat(40);

// ==================== THE REASON ====================

/** The line as it would go whole: NFC, control characters as spaces, spaces collapsed, trimmed. */
// eslint-disable-next-line no-control-regex
const flatOf = (s: string): string => s.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim();
const points = (s: string): number => [...s].length;

/** A small deterministic generator (the same strings each run). */
function rng(seed: number): () => number {
    let x = seed >>> 0;
    return () => {
        x = (x + 0x6d2b79f5) >>> 0;
        let t = x;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const FAMILY = '\u{1F468}‍\u{1F469}‍\u{1F467}‍\u{1F466}';
const PIECES = [
    'a', 'b', 'Ž', ' ', '  ', 'é', 'á̂', 'ř', '漢', '字', '한', FAMILY, '\u{1F1E8}\u{1F1FF}', '\u{1F1E9}\u{1F1EA}',
    '\u{1F44D}\u{1F3FD}', '\u{1F600}', '\n', '\t', '\u0007', '\u0085', '\r\n', ' ', 'ﬁ', 'Å', 'Å',
];

/** Check one cut against its whole line: a prefix of whole characters, as many as fit, within both limits. */
function checkCut(input: string): void {
    const out = clipDecideText(input);
    const flat = flatOf(input);
    const gs = graphemes(flat);
    expect(flat.startsWith(out), JSON.stringify(input)).toBe(true);
    expect(graphemes(out).length).toBeLessThanOrEqual(NOTE_MAX);
    expect(points(out)).toBeLessThanOrEqual(NOTE_CODE_POINTS_MAX);
    expect(/\p{Cc}/u.test(out)).toBe(false);
    expect(out).toBe(out.normalize('NFC'));
    expect(out).toBe(out.trim());
    // never torn, as many as fit: the first k whole characters of the line, k the most within 200 characters and
    // 500 code points (a space at the cut dropped)
    let k = 0;
    let used = 0;
    while (k < gs.length && k + 1 <= NOTE_MAX && used + points(gs[k]!) <= NOTE_CODE_POINTS_MAX) used += points(gs[k++]!);
    expect(out, JSON.stringify(input)).toBe(gs.slice(0, k).join('').trimEnd());
    if (k === gs.length) expect(out).toBe(flat);
}

describe('clipDecideText: a reason of one line, at most 200 characters as a person sees them', () => {
    it('fuzz: any mix of emoji, flags, combining marks, CJK, line breaks and control characters', () => {
        const next = rng(174);
        for (let run = 0; run < 400; run++) {
            const n = 150 + Math.floor(next() * 120);
            let s = '';
            for (let i = 0; i < n; i++) s += PIECES[Math.floor(next() * PIECES.length)];
            checkCut(s);
        }
    });

    it('CJK at the edge: 199, 200 and 201 ideographs', () => {
        expect(clipDecideText('漢'.repeat(199))).toBe('漢'.repeat(199));
        expect(clipDecideText('漢'.repeat(200))).toBe('漢'.repeat(200));
        expect(clipDecideText('漢'.repeat(201))).toBe('漢'.repeat(200));
        // a CJK ideograph outside the BMP (two UTF-16 units) counts one
        expect(clipDecideText('\u{20000}'.repeat(201))).toBe('\u{20000}'.repeat(200));
    });

    it('an emoji, a flag, a family at the edge: whole or not at all', () => {
        expect(clipDecideText(`${'a'.repeat(199)}${FAMILY}`)).toBe(`${'a'.repeat(199)}${FAMILY}`);
        expect(clipDecideText(`${'a'.repeat(200)}${FAMILY}`)).toBe('a'.repeat(200));
        expect(clipDecideText(`${'a'.repeat(199)}\u{1F1E8}\u{1F1FF}b`)).toBe(`${'a'.repeat(199)}\u{1F1E8}\u{1F1FF}`);
        expect(clipDecideText(`${'a'.repeat(198)}\u{1F44D}\u{1F3FD}\u{1F44D}\u{1F3FD}\u{1F44D}`)).toBe(`${'a'.repeat(198)}\u{1F44D}\u{1F3FD}\u{1F44D}\u{1F3FD}`);
    });

    it('a combining mark at the edge stays with its letter (NFC first)', () => {
        expect(clipDecideText(`${'a'.repeat(199)}éx`)).toBe(`${'a'.repeat(199)}é`);
        // no precomposed form: the letter and its marks one character
        const marked = 'q̣́';
        const out = clipDecideText(`${'a'.repeat(199)}${marked}z`);
        expect(out).toBe(`${'a'.repeat(199)}${marked.normalize('NFC')}`);
    });

    it('families only: cut by the research\'s 500 code points, never inside one', () => {
        const out = clipDecideText(FAMILY.repeat(200));
        expect(out).toBe(FAMILY.repeat(Math.floor(NOTE_CODE_POINTS_MAX / points(FAMILY))));
        expect(points(out)).toBeLessThanOrEqual(NOTE_CODE_POINTS_MAX);
    });

    it('one line: line breaks, tabs and control characters as one space; none, empty or not text: \'\'', () => {
        expect(clipDecideText('  Matrika\n\nMlhovice\tstr.\u0007 12\r\n ')).toBe('Matrika Mlhovice str. 12');
        expect(clipDecideText('\u0085x\u009f')).toBe('x');
        for (const v of ['', '   ', '\n\t', undefined, null, 7, {}]) expect(clipDecideText(v)).toBe('');
    });
});

// ==================== THE BODIES ====================

describe('decideRequestBody: the bodies of the research\'s interface', () => {
    it('a conflict: {take, reasoning?, confirm?: remove}', () => {
        expect(decideRequestBody('conflict', { take: 'user' })).toEqual({ take: 'user' });
        expect(decideRequestBody('conflict', { take: 'research', reasoning: ' Matrika ', confirm: 'remove' }))
            .toEqual({ take: 'research', reasoning: 'Matrika', confirm: 'remove' });
        expect(decideRequestBody('conflict', { take: 'user', reasoning: '  ' })).toEqual({ take: 'user' });
        expect(decideRequestBody('conflict', { take: 'agent' as never })).toBeNull();
        expect(decideRequestBody('conflict', { take: 'user', confirm: 'stays' as never })).toBeNull();
        // words of another kind or the terminal's never go
        expect(decideRequestBody('conflict', { take: 'user', do: 'reopen', agent: true } as never)).toEqual({ take: 'user' });
    });

    it('a hypothesis: a variant (confirm stays), the proposal, none holds, left open — with what the app showed', () => {
        expect(decideRequestBody('hypothesis', { variant: 'B', decision: 'Podle matriky', was: 'open' }))
            .toEqual({ variant: 'B', decision: 'Podle matriky', was: 'open' });
        expect(decideRequestBody('hypothesis', { variant: 'AB', confirm: 'stays' })).toEqual({ variant: 'AB', confirm: 'stays' });
        expect(decideRequestBody('hypothesis', { proposed: true, decision: 'ano' })).toEqual({ proposed: true, decision: 'ano' });
        expect(decideRequestBody('hypothesis', { abandon: true, was: 'A' })).toEqual({ abandon: true, was: 'A' });
        expect(decideRequestBody('hypothesis', { keepOpen: true, decision: 'x' } as never)).toEqual({ keepOpen: true });
        for (const bad of [{ variant: 'b' }, { variant: 'ABCD' }, { variant: 'B', confirm: 'remove' }, {}]) {
            expect(decideRequestBody('hypothesis', bad as never), JSON.stringify(bad)).toBeNull();
        }
        expect(decideRequestBody('hypothesis', { variant: 'B', was: 'closed!' })).toEqual({ variant: 'B' });
    });
});

describe('decideBulkBody: several at once', () => {
    const x = (n: number): DecideBulkItem => ({ kind: 'conflict', id: `X${String(n).padStart(4, '0')}`, body: { take: 'user' } });

    it('the items by their ids, the note cut as a reason', () => {
        expect(decideBulkBody([x(7), { kind: 'hypothesis', id: 'H0022', body: { variant: 'B' } }], `  ${'n'.repeat(260)} `)).toEqual({
            items: [{ conflict: 'X0007', take: 'user' }, { hypothesis: 'H0022', variant: 'B' }], note: 'n'.repeat(200),
        });
        expect(decideBulkBody([x(7)], '   ')).toEqual({ items: [{ conflict: 'X0007', take: 'user' }] });
    });

    it(`none, more than ${DECIDE_BULK_MAX}, one twice (also as the research reads its number), one it does not take: nothing`, () => {
        expect(decideBulkBody([])).toBeNull();
        expect(decideBulkBody(Array.from({ length: DECIDE_BULK_MAX }, (_, i) => x(i + 1)))).not.toBeNull();
        expect(decideBulkBody(Array.from({ length: DECIDE_BULK_MAX + 1 }, (_, i) => x(i + 1)))).toBeNull();
        expect(decideBulkBody([x(7), x(7)])).toBeNull();
        expect(decideBulkBody([x(7), { kind: 'conflict', id: 'X7', body: { take: 'research' } }])).toBeNull();
        expect(decideBulkBody([x(7), { kind: 'conflict', id: 'H0001', body: { take: 'user' } }])).toBeNull();
        expect(decideBulkBody([{ kind: 'conflict', id: 'X0007', body: { take: 'both' as never } }])).toBeNull();
    });
});

// ==================== THE ANSWERS ====================

describe('decideReply: every answer of the research typed', () => {
    it('200 of a conflict: the side, head and parent, what it wrote, the child and the family of its parents', () => {
        expect(decideReply('conflict', 'X0011', 200, {
            decided: 'X0011', take: 'user', head: HEAD_A, parent: HEAD_B, written: 'P0005 FAMC F0002', person: 'P0005', family: 'F0002', child: 'P0005',
        })).toEqual({
            ok: true, decided: 'X0011', take: 'user', head: HEAD_A, parent: HEAD_B, written: 'P0005 FAMC F0002', person: 'P0005', family: 'F0002', child: 'P0005',
        });
        // the research writes four digits: X0007 answers X7
        expect(decideReply('conflict', 'X7', 200, { decided: 'X0007', take: 'user' })).toMatchObject({ ok: true, decided: 'X7' });
        expect(decideReply('conflict', 'X0007', 200, { decided: 'X0008' })).toMatchObject({ ok: false, code: 'unknown', status: 200 });
    });

    it('200 of a hypothesis: the variant, its state, the links it wrote and those it did not', () => {
        const r = decideReply('hypothesis', 'H0022', 200, {
            decided: 'H0022', variant: 'B', state: 'decided', head: HEAD_A, parent: HEAD_B,
            wrote: [{ kind: 'child', person: 'P0005', family: 'F0002', parents: ['P0003', 'P0004'] }, { kind: 'child', person: 'nope' }],
            notWritten: [{ kind: 'couple', person: 'P0003', persons: ['P0003', 'P0004'], code: 'merge' }],
        });
        expect(r).toEqual({
            ok: true, decided: 'H0022', variant: 'B', state: 'decided', head: HEAD_A, parent: HEAD_B, written: '',
            wrote: [{ kind: 'child', person: 'P0005', family: 'F0002', parents: ['P0003', 'P0004'] }],
            notWritten: [{ kind: 'couple', person: 'P0003', persons: ['P0003', 'P0004'], code: 'merge' }],
        });
    });

    it('404 record.none (and an older *.none): none; without the code: unknown', () => {
        expect(decideReply('conflict', 'X0007', 404, { code: 'record.none', text: 'Rozpor X0007 není.' }))
            .toEqual({ ok: false, code: 'conflict.none', status: 404, reason: 'Rozpor X0007 není.' });
        expect(decideReply('hypothesis', 'H0022', 404, { code: 'record.none' })).toMatchObject({ code: 'hypothesis.none' });
        expect(decideReply('hypothesis', 'H0022', 404, { code: 'hypothesis.none' })).toMatchObject({ code: 'hypothesis.none' });
        expect(decideReply('hypothesis', 'H0022', 404, { code: 'conflict.none' })).toMatchObject({ code: 'unknown' });
        expect(decideReply('conflict', 'X0007', 404, null)).toMatchObject({ code: 'unknown' });
    });

    it('409 conflict.decided: by whom, on which device, when, the resolution and its side', () => {
        const r = decideReply('conflict', 'X0007', 409, {
            error: 'Už rozhodnuto', code: 'conflict.decided', text: 'Už rozhodnuto na zařízení Telefon',
            params: { id: 'X0007', by: 'na zařízení Telefon', day: '6. 12.', what: '1852' },
            decided: { resolution: '1852', take: 'user', by: 'device', device: { id: 'D0003', name: 'Telefon' }, at: '2026-12-06T10:00:00Z' },
        });
        expect(r).toEqual({
            ok: false, code: 'conflict.decided', status: 409, reason: 'Už rozhodnuto na zařízení Telefon', resolution: '1852', take: 'user',
            decided: { by: 'device', device: { id: 'D0003', name: 'Telefon' }, at: '2026-12-06T10:00:00Z', resolution: '1852', take: 'user' },
        });
        // a gateway's conflict.gone and the research's conflict.taken: the same
        expect(decideReply('conflict', 'X0007', 409, { code: 'conflict.gone', decided: { resolution: '', by: 'terminal', at: '2026-12-06T10:00:00Z' } }))
            .toMatchObject({ code: 'conflict.decided', decided: { by: 'terminal', at: '2026-12-06T10:00:00Z' } });
        expect(decideReply('conflict', 'X0007', 409, { code: 'conflict.taken' })).toMatchObject({ code: 'conflict.decided' });
        // what is not one: not said
        expect(decideReply('conflict', 'X0007', 409, { code: 'conflict.decided', decided: { by: 'robot', at: 'yesterday', device: 'D1' } }))
            .toMatchObject({ decided: { by: '', at: '' } });
    });

    it('409 hypothesis.decided: its state, the variant, the decision in words, who and when', () => {
        expect(decideReply('hypothesis', 'H0022', 409, {
            code: 'hypothesis.decided', text: 'Already decided in the app',
            decided: { state: 'decided', variant: 'A', decision: 'Podle matriky', by: 'app', at: '2026-12-05T08:00:00Z' },
        })).toEqual({
            ok: false, code: 'hypothesis.decided', status: 409, reason: 'Already decided in the app', variant: 'A',
            decided: { by: 'app', at: '2026-12-05T08:00:00Z', state: 'decided', variant: 'A', decision: 'Podle matriky' },
        });
        expect(decideReply('hypothesis', 'H0022', 409, { code: 'hypothesis.gone', decided: { state: 'abandoned', decision: '', by: 'agent', at: '2026-12-05T08:00:00Z' } }))
            .toMatchObject({ code: 'hypothesis.decided', decided: { by: 'agent', state: 'abandoned' } });
    });

    it('409 conflict.removes, hypothesis.stays (what stays and what is blocked), anything else busy', () => {
        expect(decideReply('conflict', 'X0013', 409, { code: 'conflict.removes', text: 'Odebere osobu' }))
            .toEqual({ ok: false, code: 'conflict.removes', status: 409, reason: 'Odebere osobu' });
        expect(decideReply('hypothesis', 'H0022', 409, {
            code: 'hypothesis.stays', stays: [{ kind: 'child', person: 'P0005', family: 'F0001' }], blocked: [{ kind: 'couple', person: 'P0001', persons: ['P0001', 'P0002'] }],
        })).toEqual({
            ok: false, code: 'hypothesis.stays', status: 409, reason: '',
            stays: [{ kind: 'child', person: 'P0005', family: 'F0001' }], blocked: [{ kind: 'couple', person: 'P0001', persons: ['P0001', 'P0002'] }],
        });
        expect(decideReply('conflict', 'X0007', 409, { code: 'hypothesis.stays' })).toMatchObject({ code: 'busy' });
        expect(decideReply('conflict', 'X0007', 409, { code: 'busy', text: 'píše se' })).toEqual({ ok: false, code: 'busy', status: 409, reason: 'píše se' });
    });

    it('422 conflict.no-edit and conflict.refused with its reason code', () => {
        expect(decideReply('conflict', 'X0007', 422, { code: 'conflict.no-edit' })).toMatchObject({ code: 'conflict.no-edit', status: 422 });
        for (const reasonCode of ['parents.moved', 'family.own-ancestor', 'parents.person-gone']) {
            expect(decideReply('conflict', 'X0011', 422, { code: 'conflict.refused', reasonCode, text: 'nelze' }))
                .toEqual({ ok: false, code: 'conflict.refused', status: 422, reason: 'nelze', reasonCode });
        }
        expect(decideReply('conflict', 'X0011', 422, { code: 'conflict.refused', reasonCode: 'other' }))
            .toEqual({ ok: false, code: 'conflict.refused', status: 422, reason: '' });
        expect(decideReply('hypothesis', 'H0022', 422, { code: 'conflict.no-edit' })).toMatchObject({ code: 'unknown' });
    });

    it('400: the proposal or the variant missing, too many, a body or id not taken', () => {
        expect(decideReply('hypothesis', 'H0022', 400, { code: 'hypothesis.no-proposal' })).toMatchObject({ code: 'hypothesis.no-proposal' });
        expect(decideReply('hypothesis', 'H0022', 400, { code: 'hypothesis.no-variant' })).toMatchObject({ code: 'hypothesis.no-variant' });
        expect(decideReply('conflict', 'X0007', 400, { code: 'hypothesis.no-variant' })).toMatchObject({ code: 'unknown' });
        expect(decideReply('conflict', 'X0007', 400, { code: 'decide.too-many' })).toMatchObject({ code: 'decide.too-many' });
        expect(decideReply('conflict', 'X0007', 400, { code: 'device.body', error: 'the body: …' })).toMatchObject({ code: 'device.body', reason: 'the body: …' });
        expect(decideReply('conflict', 'X0007', 400, { code: 'device.id' })).toMatchObject({ code: 'device.body' });
    });

    it('403 device.computer-only (its action), decide.link; 401 device.unpaired; 423; 503 with when; 500 device.failed', () => {
        expect(decideReply('conflict', 'X0007', 403, { code: 'device.computer-only', action: 'conflict.agent', params: { action: 'conflict.agent' } }))
            .toMatchObject({ code: 'device.computer-only', action: 'conflict.agent' });
        expect(decideReply('conflict', 'X0007', 403, { code: 'device.computer-only', params: { action: 'conflict.agent' } }))
            .toMatchObject({ action: 'conflict.agent' });
        expect(decideReply('conflict', 'X0007', 403, { code: 'decide.link', error: 'a conflict is decided in the terminal…', text: 'Rozhoduje se v terminálu' }))
            .toEqual({ ok: false, code: 'decide.link', status: 403, reason: 'Rozhoduje se v terminálu' });
        expect(decideReply('conflict', 'X0007', 401, { code: 'device.unpaired' })).toMatchObject({ code: 'unpaired', status: 401 });
        expect(decideReply('conflict', 'X0007', 401, {})).toMatchObject({ code: 'unknown' });
        expect(decideReply('conflict', 'X0007', 423, { code: 'locked' })).toMatchObject({ code: 'locked' });
        expect(decideReply('conflict', 'X0007', 503, { code: 'research.busy', retry: 5 }, 5)).toEqual({ ok: false, code: 'busy', status: 503, reason: '', retryAfter: 5 });
        expect(decideReply('conflict', 'X0007', 500, { code: 'device.failed', text: 'selhalo' })).toEqual({ ok: false, code: 'unknown', status: 500, reason: 'selhalo' });
    });
});

describe('decideBulkReply: each item\'s answer', () => {
    const items: Pick<DecideBulkItem, 'kind' | 'id'>[] = [
        { kind: 'conflict', id: 'X0007' }, { kind: 'hypothesis', id: 'H22' }, { kind: 'conflict', id: 'X0011' }, { kind: 'conflict', id: 'X0013' },
    ];

    it('ok items without their own head carry the bulk\'s; refusals typed as one alone; one not answered unknown; one not asked goes', () => {
        const r = decideBulkReply(items, 200, {
            results: [
                { id: 'X0007', ok: true, decided: 'X0007', take: 'user', written: 'E0102 BIRT 1852', person: 'P0001' },
                { id: 'H0022', ok: true, decided: 'H0022', variant: 'B', state: 'decided' },
                { id: 'X0011', ok: false, status: 409, code: 'conflict.decided', text: 'už', decided: { resolution: 'x', by: 'device', device: { id: 'D0003' }, at: '2026-12-06T10:00:00Z' } },
                { id: 'X0099', ok: true, decided: 'X0099' },
            ],
            decided: 2, refused: 1, head: HEAD_A, parent: HEAD_B,
        });
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r).toMatchObject({ decided: 2, refused: 2, head: HEAD_A, parent: HEAD_B });
        expect(r.results.map(e => e.id)).toEqual(['X0007', 'H22', 'X0011', 'X0013']);
        expect(r.results[0]!.result).toMatchObject({ ok: true, take: 'user', head: HEAD_A, parent: HEAD_B, person: 'P0001' });
        expect(r.results[1]!.result).toMatchObject({ ok: true, variant: 'B', head: HEAD_A });
        expect(r.results[2]!.result).toMatchObject({ ok: false, code: 'conflict.decided', status: 409, decided: { by: 'device', device: { id: 'D0003' } } });
        expect(r.results[3]!.result).toEqual({ ok: false, code: 'unknown', status: 0, reason: '' });
    });

    it('a refusal of the whole: as one (too many, the body, unpaired); a 200 without results: unknown', () => {
        expect(decideBulkReply(items, 400, { code: 'decide.too-many' })).toMatchObject({ ok: false, code: 'decide.too-many', status: 400 });
        expect(decideBulkReply(items, 400, { code: 'device.body' })).toMatchObject({ ok: false, code: 'device.body' });
        expect(decideBulkReply(items, 503, { code: 'research.busy' })).toMatchObject({ ok: false, code: 'busy', status: 503 });
        expect(decideBulkReply(items, 200, { head: HEAD_A })).toMatchObject({ ok: false, code: 'unknown', status: 200 });
    });
});

// ==================== SEVERAL ON A DEVICE ====================

describe('postDecideBulk: one request where the gateway takes a bulk, one by one where not', () => {
    const BASE = 'http://192.168.1.20:47400/gw';
    let calls: { url: string; body: Record<string, unknown> }[] = [];
    const stub = (reply: (path: string, body: Record<string, unknown>) => [number, unknown]) => {
        calls = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
            const body = JSON.parse(String(init.body)) as Record<string, unknown>;
            calls.push({ url, body });
            const path = url.slice(BASE.length + 1).split('?')[0]!;
            const [status, json] = reply(path, body);
            return new Response(JSON.stringify(json), { status });
        }));
    };
    afterEach(() => vi.unstubAllGlobals());

    const ITEMS: DecideBulkItem[] = [
        { kind: 'conflict', id: 'X0007', body: { take: 'user' } },
        { kind: 'conflict', id: 'X0008', body: { take: 'research', reasoning: 'own' } },
        { kind: 'hypothesis', id: 'H0022', body: { keepOpen: true } },
        { kind: 'hypothesis', id: 'H0023', body: { proposed: true } },
        { kind: 'hypothesis', id: 'H0024', body: { variant: 'A' } },
    ];

    it('without decide.bulk: each by its own path, the note the reason of each that gives none (not left open, not the proposal)', async () => {
        let n = 0;
        stub((path, _body) => {
            n++;
            const id = path.split('/').pop()!;
            return [200, { decided: id, head: n === 5 ? HEAD_C : HEAD_A, parent: n === 5 ? HEAD_B : '' }];
        });
        const r = await postDecideBulk({ mode: 'device', base: BASE }, ITEMS, 'Podle matriky');
        expect(calls.map(c => c.url.slice(BASE.length + 1).split('?')[0])).toEqual([
            'device/conflict/X0007', 'device/conflict/X0008', 'device/hypothesis/H0022', 'device/hypothesis/H0023', 'device/hypothesis/H0024',
        ]);
        expect(calls.map(c => c.body)).toEqual([
            { take: 'user', reasoning: 'Podle matriky' }, { take: 'research', reasoning: 'own' }, { keepOpen: true }, { proposed: true },
            { variant: 'A', decision: 'Podle matriky' },
        ]);
        expect(r).toMatchObject({ ok: true, decided: 5, refused: 0, head: HEAD_C, parent: HEAD_B });
    });

    it('one by one: a refusal never stops the next; the research busy stops the rest (not sent, the same answer)', async () => {
        stub(path => {
            if (path.endsWith('X0008')) return [409, { code: 'conflict.decided', decided: { by: 'app', at: '2026-12-06T10:00:00Z' } }];
            if (path.endsWith('H0022')) return [503, { code: 'research.busy' }];
            return [200, { decided: path.split('/').pop(), head: HEAD_A }];
        });
        const r = await postDecideBulk({ mode: 'device', base: BASE }, ITEMS);
        expect(calls).toHaveLength(3);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.results.map(e => e.result.ok ? 'ok' : e.result.code)).toEqual(['ok', 'conflict.decided', 'busy', 'busy', 'busy']);
        expect(r).toMatchObject({ decided: 1, refused: 4, head: HEAD_A });
    });

    it('with decide.bulk announced: one request to device/decide', async () => {
        stub(() => [200, { results: ITEMS.map(i => ({ id: i.id, ok: true, decided: i.id })), decided: 5, refused: 0, head: HEAD_A, parent: HEAD_B }]);
        const target: DecideTarget = { mode: 'device', base: BASE, bulk: true };
        const r = await postDecideBulk(target, ITEMS, 'x');
        expect(calls).toHaveLength(1);
        expect(calls[0]!.url).toMatch(/\/gw\/device\/decide(\?|$)/);
        expect(calls[0]!.body).toMatchObject({ note: 'x' });
        expect(r).toMatchObject({ ok: true, decided: 5, head: HEAD_A, parent: HEAD_B });
    });

    it('more than 50, none, a wrong one, no target: nothing sent', async () => {
        stub(() => [200, {}]);
        const many = Array.from({ length: DECIDE_BULK_MAX + 1 }, (_, i): DecideBulkItem => ({ kind: 'conflict', id: `X${1000 + i}`, body: { take: 'user' } }));
        expect(await postDecideBulk({ mode: 'device', base: BASE }, many)).toMatchObject({ ok: false, code: 'decide.too-many' });
        expect(await postDecideBulk({ mode: 'device', base: BASE }, [])).toMatchObject({ ok: false, code: 'invalid' });
        expect(await postDecideBulk(null, ITEMS)).toMatchObject({ ok: false, code: 'invalid' });
        expect(await postDecideBulk({ mode: 'device', base: BASE }, [{ kind: 'conflict', id: 'X1', body: { take: 'x' as never } }])).toMatchObject({ code: 'invalid' });
        expect(await postDecide({ mode: 'device', base: '' }, 'conflict', 'X0007', { take: 'user' })).toMatchObject({ code: 'invalid' });
        expect(calls).toHaveLength(0);
    });
});
