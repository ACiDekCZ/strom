/**
 * A note, a transcript and a picture under a citation of another program's
 * file (spec 214): the note is the source entry's, the picture is offered with
 * the files to attach, the transcript is counted, "Back to {prog}" gives all
 * of it back as written. Invented people (test/fixtures/gedcom/paf-citation-media.ged).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { migrateData } from '../data.js';
import { applyLivingPrivacy, CONTENT_PRESETS } from '../privacy.js';
import { attachGedcomMediaFile, matchGedcomMediaFiles } from '../ged-media-attach.js';
import { citeNoteText, joinCiteNote, noteWithoutCite } from '../import-origin.js';
import { mediaSourceIds, treeMedia } from '../media.js';
import { Source, StromData } from '../types.js';

const FILE = readFileSync(join(process.cwd(), 'test', 'fixtures', 'gedcom', 'paf-citation-media.ged'), 'utf-8');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const convert = (text: string) => convertToStrom(parseGedcom(text), { importOrigin: { at: '2026-11-08', file: 'x.ged', encoding: 'utf-8' } });
const backTo = (data: StromData): string => exportToGedcom(applyLivingPrivacy(data, 'full', 2026, { keepDeceasedSources: true }), 'x',
    { content: CONTENT_PRESETS.back, origins: true, backTo: data.imports![0].id }).content;
const all = (data: StromData): Source[] => Object.values(data.sources ?? {}) as Source[];
/** The lines under each citation of the file, by the citation's order; its structures sorted (Strom writes DATA first). */
const citations = (ged: string): string[] => {
    const out: string[][] = [];
    let open = 0;
    for (const line of ged.replace(/\r/g, '').split('\n')) {
        const level = parseInt(line, 10);
        if (open && level <= open) open = 0;
        if (open) out[out.length - 1].push(line);
        if (/^[1-9] SOUR @/.test(line)) { open = level; out.push([]); }
    }
    return out.map(l => l.join('\n').split(/\n(?=3 )/).sort().join('\n'));
};
const ged = (birt: string[], records: string[] = []): string => ['0 HEAD', '1 SOUR PAF', '1 CHAR UTF-8', '0 @I1@ INDI', '1 NAME Jan /Vzor/', '1 SEX M',
    '1 BIRT', '2 DATE 1800', '2 SOUR @S1@', ...birt, '1 DEAT', '2 DATE 1870', '2 SOUR @S1@', '0 @S1@ SOUR', '1 TITL Matrika Lhota', '1 NOTE Kniha je v archivu', ...records, '0 TRLR'].join('\n');
const readers = { portrait: async () => PNG, image: async () => PNG, raw: async () => PNG };
const image = (name: string): File => new File(['x'], name, { type: 'image/jpeg' });

