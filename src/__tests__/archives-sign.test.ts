/** A signature at an archive by hand only (spec 206 §4–§8): what the bridge says of it, the writes, the link, the pages. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/research-archives.json';
import { archiveSignRowShown, fetchArchives, sanitizeArchiveItem, sanitizeArchivesList, sanitizeArchivesStatus, type ArchiveItem } from '../research-archives.js';
import { byHandHosts } from '../research-archives-by-hand.js';
import {
    archiveRevokeReply, archiveRouteReply, archiveSignCancelReply, archiveSignReply, postArchiveRevoke, postArchiveSign, postArchiveSignCancel,
} from '../research-archives-write.js';
import { researchLinkActionOf, researchLinkMark, researchSchemeUrl, sanitizeWaitingRetry, type LiveWaiting } from '../research-link.js';
import { waitingGroupRetry, waitingRetryLimitText } from '../research-waiting.js';
import { setLanguage, strings, type Language } from '../strings.js';
import { archiveDetailHtml, archiveWho, archivesListHtml, type ArchivesView } from '../ui/archives-settings-view.js';
import { archiveNope, archiveSignBodyHtml, archiveSignFootHtml, archiveSignHeadHtml } from '../ui/archives-sign-view.js';

const BASE = 'http://127.0.0.1:47321/0123456789abcdef';
const TREE = '01234567-89ab-4cde-8f01-23456789abcd';
const REQ = 'a1b2c3d4-0001';
const NOW = new Date(2026, 11, 27, 12, 0).getTime();
const iso = (month: number, day: number, h: number, m: number): string => new Date(2026, month - 1, day, h, m).toISOString();
const all = [...fixture.list.items, ...fixture.extra] as Record<string, unknown>[];
const item = (key: string, over: Record<string, unknown> = {}): ArchiveItem => sanitizeArchiveItem({ ...structuredClone(all.find(i => i.key === key)!), ...over })!;
const signedRaw = { at: iso(12, 26, 18, 5), quoteAtSign: 'User-agent: ClaudeBot Disallow: /', sourceAtSign: 'robots.txt' };
const signed = (over: Record<string, unknown> = {}): ArchiveItem => item('dfg-viewer', { route: 'signed', by: 'person', signed: signedRaw, ...over });
const view = (over: Partial<ArchivesView> = {}, lang: Language = 'cs'): ArchivesView => ({
    list: sanitizeArchivesList(fixture.list), at: NOW, up: true, failed: null, lang, write: true, ...over,
});
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const detail = (i: ArchiveItem, over: Partial<ArchivesView> = {}): string => text(archiveDetailHtml(i, view(over)));

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); setLanguage('en'); });

describe('what the research says of signatures', () => {
    const sign = (v: unknown) => sanitizeArchivesStatus({ ...fixture.status, sign: v })?.sign;

    it('the question: only a whole one of a known state', () => {
        const ok = { req: REQ, key: 'dfg-viewer', state: 'waiting', at: '2026-12-27T10:00:00Z' };
        expect(sign(ok)).toEqual(ok);
        expect(sign({ ...ok, opened: true })).toEqual({ ...ok, opened: true });
        for (const state of ['signed', 'declined', 'cancelled', 'timeout', 'not-opened']) expect(sign({ ...ok, state })?.state).toBe(state);
        for (const bad of [true, null, {}, { ...ok, req: 'x' }, { ...ok, req: 'a&b=cdefgh' }, { ...ok, key: '' }, { ...ok, state: 'perhaps' }]) expect(sign(bad)).toBeUndefined();
    });

    it('an item: signed only by its way, the rest at most one', () => {
        expect(signed().signed).toMatchObject(signedRaw);
        // A signature without the way is none; a signed way without details stays signed.
        expect(item('dfg-viewer', { signed: signedRaw }).signed).toBeUndefined();
        expect(signed({ signed: undefined })).toMatchObject({ route: 'signed' });
        // Only one that covers less than a new one may be signed again (spec 211).
        expect(signed({ signable: true }).signable).toBe(true);
        expect(signed({ signable: true, signed: { ...signedRaw, covers: ['search', 'pages', 'images'] } }).signable).toBeUndefined();
        expect(item('dfg-viewer', { paused: { at: iso(12, 26, 9, 0), answer: '403', signedAt: signedRaw.at } }).paused).toMatchObject({ answer: '403' });
        expect(item('dfg-viewer', { paused: { answer: '403' } }).paused).toBeUndefined();
        expect(item('lhotka', { refused: { at: iso(12, 26, 9, 0), answer: '429', until: iso(12, 27, 18, 0) } }).refused).toMatchObject({ until: iso(12, 27, 18, 0) });
    });

    it('a device is told: only on the computer, not an error', async () => {
        vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ code: 'device.computer-only' }), { status: 403 }));
        expect(await fetchArchives(BASE)).toEqual({ ok: false, code: 'computer' });
        vi.stubGlobal('fetch', async () => new Response('{}', { status: 403 }));
        expect(await fetchArchives(BASE)).toEqual({ ok: false, code: 'failed' });
        setLanguage('cs');
        const html = archivesListHtml(view({ list: null, failed: 'computer' }), '');
        expect(text(html)).toContain('Archivy jsou vidět jen na počítači s výzkumem.');
        expect(html).not.toContain('archives-retry');
    });

    it('a signed archive: the browser is not offered for it, its tasks still go back to the agent', () => {
        const list = { ...sanitizeArchivesList(fixture.list)!, items: [signed()] };
        expect([...byHandHosts(list)]).toEqual([]);
        expect([...byHandHosts(list, true)]).toEqual(['dfg-viewer.de']);
    });
});

describe('the writes', () => {
    it('exactly the keys the bridge takes', async () => {
        const sent: unknown[] = [];
        vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
            sent.push([String(url).split('?')[0].slice(BASE.length), JSON.parse(String(init.body))]);
            return new Response(JSON.stringify({ req: REQ, host: 'dfg-viewer.de', state: 'cancelled', item: all.find(i => i.key === 'dfg-viewer') }), { status: 202 });
        });
        expect(await postArchiveSign(BASE, 'dfg-viewer')).toEqual({ ok: true, req: REQ, host: 'dfg-viewer.de' });
        expect(await postArchiveSignCancel(BASE, 'dfg-viewer', REQ)).toEqual({ ok: true, state: 'cancelled' });
        expect(await postArchiveRevoke(BASE, 'dfg-viewer')).toMatchObject({ ok: true, item: { key: 'dfg-viewer', route: 'manual' } });
        expect(sent).toEqual([
            ['/archives/sign', { key: 'dfg-viewer', do: 'start' }],
            ['/archives/sign', { key: 'dfg-viewer', do: 'cancel', req: REQ }],
            ['/archives/revoke', { key: 'dfg-viewer' }],
        ]);
    });

    it('a question without its id or website is none', () => {
        expect(archiveSignReply(202, { req: REQ })).toMatchObject({ ok: false });
        expect(archiveSignReply(202, { host: 'dfg-viewer.de', req: '<x>' })).toMatchObject({ ok: false });
        expect(archiveSignCancelReply(200, { state: 'odd' })).toEqual({ ok: true, state: null });
        expect(archiveRevokeReply(200, {})).toEqual({ ok: true, item: null, returned: 0 });
    });

    it('refused: the item of a 409, the command of a 403, only on the computer', () => {
        expect(archiveSignReply(409, { code: 'archives.sign.none', item: all.find(i => i.key === 'vzorov') })).toMatchObject({ code: 'sign-none', item: { key: 'vzorov' } });
        expect(archiveSignReply(403, { code: 'archives.sign.raise' })).toMatchObject({ code: 'sign-raise' });
        expect(archiveRevokeReply(403, { code: 'device.computer-only' })).toMatchObject({ code: 'computer' });
        const command = 'strom allow archive lhotka.example --slow';
        expect(archiveRouteReply(403, { code: 'archives.raise', command })).toMatchObject({ code: 'raise', command });
        for (const bad of [undefined, 5, 'a\nb', 'x'.repeat(301)]) expect(archiveRouteReply(403, { code: 'archives.raise', command: bad })).not.toHaveProperty('command');
    });
});

describe('the link of the question', () => {
    it('its website and id, both or none; read back as what built it; the terminal\'s mark', () => {
        const params = { tree: TREE, host: 'dfg-viewer.de', archiveDo: 'sign' as const, signReq: REQ };
        const url = researchSchemeUrl('archive', params)!;
        expect(url).toBe(`strom-research://archive?tree=${TREE}&host=dfg-viewer.de&do=sign&req=${REQ}`);
        expect(researchLinkActionOf(url)).toMatchObject({ link: 'archive', params: { host: 'dfg-viewer.de', archiveDo: 'sign', signReq: REQ } });
        expect(researchSchemeUrl('archive', { tree: TREE, host: 'dfg-viewer.de' })).toBe(`strom-research://archive?tree=${TREE}&host=dfg-viewer.de`);
        expect(researchSchemeUrl('archive', { ...params, signReq: undefined })).toBeNull();
        expect(researchSchemeUrl('archive', { ...params, archiveDo: undefined })).toBeNull();
        expect(researchSchemeUrl('archive', { ...params, signReq: 'a&b=cdefgh' })).toBeNull();
        expect(researchLinkMark('archive')).toBe('terminal');
    });
});

describe('back to the agent at an archive that refused: no time, no words of a limit', () => {
    it('only `says`; the group counts none as later', () => {
        const held = { id: 'T0001', what: 'x', retry: sanitizeWaitingRetry({ why: 'archive-refused', can: false, says: 'archiv odmítl přístup' })! } as unknown as LiveWaiting;
        const timed = { id: 'T0002', what: 'x', retry: sanitizeWaitingRetry({ why: 'held', can: false, until: iso(12, 27, 18, 0) })! } as unknown as LiveWaiting;
        for (const lang of ['cs', 'en', 'de', 'pl'] as Language[]) {
            expect(waitingRetryLimitText(held.retry!, lang, NOW)).toBeNull();
            expect(waitingRetryLimitText(timed.retry!, lang, NOW)).not.toBeNull();
        }
        expect(waitingGroupRetry([held]).later).toBeNull();
        expect(waitingGroupRetry([held, timed]).later).toMatchObject({ n: 1 });
    });
});

describe('the detail', () => {
    it('signed: when, what is allowed, the wording then, Revoke; no reasons and no choices', () => {
        setLanguage('cs');
        const t = detail(signed());
        expect(t).toContain('Podepsáno 26. 12. 2026 v 18:05 v okně výzkumu na tomto počítači');
        expect(t).toContain(strings.treeSettings.archives.sAllowed);
        expect(t).toContain(strings.treeSettings.archives.multiFiles);
        expect(t).toContain('Znění v den podpisu');
        expect(t).toContain('User-agent: ClaudeBot Disallow: /');
        expect(t).toContain(`${strings.treeSettings.archives.revoke} ${strings.treeSettings.archives.revokeNote}`);
        expect(t).not.toContain(strings.treeSettings.archives.hWhy);
        expect(archiveWho(signed(), 'auto', 'cs')).toBe('podepsáno 26. 12. 2026');
        expect(archiveDetailHtml(signed(), view())).not.toMatch(/type="radio"/);
    });

    it('signed but not running: no browser; an agent that controls none', () => {
        setLanguage('cs');
        expect(detail(signed({ browser: 'not-connected' }))).toContain(strings.treeSettings.archives.signedNoBrowser);
        const cannot = detail(signed({ browser: 'agent-cannot', agent: 'Codex' }));
        expect(cannot).toContain(strings.treeSettings.archives.signedAgentCannot('Codex'));
        expect(cannot).not.toContain(strings.treeSettings.archives.multiFiles);
    });

    it('Revoke: at rest without the research with why; on a device as here, not at all where it may not take it back', () => {
        setLanguage('cs');
        const down = archiveDetailHtml(signed(), view({ up: false }));
        expect(down).toMatch(/id="archives-revoke" disabled/);
        expect(text(down)).toContain(strings.treeSettings.archives.revokeDown);
        expect(archiveDetailHtml(signed(), view({ device: true }))).toContain('id="archives-revoke"');
        expect(archiveDetailHtml(signed(), view({ device: true, revoke: false }))).not.toContain('archives-revoke');
    });

    // The bodies are the bridge's own answers (research 1.47.0, samples 06): the terms' source of that day is the page's address.
    it('the wording of the day of the signature: the page of terms is a link, robots.txt and a letter are not', () => {
        setLanguage('cs');
        const t = strings.treeSettings.archives;
        const at = (html: string): string => html.slice(html.indexOf(t.atSign)).split('</section>')[0];
        const terms = { kind: 'terms', quote: 'Snímky jsou jen k prohlížení.', checked: '2026-12-20', url: 'https://podepsana.example/podminky', refuses: { selectedOnly: true } };
        const said = (sourceAtSign: string, reason: unknown = terms): string => at(archiveDetailHtml(signed({
            reason, signed: { at: '2026-11-18T11:00:03.287Z', quoteAtSign: 'Snímky jsou jen k prohlížení.', sourceAtSign, checkedAtSign: '2026-12-20' } }), view()));

        const page = said('https://podepsana.example/podminky');
        expect(page).toContain(`<a href="https://podepsana.example/podminky" target="_blank" rel="noopener noreferrer">${t.termsLink}</a>`);
        expect(text(page)).toContain(`${t.src('20. 12. 2026')} · ${t.termsLink}`);
        expect(text(page)).not.toContain('https://');

        // Longer than a name may be: whole in the link, never cut.
        const long = `https://podepsana.example/${'p'.repeat(300)}`;
        expect(said(long)).toContain(`href="${long}"`);
        // Not an address to open: neither a link nor a name.
        for (const bad of ['javascript://alert(1)', 'https://u:p@podepsana.example/', `https://podepsana.example/${'p'.repeat(2100)}`]) {
            expect(said(bad)).not.toMatch(/<a |podepsana|javascript/);
        }

        const robots = said('robots.txt', { ...terms, kind: 'robots' });
        expect(text(robots)).toContain(t.srcRobots('20. 12. 2026'));
        expect(robots).not.toContain('<a ');
        const letter = said('', { ...terms, kind: 'letter' });
        expect(text(letter)).toContain(t.srcLetter('20. 12. 2026'));
        expect(letter).not.toContain('<a ');

        // Lapsed: the old page by its own link, though the archive says today's no in robots.txt.
        const lapsed = at(archiveDetailHtml(item('dfg-viewer', { reason: { ...terms, kind: 'robots' }, lapsed: {
            at: '2026-11-12T09:10:00.000Z', signedAt: '2026-11-10T10:22:00.000Z', quoteAtSign: 'Staré znění.', sourceAtSign: 'https://propadla.example/podminky' } }), view()));
        expect(lapsed).toContain(`<a href="https://propadla.example/podminky" target="_blank" rel="noopener noreferrer">${t.termsLink}</a>`);
        expect(text(lapsed)).not.toContain('robots.txt');
    });

    it('paused, lapsed, refused for a while', () => {
        setLanguage('cs');
        const paused = item('dfg-viewer', { paused: { at: iso(12, 26, 9, 5), answer: '403', signedAt: iso(12, 20, 8, 0) } });
        expect(detail(paused)).toContain('Podpis z 20. 12. 2026 je pozastavený');
        expect(detail(paused)).toContain(strings.treeSettings.archives.paused('26. 12. 2026', '9:05', '403'));
        expect(archiveWho(paused, 'auto', 'cs')).toBe('podpis pozastaven 26. 12. 2026');

        const lapsed = item('dfg-viewer', { lapsed: { at: iso(12, 25, 9, 0), signedAt: iso(12, 20, 8, 0), quoteAtSign: 'Staré znění.', sourceAtSign: 'Podmínky' } });
        const t = detail(lapsed);
        expect(t).toContain(strings.treeSettings.archives.lapsed('20. 12. 2026', '25. 12. 2026'));
        expect(t.indexOf(strings.treeSettings.archives.lapsedNew)).toBeGreaterThan(-1);
        expect(t.indexOf('Staré znění.')).toBeGreaterThan(t.indexOf(strings.treeSettings.archives.lapsedNew));
        // The row says it does not apply now (spec 211 K4.3): the state "Signed" holds it too.
        expect(archiveWho(lapsed, 'auto', 'cs')).toBe('podpis neplatí od 25. 12. 2026');

        const refused = (until: string): string => detail(item('lhotka', { route: 'manual', refused: { at: iso(12, 27, 9, 0), answer: '429', until } }));
        expect(refused(iso(12, 27, 18, 0))).toContain('Odmítnutí je dočasné: platí do 27. 12. 2026 18:00.');
        expect(refused(iso(12, 27, 11, 0))).not.toContain('dočasné');

        // Too many requests (429) stops no signature: only what the bridge calls paused is paused.
        const slowDown = signed({ refused: { at: iso(12, 27, 9, 0), answer: '429', until: iso(12, 27, 18, 0) } });
        expect(slowDown.paused).toBeUndefined();
        expect(archiveWho(slowDown, 'auto', 'cs')).toBe('podepsáno 26. 12. 2026');
        expect(detail(slowDown)).not.toContain('pozastaven');
    });

    it('what has just happened is said only at its archive', () => {
        setLanguage('cs');
        const note = { key: 'dfg-viewer', kind: 'declined' as const, at: new Date(2026, 11, 27, 11, 30).getTime() };
        expect(detail(item('dfg-viewer'), { note })).toContain('V okně výzkumu nepodepsáno 27. 12. 2026 v 11:30.');
        expect(detail(item('ahmp'), { note })).not.toContain('nepodepsáno');
        expect(detail(item('dfg-viewer'), { note: { ...note, kind: 'revoked' } })).toContain(strings.treeSettings.archives.revoked('27. 12. 2026', '11:30'));
    });
});

describe('the last row', () => {
    it('only of a fresh signable archive, of a running research, on its computer', () => {
        const i = item('dfg-viewer');
        const ctx = { signable: true, up: true, device: false };
        expect(archiveSignRowShown(i, ctx)).toBe(true);
        expect(archiveSignRowShown(i, { ...ctx, signable: false })).toBe(false);
        expect(archiveSignRowShown(i, { ...ctx, up: false })).toBe(false);
        expect(archiveSignRowShown(i, { ...ctx, device: true })).toBe(false);
        for (const k of ['familysearch', 'podlesi']) expect(archiveSignRowShown(item(k), ctx), k).toBe(false);
        expect(archiveSignRowShown(signed(), ctx)).toBe(false);
        expect(archiveSignRowShown(signed(), { ...ctx, scope: true })).toBe(true);
    });
});

describe('the step and the wait', () => {
    it('what the archive does not want, by what it refuses', () => {
        setLanguage('cs');
        const n = strings.treeSettings.archives;
        const nope = (key: string, refuses?: unknown): string => {
            const i = item(key);
            return archiveNope(refuses === undefined ? i : { name: i.name, reason: { ...i.reason, refuses: refuses as never } }, 'cs');
        };
        expect(nope('dfg-viewer')).toBe(n.nope.ai('DFG Viewer', 'ClaudeBot a GPTBot'));
        expect(nope('ahmp')).toBe(n.nope.slow);
        expect(nope('trebon', { all: true })).toBe(n.nope.all);
        expect(nope('litomerice')).toBe(`${n.nope.all} ${n.humanCheck}`);
        expect(nope('trebon', { ai: [] })).toBe(n.whyAiAny);
        expect(nope('trebon', { selectedOnly: true })).toBe(n.nope.selectedOnly);
        expect(nope('trebon', {})).toBe(n.nope.terms);
        expect(nope('dfg-viewer', { ai: ['A', 'B', 'C', 'D', 'E', 'F'] })).not.toContain('E');
    });

    for (const lang of ['cs', 'en', 'de', 'pl'] as Language[]) {
        it(`${lang}: every sentence of the archive, the button only after the box, neither button the recommended one`, () => {
            setLanguage(lang);
            const a = strings.treeSettings.archives;
            const two = item('dve-vety');
            const body = text(archiveSignBodyHtml(two, { page: 'step', checked: false }, lang));
            expect(body).toContain('User-agent: GPTBot Disallow: /');
            expect(body).toContain('Snímky slouží jen k vlastnímu studiu.');
            let from = -1;
            for (const h of [a.sH1, a.sH2, a.sH3, a.sH4, a.sH5, a.sH6, a.sH7, a.sCheck]) {
                const at = body.indexOf(h, from + 1);
                expect(at, h).toBeGreaterThan(from);
                from = at;
            }
            const foot = (checked: boolean): string => archiveSignFootHtml(two, { page: 'step', checked });
            expect(foot(false)).toMatch(/id="archives-sign-go" disabled/);
            expect(foot(true)).not.toMatch(/id="archives-sign-go" disabled/);
            expect(foot(true)).toContain('research-open-mark');
            expect(foot(true)).not.toContain('primary');
            expect(foot(true).indexOf('archives-sign-cancel')).toBeLessThan(foot(true).indexOf('archives-sign-go'));
            const wait = { page: 'wait', slow: false, before: false } as const;
            expect(archiveSignHeadHtml(two, wait)).not.toContain('archives-sign-back');
            expect(text(archiveSignBodyHtml(two, wait, lang))).toContain(a.waitTitle);
            expect(archiveSignFootHtml(two, wait)).not.toContain('archives-sign-go');
            expect(text(archiveSignBodyHtml(two, { page: 'end', why: 'no-answer' }, lang))).toBe(a.noAnswer(two.name));
            expect(text(archiveSignBodyHtml(two, { page: 'end', why: 'down' }, lang))).toBe(a.researchDown(two.name));
            expect(text(archiveSignBodyHtml(two, { page: 'end', why: 'not-opened' }, lang))).toContain(a.notApplied(two.name));
        });
    }

    it('a name from the research is only text', () => {
        const bad = item('dfg-viewer', { name: '<img src=x>' });
        for (const s of [{ page: 'step', checked: true }, { page: 'wait', slow: true, before: false }, { page: 'end', why: 'down' }] as const) {
            expect(archiveSignHeadHtml(bad, s) + archiveSignBodyHtml(bad, s, 'en')).not.toContain('<img');
        }
    });
});
