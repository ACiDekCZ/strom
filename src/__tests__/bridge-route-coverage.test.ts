/**
 * Every route of the research's bridge the app calls has a decision for a device (spec 157 K2.1): carried to the
 * bridge from a device, only on the computer (the gateway answers 403 device.computer-only), or the gateway's own.
 * The decisions are the research's (fixtures/bridge-route-decisions.json, copied from strom-research's
 * test/fixtures/app-routes.json and test/unit/app-routes.test.ts at the commit its `source` names). The app's
 * routes are read from its sources here: a route (or a `do` of a route whose bodies decide differently) without a
 * decision fails — it goes to the research first (docs/ZADANI_VYZKUM_157-zarizeni.md: method, path, body, where
 * called), which decides it and adds it to its list; then it is copied here.
 *
 * DEVICE_ALLOWS follows the same decisions: a write the gateway refuses on a device names one action of the page
 * (`deviceActionOfBridgeWrite`, K2.3), and that action is not drawn on a device (K2.2); a write it carries is.
 */

import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { deviceActionOfBridgeWrite, deviceAllows, researchDeviceAgentLink, researchLinkMark, setResearchDeviceState, DEVICE_AGENT_START, DEVICE_AGENT_BRIDGE, DEVICE_MEDIA_PERSON, DEVICE_MEDIA_READ, DEVICE_MEDIA_TASK } from '../research-link.js';
import decisionsJson from './fixtures/bridge-route-decisions.json';

type Decision = 'device' | 'computer' | 'gateway';
interface Decided { method: string; route: string; body?: Record<string, unknown>; device: Decision }
const decisions = (decisionsJson as { routes: Decided[] }).routes;

const SRC = path.resolve(__dirname, '..');

/** A route's segments; a placeholder (`<sha>` in the decisions, `<x>` read from an interpolation) takes any one. */
const segments = (route: string): string[] => route.replace(/^\/+/, '').split('?')[0].split('/');
const placeholder = (s: string): boolean => /^<[^>]*>$/.test(s);
function sameRoute(a: string, b: string): boolean {
    const x = segments(a);
    const y = segments(b);
    return x.length === y.length && x.every((s, i) => s === y[i] || placeholder(s) || placeholder(y[i]));
}

/** A call of the bridge read from the sources: its route, method and `do` when the call says them. */
interface Called { route: string; method?: string; what?: string; where: string }

function sourceFiles(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === '__tests__' || e.name === 'node_modules') continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) sourceFiles(p, out);
        else if (/\.ts$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(p);
    }
    return out;
}

/** An interpolation that stands for a bridge's base: `base`, or `<anything>.base`. */
function isBase(e: ts.Expression): boolean {
    return (ts.isIdentifier(e) && e.text === 'base') || (ts.isPropertyAccessExpression(e) && e.name.text === 'base');
}

/** A literal's text with each interpolation `<x>` (a base `\0`), or null (not a literal). */
function literalText(n: ts.Node): string | null {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
    if (ts.isTemplateExpression(n)) {
        return n.head.text + n.templateSpans.map(s => (isBase(s.expression) ? '\0' : '<x>') + s.literal.text).join('');
    }
    return null;
}