describe('citations of another program (spec 214)', () => {
    it('takes the note and offers the picture at the entry each citation is', () => {
        const { data, externalMedia, stats } = convert(FILE);
        const birth = Object.values(data.persons).find(p => p.birthSourceIds?.length)!;
        const src = data.sources![birth.birthSourceIds![0]];
        expect(src).toMatchObject({ title: 'Matrika Hrbolcov', note: 'DA, sig. 1, sn. 052', quality: 0 });
        expect(data.sources![birth.deathSourceIds![0]].note).toBe('DA, sig. 2, sn. 14');
        expect(all(data)).toHaveLength(3);
        expect(externalMedia.map(r => [r.fileName, r.personId ? 'person' : data.sources![r.sourceId!].note ?? ''])).toEqual([
            ['portret.jpg', 'person'], ['zk_n.jpg', 'DA, sig. 1, sn. 052'], ['zk_z.jpg', 'DA, sig. 2, sn. 14'], ['zk_s.jpg', '']]);
        // The transcript is counted, shown nowhere.
        expect(stats.citationTexts).toBe(1);
        expect(JSON.stringify(all(data).map(s => [s.note, s.transcript]))).not.toContain('Datum narozeni');
    });

    it('one citation at two events is one entry; the record keeps its own note', () => {
        const { data } = convert(ged(['3 NOTE list 4'], []).replace('2 DATE 1870\n2 SOUR @S1@', '2 DATE 1870\n2 SOUR @S1@\n3 NOTE list 4\n1 BURI\n2 SOUR @S1@'));
        expect(all(data).map(s => s.note).sort()).toEqual(['Kniha je v archivu', 'Kniha je v archivu\n\nlist 4']);
    });

    it('keeps the QUAY the file gives and invents none for a citation with nothing of its own', () => {
        expect(all(convert(ged(['3 QUAY 3', '3 NOTE a'])).data).find(s => s.note?.endsWith('a'))!.quality).toBe(3);
        expect(all(convert(ged([])).data)[0].quality).toBeUndefined();
    });

    it('goes back as written, with the picture attached too, and once more the same', async () => {
        const res = convert(FILE);
        const written = citations(FILE);
        const data = migrateData(res.data);
        const first = backTo(data);
        expect(citations(first)).toEqual(written);
        expect(first).not.toMatch(/^1 NOTE/m);
        for (const ref of res.externalMedia.filter(r => r.sourceId)) expect(await attachGedcomMediaFile(data, ref, image(ref.fileName), readers)).toBe('sourceFile');
        const withFiles = backTo(data);
        expect(citations(withFiles)).toEqual(written);
        expect(withFiles).not.toContain('data:image');
        const again = migrateData(convert(first).data);
        expect(citations(backTo(again))).toEqual(written);
        expect(all(again).map(s => s.note)).toEqual(all(data).map(s => s.note));
    });

    it('a shared note and a media record go under the citation in place of the pointers', () => {
        const text = ged(['3 NOTE @N1@', '3 OBJE @O1@'], ['0 @N1@ NOTE sig. 7', '1 CONT list', '1 CONC opad', '0 @O1@ OBJE', '1 FILE C:\\a\\b.jpg', '2 FORM jpg']);
        const { data, externalMedia, stats } = convert(text);
        expect(all(data).find(s => s.quality === 0)!.note).toBe('Kniha je v archivu\n\nsig. 7\nlistopad');
        expect(externalMedia).toMatchObject([{ filePath: 'C:\\a\\b.jpg' }]);
        expect(stats.skippedMedia).toBe(0);
        const back = backTo(migrateData(data));
        expect(citations(back)[0]).toBe('3 NOTE sig. 7\n4 CONT list\n4 CONC opad\n3 OBJE\n4 FILE C:\\a\\b.jpg\n5 FORM jpg');
        expect(back.match(/^0 @\S+@ SOUR/gm)).toHaveLength(1);
    });

    it('a note changed in the app goes with its record, not twice', () => {
        const data = migrateData(convert(ged(['3 NOTE list 4'])).data);
        const src = all(data).find(s => s.note?.endsWith('list 4'))!;
        src.note = 'jiná poznámka';
        const back = backTo(data);
        expect(back).toContain('1 NOTE jiná poznámka');
        expect(back).not.toContain('list 4');
        expect(back).toContain('1 NOTE Kniha je v archivu');
    });

    it('a picture inside the file is the entry\'s file; one of a kind the app does not keep is counted', () => {
        const ok = convert(ged(['3 OBJE', `4 FILE ${PNG}`]));
        const src = all(ok.data).find(s => s.quality === 0)!;
        expect(treeMedia(ok.data).map(mediaSourceIds)).toEqual([[src.id]]);
        const bad = convert(ged(['3 OBJE', '4 FILE data:image/svg+xml;base64,PHN2Zz4=']));
        expect(treeMedia(bad.data)).toHaveLength(0);
        expect(bad.stats.skippedMedia).toBe(1);
    });

    it('counts what a citation says where Strom reads none', () => {
        const { stats } = convert(ged([]).replace('2 DATE 1800', '2 DATE 1800\n2 PLAC Lhota\n3 SOUR @S1@\n4 NOTE x\n4 OBJE\n5 FILE a.jpg'));
        expect([stats.citationNotes, stats.skippedMedia]).toEqual([1, 1]);
    });

    it('its own files bring the note, the file and the kept lines back', async () => {
        const res = convert(FILE);
        const data = migrateData(res.data);
        for (const ref of res.externalMedia.filter(r => r.sourceId)) await attachGedcomMediaFile(data, ref, image(ref.fileName), readers);
        // One picture for three paths (the reader gives the same data): one file of the tree at three entries.
        expect(treeMedia(data)).toHaveLength(1);
        expect(mediaSourceIds(treeMedia(data)[0])).toHaveLength(3);
        const own = migrateData(convertToStrom(parseGedcom(exportToGedcom(data, 'x', { origins: true }).content)).data);
        expect(all(own).map(s => s.note ?? '').sort()).toEqual(all(data).map(s => s.note ?? '').sort());
        expect(mediaSourceIds(treeMedia(own)[0])).toHaveLength(3);
    });

    it('any text of a note comes back: cut anywhere, with emoji, combining marks and CJK at the cut', () => {
        let seed = 214;
        const rnd = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
        const bits = ['a', ' ', 'ř', 'e\u0301', '👩‍👩‍👧', '🇨🇿', '漢', '字', '@', 'x@y', '\n', '.'];
        for (let round = 0; round < 150; round++) {
            const text = Array.from({ length: 1 + rnd(320) }, () => bits[rnd(bits.length)]).join('').replace(/[ ]+(?=\n|$)|(?<=\n|^)[ ]+/g, '').trim() || 'a';
            // Written by another program: each line cut at any character that is no space (nor before one).
            const lines: string[] = [];
            text.split('\n').forEach((part, i) => {
                const chars = Array.from(part);
                const cuts: string[] = [''];
                chars.forEach((c, k) => {
                    if (k && c !== ' ' && chars[k - 1] !== ' ' && rnd(12) === 0) cuts.push('');
                    cuts[cuts.length - 1] += c.replace('@', '@@');
                });
                cuts.forEach((c, k) => lines.push((k ? `4 CONC ${c}` : i ? `4 CONT ${c}` : `3 NOTE ${c}`).trimEnd()));
            });
            const relevelled = lines.map(l => l.replace(/^\d/, d => String(Number(d) - 2)));
            expect(citeNoteText(relevelled)).toBe(text);
            const data = migrateData(convert(ged(lines)).data);
            const src = all(data).find(s => s.quality === 0)!;
            expect(src.note).toBe(`Kniha je v archivu\n\n${text}`);
            expect(citations(backTo(data))[0]).toBe(lines.join('\n'));
            const own = convertToStrom(parseGedcom(exportToGedcom(data, 'x', { origins: true }).content)).data;
            expect(all(own).find(s => s.quality === 0)!.note).toBe(src.note);
        }
    });

    it('takes the citation\'s note off the entry\'s only where it is a paragraph of its own', () => {
        expect(noteWithoutCite(joinCiteNote('a', 'b'), 'b')).toBe('a');
        expect(noteWithoutCite('b', 'b')).toBe('');
        expect(noteWithoutCite('b\n\nb', 'b')).toBe('b');
        expect(noteWithoutCite('a\n\nb\nPublikace: c', 'b')).toBe('a\nPublikace: c');
        expect(noteWithoutCite('ab', 'b')).toBeNull();
        expect(noteWithoutCite(undefined, 'b')).toBeNull();
        expect(noteWithoutCite('a', '')).toBeNull();
    });
});

