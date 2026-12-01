/**
 * The whole book of an archive (spec 105 K6.1–K6.4): `/status.books.archives` and a book's `whole`/`get` read only
 * with `books.whole`, the bridge's answers to `POST /books/whole` and `/books/fix` typed, the writes' paths and
 * bodies, a book's "Download" and "Whole book" texts, and the archives' rows in Books. Invented archives.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { sanitizeBooks, sanitizeWholeArchive, sanitizeWholeArchives, sanitizeBookWhole, BOOKS_WHOLE_FEATURE } from '../research-link.js';
import { bookGetText, bookWholeText } from '../research-books.js';
import { setLanguage, getStringsForLang } from '../strings.js';
import {
    wholeSetReply, wholeFixPreviewReply, wholeFixApplyReply, wholeFixUndoReply,
    postBridgeBooksWhole, postBridgeBooksFixPreview, postBridgeBooksFixApply, postBridgeBooksFixUndo,
} from '../history-bridge.js';
import { wholeArchivesHtml, wholeChoiceOf, type WholeArchiveRow } from '../ui/books-setting-view.js';

const HOST = 'archiv-vzorov.example';
const SETTINGS = { minTasks: 5, minTasksOwn: false, minTasksDefault: 5, sameBook: 'no', sameBookOwn: false, sameBookDefault: 'no' };

function raw(): Record<string, unknown> {
    return {
        settings: SETTINGS,
        list: [{ id: 'B0009', title: 'Matrika Vzorov 9', get: 'whole', whole: { host: HOST, have: true, own: false, zip: true, login: true } }],
        more: 0,
        archives: [
            { host: HOST, name: 'Archiv ve Vzorově', how: 'offered', zip: true, login: false, have: true, own: { have: false, at: '2026-11-30T09:00:00Z', by: 'app' }, fix: 2, undoable: 1 },
            { host: HOST, name: 'twice', how: 'offered', zip: false, login: false, have: true, own: null, fix: 0, undoable: 0 },
            { host: 'Not a host!', how: 'offered', have: true },
            { host: 'lhota.example', how: 'maybe', have: true },
        ],
    };
}

describe('/status.books with the whole book', () => {
    it('without books.whole: no archives, no whole or get on a book (research 1.39.0)', () => {
        const b = sanitizeBooks(raw())!;
        expect(b.archives ?? []).toEqual([]);
        expect(b.list[0]).not.toHaveProperty('whole');
        expect(b.list[0]).not.toHaveProperty('get');
    });

    it('with it: the archives once each, wrong ones dropped; a book\'s whole and get', () => {
        expect(BOOKS_WHOLE_FEATURE).toBe('books.whole');
        const b = sanitizeBooks(raw(), false, true)!;
        expect(b.archives).toEqual([{
            host: HOST, name: 'Archiv ve Vzorově', how: 'offered', zip: true, login: false, have: true,
            own: { have: false, at: '2026-11-30T09:00:00Z', by: 'app' }, fix: 2, undoable: 1,
        }]);
        expect(b.list[0]).toMatchObject({ get: 'whole', whole: { host: HOST, have: true, own: false, zip: true, login: true } });
    });

    it('drops what is wrong', () => {
        expect(sanitizeWholeArchive({ host: HOST, how: 'offered' })).toBeNull();
        expect(sanitizeWholeArchive({ host: HOST, how: 'allowed', have: false, own: { have: 'yes' }, fix: -3 }))
            .toEqual({ host: HOST, how: 'allowed', zip: false, login: false, have: false, own: null, fix: 0, undoable: 0 });
        expect(sanitizeWholeArchives(Array.from({ length: 80 }, (_, i) => ({ host: `a${i}.example`, how: 'offered', have: true })))).toHaveLength(50);
        // `own` an object on a book (as the research's doc says it): counted as given.
        expect(sanitizeBookWhole({ host: HOST, have: false, own: { have: false } })).toEqual({ host: HOST, have: false, own: true });
        expect(sanitizeBookWhole({ host: HOST })).toBeNull();
    });
});

describe('the bridge\'s answers', () => {
    afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

    it('POST /books/whole typed, its refusals', () => {
        const archive = { host: HOST, how: 'offered', have: true, own: { have: true, at: '2026-12-01T10:00:00Z', by: 'app' }, fix: 3, undoable: 0 };
        expect(wholeSetReply(200, { archive, changed: true, fix: 3, head: 'a'.repeat(40), parent: 'b'.repeat(40) }, [])).toMatchObject({
            ok: true, changed: true, fix: 3, archive: { host: HOST, own: { have: true, by: 'app' } },
        });
        expect(wholeSetReply(400, { code: 'books.whole.body' }, [])).toMatchObject({ ok: false, code: 'invalid' });
        expect(wholeSetReply(404, { code: 'books.whole.archive' }, [])).toMatchObject({ ok: false, code: 'gone' });
        expect(wholeSetReply(409, { code: 'books.whole.none' }, [])).toMatchObject({ ok: false, code: 'gone' });
        expect(wholeSetReply(409, { code: 'directions.archive' }, [])).toMatchObject({ ok: false, code: 'archive' });
        expect(wholeSetReply(503, { code: 'research.busy' }, [])).toMatchObject({ ok: false, code: 'busy' });
        expect(wholeSetReply(423, { code: 'locked' }, [])).toMatchObject({ ok: false, code: 'locked' });
    });

    it('POST /books/fix: preview, apply, undo; changed with its stamp; none', () => {
        const preview = {
            archive: HOST, have: true, stamp: 'S1',
            changes: [
                { task: 'T0011', book: 'B0009', to: 'whole', by: 'words', was: 'old', text: 'new' },
                { task: 'T0012', book: 'B0009', to: 'images', by: 'words', images: '31-36', was: 'a', text: 'b' },
                { task: 'bad', book: 'B0009', to: 'whole' },
            ],
            left: [{ task: 'T0013', book: 'B0009', why: 'images-unknown' }],
            undoable: ['T0001', 'T0001'],
        };
        const p = wholeFixPreviewReply(200, preview, []);
        expect(p).toMatchObject({ ok: true, preview: { stamp: 'S1', undoable: ['T0001'], left: [{ task: 'T0013', why: 'images-unknown' }] } });
        expect(p.ok && p.preview.changes.map(c => [c.task, c.to, c.images ?? ''])).toEqual([['T0011', 'whole', ''], ['T0012', 'images', '31-36']]);
        // No stamp: not a preview to apply.
        expect(wholeFixPreviewReply(200, { ...preview, stamp: '' }, [])).toMatchObject({ ok: false });
        expect(wholeFixApplyReply(200, { done: ['T0011', 'T0011'], changes: preview.changes.slice(0, 1) }, [])).toMatchObject({ ok: true, done: ['T0011'], changes: [{ task: 'T0011' }] });
        // A change object in `done` counts by its task.
        expect(wholeFixApplyReply(200, { done: preview.changes.slice(0, 1) }, [])).toMatchObject({ ok: true, done: ['T0011'], changes: [] });
        expect(wholeFixApplyReply(409, { code: 'books.fix.changed', stamp: 'S2' }, [])).toMatchObject({ ok: false, code: 'changed', stamp: 'S2' });
        expect(wholeFixApplyReply(409, { code: 'books.fix.none' }, [])).toMatchObject({ ok: false, code: 'none' });
        expect(wholeFixUndoReply(200, { undone: ['T0011'], changed: ['T0012'] }, [])).toMatchObject({ ok: true, undone: ['T0011'], changed: ['T0012'] });
    });

    it('the writes: their paths and exact bodies; no answer is the network', async () => {
        const f = vi.fn(async () => new Response(JSON.stringify({ stamp: 'S1', changes: [], left: [], undoable: [] }), { status: 200 }));
        vi.stubGlobal('fetch', f);
        const base = 'http://127.0.0.1:1/tok';
        await postBridgeBooksWhole(base, HOST, 'default', []);
        await postBridgeBooksFixPreview(base, HOST, []);
        await postBridgeBooksFixApply(base, HOST, 'S1', []);
        await postBridgeBooksFixUndo(base, HOST, []);
        const calls = (f.mock.calls as unknown as [string, RequestInit][]).map(([u, i]) => [u.split('?')[0], JSON.parse(String(i.body))]);
        expect(calls).toEqual([
            [`${base}/books/whole`, { archive: HOST, have: 'default' }],
            [`${base}/books/fix`, { archive: HOST, do: 'preview' }],
            [`${base}/books/fix`, { archive: HOST, do: 'apply', stamp: 'S1' }],
            [`${base}/books/fix`, { archive: HOST, do: 'undo' }],
        ]);
        vi.unstubAllGlobals();
        vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('down'); }));
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(await postBridgeBooksWhole(base, HOST, true, [])).toMatchObject({ ok: false, code: 'network' });
    });
});

describe('the texts', () => {
    afterEach(() => setLanguage('en'));

    it('a book\'s Download and Whole book in four languages', () => {
        const b = { get: 'whole' as const, whole: { host: HOST, have: true, own: false, zip: true as const, login: true as const } };
        expect(bookGetText(b)).toBe('Download: whole book at once · ZIP · after signing in');
        expect(bookGetText({ get: 'images' })).toBe('Download: image by image');
        expect(bookGetText({})).toBe('');
        expect(bookWholeText(b)).toBe('can be downloaded (as the archive\'s terms say)');
        expect(bookWholeText({ whole: { ...b.whole, have: false, own: true } })).toBe('cannot be downloaded');
        expect(bookGetText(b, getStringsForLang('cs').live.books)).toBe('Stažení: celá kniha najednou · ZIP · po přihlášení');
        for (const lang of ['de', 'pl'] as const) {
            const L = getStringsForLang(lang).live.books;
            expect(bookGetText(b, L)).not.toBe(bookGetText(b));
            expect(bookWholeText(b, L).length).toBeGreaterThan(5);
        }
    });

    it('impersonal in every language (no you, Sie, du, ty, vy)', () => {
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            const W = getStringsForLang(lang).treeSettings.whole;
            const all = [W.title, W.desc, W.note, W.leftWhy, W.changed, W.none, W.gone, W.fixHint(2), W.terms('allowed', true, true), W.own('1. 12. 2026', 'app')].join(' ');
            expect(all).not.toMatch(/\b([Yy]ou|[Yy]our|Sie|Ihr|Ihre|du|dein|vy|váš|vaše|ty)\b/);
        }
    });
});

describe('the archives\' rows in Books', () => {
    const a = { host: HOST, name: 'Archiv ve Vzorově', how: 'offered' as const, zip: true, login: false, have: true, own: null, fix: 2, undoable: 1 };
    const rowOf = (over: Partial<WholeArchiveRow> = {}): WholeArchiveRow => ({ archive: a, fixAllowed: true, ownDate: '', ...over });

    it('none: nothing; the segment from the person\'s word', () => {
        expect(wholeArchivesHtml([], true)).toBe('');
        expect(wholeChoiceOf({ own: null })).toBe('default');
        expect(wholeChoiceOf({ own: { have: true, at: '', by: 'app' } })).toBe('yes');
        expect(wholeChoiceOf({ own: { have: false, at: '', by: 'terminal' } })).toBe('no');
    });

    it('a row: the segment, its facts, Fix and Undo only when allowed; disabled when the bridge is down', () => {
        const html = wholeArchivesHtml([rowOf()], true);
        const opts = [...html.matchAll(/data-whole="(\w+)" aria-checked="(\w+)" tabindex="(-?\d)"/g)].map(m => [m[1], m[2], m[3]]);
        expect(opts).toEqual([['yes', 'false', '-1'], ['no', 'false', '-1'], ['default', 'true', '0']]);
        expect(html).toContain('role="radiogroup" aria-label="Whole book to download: Archiv ve Vzorově"');
        expect(html).toMatch(/data-whole-act="fix">Fix the archive(&#39;|&#x27;|')s tasks \(2\)</);
        expect(html).toMatch(/data-whole-act="undo">Undo the fix \(1\)</);
        expect(html).toContain('The archive offers the whole book at once (one ZIP file).');
        // No mark on a bridge action.
        expect(html).not.toMatch(/research-open-mark|ai-badge/);
        expect(wholeArchivesHtml([rowOf({ fixAllowed: false })], true)).not.toContain('data-whole-act');
        const down = wholeArchivesHtml([rowOf()], false);
        expect((down.match(/<button /g) ?? []).length).toBe((down.match(/<button [^>]* disabled>/g) ?? []).length);
    });

    it('a preview: what changes, what remains, Cancel and Fix (N); escaped', () => {
        const preview = {
            archive: HOST, have: true, stamp: 'S1', undoable: [],
            changes: [{ task: 'T0011', book: 'B0009', to: 'whole' as const, by: 'words' as const, was: '<b>old</b>', text: 'new' }],
            left: [{ task: 'T0013', book: 'B0009', why: 'images-unknown' }],
        };
        const html = wholeArchivesHtml([rowOf({ fix: { phase: 'preview', preview }, bookTitle: () => 'Matrika <9>' })], true);
        expect(html).not.toContain('data-whole-act="fix"');
        expect(html).toMatch(/waiting-audit__preview-title[^>]*>What changes · 1 task</);
        expect(html).toContain('<b>T0011</b> · Matrika &lt;9&gt; → whole book at once');
        expect(html).toContain('Now:</span> &lt;b&gt;old&lt;/b&gt;');
        expect(html).toMatch(/waiting-audit__chg--left[\s\S]*T0013/);
        expect(html).toMatch(/data-whole-act="apply">Fix \(1\)</);
        const busy = wholeArchivesHtml([rowOf({ fix: { phase: 'busy', preview } })], true);
        expect(busy).toContain('data-whole-act="apply" disabled');
        expect(busy).toContain('data-whole-act="cancel" disabled');
    });
});
