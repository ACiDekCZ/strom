/**
 * A research's version taken on a phone in short parts (spec 160 K6.1, K6.4):
 * the fingerprint and the matched ids are those of the work done at once, and
 * no part holds the page for long (against the machine's speed, perf-budget).
 */
import { describe, it, expect } from 'vitest';
import { contentFingerprint, contentFingerprintSteps, readResearchHeader, researchFamilyPartners, researchFamilyPartnersSteps, stabilizeIds, stabilizeIdsSteps } from '../research-link.js';
import { findImageRefs, findImageRefsSteps, findNamedFileShas, findNamedFileShasSteps } from '../research-image-refs.js';
import { convertToStrom, convertToStromSteps, parseGedcom, parseGedcomSteps } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { runInParts } from '../ui/in-parts.js';
import { syntheticTree } from './helpers/synthetic-tree.js';
import { calibrationWorkload, normalizedMs, CAP_FACTOR } from './helpers/perf-budget.js';
import { migrateData, migrateDataSteps } from '../data.js';
import { baseCopy, baseCopySteps } from '../research-changes.js';
import { imageLengthMark } from '../image-meta.js';
import type { StromData } from '../types.js';

function tree(persons: number): StromData {
    const { data } = syntheticTree({ persons });
    Object.values(data.persons).forEach((p, i) => { if (i % 11) p.refn = `P${i}`; });
    return data;
}
/** The fingerprint by its description: the JSON text of the parts at once, two FNV-1a over it. */
function atOnce(data: StromData): string {
    const text = JSON.stringify([data.persons, data.partnerships, data.sources ?? null, data.places ?? null, null]);
    const hash = (basis: number): string => {
        let h = basis;
        for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
        return (h >>> 0).toString(36);
    };
    return `v2-${text.length.toString(36)}-${hash(0x811c9dc5)}-${hash(0x01000193)}`;
}
/** The tree's file as a bridge sends it: each fifth person's image by its hash, some files by their name alone. */
function asSent(text: string): string {
    let n = 0;
    return text.replace(/\n1 SEX /g, m => {
        n++;
        const sha = n.toString(16).padStart(64, '0');
        return (n % 5 ? '' : `\n1 OBJE\n2 FILE strom-image:${sha}\n3 _MIME image/png\n3 _WIDTH 40`)
            + (n % 7 ? '' : `\n1 OBJE\n2 FILE scan ${n}.pdf\n2 _STROM_SHA ${sha}`) + m;
    });
}
/** Runs to the end; the longest part (ms) of the steps, each a place where the page may be let go. */
function longest<T>(steps: Generator<unknown, T, void>): { out: T; ms: number; parts: number } {
    let ms = 0;
    let parts = 0;
    for (;;) {
        const t = performance.now();
        const r = steps.next();
        ms = Math.max(ms, performance.now() - t);
        parts++;
        if (r.done) return { out: r.value, ms, parts };
    }
}

