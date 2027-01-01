/**
 * The work of a hand-over of a large tree, done in parts (spec 160): the same results as at once, and the
 * searches that grew with the square of the tree give what comparing each with each gave.
 */
import { describe, it, expect } from 'vitest';
import { exportToGedcom, exportToGedcomSteps } from '../ged-exporter.js';
import { qualityOnlySources } from '../citation-quality.js';
import { sourcePlaceDiffers, sourcePlaceKey } from '../source-location.js';
import { SUPPORTED_LANGUAGES } from '../strings.js';
import { carryOverMedia, carryOverMediaSteps } from '../research-link.js';
import { validateTreeData, validateTreeDataSteps } from '../validation.js';
import { buildLineages, buildLineagesSteps } from '../lineage.js';
import { runToEnd } from '../steps.js';
import { textInParts } from '../ui/research-ui.js';
import type { Source, StromData } from '../types.js';

/** A repeatable "random" sequence. */
function dice(seed: number): (n: number) => number {
    let x = seed;
    return n => {
        x = (x * 1103515245 + 12345) % 2147483648;
        return Math.floor((x / 2147483648) * n);
    };
}

function tree(count: number, seed = 7): StromData {
    const d = dice(seed);
    const persons: Record<string, unknown> = {};
    const partnerships: Record<string, unknown> = {};
    const media: Record<string, unknown> = {};
    for (let i = 0; i < count; i++) {
        persons[`p${i}`] = { id: `p${i}`, refn: `P${i}`, firstName: `Ann${i}`, lastName: ['Berg', 'Holm', 'Strand', ''][d(4)], gender: i % 2 ? 'female' : 'male',
            birthDate: String(1700 + Math.floor(i / 4) + d(5)), isPlaceholder: false, partnerships: [] as string[], parentIds: [] as string[], childIds: [] as string[] };
    }
    const at = (id: string): { partnerships: string[]; parentIds: string[]; childIds: string[] } => persons[id] as never;
    for (let i = 0; i + 1 < count; i += 2) {
        const id = `u${i}`;
        const childIds: string[] = [];
        for (let k = 0; k < 3; k++) {
            const c = `p${i + 2 + d(12)}`;
            if (!persons[c] || at(c).parentIds.length || childIds.includes(c)) continue;
            childIds.push(c);
            at(c).parentIds = [`p${i}`, `p${i + 1}`];
            at(`p${i}`).childIds.push(c);
            at(`p${i + 1}`).childIds.push(c);
        }
        partnerships[id] = { id, person1Id: `p${i}`, person2Id: `p${i + 1}`, childIds, status: 'married' };
        at(`p${i}`).partnerships.push(id);
        at(`p${i + 1}`).partnerships.push(id);
        if (d(3) === 0) media[`m${i}`] = { id: `m${i}`, name: `m${i}.jpg`, mimeType: 'image/jpeg', dataUrl: `data:image/jpeg;base64,${btoa(`picture ${d(20)}`)}`,
            places: [{ personId: `p${i}` }, ...(d(2) ? [{ personId: `p${i + 1}` }] : [])] };
    }
    return { version: 40, persons, partnerships, sources: {}, media } as unknown as StromData;
}

