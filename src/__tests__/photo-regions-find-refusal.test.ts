import { describe, it, expect } from 'vitest';
import { regionsFindRefusalText } from '../ui/photo-regions-find-ui.js';
import { materialErrorOf } from '../materials.js';
import { getStringsForLang, strings } from '../strings.js';

/**
 * Why the research refused "Find people and houses" (spec 188 §5; the research's answer to 1216-app-188-u2, point 10):
 * the research says it in English, so the app takes its own sentence by the code and shows the research's words only
 * for a code it does not know.
 */
describe('regionsFindRefusalText', () => {
    const why = (status: number, body: unknown) => regionsFindRefusalText(materialErrorOf(status, body), true);

    it('task.agent: the app\'s sentence, never the research\'s English one', () => {
        const t = why(403, { error: 'no agent works in this research now: nobody would find them', code: 'task.agent', reasonCode: 'archive' });
        expect(t).toBe(strings.materials.regions.findWhy.agent);
        expect(t).not.toContain('nobody would');
    });

    it('material.file and material.not-image: the app\'s sentences', () => {
        expect(why(404, { error: 'no such file: I0009', code: 'material.file' })).toBe(strings.materials.regions.findWhy.file);
        expect(why(400, { error: 'I0009 is not a picture', code: 'material.not-image' })).toBe(strings.materials.regions.findWhy.notImage);
    });

    it('other known codes: the app\'s error sentence by the kind', () => {
        expect(why(400, { error: 'ids: 1 to 100 files', code: 'material.body' })).toBe(strings.materials.errGeneric);
        expect(why(403, { error: 'read-only', code: 'material.readonly' })).toBe(strings.materials.errReadonlyResearch);
    });

    it('a code the app does not know: the research\'s words; none: the generic sentence', () => {
        expect(why(400, { error: 'The research cannot do this yet.', code: 'material.future' })).toBe('The research cannot do this yet.');
        expect(why(400, { code: 'material.future' })).toBe(strings.materials.errGeneric);
    });

    it('every language has the three reasons', () => {
        for (const l of ['cs', 'en', 'de', 'pl'] as const) {
            const w = getStringsForLang(l).materials.regions.findWhy;
            for (const v of [w.agent, w.file, w.notImage]) expect(v.trim().length).toBeGreaterThan(5);
        }
    });
});