describe('a version of the research taken in parts', () => {
    it('gives what the work at once gives', async () => {
        const data = tree(1200);
        // Undefined fields, emoji and other scripts, and record names JSON escapes.
        const first = Object.values(data.persons)[3];
        (first as { note?: unknown }).note = undefined;
        first.firstName = 'Žofie 🌳 家 "x" \u2028';
        const pause = async (): Promise<void> => undefined;
        const fp = await runInParts(contentFingerprintSteps(data), { sliceMs: 0, pause });
        expect(fp).toBe(contentFingerprint(data));
        expect(fp).toBe(atOnce(data));

        const text = exportToGedcom(data, 'x').content;
        const next = convertToStrom(parseGedcom(text)).data;
        const matched = stabilizeIds(next, data);
        expect(await runInParts(stabilizeIdsSteps(next, data), { sliceMs: 0, pause })).toEqual(matched);
        // People keep their ids by the research's numbers.
        expect(Object.keys(matched.persons).filter(id => data.persons[id as keyof typeof data.persons]).length).toBeGreaterThan(1000);

        const read = structuredClone(matched);
        expect(await runInParts(migrateDataSteps(structuredClone(read)), { sliceMs: 0, pause })).toEqual(migrateData(structuredClone(read)));

        // The copy kept as the research's version: the same text, long images by their length.
        first.photo = `data:image/jpeg;base64,${'A'.repeat(4000)}`;
        const copy = await runInParts(baseCopySteps(data), { sliceMs: 0, pause });
        expect(JSON.stringify(copy)).toBe(JSON.stringify(baseCopy(data)));
        expect(copy.persons).toEqual(JSON.parse(JSON.stringify(data.persons, (_k, v) => typeof v === 'string' ? imageLengthMark(v, 256) ?? v : v)));
        expect(copy.persons[first.id].photo).toMatch(/^img:/);
    });

    it('reads the images, files and couples of the file in steps as at once', () => {
        const text = asSent(exportToGedcom(tree(1200), 'x').content);
        const refs = longest(findImageRefsSteps(text)).out;
        expect(refs).toHaveLength(240);
        expect(refs[0]).toMatchObject({ mime: 'image/png', width: 40 });
        expect(refs).toEqual(findImageRefs(text));
        const files = longest(findNamedFileShasSteps(text)).out;
        expect(files).toHaveLength(171);
        expect(files).toEqual(findNamedFileShas(text));
        const partners = longest(researchFamilyPartnersSteps(text)).out;
        expect(partners.size).toBeGreaterThan(100);
        expect(partners).toEqual(researchFamilyPartners(text));
    });

    it('reads the header from the first record alone', () => {
        const head = '0 HEAD\n1 SOUR STROM-RESEARCH\n1 _STROM_TREE a1b2c3d4-0000-4000-8000-000000000001\n1 NOTE Rod 0 Novákových\n2 CONT 0 not a record';
        for (const eol of ['\n', '\r\n', '\r']) {
            for (const start of ['', '\ufeff', eol, `  ${eol}`]) {
                const alone = start + head.replace(/\n/g, eol);
                const own = readResearchHeader(alone);
                expect(own.name).toBe('Rod 0 Novákových');
                expect(readResearchHeader(`${alone}${eol}0 @I1@ INDI${eol}1 SOUR other${eol}1 NOTE other`)).toEqual(own);
                expect(readResearchHeader(`${alone}${eol}${eol}  0 TRLR`)).toEqual(own);
            }
        }
        expect(readResearchHeader('')).toEqual(readResearchHeader('0 @I1@ INDI\n0 HEAD\n1 SOUR STROM-RESEARCH'));
    });

    it('no part of a large version holds the page for long', { timeout: 60_000 }, () => {
        const data = tree(5000);
        const text = exportToGedcom(data, 'x').content;
        const sent = asSent(text);
        // On the reference machine at rest; a phone is about four times slower (K6.1: at most 200 ms).
        const BUDGET_MS = 50;
        const ROUNDS = 6;
        const REFERENCE_MS = 40;
        const calibrate = (): number => { const t = performance.now(); calibrationWorkload(ROUNDS); return performance.now() - t; };
        const best: Record<string, number> = {};
        for (let i = 0; i < 4; i++) {
            const parse = longest(parseGedcomSteps(text));
            const convert = longest(convertToStromSteps(parse.out));
            const match = longest(stabilizeIdsSteps(convert.out.data, data));
            const print = longest(contentFingerprintSteps(match.out));
            const migrate = longest(migrateDataSteps(match.out));
            const copy = longest(baseCopySteps(migrate.out));
            const partners = longest(researchFamilyPartnersSteps(sent));
            const images = longest(findImageRefsSteps(sent));
            const files = longest(findNamedFileShasSteps(sent));
            const cal = calibrate();
            for (const [name, r] of Object.entries({ parse, convert, match, print, migrate, copy, partners, images, files })) {
                expect(r.parts, name).toBeGreaterThan(5);
                best[name] = Math.min(best[name] ?? Infinity, normalizedMs(r.ms, cal, REFERENCE_MS));
            }
        }
        expect(CAP_FACTOR).toBeGreaterThan(1);
        for (const [name, ms] of Object.entries(best)) expect(ms, name).toBeLessThan(BUDGET_MS);
        console.info('longest part (ms):', JSON.stringify(best));
    });
});
