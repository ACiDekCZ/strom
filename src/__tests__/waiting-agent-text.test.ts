/**
 * "Tasks for an agent" (1219): Awaiting action as one text — in the app's order (phases, places, the order chosen),
 * "by the filter" only what the app's filter shows (1220), every decision's options and how it is answered, "Decided by a person" where an
 * agent leaves it, the research's own command only where it exists, in all four languages, never addressing the
 * reader. Invented data (the Fíškovi of Čapkov).
 */

import { describe, it, expect } from 'vitest';
import { sanitizeWaiting, type LiveWaiting } from '../research-link.js';
import type { ResearchHypothesis } from '../types.js';
import { getStringsForLang, type Language } from '../strings.js';
import { agentTaskOrder, decidedByPerson, waitingAgentText, type AgentTextContext } from '../waiting-agent-text.js';
import { waitingPhases } from '../research-waiting.js';

const NOW = Date.parse('2026-12-19T10:00:00Z');
const archive = { key: 'repo:R0001', name: 'Archiv Čapkov', kind: 'archive' as const, url: 'https://archiv.example/capkov' };
const office = { key: 'to:Fara Velký Dvůr', name: 'Fara Velký Dvůr', kind: 'office' as const };
const web = { key: 'host:rodokmen.example', name: 'rodokmen.example', kind: 'web' as const };
const family = { key: 'family', name: 'Rodina', kind: 'family' as const };

function item(id: string, o: Partial<LiveWaiting>): LiveWaiting {
    return { id, what: `Úkol ${id}`, on: '', at: '2026-12-01T08:00:00Z', ...o };
}

/** Fourteen to do in four places (the research's order mixes the places), two sent. */
function waiting(): LiveWaiting[] {
    const list: LiveWaiting[] = [
        item('T0001', { kind: 'images', section: 'images', group: archive, book: 'B0002', person: 'P0003', actions: ['folder', 'images'],
            inbox: { have: 1, want: 3, missing: [58, 59], images: '57–59', book: 'Matrika N Čapkov 1841–1860', recordset: 'B0002', folder: 'B0002', dir: '/Výzkum/inbox/B0002' } }),
        item('T0002', { kind: 'letter', section: 'letter', group: office, to: 'Fara Velký Dvůr', on: 'Odpověď fary o křtu', person: 'P0001' }),
        item('T0003', { kind: 'web', section: 'web', group: web, url: 'https://rodokmen.example/fiskovi' }),
        item('T0004', { kind: 'images', section: 'images', group: archive, inbox: { have: 0, want: 2, missing: [10, 11], dir: '/Výzkum/inbox/T0004' } }),
        item('T0005', { kind: 'family', section: 'family', group: family, on: 'Kdo je na fotografii' }),
        item('L0007', { kind: 'place', section: 'decide', place: 'L0007', question: 'propose', forms: ['Čapkov'], persons: 4, years: [1890, 1935],
            candidates: [
                { id: 'c1', name: 'Čapkov', district: 'Okres Dvůr', country: 'CZ', lat: 49.1, lon: 15.2, why: 'Fara a matrika', source: { title: 'Místopis', url: 'https://mistopis.example/capkov' } },
                { id: 'c2', name: 'Čapkovice', country: 'CZ', lat: 49.7, lon: 16.1 },
            ] }),
        item('W-P-1', { kind: 'permission', section: 'decide', host: 'archiv.example', on: 'Podmínky: jen ruční stahování' }),
        item('H0004', { kind: 'hypothesis', section: 'decide', person: 'P0003', proposal: 'B' }),
        item('T0009', { kind: 'check', section: 'decide', group: web, url: 'https://badatelna.example' }),
        item('T0010', { kind: 'images', section: 'images', group: archive }),
        item('T0011', { kind: 'letter', section: 'letter', group: office, to: 'Fara Velký Dvůr' }),
        item('T0012', { kind: 'web', section: 'web', group: web }),
        item('T0013', { kind: 'family', section: 'family', group: family }),
        item('T0014', { kind: 'web', section: 'web', group: web }),
        item('T0015', { kind: 'letter', section: 'letter', group: office, phase: 'sent', sentDay: '2026-12-10' }),
        item('T0016', { kind: 'family', section: 'family', group: family, phase: 'sent', sentAt: '2026-12-12T09:00:00Z' }),
    ];
    return list.map((w, i) => ({ ...w, order: i }));
}

