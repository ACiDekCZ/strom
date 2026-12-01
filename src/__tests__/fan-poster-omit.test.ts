/**
 * "Leave out the living" in the fan poster (spec 151 P2, story 4): over the
 * sample tree, a living focus's centre and every living person's sector are
 * empty outlines without any text, the title and the footer name nobody in
 * the focus's place, in every language of the output. The poster dialog
 * (export-image-ui) builds it the same way: the data with blank stand-ins,
 * the kept people without the living, the focus blank when it is living.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { getDemoTree } from '../demo-tree.js';
import { applyLivingPrivacy, protectedPersonIds } from '../privacy.js';
import { buildFanModel, buildFanPosterSvg, fanPosterGeometry } from '../fan-chart.js';
import { estimateFanMeasure } from '../fan-labels.js';
import { escapeXml, posterViewLabel, PosterView } from '../export-image.js';
import { getStringsForLang, setLanguage, Language } from '../strings.js';
import type { PersonId, StromData } from '../types.js';

const YEAR = 2026;
const LANGS: Language[] = ['en', 'cs', 'de', 'pl'];
/** "Living person" in every language the app speaks. */
const LIVING_WORDS = LANGS.map(l => getStringsForLang(l).fan.living);

afterEach(() => setLanguage('en'));

function omitPoster(focus: string, colorMode: 'gender' | 'rod') {
    const full = getDemoTree();
    const living = new Set<string>(protectedPersonIds(full, YEAR));
    const data: StromData = applyLivingPrivacy(full, 'omit', YEAR, { keepDeceasedSources: true, omitAsBlank: true });
    const model = buildFanModel(data, focus as PersonId, { generations: 4, shape: 'two', descGenerations: 3 })!;
    const keepOnly = new Set((Object.keys(data.persons) as PersonId[]).filter(id => !living.has(id)));
    const blankFocus = living.has(focus);
    const view: PosterView = { mode: 'fan', fanTwoWay: true, fanGenerations: 4, fanDescGenerations: 3 };
    const meta = { treeName: 'Sample', viewLabel: posterViewLabel(view, blankFocus ? null : 'X'), dateLabel: '1. 12. 2026' };
    const opts = { esc: escapeXml, editable: false, addParentLabel: '', colorMode, measure: estimateFanMeasure, keepOnly, ...(blankFocus ? { blankFocus } : {}) };
    return { full, living, model, svg: buildFanPosterSvg(model, opts, meta), geom: fanPosterGeometry(model, meta, opts) };
}

/** Every text the SVG shows (text nodes and tooltips). */
function texts(svg: string): string[] {
    return [...svg.matchAll(/>([^<>]+)</g)].map(m => m[1].trim()).filter(Boolean);
}

describe('fan poster under "Leave out the living" (spec 151 P2)', () => {
    for (const lang of LANGS) {
        for (const colorMode of ['gender', 'rod'] as const) {
            it(`a living focus (${lang}, ${colorMode}): its centre and the living's sectors empty, no name anywhere`, () => {
                setLanguage(lang);
                // Daniel is living, with deceased parents and living children and partner.
                const { full, living, model, svg } = omitPoster('demo_daniel', colorMode);
                expect(living.has('demo_daniel')).toBe(true);
                expect(model.desc.some(s => s.person && living.has(s.person.id))).toBe(true);
                const shown = texts(svg).join('\n');
                for (const id of living) {
                    const p = full.persons[id as PersonId];
                    expect(shown, p.firstName).not.toMatch(new RegExp(`\\b${p.firstName}\\b`));
                    expect(svg).not.toContain(`data-fan-person="${id}"`);
                }
                for (const word of LIVING_WORDS) expect(shown).not.toContain(word);
                // The centre: an empty dashed outline, nothing of the person.
                expect(svg).toMatch(/<g class="fan-focus fan-focus--off" data-fan-key="f" data-fan-kind="focus" aria-hidden="true" pointer-events="none"><circle class="fan-empty-edge" cx="0" cy="0" r="56" fill="none" stroke-dasharray="4 3"[^>]*\/><\/g>/);
                expect(svg).not.toContain('<circle class="fan-focus-disc"');
                expect(svg).not.toContain('#1 ·');
                // The living descendants' places kept as outlines; the outlines get their colour.
                expect(svg).toContain('fan-sector--off');
                expect(svg).toContain('.fan-empty-edge{stroke:');
                // The deceased are named as always.
                expect(shown).toContain('Martin');
                // The title without a name, the footer too.
                const S = getStringsForLang(lang);
                expect(svg).toContain(`>${escapeXml(S.fan.posterTitleNoName(true))}</text>`);
                expect(svg).toContain(escapeXml(S.poster.viewFanTwoWayNoName(4, 3)));
            });
        }
    }

    it('a deceased focus keeps its centre and its name; only the living are left out', () => {
        setLanguage('en');
        const { living, svg } = omitPoster('demo_martin', 'gender');
        expect(living.has('demo_martin')).toBe(false);
        expect(svg).toContain('data-fan-person="demo_martin"');
        expect(svg).toContain('fan-focus-disc');
        expect(svg).not.toContain('fan-focus--off');
        expect(svg).toContain('>Martin Berg · ancestors and descendants</text>');
        expect(texts(svg).join('\n')).not.toMatch(/\b(Daniel|Julia|Adam|Nora)\b/);
    });

    it('the poster keeps its size with the centre blank (the same layout, only the text goes)', () => {
        setLanguage('en');
        const { geom, svg } = omitPoster('demo_daniel', 'gender');
        expect(svg).toContain(`width="${geom.width.toFixed(2)}" height="${geom.height.toFixed(2)}"`);
    });
});

describe('the poster footer\'s view label without the focus\'s name (spec 151 P2)', () => {
    const views: PosterView[] = [
        { mode: 'family', depthUp: 3, depthDown: 2 },
        { mode: 'descendants' },
        { mode: 'fan', fanGenerations: 5 },
        { mode: 'fan', fanTwoWay: true, fanGenerations: 4, fanDescGenerations: 3 },
        { mode: 'timeline' },
    ];
    for (const lang of LANGS) {
        it(`names the focus when given, nobody when left out (${lang})`, () => {
            setLanguage(lang);
            for (const v of views) {
                expect(posterViewLabel(v, 'Jan Novák'), v.mode).toContain('Jan Novák');
                const anon = posterViewLabel(v, null);
                expect(anon.length, v.mode).toBeGreaterThan(0);
                for (const word of LIVING_WORDS) expect(anon).not.toContain(word);
                expect(anon).not.toContain('Jan');
            }
        });
    }
});