/** The route of a path read from a literal: from its start (a base before it), up to its query. */
function routeOf(text: string): string | null {
    const r = text.replace(/^\/+/, '').split(/[?#]/)[0].replace(/\/+$/, '');
    // An interpolation inside a segment (`media/<x>?thumb`, `T<x>`) is that segment's placeholder.
    const route = r.split('/').map(s => (s.includes('<x>') ? '<x>' : s)).join('/');
    return /^[a-z<][a-zA-Z0-9_.<>/-]*$/.test(route) ? route : null;
}

const BRIDGE_CALLS: Record<string, { method?: number; path: number; body?: number }> = {
    researchBridgeWrite: { method: 1, path: 2, body: 3 },
    postWrite: { path: 1 }, postWriteTimed: { path: 1 },
    deviceFetch: { path: 0 }, readJson: { path: 0 },
};

function scan(): Called[] {
    const out: Called[] = [];
    for (const file of sourceFiles(SRC)) {
        const text = fs.readFileSync(file, 'utf8');
        const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
        const at = (n: ts.Node): string => `${path.relative(SRC, file)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
        const visit = (n: ts.Node): void => {
            // `${base}/houses/request`, `${bridge.base}/media/${sha}?thumb=1`
            const lit = ts.isTemplateExpression(n) ? literalText(n) : null;
            if (lit && lit.includes('\0/')) {
                for (const part of lit.split('\0').slice(1)) {
                    if (!part.startsWith('/')) continue;
                    const route = routeOf(part);
                    if (route) out.push({ route, where: at(n) });
                }
            }
            if (ts.isCallExpression(n)) {
                const callee = ts.isIdentifier(n.expression) ? n.expression.text
                    : ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : '';
                const shape = BRIDGE_CALLS[callee];
                const p = shape ? n.arguments[shape.path] : undefined;
                const pText = p ? literalText(p) : null;
                const route = pText !== null && !pText.includes('\0') ? routeOf(pText) : null;
                if (shape && route) {
                    const m = shape.method !== undefined ? n.arguments[shape.method] : undefined;
                    const method = m && ts.isStringLiteral(m) ? m.text : undefined;
                    const b = shape.body !== undefined ? n.arguments[shape.body] : undefined;
                    let what: string | undefined;
                    if (b && ts.isObjectLiteralExpression(b)) {
                        for (const prop of b.properties) {
                            if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === 'do'
                                && ts.isStringLiteral(prop.initializer)) what = prop.initializer.text;
                        }
                    }
                    out.push({ route, ...(method ? { method } : {}), ...(what ? { what } : {}), where: at(n) });
                }
            }
            ts.forEachChild(n, visit);
        };
        visit(sf);
    }
    return out;
}

const called = scan();

describe('the bridge\'s routes the app calls have a decision for a device (spec 157 K2.1)', () => {
    it('reads the calls of the bridge from the sources (the scan itself works)', () => {
        const routes = new Set(called.map(c => c.route));
        expect(routes.size).toBeGreaterThan(60);
        for (const r of ['status', 'houses/request', 'runs/stop', 'queue/<x>', 'waiting/<x>', 'books/aside', 'history/kinds', 'experiments', 'find']) {
            expect([...routes].some(x => sameRoute(x, r)), r).toBe(true);
        }
    });

    it('every route the app calls is decided', () => {
        const none = called.filter(c => !decisions.some(d => sameRoute(d.route, c.route) && (!c.method || c.method === d.method)));
        expect(none.map(c => `${c.method ?? '?'} ${c.route} (${c.where})`),
            'a route of the bridge without a decision for a device: to the research (ZADANI_VYZKUM_157), then into fixtures/bridge-route-decisions.json').toEqual([]);
    });

    it('every `do` of a route whose bodies decide differently is decided', () => {
        const none = called.filter(c => c.what !== undefined).filter(c => {
            const of = decisions.filter(d => sameRoute(d.route, c.route) && (!c.method || c.method === d.method));
            const byDo = of.filter(d => d.body && 'do' in d.body);
            return byDo.length > 0 && !byDo.some(d => d.body!.do === c.what);
        });
        expect(none.map(c => `${c.method ?? '?'} ${c.route} {do: ${c.what}} (${c.where})`)).toEqual([]);
    });

    it('the decisions are the research\'s, each route and body once', () => {
        const keys = decisions.map(d => `${d.method} ${d.route} ${JSON.stringify(d.body ?? null)}`);
        expect(new Set(keys).size).toBe(keys.length);
        expect(decisions.length).toBeGreaterThan(190);
    });
});

describe('DEVICE_ALLOWS keeps the gateway\'s decisions (spec 157 K2.2, K2.3)', () => {
    afterEach(() => setResearchDeviceState(null));

    /** Everything a gateway may announce: then only what the app itself keeps on the computer is false. */
    const ACTIONS = [DEVICE_AGENT_START, DEVICE_AGENT_BRIDGE, 'conflict.decide', 'hypothesis.decide', 'sync.undo'];
    /** The second part of the interface (157 K3.2, K3.8): the page's action and its one name at the gateway. */
    const SECOND = {
        'waiting-import': 'waiting.import', 'waiting-deleted': 'waiting.deleted', 'waiting-missing': 'waiting.missing', 'waiting-fix': 'waiting.fix',
        'book-aside': 'books.aside', 'branch-mode': 'offline.branch', 'history-place': 'history.place', 'history-plan': 'history.plan',
        'direction-new': 'directions.new', 'direction-suggest': 'directions.suggest', 'agent-task': 'tasks.add', 'agent-task-undo': 'tasks.undo',
        'list-task': 'lists.task', 'story-approve': 'story.approve', 'hypothesis-reopen': 'hypothesis.reopen', 'hypothesis-argue': 'hypothesis.argue',
        review: 'link.review', research: 'link.research', finish: 'link.finish',
    } as const;
    const SECOND_NAMES = Object.values(SECOND) as string[];
    /** A file from a device, each by its own name (157 K3.8, part two of the interface). */
    const FILES = [DEVICE_MEDIA_TASK, DEVICE_MEDIA_PERSON, DEVICE_MEDIA_READ];
    const FEATURES = ['device.houses', 'archives.device'];
    /** The writes whose refusal the app turned into a general error, or into hiding a whole part (K2.3). */
    const ONE_ACTION = /^(?:directions$|directions\/preview|directions\/suggest|tasks$|tasks\/<task>\/undo|lists\/task|books\/fix|archives\/|houses|offline|books\/aside|history\/place|history\/plan|history\/kinds|experiments|waiting\/|queue\/|runs\/stop|media\/|places\/identify|history\/align|read(?:$|\/)|sources\/(?:read$|<source>\/read\/))/;
    /** The links among them, drawn by `researchDeviceLinkAllows`. */
    const LINKS = { review: 1, research: 1, finish: 1 };
    /** What the gateway carries and the app still keeps on the computer: the history aligned with the kinds searched, a setting of the computer. */
    const APP_KEEPS = new Set(['history-align']);
    // An input's number as it is (`W-N-I12`): the app tells that question by it.
    const example = (route: string): string => route.replace(/<input>/g, 'I12').replace(/<[^>]*>/g, 'X1');

    it('a write the gateway refuses names one action, never drawn on a device; one it carries is drawn', () => {
        const wrong: string[] = [];
        for (const d of decisions) {
            if (d.method === 'GET' || d.device === 'gateway' || !ONE_ACTION.test(d.route)) continue;
            // A file of a task goes with X-Strom-Task; the app sends no such file to `PUT media` but a task's.
            const task = false;
            const action = deviceActionOfBridgeWrite(d.method, example(d.route), task, d.body ? JSON.stringify(d.body) : '{}');
            // A task's place changed (next, last, default, restore) is no action of its own: never refused.
            if (!action) {
                if (!(d.route === 'queue/<task>' && d.device === 'device')) wrong.push(`${d.method} ${d.route} ${JSON.stringify(d.body)}: no action`);
                continue;
            }
            const drawn = deviceAllows(action, [...ACTIONS, ...SECOND_NAMES, ...(action === 'read-document' ? FILES : [])], FEATURES);
            if (APP_KEEPS.has(action) ? drawn : drawn !== (d.device === 'device')) wrong.push(`${d.method} ${d.route} ${JSON.stringify(d.body)} → ${action}: drawn ${drawn}, decided ${d.device}`);
        }
        expect(wrong).toEqual([]);
    });

    it('each action a refused write names has its gate in the page (K2.2: hidden on a device, not an error)', () => {
        const ui = sourceFiles(path.join(SRC, 'ui')).map(f => fs.readFileSync(f, 'utf8')).join('\n')
            + fs.readFileSync(path.join(SRC, 'house-bridge.ts'), 'utf8') + fs.readFileSync(path.join(SRC, 'research-link.ts'), 'utf8')
            // spec 171 §7: the history manager's model gates planning and the research's settings (manageCan).
            + fs.readFileSync(path.join(SRC, 'history-manage.ts'), 'utf8');
        const named = new Set<string>();
        for (const d of decisions) {
            if (d.method === 'GET' || d.device !== 'computer' || !ONE_ACTION.test(d.route)) continue;
            const action = deviceActionOfBridgeWrite(d.method, example(d.route), false, d.body ? JSON.stringify(d.body) : '{}');
            if (action) named.add(action);
        }
        named.add('waiting-file');
        for (const a of Object.keys(SECOND)) if (!(a in LINKS)) named.add(a);
        expect(named).toContain('media-send');
        for (const a of APP_KEEPS) named.add(a);
        const ungated = [...named].filter(a => !ui.includes(`researchDeviceAllows('${a}')`));
        expect(ungated).toEqual([]);
    });

    it('whatever a gateway announces: the seal, an archive\'s signature and permission, pairing and a research taken over stay the computer\'s', () => {
        const all = [...ACTIONS, ...FILES, ...SECOND_NAMES, 'link.fixes', 'ask', 'media.put', 'waiting.check', 'waiting.answer.edit', 'waiting.answer.whole', 'conflict.claims', 'conflict.apply', 'decide.bulk',
            // Names nobody promised: what the app keeps on the computer is no name's.
            'link.seal', 'link.archive', 'archives.sign', 'seal', 'devices', 'offline', 'review.run', 'houses.scope', 'houses.auto'];
        for (const a of ['seal', 'archive', 'archives-sign', 'here-pair', 'devices', 'load-version', 'setup', 'update', 'open', 'new', 'sync-undo', 'experiment',
            'handover', 'runs', 'run-limit', 'review-run', 'offline-tree', 'houses-auto', 'house-sources', 'house-regions', 'settings-pictures',
            'health-run', 'health-stop', 'audit-decide', 'history-kinds', 'history-mode', 'history-places-self', 'books-fix', 'tree-settings', 'research-tools', 'ask'] as const) {
            expect(deviceAllows(a, all, FEATURES), a).toBe(false);
        }
    });

    it('each action of the second part is offered by its own name alone, never by another or by a feature (157 K3.8)', () => {
        for (const [action, name] of Object.entries(SECOND) as [keyof typeof SECOND, string][]) {
            expect(deviceAllows(action, [name], []), action).toBe(true);
            expect(deviceAllows(action, [...ACTIONS, ...FILES, ...SECOND_NAMES.filter(n => n !== name)], [...FEATURES, name]), action).toBe(false);
        }
    });

    it('a refused write of the second part hides its own action alone', () => {
        const of = (route: string, body: object = {}) => deviceActionOfBridgeWrite('POST', route, false, JSON.stringify(body));
        expect([of('waiting/W-D', { do: 'keep' }), of('waiting/W-N-I12', { do: 'keep' }), of('waiting/W-N-I12', { do: 'each' }), of('waiting/W-S-I0001', { do: 'import' }),
            of('waiting/T0001', { do: 'fix' }), of('directions'), of('directions/preview'), of('directions/suggest/S1', { do: 'close' }), of('directions/order'),
            of('tasks', { instruction: 'x' }), of('tasks/T0001/undo', { confirm: true }), of('lists/task'), of('books/fix', { do: 'apply' }),
            of('device/story/P0001', { do: 'final' }), of('device/hypothesis/H0001/reopen'), of('device/hypothesis/H0001/argue', { variant: 'A', for: 'x' }),
            of('device/hypothesis/H0001/variant', { claim: 'x' }), of('device/hypothesis/H0001', { variant: 'A' })])
            .toEqual(['waiting-deleted', 'waiting-missing', 'waiting-missing', 'waiting-import', 'waiting-fix', 'direction-new', 'direction-new', 'direction-suggest', 'direction',
                'agent-task', 'agent-task-undo', 'list-task', 'books-fix', 'story-approve', 'hypothesis-reopen', 'hypothesis-argue', 'hypothesis-argue', 'hypothesis']);
    });

    it('a terminal of the computer opens from a device only by its link\'s name and naming what it is about', () => {
        const u = (a: string, q: string) => `strom-research://${a}?tree=t&${q}`;
        const good = [u('research', 'person=P0001&direction=ancestors'), u('review', 'person=P0001&scope=family'), u('fixes', 'id=x'), u('fixes', 'id=x&do=undo'), u('finish', 'session=N0001'), u('finish', 'run=run-1')];
        const bad = [u('research', 'person=P0001'), u('research', 'direction=ancestors'), u('review', 'person=P0001'), u('fixes', ''), u('finish', ''),
            u('seal', ''), u('archive', 'host=x'), u('open', ''), u('story', 'person=P0001&do=final'), u('house', 'house=A0001&do=import'), u('handover', 'do=open')];
        const on = (actions: string[]) => setResearchDeviceState({ origin: 'http://192.168.1.20:47800', trees: ['t'], computer: 'PC', actions, features: FEATURES });
        on([...ACTIONS, ...FILES, ...SECOND_NAMES, 'link.fixes']);
        expect(good.map(l => researchDeviceAgentLink(l))).toEqual(good.map(() => true));
        expect(bad.filter(l => researchDeviceAgentLink(l))).toEqual([]);
        expect(researchLinkMark('review')).toBe('terminal');
        on(ACTIONS);
        expect(good.filter(l => researchDeviceAgentLink(l))).toEqual([]);
        expect(researchLinkMark('review')).toBe('none');
    });

    it('places go through the gateway as a request (K3.7), each step its own action', () => {
        const of = (b: object) => deviceActionOfBridgeWrite('POST', 'places/identify', false, JSON.stringify(b));
        expect([of({ do: 'queue', forms: ['X'] }), of({ do: 'queue', forms: ['X'], check: true }), of({ do: 'cancel', forms: ['X'] })])
            .toEqual(['places-queue', 'places-check', 'places-unqueue']);
        expect(deviceActionOfBridgeWrite('POST', 'places/run', false, '{}')).toBeNull();
    });

    it('reading a source again is apart from reading a new file (K3.5, K3.6): it needs the bridge\'s agent, no file', () => {
        for (const r of ['read/X1/again', 'sources/read', 'sources/S1/read/X1/task']) expect(deviceActionOfBridgeWrite('POST', r, false, '{}')).toBe('read-again');
        expect(deviceActionOfBridgeWrite('POST', 'read', false, '{}')).toBe('read-document');
        expect(deviceAllows('read-again', ACTIONS, FEATURES)).toBe(true);
        expect(deviceAllows('read-again', ACTIONS.filter(a => a !== DEVICE_AGENT_BRIDGE), FEATURES)).toBe(false);
        // Its pages go to the gateway as files: only once it says it takes them, and only with the bridge's agent.
        expect(deviceAllows('read-document', ACTIONS, FEATURES)).toBe(false);
        expect(deviceAllows('read-document', [DEVICE_MEDIA_READ], FEATURES)).toBe(false);
        expect(deviceAllows('read-document', [DEVICE_MEDIA_READ, DEVICE_AGENT_BRIDGE], FEATURES)).toBe(true);
    });

    it('a task\'s file through `PUT media` is its own action, apart from answering what waits', () => {
        expect(deviceActionOfBridgeWrite('PUT', 'media/X1', true)).toBe('waiting-file');
        expect(deviceAllows('waiting-file', ACTIONS, FEATURES)).toBe(false);
        expect(deviceAllows('waiting-answer', ACTIONS, FEATURES)).toBe(true);
    });

    it('a file is offered only by the name the gateway says, each kind by its own (157 K3.8)', () => {
        const kinds = { 'waiting-file': DEVICE_MEDIA_TASK, 'media-send': DEVICE_MEDIA_PERSON } as const;
        for (const [action, name] of Object.entries(kinds) as [keyof typeof kinds, string][]) {
            expect(deviceAllows(action, [name], []), action).toBe(true);
            expect(deviceAllows(action, [...ACTIONS, ...FILES.filter(f => f !== name)], FEATURES), action).toBe(false);
        }
        // Which kind a refused file was: by what it carried.
        expect(deviceActionOfBridgeWrite('PUT', 'media/X1', 'read')).toBe('read-document');
        expect(deviceActionOfBridgeWrite('PUT', 'media/X1')).toBe('media-send');
    });
});
