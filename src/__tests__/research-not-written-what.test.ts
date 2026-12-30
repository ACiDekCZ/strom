/**
 * What a not-written change is about (spec 195 §3): the research's new kinds
 * with `gone` / `pick` — a story (`story.changed`, `story.gone`), a source's
 * author (`source.author`), archive (`source.archive`) and note (`source.note`), an attachment's
 * details (`media.edit`, `params.fields`) — name it in the row before the
 * reason, in four languages; the reason itself keeps its meaning (`gone`:
 * nothing deleted, only noted; `pick`: choose in the research). Any other
 * kind keeps today's row. Invented data.
 */

import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { sanitizeSyncReply, SYNC_NW_CODES_FEATURE } from '../research-link.js';
import { replyNotWritten } from '../research-sync.js';
import { pairNotWritten, NotWrittenItem, PairedNotWritten } from '../research-changes.js';
import { getStringsForLang, setLanguage } from '../strings.js';
import type { StromData } from '../types.js';

const person = (id: string, firstName: string, lastName: string, gender: string, refn: string) => ({
    id, firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], refn,
});
const tree = {
    persons: {
        p1: person('p1', 'Radoslava', 'Brambůrková', 'female', 'P0001'),
        p2: person('p2', 'Zbyhněv', 'Brambůrek', 'male', 'P0002'),
        p3: person('p3', 'Hostivít', 'Brambůrek', 'male', 'P0003'),
    },
    partnerships: { u1: { id: 'u1', person1Id: 'p1', person2Id: 'p2', childIds: ['p3'], status: 'married', researchId: 'F0001' } },
    sources: { s1: { id: 's1', title: 'Matrika N 1850–1860', refn: 'S0001' } },
} as unknown as StromData;

/** As a send's answer carries them (research 195 U3/U4, `ZADANI_VYZKUM_sync-odebrane.md` §2). */
const answer = {
    ok: true, inbox: false, changes: 0, applied: 0, intake: 'R20261218101500123-a1b2',
    notWritten: [
        { kind: 'story.changed', why: 'pick', code: 'pick', params: { person: 'P0003' } },
        { kind: 'story.gone', why: 'report', code: 'gone', params: { family: 'F0001' } },
        { kind: 'source.author', why: 'pick', code: 'pick', params: { source: 'S0001' } },
        { kind: 'source.author', why: 'report', code: 'gone', params: { source: 'S0001' } },
        { kind: 'source.archive', why: 'report', code: 'gone', params: { source: 'S0001' } },
        { kind: 'media.edit', why: 'report', code: 'gone', params: { person: 'P0003', record: 'I0042', fields: 'title,date', note: '2' } },
        { kind: 'media.edit', why: 'report', code: 'gone', params: { person: 'P0003', record: 'I0043', fields: 'note' } },
        { kind: 'media.edit', why: 'report', code: 'gone', params: { person: 'P0003', record: 'I0044' } },
        { kind: 'some.futureKind', why: 'report', code: 'gone', params: { person: 'P0003' } },
        { kind: 'source.note', why: 'pick', code: 'pick', params: { source: 'S0001' } },
        { kind: 'source.note', why: 'report', code: 'gone', params: { source: 'S0001', note: '2' } },
    ],
};

/** The words per language: each kind, the fields of a file. */
const words = {
    en: { story: 'Story', author: 'Source author', archive: 'Source archive', sourceNote: 'Source note',
        two: 'Attachment details (title, date)', one: 'Attachment detail (note)', none: 'Attachment details' },
    cs: { story: 'Vyprávění', author: 'Autor pramene', archive: 'Archiv pramene', sourceNote: 'Poznámka pramene',
        two: 'Údaje přílohy (název, datum)', one: 'Údaj přílohy (poznámka)', none: 'Údaje přílohy' },
    de: { story: 'Erzählung', author: 'Autor der Quelle', archive: 'Archiv der Quelle', sourceNote: 'Notiz zur Quelle',
        two: 'Angaben des Anhangs (Titel, Datum)', one: 'Angabe des Anhangs (Notiz)', none: 'Angaben des Anhangs' },
    pl: { story: 'Opowieść', author: 'Autor źródła', archive: 'Archiwum źródła', sourceNote: 'Notatka źródła',
        two: 'Dane załącznika (tytuł, data)', one: 'Dane załącznika (notatka)', none: 'Dane załącznika' },
} as const;

