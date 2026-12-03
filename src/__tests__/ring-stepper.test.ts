/**
 * The circle of kinship control (spec 164 §1): the depth stepper's markup
 * with the circle, what it adds, and its states (1, 4, all, custom, the
 * disabled ends, "no one else", the count); a click steps once.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { ringStepperHtml, ringSayText, ringValueText, wireRingStepper } from '../ui/ring-stepper.js';
import { setLanguage } from '../strings.js';

afterEach(() => setLanguage('en'));

/** The buttons of the markup: [direction, disabled]. */
const buttons = (html: string): [string, boolean][] =>
    [...html.matchAll(/<button type="button" class="depth-stepper-btn" data-ring-step="(-1|1)" aria-label="[^"]+"( disabled)?>/g)].map(m => [m[1], !!m[2]]);

describe('ringStepperHtml', () => {
    it('is the depth stepper with the circle, labelled for assistive technology', () => {
        setLanguage('cs');
        const html = ringStepperHtml({ value: 2 });
        expect(html).toBe('<span class="ring"><span class="depth-stepper"><span class="depth-stepper-label">Kruh</span>'
            + '<span class="depth-stepper-group" role="group" aria-label="Kruh">'
            + '<button type="button" class="depth-stepper-btn" data-ring-step="-1" aria-label="Menší kruh">−</button>'
            + '<span class="depth-stepper-value" aria-live="polite">2</span>'
            + '<button type="button" class="depth-stepper-btn" data-ring-step="1" aria-label="Větší kruh">+</button></span></span>'
            + '<span class="ring-say"><span class="ring-add">+ prarodiče, strýcové a tety</span></span></span>');
    });

    it('circle 1: − disabled, the closest family', () => {
        const html = ringStepperHtml({ value: 1 });
        expect(buttons(html)).toEqual([['-1', true], ['1', false]]);
        expect(html).toContain('<span class="ring-add">Closest family</span>');
    });

    it('circle 4: both enabled', () => {
        const html = ringStepperHtml({ value: 4 });
        expect(buttons(html)).toEqual([['-1', false], ['1', false]]);
        expect(html).toContain(">+ parents&#39; cousins<");
    });

    it('all: + disabled, the count of the selection', () => {
        setLanguage('cs');
        const html = ringStepperHtml({ value: 'all', count: 1240 });
        expect(buttons(html)).toEqual([['-1', false], ['1', true]]);
        expect(html).toContain('<span class="depth-stepper-value" aria-live="polite">vše</span>');
        expect(html).toContain('<span class="ring-add">Celá pokrevní rodina</span> <span class="ring-n">· 1240 osob</span>');
    });

    it('custom: both enabled, the rule in words, whole in the title', () => {
        setLanguage('cs');
        const html = ringStepperHtml({ value: 'custom', ruleText: 'Rodina: 2 nahoru, 1 dolů', ruleTitle: 'Rodina: Kvirina Lísková, 2 nahoru, 1 dolů' });
        expect(buttons(html)).toEqual([['-1', false], ['1', false]]);
        expect(html).toContain('>vlastní<');
        expect(html).toContain('<span class="ring-say" title="Rodina: Kvirina Lísková, 2 nahoru, 1 dolů"><span class="ring-add">Rodina: 2 nahoru, 1 dolů</span></span>');
    });

    it('no one else: the added text muted, said after it (with a count too)', () => {
        setLanguage('cs');
        expect(ringStepperHtml({ value: 4, nobody: true }))
            .toContain('<span class="ring-say is-none"><span class="ring-add">+ bratranci rodičů</span> <span class="ring-n">· nikdo další</span></span>');
        expect(ringStepperHtml({ value: 3, nobody: true, count: 7 })).toContain('<span class="ring-n">· nikdo další · 7 osob</span>');
    });

    it('the axis bar: no added text', () => {
        const html = ringStepperHtml({ value: 3, say: false });
        expect(html).not.toContain('ring-say');
        expect(html).toContain('depth-stepper-label');
    });

    it('escapes what it is given', () => {
        expect(ringStepperHtml({ value: 'custom', ruleText: '<b>"x"</b>' })).toContain('&lt;b&gt;&quot;x&quot;&lt;/b&gt;');
    });

    it('value and added texts in four languages', () => {
        const want = { en: ['all', 'custom', 'All blood relatives'], de: ['alle', 'eigene', 'Ganze Blutsverwandtschaft'], pl: ['wszyscy', 'własny', 'Wszyscy krewni'] };
        for (const [lang, [all, custom, say]] of Object.entries(want)) {
            setLanguage(lang as 'en');
            expect([ringValueText('all'), ringValueText('custom'), ringSayText('all'), ringValueText(3)]).toEqual([all, custom, say, '3']);
        }
    });
});

describe('wireRingStepper', () => {
    /** A root that hands its click listener over, with a button of the stepper. */
    function fake(step: string, disabled = false) {
        let listener: ((e: MouseEvent) => void) | null = null;
        const btn = { disabled, dataset: { ringStep: step }, closest: () => btn };
        const root = {
            addEventListener: (_t: string, f: (e: MouseEvent) => void) => { listener = f; },
            removeEventListener: () => { listener = null; },
            contains: () => true,
        } as unknown as HTMLElement;
        const click = () => listener?.({ target: btn, preventDefault: () => {} } as unknown as MouseEvent);
        return { root, click, wired: () => !!listener };
    }

    it('steps once per click of an enabled button, in its direction', () => {
        const steps: number[] = [];
        const less = fake('-1');
        wireRingStepper(less.root, d => steps.push(d));
        less.click();
        const more = fake('1');
        const off = wireRingStepper(more.root, d => steps.push(d));
        more.click();
        expect(steps).toEqual([-1, 1]);
        off();
        expect(more.wired()).toBe(false);
    });

    it('a disabled button does nothing', () => {
        const steps: number[] = [];
        const f = fake('1', true);
        wireRingStepper(f.root, d => steps.push(d));
        f.click();
        expect(steps).toEqual([]);
    });
});