describe('which picked file a path is (spec 214 K3.2)', () => {
    const match = (paths: string[], files: string[]) => {
        const m = matchGedcomMediaFiles(paths, files.map(f => ({ name: f.split('/').pop()!, path: f })));
        return paths.map((_, i) => m.ambiguous.includes(i) ? '?' : m.files.has(i) ? files[m.files.get(i)!] : null);
    };
    it('goes by the name, then by the folders from the end', () => {
        expect(match(['F:\\foto\\a\\1.JPG', 'F:\\foto\\b\\1.jpg', '/x/c.png'], ['moje/a/1.jpg', 'moje/b/1.jpg', 'moje/d.png'])).toEqual(['moje/a/1.jpg', 'moje/b/1.jpg', null]);
        expect(match(['F:\\k\u0159ty\\1.jpg'], ['moje/k\u0159ty'.normalize('NFD') + '/1.jpg', 'moje/x/1.jpg'])).toEqual(['moje/k\u0159ty'.normalize('NFD') + '/1.jpg']);
        expect(match(['https://a.example/foto/k%C5%99est.jpg?sig=1'], ['k\u0159est.jpg'])).toEqual(['k\u0159est.jpg']);
    });
    it('guesses nothing: one name in two folders, one file for two paths', () => {
        expect(match(['C:\\z\\1.jpg'], ['m/a/1.jpg', 'm/b/1.jpg'])).toEqual(['?']);
        expect(match(['C:\\a\\1.jpg', 'C:\\b\\1.jpg'], ['1.jpg'])).toEqual(['?', '?']);
        expect(match(['C:\\a\\1.jpg', 'C:\\b\\1.jpg'], ['m/a/1.jpg'])).toEqual(['m/a/1.jpg', null]);
        expect(match(['C:\\a\\1.jpg', 'C:\\a\\1.jpg'], ['1.jpg'])).toEqual(['1.jpg', '1.jpg']);
        expect(match(['', '..\\..\\', '%zz.jpg'], ['m/a.jpg'])).toEqual([null, null, null]);
    });
});
