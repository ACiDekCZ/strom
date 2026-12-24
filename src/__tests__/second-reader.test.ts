/** The second reader of the scans (spec 193): the data from the bridge, the write's body and the sentences. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    excerptImages, imageNumber, sanitizeReaders, sanitizeSecondReader, secondReaderBody, secondReaderChoices,
    secondReaderDefault, secondReaderSame, type ImageReading, type ReadersImage,
} from '../second-reader.js';
import { imageLine, readersNames, readersResult, readersSentence, readersSummary, readingLine } from '../second-reader-text.js';
import { sanitizeReadChoices } from '../read-choices.js';
import { getReaders } from '../readers-read.js';
import { postSecondReader } from '../research-runs-write.js';
import { setLanguage } from '../strings.js';

const agent = (id: string, name: string, more: object = {}): object => ({
    id, name, ready: true, models: [{ id: '', name: '' }, { id: 'opus', name: 'Opus' }], efforts: ['low', 'high'], ...more,
});
const claude = { agent: 'claude', model: 'opus', effort: 'high' };
const codex = { agent: 'codex', model: '', effort: 'high' };
const image = (n: number, readings: ImageReading[], more: Partial<ReadersImage> = {}): ReadersImage =>
    ({ media: `M${n}`, label: `image ${n}`, readings, ...more });
const first: ImageReading = { at: '2026-12-20', kind: 'first', agent: 'claude', name: 'Claude Code', model: 'opus', modelName: 'Opus 5.5', effort: 'high' };
const blind: ImageReading = { at: '2026-12-20', kind: 'blind', agent: 'codex', name: 'Codex', model: '', effort: 'high' };

beforeEach(() => setLanguage('en'));
afterEach(() => { vi.unstubAllGlobals(); setLanguage('en'); });

describe('the setting', () => {
    it('keeps what is known, drops the rest', () => {
        expect(sanitizeSecondReader({
            mode: 'smart', verify: 'always', reader: codex, first: claude, from: 'tree', held: { why: 'limit', resets: '2026-12-24T18:00:00Z' },
        })).toEqual({ mode: 'smart', verify: 'always', reader: codex, first: claude, from: 'tree', held: { why: 'limit', resets: '2026-12-24T18:00:00Z' } });
        expect(sanitizeSecondReader({ mode: 'later', verify: 'x', reader: { agent: '<b>' }, held: { why: 'A B' } })).toEqual({ mode: 'off', from: 'computer' });
        for (const v of [null, [], 'off', {}, { mode: 1 }]) expect(sanitizeSecondReader(v)).toBeNull();
    });

    it('offers no agent missing here but the chosen one', () => {
        const choices = sanitizeReadChoices({
            agents: [agent('claude', 'Claude Code'), agent('codex', 'Codex', { ready: false, why: 'missing' }), agent('grok', 'Grok', { ready: false, why: 'missing' })],
            default: [claude, codex],
        }, true)!;
        const ids = (reader?: typeof codex): string[] | undefined => secondReaderChoices({
            accepts: { read: { choices } }, work: { secondReader: { mode: 'off', from: 'computer', ...(reader ? { reader } : {}) } },
        })?.agents.map(a => a.id);
        expect(ids()).toEqual(['claude']);
        expect(ids(codex)).toEqual(['claude', 'codex']);
        expect(secondReaderChoices({})).toBeNull();
        expect(secondReaderDefault(choices, 'codex')).toEqual(choices.default[1]);
        expect(secondReaderDefault(choices, 'claude')?.agent).toBe('claude');
    });

    it('takes the offer of the setting itself when the reading does not say one', () => {
        const sr = sanitizeSecondReader({ mode: 'off', first: claude, agents: [agent('claude', 'Claude Code'), agent('codex', 'Codex')] })!;
        expect(secondReaderChoices({ work: { secondReader: sr } })?.agents.map(a => a.id)).toEqual(['claude', 'codex']);
    });

    it('knows the same agent and model', () => {
        expect(secondReaderSame({ reader: { ...claude, effort: 'low' }, first: claude })).toBe(true);
        expect(secondReaderSame({ reader: codex, first: claude })).toBe(false);
        expect(secondReaderSame({ first: claude })).toBe(false);
    });

    it('writes only what changes; without where only turning off', () => {
        expect(secondReaderBody({ mode: 'smart', agent: 'codex', for: 'all' })).toEqual({ mode: 'smart', agent: 'codex', for: 'all' });
        expect(secondReaderBody({ agent: 'codex', model: '', for: 'tree' })).toEqual({ agent: 'codex', model: '', for: 'tree' });
        expect(secondReaderBody({ mode: 'off' })).toEqual({ mode: 'off' });
        expect(secondReaderBody({ mode: 'always' })).toBeNull();
        expect(secondReaderBody({ for: 'tree' })).toBeNull();
        expect(secondReaderBody({ agent: 'a b', for: 'all' })).toBeNull();
    });
});

describe('the requests', () => {
    const answer = (status: number, body: object): ReturnType<typeof vi.fn> => {
        const f = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
        vi.stubGlobal('fetch', f);
        return f;
    };

    it('POST settings/second-reader answers the setting; a refusal says why', async () => {
        const f = answer(200, { secondReader: { mode: 'always', reader: codex, from: 'computer' } });
        const ok = await postSecondReader('http://127.0.0.1:1/t', { mode: 'always', for: 'all' });
        expect(ok.ok && ok.secondReader?.mode).toBe('always');
        expect(String(f.mock.calls[0][0])).toContain('/settings/second-reader');
        answer(409, { error: 'settings.second.ready', why: 'auth' });
        expect(await postSecondReader('http://127.0.0.1:1/t', { agent: 'codex', for: 'all' })).toMatchObject({ ok: false, agentWhy: { why: 'auth' } });
        answer(409, { error: 'settings.second.archive' });
        expect(await postSecondReader('http://127.0.0.1:1/t', { mode: 'off' })).toMatchObject({ ok: false, code: 'archive' });
    });

    it('sends nothing that is not a request', async () => {
        const f = answer(200, {});
        expect((await postSecondReader('http://127.0.0.1:1/t', { mode: 'always' })).ok).toBe(false);
        expect((await getReaders('http://127.0.0.1:1/t', { source: 'S1&x=1' })).ok).toBe(false);
        expect(f).not.toHaveBeenCalled();
    });

    it('GET readers by a source', async () => {
        const f = answer(200, { images: [{ media: 'M1', label: 'image 1', readings: [] }] });
        const r = await getReaders('http://127.0.0.1:1/t', { source: 'S12' });
        expect(r.ok && r.readers.images).toHaveLength(1);
        expect(String(f.mock.calls[0][0])).toContain('readers?source=S12');
    });
});

describe('who read an image', () => {
    it('keeps what the research said and guesses nothing', () => {
        const r = sanitizeReaders({
            more: true,
            images: [
                { media: 'M1', label: 'image 118', clips: ['abc', '<x>'], second: { state: 'skipped', why: 'limit' },
                    readings: [{ at: 'x', kind: 'first' }, { kind: 'third', agent: 'codex' }, { at: '2026-12-20', kind: 'blind', agent: 'codex', model: '' }] },
                { media: 'M1', readings: [] }, { media: '../x' }, null,
            ],
        })!;
        expect(r).toEqual({
            more: true,
            images: [{ media: 'M1', label: 'image 118', clips: ['abc'], second: { state: 'skipped', why: 'limit' },
                readings: [{ at: '', kind: 'first' }, { at: '2026-12-20', kind: 'blind', agent: 'codex', name: 'codex', model: '' }] }],
        });
        expect(sanitizeReaders({})).toBeNull();
    });

    it('says who read it and how it ended', () => {
        const both = image(1, [first, blind], { second: { state: 'differs', why: '' } });
        expect(readersSentence(both, null)).toBe('Read by Claude Code (Opus 5.5, higher), independently by Codex (higher) · The readings differ; a conflict to check was made.');
        expect(readersSentence(both, null, { short: true })).toBe('Read by Claude Code, independently by Codex · The readings differ.');
        expect(readersSentence(image(1, [{ at: '', kind: 'first' }]), null)).toBe('Read by unknown reader');
        expect(readersSentence(image(1, []), null)).toBe('');
        expect(readersResult({ second: { state: 'skipped', why: 'limit' } })).toBe('The extra check did not run: the agent’s limit.');
        setLanguage('cs');
        expect(readersSentence(both, null, { shortResult: true })).toContain('nezávisle Codex');
        expect(readersSummary([both, image(2, [first]), image(3, [])])).toBe('3 snímky, 1 čten i nezávisle');
    });

    it('lists an image and a reading; a day alone stays that day', () => {
        const day = (d: Date): string => `${d.getDate()}/${d.getMonth() + 1}`;
        expect(imageLine(image(1, [first, blind], { second: { state: 'agrees', why: '' } }))).toBe('Claude Code, independently Codex · they agree');
        expect(imageLine(image(1, []))).toBe('nobody read it');
        expect(readingLine(first, null, day)).toBe('20/12 · first reading · Claude Code · Opus 5.5 · higher');
        expect(readingLine(blind, null, day)).toBe('20/12 · independent reading · Codex · model as the agent is set · higher');
        expect(readingLine({ at: '', kind: 'first' }, null, day)).toBe('first reading · reader not given');
    });

    it('of an archive says only that it was read and when; elsewhere the reader is unknown', () => {
        const when = (d: Date): string => `${d.getDate()}/${d.getMonth() + 1}`;
        const one = image(1, [{ at: '2026-12-20', kind: 'first' }]);
        const both = image(2, [{ at: '2026-12-20', kind: 'first' }, { at: '2026-12-21', kind: 'blind' }]);
        const undated = image(3, [{ at: '', kind: 'first' }]);
        expect([one, both, undated].map(i => readersSentence(i, null, { when }))).toEqual(['Read on 20/12', 'Read on 20/12, independently on 21/12', 'Read']);
        expect([one, both, undated].map(i => readersNames(i, null, { when }))).toEqual(['20/12', '20/12, independently 21/12', 'date not given']);
        expect(imageLine(one, when)).toBe('read on 20/12');
        expect(imageLine(image(4, []), when)).toBe('nobody read it');
        expect(readingLine(one.readings[0], null, when, true)).toBe('20/12 · first reading');
        // A reader given is said; without `when` nothing changes.
        expect(readersSentence(image(5, [first]), null, { when })).toBe('Read by Claude Code (Opus 5.5, higher)');
        expect(readersSentence(one, null)).toBe('Read by unknown reader');
        setLanguage('cs');
        expect(readersSentence(both, null, { when })).toBe('Čteno 20/12, nezávisle 21/12');
    });

    it('gives an excerpt its image only when it is sure', () => {
        const images = [image(11, []), image(118, []), image(12, [], { clips: ['c1'] })];
        const of = (e: object, list = images, more = false): string | undefined => excerptImages(list, [e], more)[0]?.media;
        expect(of({ clip: 'c1' })).toBe('M12');
        expect(of({ caption: 'Register, image 118' })).toBe('M118');
        expect(of({ caption: 'Register 11, page 118' })).toBeUndefined();
        expect(of({ caption: 'image 11 and image 118' })).toBeUndefined();
        expect(of({}, [images[0]])).toBe('M11');
        expect(of({}, [images[0]], true)).toBeUndefined();
        expect(imageNumber('scan-12.jpg')).toBe('');
    });
});
