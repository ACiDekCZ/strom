import { describe, expect, it } from 'vitest';
import { DEVICE_HYPOTHESIS_TEXT_MAX, deviceHypothesisAddBody, deviceHypothesisText } from '../ui/device-decide-ui.js';
import { sanitizeDeviceStoryAsk } from '../ui/device-story-ui.js';
import { waitingWay } from '../waiting-way.js';

describe('a hypothesis written on a device (spec 157 K3.8)', () => {
    it('one line, no control characters, composed', () => {
        expect(deviceHypothesisText('  Kmotrem\r\n\tbyl  Hliv\u0301ák\u2028 ')).toBe('Kmotrem byl Hliv\u0301ák'.normalize('NFC'));
        expect(deviceHypothesisText('e\u0301')).toBe('é');
    });
    it('a support and an objection need a version, a variant only its claim; nothing empty or too long', () => {
        expect(deviceHypothesisAddBody('for', 'Ano', 'B')).toEqual({ path: 'argue', body: { variant: 'B', for: 'Ano' } });
        expect(deviceHypothesisAddBody('against', 'Ne', 'A')).toEqual({ path: 'argue', body: { variant: 'A', against: 'Ne' } });
        expect(deviceHypothesisAddBody('for', 'Ano')).toBeNull();
        expect(deviceHypothesisAddBody('variant', 'Jiný otec')).toEqual({ path: 'variant', body: { claim: 'Jiný otec' } });
        expect(deviceHypothesisAddBody('variant', ' \n ')).toBeNull();
        expect(deviceHypothesisAddBody('variant', 'a'.repeat(DEVICE_HYPOTHESIS_TEXT_MAX))).not.toBeNull();
        expect(deviceHypothesisAddBody('variant', 'a'.repeat(DEVICE_HYPOTHESIS_TEXT_MAX + 1))).toBeNull();
    });
});

describe('the gateway\'s question about a story (spec 157 K3.2)', () => {
    const ok = { ask: { who: 'Hřibík', do: 'final', kind: 'draft', text: 'Byl mlynář.' }, rev: '0123456789abcdef' };
    it('the text and its mark', () => {
        expect(sanitizeDeviceStoryAsk(ok)).toEqual({ who: 'Hřibík', kind: 'draft', title: '', text: 'Byl mlynář.', note: '', rev: ok.rev });
    });
    it('without a text, a kind or a whole mark nothing can be approved', () => {
        expect(sanitizeDeviceStoryAsk({ ...ok, rev: 'abc' })).toBeNull();
        expect(sanitizeDeviceStoryAsk({ ...ok, ask: { ...ok.ask, text: '  ' } })).toBeNull();
        expect(sanitizeDeviceStoryAsk({ ...ok, ask: { ...ok.ask, kind: 'final' } })).toBeNull();
        expect(sanitizeDeviceStoryAsk({ rev: ok.rev })).toBeNull();
    });
});

describe('a story waiting that the tree does not show (spec 157 K3.2)', () => {
    const c = (approve: boolean) => ({ link: () => false, story: () => false, house: () => false, places: () => false, row: () => false, card: () => false,
        decide: () => 'none' as const, approve: () => approve });
    const item = (kind: string, extra: object) => ({ id: 'T0012', what: 'x', on: 'user', at: '', kind, ...extra }) as never;
    it('is approved in the page only where the gateway takes it', () => {
        expect(waitingWay(item('story', { person: 'P0003' }), c(true))).toBe('approve');
        expect(waitingWay(item('story', { person: 'P0003' }), c(false))).not.toBe('approve');
        expect(waitingWay(item('houseStory', { house: 'A0004' }), c(true))).toBe('approve');
        expect(waitingWay(item('houseStory', {}), c(true))).not.toBe('approve');
    });
});