const HYPOTHESES = new Map<string, ResearchHypothesis>([['H0004', {
    id: 'H0004', title: 'Kdo je otcem Josefa', status: 'open',
    variants: [{ id: 'A', title: 'Otec Jan Fíšek', links: [] }, { id: 'B', title: 'Otec Václav Fíšek', links: [] }],
    proposal: { variant: 'B', text: 'Křest uvádí Václava' },
}]]);

function ctx(lang: Language = 'en', o: Partial<AgentTextContext> = {}): AgentTextContext {
    return {
        lang, now: NOW, research: 'Fíškovi z Čapkova', grouped: true, order: 'recommended', groups: true,
        personName: (refn) => ({ P0001: 'Josef Fíšek', P0003: 'Anna Fíšková' } as Record<string, string>)[refn] ?? null,
        hypotheses: HYPOTHESES, ...o,
    };
}

/** The ids of the items in the order the text lists them. */
const listedIds = (text: string): string[] => [...text.matchAll(/^### \d+\. (\S+) · /gm)].map(m => m[1]);

describe('tasks for an agent: order', () => {
    it('follows the app: To do then Awaiting a reply, each place where its first item stands, items within it in the research order', () => {
        const items = waiting();
        const phases = waitingPhases(items, 'all', 'recommended', true, {});
        const app = [...phases.todo, ...phases.sent].flatMap(g => g.items.map(w => w.id));
        const text = waitingAgentText(items, ctx());
        expect(listedIds(text)).toEqual(app);
        // The places group the research's mixed order: the archive's three first, then the office's.
        expect(listedIds(text).slice(0, 5)).toEqual(['T0001', 'T0004', 'T0010', 'T0002', 'T0011']);
        // To do before Awaiting a reply, each under its heading with its count.
        expect(text.indexOf('## To do · 14')).toBeGreaterThan(0);
        expect(text.indexOf('## Awaiting a reply · 2')).toBeGreaterThan(text.indexOf('## To do · 14'));
    });

    it('a time order without groups: one list by time, as the app draws it', () => {
        const items = waiting().map((w, i) => ({ ...w, at: new Date(NOW - (i + 1) * 3_600_000).toISOString() }));
        const order = agentTaskOrder(items, { order: 'oldest', groups: false, grouped: true });
        expect(order.todo.map(w => w.id)).toEqual(items.filter(w => w.phase !== 'sent').map(w => w.id).reverse());
    });

    it('an older research (no sections): its own order, a place question not pulled apart', () => {
        const items = waiting().map(({ section: _s, group: _g, ...w }) => w as LiveWaiting);
        const order = agentTaskOrder(items, { grouped: false });
        expect(order.todo.map(w => w.id)).toEqual(items.filter(w => w.phase !== 'sent').map(w => w.id));
    });
});

describe('tasks for an agent: by the filter (1220)', () => {
    it('lists only what the filter shows, to do and awaiting a reply, in the same order; the counts stay those of all', () => {
        const items = waiting();
        const all = listedIds(waitingAgentText(items, ctx()));
        // A filter of letters: two to do, one sent (given in another order than the app's).
        const shown = new Set(['T0015', 'T0011', 'T0002']);
        const text = waitingAgentText(items, ctx(), shown);
        const ids = listedIds(text);
        expect(ids).toEqual(all.filter(id => shown.has(id)));
        expect(ids).toEqual(['T0002', 'T0011', 'T0015']);
        expect(text).toContain('## To do · 2');
        expect(text).toContain('## Awaiting a reply · 1');
        expect(text).toContain('Listed: the 3 of 16 the filter of Awaiting action shows in the app, in its order.');
        expect(text).toContain('To do: 14 · awaiting a reply: 2');
        expect(text).not.toContain('T0001');
    });

    it('all: no "Listed" of a filter', () => {
        const text = waitingAgentText(waiting(), ctx());
        expect(text).toContain('Listed: all, in the order of Awaiting action in the app.');
        expect(listedIds(text)).toHaveLength(16);
    });

    it('only sent ones shown: listed under Awaiting a reply, none to do', () => {
        const text = waitingAgentText(waiting(), ctx(), new Set(['T0016']));
        expect(listedIds(text)).toEqual(['T0016']);
        expect(text).not.toContain('## To do');
    });

    it('nothing the filter shows is still in the research: says nothing awaits', () => {
        const text = waitingAgentText(waiting(), ctx(), new Set(['T9999']));
        expect(text).toContain('Nothing awaits action.');
        expect(listedIds(text)).toEqual([]);
    });

    it('in every language the filter is said, impersonally', () => {
        for (const lang of ['cs', 'en', 'de', 'pl'] as Language[]) {
            const A = getStringsForLang(lang).live.agentTasks;
            const text = waitingAgentText(waiting(), ctx(lang), new Set(['T0002']));
            expect(text).toContain(A.listedFiltered(1, 16));
            expect(`${A.lead} ${A.linkAll} · ${A.linkFiltered(3)}`).not.toMatch(/\b(you|your|Sie|Ihr|du|vy|váš|wasz)\b/i);
        }
    });
});

describe('tasks for an agent: what each task says', () => {
    const text = waitingAgentText(waiting(), ctx());
    const block = (id: string): string => {
        const at = text.indexOf(`. ${id} · `);
        const next = text.indexOf('\n### ', at + 1);
        return text.slice(at, next < 0 ? undefined : next);
    };

    it('images: the place and its website, the book, which images are missing, the folder and how to deliver', () => {
        const b = block('T0001');
        expect(b).toContain('- Kind: Images · Archiv Čapkov (Archive)');
        expect(b).toContain('- Website: https://archiv.example/capkov');
        expect(b).toContain('- Book: Matrika N Čapkov 1841–1860 (B0002)');
        expect(b).toContain('- Images: asked for 57–59 · saved 1 of 3 · missing 58–59');
        expect(b).toContain('- Folder: /Výzkum/inbox/B0002');
        expect(b).toContain('- Deliver: Images 58–59 as files (JPG or PNG)');
        expect(b).toContain('- Person: P0003 Anna Fíšková');
        expect(b).toContain('“Add images”');
        expect(b).not.toContain('strom task sent');
    });

    it('a letter: to whom, what it waits on, Sent with the research’s command, the reply by Answer', () => {
        const b = block('T0002');
        expect(b).toContain('- To: Fara Velký Dvůr');
        expect(b).toContain('- Waiting on: Odpověď fary o křtu');
        expect(b).toContain('“Sent” at this task in the app, or in the research’s terminal: strom task sent T0002');
        expect(b).toContain('- How to answer: the reply, once it comes: “Answer” at this task in the app');
    });

    it('sent: the day it went out and the reply by Answer, no Sent again', () => {
        expect(block('T0015')).toContain('- Sent: 2026-12-10');
        expect(block('T0016')).toContain('- Sent: 2026-12-12');
        expect(block('T0015')).toContain('- When done: the reply, once it comes: “Answer”');
        expect(block('T0015')).not.toContain('strom task sent');
    });

    it('a place question: the facts, whom and when, every candidate with its source, and each answer', () => {
        const b = block('L0007');
        expect(b).toContain('- Question: Where is');
        expect(b).toContain('- Written in the facts: “Čapkov”');
        expect(b).toContain('- About: 4 people, 1890–1935');
        expect(b).toContain('- Option: A: Čapkov, Okres Dvůr, CZ (49.1, 15.2) — Fara a matrika · Místopis https://mistopis.example/capkov');
        expect(b).toContain('- Option: B: Čapkovice, CZ (49.7, 16.1)');
        expect(b).toContain('“It is A: Čapkov” | “It is B: Čapkovice” | “None of them” | “Don’t know”');
        expect(b).not.toContain('Decided by a person');
    });

    it('a hypothesis: its versions and the agent’s proposal, chosen in the app', () => {
        const b = block('H0004');
        expect(b).toContain('- Options: A: Otec Jan Fíšek | B: Otec Václav Fíšek');
        expect(b).toContain('- Proposal: proposed by the agent: B · Křest uvádí Václava');
        expect(b).toContain('“Choose”');
    });

    it('consent to an archive and a check of a site: “Decided by a person”, no way for the agent to answer', () => {
        const p = block('W-P-1');
        expect(p).toContain('- Waiting on: Podmínky: jen ruční stahování');
        expect(p).toContain('- Decided by a person.');
        expect(p).not.toContain('How to answer');
        const c = block('T0009');
        expect(c).toContain('- Options: It works – the book and its images can be seen | Only to be viewed there | It does not work');
        expect(c).toContain('- Decided by a person.');
        expect(c).not.toContain('When done');
    });

    it('the kinds a person decides', () => {
        for (const kind of ['permission', 'check', 'takeover', 'import', 'conflict', 'story', 'houseStory'] as const) {
            expect(decidedByPerson(item('X', { kind }))).toBe(true);
        }
        for (const kind of ['place', 'hypothesis', 'images', 'letter', 'family', 'web', 'aside', 'branch'] as const) {
            expect(decidedByPerson(item('X', { kind }))).toBe(false);
        }
        expect(decidedByPerson(item('T1', { kind: 'other', takeBack: { ids: ['E0001'], yes: 'Ano', no: 'Ne' } }))).toBe(true);
    });

    it('never a person’s dates: only their REFN and name', () => {
        expect(text).not.toMatch(/\b1[0-9]{3}-[0-9]{2}-[0-9]{2}\b/);
    });
});

describe('tasks for an agent: a task by hand (waiting.detail)', () => {
    const raw = [{
        id: 'T0020', what: 'Najít sňatek Fíška', on: '', at: '2026-12-02T08:00:00Z', kind: 'other', section: 'other', order: 0,
        where: ['Matrika oddaných Čapkov 1850–1870', 'Index sňatků fary Velký Dvůr'], doneWhen: 'Je známo datum sňatku i jména svědků',
    }, {
        id: 'T0021', what: 'Ověřit dům', on: '', at: '2026-12-02T08:00:00Z', kind: 'other', section: 'other', order: 1,
        where: ['Pozemková kniha', '', 7], doneWhen: '',
    }];

    it('reads where (in order, empty ones left out) and doneWhen; an older research without them: none', () => {
        const [a, b] = sanitizeWaiting(raw, true);
        expect(a.where).toEqual(['Matrika oddaných Čapkov 1850–1870', 'Index sňatků fary Velký Dvůr']);
        expect(a.doneWhen).toBe('Je známo datum sňatku i jména svědků');
        expect(b.where).toEqual(['Pozemková kniha']);
        expect(b.doneWhen).toBeUndefined();
        const [old] = sanitizeWaiting([{ ...raw[0], where: undefined, doneWhen: undefined }], true);
        expect(old.where).toBeUndefined();
        expect(old.doneWhen).toBeUndefined();
    });

    it('the text says where to look, numbered in order, and when it is complete, in every language', () => {
        const items = sanitizeWaiting(raw, true);
        const en = waitingAgentText(items, ctx('en'));
        expect(en).toContain('- Where to look: 1) Matrika oddaných Čapkov 1850–1870; 2) Index sňatků fary Velký Dvůr');
        expect(en).toContain('- Complete when: Je známo datum sňatku i jména svědků');
        expect(en).toContain('- Where to look: Pozemková kniha');
        for (const lang of ['cs', 'de', 'pl'] as Language[]) {
            const A = getStringsForLang(lang).live.agentTasks;
            const text = waitingAgentText(items, ctx(lang));
            expect(text).toContain(`- ${A.where}: 1) Matrika`);
            expect(text).toContain(`- ${A.doneWhen}: Je známo`);
        }
    });
});

describe('tasks for an agent: languages', () => {
    // As impersonal-strings.test.ts: no address of the reader (imperatives for the agent would be allowed, none are used).
    const ADDRESS: Record<Language, RegExp> = {
        en: /\b(you|your|yours|yourself)\b/i,
        de: /\b(Sie|Ihr|Ihre|Ihren|Ihrem|Ihrer|Ihres|Ihnen|du|dein|deine|dir|dich)\b/,
        cs: /(?<![\p{L}])(vy|vás|vám|vaše|váš|jste|tvůj|tvoje|tobě|tebe|ti|tě)(?![\p{L}])/iu,
        pl: /(?<![\p{L}])(ty|ciebie|cię|tobie|twój|twoja|wy|was|wam|wasz|Pan|Pani|Państwo)(?![\p{L}])/u,
    };
    for (const lang of ['en', 'cs', 'de', 'pl'] as Language[]) {
        it(`${lang}: whole, in its words, no address`, () => {
            const A = getStringsForLang(lang).live.agentTasks;
            const text = waitingAgentText(waiting(), ctx(lang));
            expect(text.startsWith(`# ${A.title}\n`)).toBe(true);
            expect(text).toContain(A.human);
            expect(text).toContain(`## ${getStringsForLang(lang).live.waitingPhaseTodo} · 14`);
            expect(listedIds(text)).toHaveLength(16);
            expect(text).not.toMatch(/undefined|null|\[object/);
            // The research's texts (Czech here) aside: only the app's words are checked.
            const own = text.replace(/Úkol T\d+|Odpověď fary o křtu|Kdo je na fotografii|Podmínky: jen ruční stahování|Fara a matrika|Křest uvádí Václava/g, '');
            expect(own).not.toMatch(ADDRESS[lang]);
        });
    }
});
