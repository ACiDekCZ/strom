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
import type { Person, PersonId, ResearchEdgeHypo, ResearchHypothesis, StromData } from './types.js';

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

/**
 * The trace for the people of `data` (null: nothing to write). A hypothesis
 * counts when a person of the tree names, by its number, a person outside the
 * tree that is in the file; the person outside the tree then carries the
 * hypotheses naming a person of the tree in the file.
 */
export function giftResearchTrace(data: StromData, lang: Language, shown: readonly ShownJoin[] = []): GedcomResearchTrace | null {
    const T = getStringsForLang(lang).giftTree.trace;
    const byRefn = new Map<string, PersonId>();
    for (const p of Object.values(data.persons)) if (p.refn && !p.isPlaceholder) byRefn.set(p.refn, p.id);
    const isIsland = (id: PersonId | undefined): id is PersonId => !!id && !!data.persons[id]?.research?.island;
    const hypotheses = new Map<string, ResearchHypothesis>();
    for (const p of Object.values(data.persons)) {
        for (const h of p.research?.hypotheses ?? []) if (h.id && !hypotheses.has(h.id)) hypotheses.set(h.id, h);
    }
    const shownOf = new Map(shown.map(s => [s.hypo, s.variant]));
    const persons = new Map<PersonId, GedcomTracePerson>();

    for (const p of Object.values(data.persons)) {
        const edge = p.research?.edge;
        if (!edge || p.research?.island || p.isPlaceholder) continue;
        const hypos: GedcomTraceEdge['hypos'] = [];
        const notes: string[] = [];
        for (const h of edge.hypos) {
            const joins = joinsOf(h).filter(j => isIsland(byRefn.get(j.person)));
            if (joins.length === 0) continue;
            hypos.push({ id: h.id, joins: joins.map(j => ({ person: j.person, ...(j.variants?.length ? { variants: [...j.variants] } : {}) })) });
            const rec = hypotheses.get(h.id);
            const parts: string[] = [];
            const status = rec?.status ?? 'open';
            const head = T.head(h.id, T.status[status] ?? status);
            const title = oneLine(rec?.title);
            parts.push(title ? `${head} – ${title}` : head);
            const note = oneLine(rec?.note);
            if (note) parts.push(note);
            const variants = (rec?.variants ?? []).filter(v => oneLine(v.title)).map(v => `${v.id} – ${oneLine(v.title)}`);
            if (variants.length) parts.push(`${T.variants}: ${variants.join('; ')}`);
            parts.push(T.join(joins.map(j => nameOf(data.persons[byRefn.get(j.person)!])).join(', ')));
            const chosen = shownOf.get(h.id);
            if (chosen) parts.push(T.shown(chosen));
            notes.push(parts.join('\n'));
        }
        if (hypos.length === 0) continue;
        persons.set(p.id, { notes, edge: { missing: edge.missing, ...(edge.scope ? { scope: edge.scope } : {}), hypos } });
    }

    for (const p of Object.values(data.persons)) {
        const island = p.research?.island;
        if (!island || p.isPlaceholder) continue;
        const hypos = island.hypos.filter(h => {
            const to = h.join ? byRefn.get(h.join) : undefined;
            return !!to && !data.persons[to]?.research?.island;
        });
        if (hypos.length === 0) continue;
        const notes: string[] = [];
        const byAnchor = new Map<string, string[]>();
        for (const h of hypos) {
            const list = byAnchor.get(h.join!) ?? [];
            if (!list.includes(h.id)) list.push(h.id);
            byAnchor.set(h.join!, list);
        }
        for (const [refn, ids] of byAnchor) notes.push(T.island(nameOf(data.persons[byRefn.get(refn)!]), ids.join(', ')));
        persons.set(p.id, {
            notes,
            island: { size: island.size, hypos: hypos.map(h => ({ id: h.id, join: h.join!, ...(h.variants?.length ? { variants: [...h.variants] } : {}) })) },
        });
    }
    return persons.size > 0 ? { persons } : null;
}