describe('a not-written change says what it is about by its kind (spec 195 §3)', () => {
    let ui: typeof import('../ui/research-changes-ui.js');
    beforeAll(async () => { ui = await import('../ui/research-changes-ui.js'); }, 60000);
    afterEach(() => setLanguage('en'));

    const items = (): NotWrittenItem[] =>
        replyNotWritten(sanitizeSyncReply(answer, [SYNC_NW_CODES_FEATURE]), { written: true, codes: true, removedOn: false }).items;
    const rows = () => (pairNotWritten(items(), tree).rows as Extract<PairedNotWritten, { type: 'coded' }>[]).map(r => ui.nwRowParts(r, tree));

    it('the answer keeps the kinds and the fields of a file', () => {
        const all = items();
        expect(all.map(n => [n.kind, n.code])).toEqual([
            ['story.changed', 'pick'], ['story.gone', 'gone'], ['source.author', 'pick'], ['source.author', 'gone'], ['source.archive', 'gone'],
            ['media.edit', 'gone'], ['media.edit', 'gone'], ['media.edit', 'gone'], ['some.futureKind', 'gone'],
            ['source.note', 'pick'], ['source.note', 'gone']]);
        expect(all[5].params).toMatchObject({ fields: 'title,date', record: 'I0042' });
    });

    it('each kind in four languages: the row names it, the reason keeps its meaning', () => {
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            setLanguage(lang);
            const s = getStringsForLang(lang).sync;
            const w = words[lang];
            const parts = rows();
            expect(parts.map(p => p.fact), lang).toEqual([w.story, w.story, w.author, w.author, w.archive, w.two, w.one, w.none, '', w.sourceNote, w.sourceNote]);
            // The person, the couple, the source as before.
            expect(parts[0].who?.personId).toBe('p3');
            expect(parts[1].who?.personId).toBe('p2');
            expect(parts[2].source).toEqual({ id: 's1', title: 'Matrika N 1850–1860' });
            expect(parts[4].source).toEqual({ id: 's1', title: 'Matrika N 1850–1860' });
            expect(parts[10].source).toEqual({ id: 's1', title: 'Matrika N 1850–1860' });
            // gone: nothing deleted, only noted; pick: choose in the research — unchanged by the kind.
            const why = items().map(n => ui.nwReason(n));
            expect(why, lang).toEqual([s.notWrittenPick, s.nw.gone, s.notWrittenPick, s.nw.gone, s.nw.gone, s.nw.gone, s.nw.gone, s.nw.gone, s.nw.gone, s.notWrittenPick, s.nw.gone]);
        }
    });

    it('an unknown kind, or a known kind with another code: today\'s row', () => {
        const item = (kind: string, code: string, params: Record<string, string> = {}): NotWrittenItem => ({ person: '', fact: '', why: '', kind, code, params });
        expect(ui.nwWhatText(item('some.futureKind', 'gone'))).toBe('');
        expect(ui.nwWhatText(item('note.gone', 'gone'))).toBe('');
        expect(ui.nwWhatText({ person: '', fact: '', why: 'pick', kind: 'story.changed' })).toBe('');
        // A file that could not be read keeps its own words (spec 108), its name in the row.
        expect(ui.nwWhatText(item('media.edit', 'media.unreadable', { name: 'svatba.jpg', part: 'text' }))).toBe('');
        // Fields the app does not know are left out; each once.
        expect(ui.nwWhatText(item('media.edit', 'gone', { fields: 'orient,date,date' }))).toBe('Attachment detail (date)');
        // An unknown kind with a fact: the fact, as before.
        const [row] = pairNotWritten([{ ...item('some.futureKind', 'gone'), person: 'P0003', fact: 'BIRT' }], tree).rows as Extract<PairedNotWritten, { type: 'coded' }>[];
        expect(ui.nwRowParts(row, tree).fact).toBe('Birth');
    });
});