describe('a large tree handed over in parts', () => {
    it('the GEDCOM written in parts is the one written at once', () => {
        const data = tree(400);
        expect(runToEnd(exportToGedcomSteps(data, 'T'))).toEqual(exportToGedcom(data, 'T'));
    });

    it('a child of two couples keeps both families in the order of the couples, each once', () => {
        const data = tree(8);
        const list = data.partnerships as unknown as Record<string, { childIds: string[] }>;
        list.u2.childIds = ['p7'];
        list.u0.childIds = ['p7', 'p7'];
        list.u4.childIds = [];
        const text = exportToGedcom(data, 'T').content;
        const own = text.slice(text.indexOf('1 NAME Ann7')).split('\n0 ')[0];
        const couples = text.split('\n').filter(l => / FAM$/.test(l)).map(l => l.split(' ')[1]);
        expect(own.split('\n').filter(l => l.startsWith('1 FAMC')).map(l => l.slice(7).trim())).toEqual([couples[0], couples[1]]);
    });

    it('checking the tree and its lineages in parts give the same', () => {
        const data = tree(300);
        expect(runToEnd(validateTreeDataSteps(data))).toEqual(validateTreeData(data));
        expect(validateTreeData(data).issues.length).toBeGreaterThan(0);
        expect(runToEnd(buildLineagesSteps(data))).toEqual(buildLineages(data));
    });

    it('the images carried over in parts are the same, each file at its people once', () => {
        const previous = tree(200);
        const next = { ...tree(200), media: Object.fromEntries(Object.entries(tree(200).media!).filter((_, i) => i % 2)) } as StromData;
        for (const base of [undefined, null, new Set<string>()]) {
            const out = runToEnd(carryOverMediaSteps(next, previous, base));
            expect(out).toEqual(carryOverMedia(next, previous, base));
            expect(out.lost).toBe(0);
            for (const a of Object.values(out.data.media!)) {
                const who = a.places.map(p => JSON.stringify(p));
                expect(new Set(who).size).toBe(who.length);
            }
        }
    });

    it('sources made only for another QUAY: as when each entry is compared with each', () => {
        const DERIVED = new Set(['id', 'title', 'folio', 'image', 'reference', 'quality', 'importId', 'originalIds']);
        const derived = (s: Source): boolean => Object.keys(s).every(k => DERIVED.has(k));
        const same = (a: Source, b: Source): boolean => !sourcePlaceDiffers(a, b)
            || SUPPORTED_LANGUAGES.some(({ code }) => sourcePlaceKey(a, code) === sourcePlaceKey(b, code));
        const origin = (s: Source): boolean => !!s.importId;
        /** The target by comparing each with each (one title: one group), chains followed. */
        const slow = (list: Source[]): Map<string, string> => {
            const out = new Map<string, string>();
            const records = list.filter(s => !derived(s));
            for (const d of list.filter(derived)) {
                const near = records.filter(r => same(r, d));
                let target: Source | undefined = near.length === 1 ? near[0] : undefined;
                if (!near.length) {
                    const root = list.find(x => derived(x) && same(x, d) && (x === d || (!!x.importId && x.importId === d.importId)
                        || (records.length > 0 && !origin(x) && !origin(d))));
                    if (root !== d) target = root;
                }
                if (target && target.quality !== d.quality) out.set(d.id, target.id);
            }
            for (const [from, to] of out) {
                let end = to;
                const seen = new Set([from]);
                while (out.has(end) && !seen.has(end)) { seen.add(end); end = out.get(end)!; }
                out.set(from, end);
            }
            return out;
        };
        let joined = 0;
        for (let seed = 1; seed <= 60; seed++) {
            const d = dice(seed);
            const list: Source[] = [];
            for (let i = 0; i < 40; i++) {
                const page = d(5);
                list.push({
                    id: `s${i}`, title: 'Register',
                    // The same page as fields, or as words of the location.
                    ...(d(3) === 0 ? { reference: sourcePlaceKey({ folio: String(page) } as Source, d(2) ? 'en' : 'cs') } : page ? { folio: String(page) } : {}),
                    ...(d(3) ? { quality: d(4) as Source['quality'] } : {}),
                    ...(d(4) === 0 ? { importId: `i${d(2)}` } : {}),
                    ...(d(6) === 0 ? { transcript: `words ${i}` } : {}),
                } as Source);
            }
            const got = qualityOnlySources(Object.fromEntries(list.map(s => [s.id, s])));
            expect(got).toEqual(slow(list));
            joined += got.size;
        }
        expect(joined).toBeGreaterThan(100);
    });

    it('the text encoded in parts is the same bytes, also cut at an emoji, a combined sign or CJK', async () => {
        const text = 'a\u{1F469}\u200D\u{1F467}e\u0301字漢\u{20BB7}z'.repeat(5);
        const whole = new Uint8Array(new TextEncoder().encode(text));
        for (let part = 1; part <= 14; part++) {
            const blob = await textInParts(text, part);
            expect(new Uint8Array(await blob.arrayBuffer())).toEqual(whole);
        }
    });
});
