/**
 * The research's trace in a GEDCOM of the extended cut (spec 163 K1.6): for
 * the families outside the tree the file carries, the hypotheses that would
 * join them — their text, versions and status as a NOTE another program
 * shows, and the research's own marks (`_STROM_EDGE`, `_STROM_ISLAND`, only
 * the hypotheses and joins) a research reads back. No tasks, no waiting, no
 * working notes: they stay in the research.
 *
 * Built from the data that goes into the file (already protected): a person
 * protected as living has no research and no number there, so nothing of
 * them shows here either (093 K6.5).
 */

import type { GedcomResearchTrace, GedcomTraceEdge, GedcomTracePerson } from './ged-exporter.js';
import { shownName } from './person-name.js';
import { getStringsForLang, type Language } from './strings.js';
import type { Person, PersonId, ResearchEdgeHypo, ResearchHypothesis, ResearchVariantLink, StromData } from './types.js';

/** A version of a hypothesis the view of the tree shows as joined (spec 135): its letter. */
export interface ShownJoin {
    hypo: string;
    variant: string;
}

function joinsOf(h: ResearchEdgeHypo): { person: string; variants?: string[] }[] {
    if (h.joins?.length) return h.joins;
    return h.join ? [{ person: h.join, ...(h.variants?.length ? { variants: h.variants } : {}) }] : [];
}

function nameOf(p: Person | undefined): string {
    return (p && shownName(p)) || '?';
}

