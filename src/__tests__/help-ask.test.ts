/**
 * "Ask the agent about Strom" (spec 099): the link's question is cut by whole characters and nothing of it is lost on
 * the way, a message's code only when it is one, the states A–G (D–G: nothing at all), the words of what is passed on
 * the same as the link carries. Invented data.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
    here: true, enabled: true, announced: [] as string[], browse: false, view: false, readOnly: false,
    status: null as { version?: string; features?: string[] } | null,
}));
vi.mock('../ui/research-ui.js', () => ({ researchHere: () => env.here }));
vi.mock('../ui/research-sync-ui.js', () => ({ lastBridgeStatus: () => env.status }));
vi.mock('../ui/module.js', () => ({ uiModule: <T>(m: T): T => m }));
vi.mock('../data.js', () => ({ DataManager: { isBrowse: () => env.browse, isViewMode: () => env.view, isReadOnly: () => env.readOnly } }));
vi.mock('../research-device.js', async (orig) => ({
    ...await orig<typeof import('../research-device.js')>(),
    announcedResearchLinks: () => env.announced, researchLinksEnabled: () => env.enabled,
}));

import {
    RESEARCH_ASK_ENCODED_MAX, RESEARCH_ASK_MAX, askErrorCode, askQuestion, askQuestionCut, researchDeviceLinkAllows, researchLinkActionOf, researchLinkMark,
    researchSchemeUrl, setInShowcaseLookup, setResearchDeviceState,
} from '../research-link.js';
import { askErrorPassed, commonAskCode, helpAskMethods } from '../ui/help-ask-ui.js';
import { graphemes } from '../text-clip.js';
import { SUPPORTED_LANGUAGES, getStringsForLang, setLanguage, strings } from '../strings.js';
import { APP_VERSION } from '../version.js';

const TREE = '7c3e1f20-5a4b-4d6e-9f80-1a2b3c4d5e6f';
const DEVICE = { origin: 'https://device.test', trees: [TREE], computer: 'Pracovna', actions: ['agent.start'] };
const link = (p: object): string | null => researchSchemeUrl('ask', { tree: TREE, askFrom: 'help', app: '3.42.0-beta.2', ...p });

describe('the question', () => {
    it('is one line of what was typed, special characters unchanged', () => {
        expect(askQuestion('  a & b # "c" <d>\n e\t')).toBe('a & b # "c" <d> e');
        expect(askQuestion('a\u202eb\u0000c\ud800d')).toBe('a b c d');
        expect(askQuestion('e\u0301te\u0301')).toBe('été');
        expect(askQuestion(' x ')).toBeNull();
        expect(askQuestion(null)).toBeNull();
    });

    it('fuzz: cut at whole characters exactly on the limit; the question and the rest are the original text', () => {
        const pool = ['a', 'ž', '👩‍👩‍👧', '🇨🇿', 'q\u0323\u0307', '家', '𠮷', '👍🏽', 'ß', '한'];
        let seed = 7;
        const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
        for (let round = 0; round < 300; round++) {
            let text = 'a'.repeat(RESEARCH_ASK_MAX - 12 + rnd(13));
            for (let i = 0; i < 12; i++) text += pool[rnd(pool.length)];
            text = text.normalize('NFC');
            const q = askQuestion(text)!;
            expect(q.length).toBeLessThanOrEqual(RESEARCH_ASK_MAX);
            const rest = text.slice(q.length);
            expect(q + rest).toBe(text);
            expect([...graphemes(q), ...graphemes(rest)]).toEqual(graphemes(text));
            expect(askQuestionCut(text)).toBe(rest !== '');
            // Nothing that still fits is left out.
            const next = rest ? q + graphemes(rest)[0] : '';
            if (rest) expect(next.length > RESEARCH_ASK_MAX || encodeURIComponent(next).length > RESEARCH_ASK_ENCODED_MAX).toBe(true);
            expect(new URL(link({ q: text })!).searchParams.get('q')).toBe(q);
        }
    });
});

describe('the longest question', () => {
    it('never makes a link the research refuses (over 2048 characters), whatever the script', () => {
        for (const c of ['家', '👩‍👩‍👧', 'ž', '한', '👍🏽', 'a']) {
            const url = researchSchemeUrl('ask', { tree: TREE, askFrom: 'research', app: `1000.1000.100000-${'b'.repeat(40)}`,
                error: `a.${'b'.repeat(78)}`, q: c.repeat(400) }, 'strom-research-beta')!;
            const got = new URL(url).searchParams.get('q')!;
            expect(c.repeat(400).startsWith(got)).toBe(true);
            expect(got.length % c.length).toBe(0);
            expect(`${url}&handoff=${TREE}`.length).toBeLessThanOrEqual(2048);
        }
    });
});

describe('the link', () => {
    it('carries the tree, where from, the version, a code and the question; nothing else', () => {
        expect(link({})).toBe(`strom-research://ask?tree=${TREE}&from=help&app=3.42.0-beta.2`);
        const url = link({ askFrom: 'error', error: 'sync.busy', q: 'a & b # "c" <d>' })!;
        const got = new URL(url).searchParams;
        expect([...got.keys()]).toEqual(['tree', 'from', 'app', 'error', 'q']);
        expect(got.get('q')).toBe('a & b # "c" <d>');
        expect(got.get('error')).toBe('sync.busy');
        expect(link({ askFrom: 'nowhere' })).toBeNull();
        expect(link({ app: 'x' })).toBeNull();
        expect(link({ error: 'Not a code', q: 'x' })).toBe(link({}));
    });

    it('read back (a satellite window hands it over) it is the same', () => {
        const url = link({ askFrom: 'error', error: 'sync.busy', q: 'kniha č. 5 & <b>' })!;
        const back = researchLinkActionOf(url)!;
        expect(back.link).toBe('ask');
        expect(researchSchemeUrl('ask', { tree: TREE, ...back.params } as never)).toBe(url);
    });

    it('a code: lower case with a dot or a dash inside', () => {
        for (const ok of ['sync.busy', 'media.too-big', 'cite.un-cite.x2']) expect(askErrorCode(ok)).toBe(ok);
        for (const no of ['gone', 'Sync.busy', '1.x', 'a b', 'a..b', '.a', 'a.', '', null, undefined, `a.${'b'.repeat(99)}`]) expect(askErrorCode(no)).toBeNull();
        expect(commonAskCode([{ code: 'a.b' }, { code: 'a.b' }])).toBe('a.b');
        expect(commonAskCode([{ code: 'a.b' }, { code: 'a.c' }])).toBeNull();
        expect(commonAskCode([{ code: 'a.b' }, {}])).toBeNull();
        expect(commonAskCode([{ code: 'a.b' }], 1)).toBeNull();
        expect(commonAskCode([])).toBeNull();
    });

    it('is the agent\'s in the terminal', () => expect(researchLinkMark('ask')).toBe('agent'));
});

describe('the states', () => {
    const ui = { id: TREE as string | null, noAgent: false, status: null as typeof env.status };
    const self = {
        activeResearchId: () => ui.id, activeResearchNoAgent: () => ui.noAgent, researchStatusOf: () => ui.status,
        researchLinkAvailable: (a: string) => env.announced.includes(a),
    };
    const state = () => helpAskMethods.helpAskState.call(self as never);
    beforeEach(() => {
        Object.assign(env, { here: true, enabled: true, announced: ['ask'], browse: false, view: false, readOnly: false, status: null });
        Object.assign(ui, { id: TREE, noAgent: false, status: { version: '1.40.0', features: ['ask'] } });
    });
    afterEach(() => { setInShowcaseLookup(null); setResearchDeviceState(null); });

    it('A: a research that answers, running or only announced', () => {
        expect(state()).toBe('link');
        ui.status = null;
        expect(state()).toBe('link');
        env.status = { version: '1.40.0', features: ['ask'] };
        expect(state()).toBe('link');
    });
    it('B: the links switched off or not offered: the command', () => {
        env.enabled = false;
        expect(state()).toBe('command');
        ui.status = null;
        expect(state()).toBe('command');
        Object.assign(env, { enabled: true, announced: [] });
        ui.status = { version: '1.40.0', features: ['ask'] };
        expect(state()).toBe('command');
    });
    it('C: a research known to be older; an unknown version or an unknown research: nothing', () => {
        ui.status = { version: '1.39.2', features: ['find'] };
        expect(state()).toBe('older');
        ui.status = { version: '1.40.0', features: [] };
        expect(state()).toBeNull();
        ui.status = { features: [] };
        expect(state()).toBeNull();
        Object.assign(env, { announced: [] });
        ui.status = null;
        expect(state()).toBeNull();
    });
    it('D–G: no research, one without an agent, a phone, a device, view mode, a read-only tree, the showcase: nothing', () => {
        const nothing = (set: () => void, back: () => void): void => { set(); expect(state()).toBeNull(); back(); expect(state()).toBe('link'); };
        nothing(() => { ui.id = null; }, () => { ui.id = TREE; });
        nothing(() => { ui.noAgent = true; }, () => { ui.noAgent = false; });
        nothing(() => { env.here = false; }, () => { env.here = true; });
        nothing(() => { env.browse = true; }, () => { env.browse = false; });
        nothing(() => { env.view = true; }, () => { env.view = false; });
        nothing(() => { env.readOnly = true; }, () => { env.readOnly = false; });
        nothing(() => setInShowcaseLookup(() => true), () => setInShowcaseLookup(null));
        nothing(() => setResearchDeviceState(DEVICE), () => setResearchDeviceState(null));
    });
    it('a device never opens it, not even one that may start the agent', () => {
        setResearchDeviceState(DEVICE);
        expect(researchDeviceLinkAllows('ask', {} as never)).toBe(false);
    });
});

describe('the words', () => {
    afterEach(() => setLanguage('en'));
    it('say the whole version and the code the link carries, in every language', () => {
        for (const { code } of SUPPORTED_LANGUAGES) {
            setLanguage(code);
            expect(askErrorPassed('sync.busy')).toBe(strings.helpAsk.passCode(APP_VERSION, 'sync.busy'));
            expect(askErrorPassed('sync.busy')).toContain(APP_VERSION);
            expect(askErrorPassed('gone')).toBe(strings.helpAsk.passApp(APP_VERSION));
            const h = getStringsForLang(code).helpAsk;
            expect(h.labelQ('a<b>')).toContain('a<b>');
            const all = Object.values(h).map(v => (typeof v === 'string' ? v : (v as (...a: string[]) => string)('1', '2'))).join(' ');
            expect(all).not.toMatch(/\b(you|your|Sie|Ihr|Ihre|du|váš|vaše|twój|twoje)\b/);
        }
    });
});