/** One line of a text: CR/LF folded so the NOTE's own CONT lines stay the only breaks. */
function oneLine(s: string | undefined): string {
    return (s ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
}

/** No name to change (`livingNames` of a cut without anyone protected). */
const SAME = (text: string): string => text;

/** A text for a regular expression, word for word. */
function escapeRe(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The words of a person's names (given names, birth and married surname). */
function nameWords(p: Person): string[] {
    return [p.firstName, p.lastName, p.marriedSurname, p.marriedFirstName]
        .flatMap(n => (n ?? '').split(/[\s,]+/))
        .map(w => w.trim())
        .filter(w => w.length > 1);
}

/**
 * The names of the living the protection shortens or leaves out, as the
 * trace's free texts (a hypothesis' title, note, versions) must write them:
 * the whole name as the file names the person, a word of the name the file
 * does not carry anywhere as "…". A text of the research never says more of a living
 * person than the rest of the file (093 K6.4).
 */
export function livingNames(data: StromData, source: StromData, omittedLabel: string): (text: string) => string {
    const whole: [RegExp, string][] = [];
    const words = new Set<string>();
    const kept = new Set<string>();
    const around = (w: string): RegExp => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escapeRe(w)}(?![\\p{L}\\p{M}\\p{N}])`, 'giu');
    for (const src of Object.values(source.persons)) {
        if (src.isPlaceholder) continue;
        const inFile = data.persons[src.id];
        const was = shownName(src);
        const now = inFile ? shownName(inFile) : omittedLabel;
        if (inFile && was === now && !!inFile.refn === !!src.refn) continue;
        if (was && was !== '?') whole.push([around(was), now]);
        for (const w of nameWords(src)) words.add(w);
    }
    // A word some name in the file carries (a surname of the deceased of the family) tells nothing more.
    for (const p of Object.values(data.persons)) for (const w of nameWords(p)) kept.add(w.toLocaleLowerCase());
    // Longest first, so a whole name goes before its words.
    whole.sort((a, b) => b[0].source.length - a[0].source.length);
    const single = [...words].filter(w => !kept.has(w.toLocaleLowerCase())).sort((a, b) => b.length - a.length).map(around);
    if (whole.length === 0 && single.length === 0) return SAME;
    return text => {
        let out = text;
        for (const [re, name] of whole) out = out.replace(re, name);
        for (const re of single) out = out.replace(re, '…');
        return out;
    };
}

/** Every text of a hypothesis record through `scrub` (ids and letters carry no names, so they pass as they are). */
function scrubTexts<T>(value: T, scrub: (text: string) => string): T {
    if (typeof value === 'string') return scrub(value) as T;
    if (Array.isArray(value)) return value.map(v => scrubTexts(v, scrub)) as T;
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) out[k] = scrubTexts(v, scrub);
        return out as T;
    }
    return value;
}

/**
 * The research kept in a protected copy (`data`, `source` the same cut before
 * the protection) names no one more than the file does (spec 163 K1.4, 093
 * K6.4): the numbers of people the protection shortened or left out go from
 * the joins and the versions' links, and the hypotheses' texts name them as
 * the file does (`livingNames`). Mutates `data`.
 */
export function protectResearchRefs(data: StromData, source: StromData, omittedLabel: string): StromData {
    const kept = new Set<string>();
    for (const p of Object.values(data.persons)) if (p.refn) kept.add(p.refn);
    const hidden = new Set<string>();
    for (const p of Object.values(source.persons)) if (p.refn && !kept.has(p.refn)) hidden.add(p.refn);
    const scrub = livingNames(data, source, omittedLabel);
    // Nobody shortened or left out: the copy as it is (the cut's fingerprint unchanged).
    if (hidden.size === 0 && scrub === SAME) return data;
    const ok = (ref: string): boolean => !hidden.has(ref);
    for (const p of Object.values(data.persons)) {
        const r = p.research;
        if (!r) continue;
        if (r.edge) {
            for (const h of r.edge.hypos) {
                if (h.joins) h.joins = h.joins.filter(j => ok(j.person));
                if (h.join && !ok(h.join)) {
                    if (h.joins?.length) h.join = h.joins[0].person; else delete h.join;
                }
                if (h.joins && h.joins.length === 0) delete h.joins;
            }
        }
        if (r.island) {
            for (const h of r.island.hypos) if (h.join && !ok(h.join)) delete h.join;
        }
        if (r.hypotheses) {
            r.hypotheses = r.hypotheses.map(h => {
                const out = scrubTexts(h, scrub);
                if (out.variants) {
                    out.variants = out.variants.map(v => {
                        const links = (list: ResearchVariantLink[] | undefined): ResearchVariantLink[] | undefined => list?.flatMap((l): ResearchVariantLink[] => {
                            if (l.kind === 'child') {
                                if (!ok(l.child)) return [];
                                const parents = l.parents.filter(ok);
                                return parents.length ? [{ ...l, parents }] : [];
                            }
                            const persons = l.persons.filter(ok);
                            return persons.length > 1 ? [{ ...l, persons }] : [];
                        });
                        const next = { ...v };
                        if (v.links) next.links = links(v.links) ?? [];
                        if (v.inTree) next.inTree = links(v.inTree) ?? [];
                        return next;
                    });
                }
                return out;
            });
        }
    }
    return data;
}

/**
 * The trace for the people of `data` (null: nothing to write). A hypothesis
 * counts when a person of the tree names, by its number, a person outside the
 * tree that is in the cut; the person outside the tree then carries the
 * hypotheses naming a person of the tree in the cut.
 *
 * `data` is what goes into the file (already protected), `source` the same
 * cut before the protection (default: `data`). The protection comes first,
 * but the trace stays (spec 163 K1.6 × K1.4): a person protected as living
 * has no research and no number in the file, so a join to them goes only
 * into the NOTE, with their name as the file names them (initials, "Living
 * person"), or "living person (left out)" when the protection leaves them
 * out; the research's own marks (`_JOIN`) name only people with their number
 * in the file.
 */
export function giftResearchTrace(
    data: StromData, lang: Language, shown: readonly ShownJoin[] = [], source: StromData = data,
): GedcomResearchTrace | null {
    const T = getStringsForLang(lang).giftTree.trace;
    const byRefn = new Map<string, PersonId>();
    for (const p of Object.values(source.persons)) if (p.refn && !p.isPlaceholder) byRefn.set(p.refn, p.id);
    const isIsland = (id: PersonId | undefined): id is PersonId => !!id && !!source.persons[id]?.research?.island;
    // A person of the cut with their number in the file: the research's marks may name them.
    const linked = (id: PersonId, refn: string): boolean => data.persons[id]?.refn === refn;
    const fileName = (id: PersonId): string => (data.persons[id] ? nameOf(data.persons[id]) : T.omitted);
    const scrub = livingNames(data, source, T.omitted);
    const text = (s: string | undefined): string => scrub(oneLine(s));
    const hypotheses = new Map<string, ResearchHypothesis>();
    for (const p of [...Object.values(data.persons), ...Object.values(source.persons)]) {
        for (const h of p.research?.hypotheses ?? []) if (h.id && !hypotheses.has(h.id)) hypotheses.set(h.id, h);
    }
    const shownOf = new Map(shown.map(s => [s.hypo, s.variant]));
    const persons = new Map<PersonId, GedcomTracePerson>();

    for (const p of Object.values(data.persons)) {
        // The research the file keeps (a living person has none there), with its joins as the research wrote them.
        if (!p.research?.edge || source.persons[p.id]?.research?.island || p.research?.island || p.isPlaceholder) continue;
        const edge = source.persons[p.id]?.research?.edge ?? p.research.edge;
        const hypos: GedcomTraceEdge['hypos'] = [];
        const notes: string[] = [];
        for (const h of edge.hypos) {
            const joins = joinsOf(h).filter(j => isIsland(byRefn.get(j.person)));
            if (joins.length === 0) continue;
            const marked = joins.filter(j => linked(byRefn.get(j.person)!, j.person));
            if (marked.length) {
                hypos.push({ id: h.id, joins: marked.map(j => ({ person: j.person, ...(j.variants?.length ? { variants: [...j.variants] } : {}) })) });
            }
            const rec = hypotheses.get(h.id);
            const parts: string[] = [];
            const status = rec?.status ?? 'open';
            const head = T.head(h.id, T.status[status] ?? status);
            const title = text(rec?.title);
            parts.push(title ? `${head} – ${title}` : head);
            const note = text(rec?.note);
            if (note) parts.push(note);
            const variants = (rec?.variants ?? []).filter(v => text(v.title)).map(v => `${v.id} – ${text(v.title)}`);
            if (variants.length) parts.push(`${T.variants}: ${variants.join('; ')}`);
            parts.push(T.join(joins.map(j => fileName(byRefn.get(j.person)!)).join(', ')));
            const chosen = shownOf.get(h.id);
            if (chosen) parts.push(T.shown(chosen));
            notes.push(parts.join('\n'));
        }
        if (notes.length === 0) continue;
        persons.set(p.id, { notes, ...(hypos.length ? { edge: { missing: edge.missing, ...(edge.scope ? { scope: edge.scope } : {}), hypos } } : {}) });
    }

    for (const p of Object.values(data.persons)) {
        // The island's own block, only where the file keeps it (a living person has no research there).
        if (!p.research?.island || p.isPlaceholder) continue;
        const island = source.persons[p.id]?.research?.island ?? p.research.island;
        const hypos = island.hypos.filter(h => {
            const to = h.join ? byRefn.get(h.join) : undefined;
            return !!to && !isIsland(to);
        });
        if (hypos.length === 0) continue;
        const notes: string[] = [];
        const byAnchor = new Map<string, string[]>();
        for (const h of hypos) {
            const list = byAnchor.get(h.join!) ?? [];
            if (!list.includes(h.id)) list.push(h.id);
            byAnchor.set(h.join!, list);
        }
        for (const [refn, ids] of byAnchor) notes.push(T.island(fileName(byRefn.get(refn)!), ids.join(', ')));
        const marked = hypos.filter(h => linked(byRefn.get(h.join!)!, h.join!));
        persons.set(p.id, {
            notes,
            ...(marked.length ? { island: { size: island.size, hypos: marked.map(h => ({ id: h.id, join: h.join!, ...(h.variants?.length ? { variants: [...h.variants] } : {}) })) } } : {}),
        });
    }
    return persons.size > 0 ? { persons } : null;
}
