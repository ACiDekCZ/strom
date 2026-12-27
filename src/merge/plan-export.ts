/**
 * "Save the list…" of step 5 (spec 134 §8, K6.4): the plan as text, group by
 * group as step 5 lists it, and as JSON (the plan itself, for another
 * program to read; the app never reads it back). Only what is ticked happens,
 * so the text lists only items that are on. Living people are named as the
 * protection of the living asks (§13 13e): initials, "Living person", or in
 * full; their details are written out in neither file, and the free texts
 * (notes, titles, file names, first values) name the living of both trees the
 * same way (B078, living-texts.ts).
 * No DOM here: step 5 and the tests share it.
 */

import { strings } from '../strings.js';
import { livingTextScrub } from '../living-texts.js';
import { inferBirthUpperBounds, isLivingPerson, namedAsLiving, type PrivacyMode } from '../privacy.js';
import type { Partnership, Person, PersonId, StromData } from '../types.js';
import type { GedcomDroppedTag } from '../ged-parser.js';
import { isTreeSource, notTakenText } from './wizard-text.js';
import { changesValue, planCounts, type MergePlan, type PlanItem } from './plan.js';
import { afterText } from './plan-rules.js';

export interface PlanExportContext {
    /** The import's data (names of its people, sources, places, files). */
    source: StromData;
    /** The target as compared (names of the tree's people). */
    target: StromData;
    /** How living people are named; 'initials' when not given. */
    privacy?: PrivacyMode;
    /** The year living is judged by (tests); this year when not given. */
    year?: number;
}

/** The people of one of the trees as the files name them; `living`: by this tree's own data. */
interface Names { name(id: string, hidden: boolean): string; living(id: string): boolean }

/** Names of people as the protection of the living asks. */
function namer(data: StromData, mode: PrivacyMode, year: number): Names {
    const bounds = mode === 'full' ? undefined : inferBirthUpperBounds(data);
    const cache = new Map<string, boolean>();
    const living = (id: string): boolean => {
        if (mode === 'full') return false;
        let v = cache.get(id);
        if (v === undefined) {
            const p = data.persons[id as PersonId];
            cache.set(id, v = !!p && !p.isPlaceholder && isLivingPerson(p, year, bounds));
        }
        return v;
    };
    const initial = (s: string): string => s.trim() ? `${s.trim()[0].toUpperCase()}.` : '';
    const name = (id: string, hidden: boolean): string => {
        const p: Person | undefined = data.persons[id as PersonId];
        if (!p) return '?';
        const full = [p.firstName, p.lastName].filter(Boolean).join(' ') || '?';
        if (!hidden) {
            const years = [p.birthDate, p.deathDate].map(d => /\d{4}/.exec(d ?? '')?.[0] ?? '');
            return years[0] || years[1] ? `${full} (${years[0]}–${years[1]})` : full;
        }
        if (mode === 'initials') return [initial(p.firstName), initial(p.lastName)].filter(Boolean).join(' ') || '?';
        if (mode === 'minimal') return [strings.privacy.livingPerson, p.lastName].filter(Boolean).join(' ');
        return strings.privacy.livingPerson;
    };
    return { name, living };
}

/** Whose name the files write shortened: a person of the tree, one of the import. */
interface Hidden { tree(id: PersonId): boolean; source(id: PersonId): boolean }

/** The free texts of the plan as the files write them: someone's own words, a record's title. */
interface Texts { free(text: string): string; record(text: string): string }

/**
 * The texts' protection (B078) over both trees at once: the living of either
 * are named in them as the files name the people. The ids of the two trees
 * may be the same, so each gets its tree's mark.
 */
function planTexts(ctx: PlanExportContext, hidden: Hidden, mode: PrivacyMode): Texts {
    const all = { persons: {}, partnerships: {} } as { persons: Record<string, Person>; partnerships: Record<string, Partnership> };
    const shown: Record<string, Person> = {};
    for (const [mark, data, isHidden] of [['t', ctx.target, hidden.tree], ['s', ctx.source, hidden.source]] as const) {
        for (const p of Object.values(data.persons)) {
            const id = `${mark}:${p.id}` as PersonId;
            all.persons[id] = { ...p, id };
            if (isHidden(p.id)) {
                const named = namedAsLiving(p, mode);
                delete named.refn;
                shown[id] = { ...named, id };
            } else shown[id] = all.persons[id];
        }
        for (const u of Object.values(data.partnerships)) {
            all.partnerships[`${mark}:${u.id}`] = { ...u, person1Id: `${mark}:${u.person1Id}` as PersonId, person2Id: `${mark}:${u.person2Id}` as PersonId };
        }
    }
    const scrub = livingTextScrub({ ...all, persons: shown } as StromData, all as StromData, strings.giftTree.trace.omitted);
    if (!scrub) return { free: t => t, record: t => t };
    // A file name joins its words with "_", a GEDCOM line writes the surname in slashes: a name in them is one too.
    const loose = (one: (text: string) => string) => (text: string): string => {
        const now = one(text);
        if (now !== text || !/[_/]/.test(text)) return now;
        const plain = text.replace(/[_/]/g, ' ');
        const said = one(plain);
        return said === plain ? text : said;
    };
    return { free: loose(scrub.free), record: loose(scrub.record) };
}

/** The plan for the JSON file: a living person's values taken out, the living named in the texts as the text file names them. */
function protectedPlan(plan: MergePlan, hidden: Hidden, sourceName: (id: string) => string, texts: Texts, examples: boolean): MergePlan {
    const items = plan.items.map((i): PlanItem => {
        if (i.kind === 'field') {
            const { before, after, ...rest } = i;
            return (hidden.tree(i.person) ? { ...rest, hidden: true } : { ...i, before: texts.free(before), after: texts.free(after) }) as PlanItem;
        }
        if (i.kind === 'field-both') {
            const { value, ...rest } = i;
            return (hidden.tree(i.person) ? { ...rest, hidden: true } : { ...i, value: texts.free(value) }) as PlanItem;
        }
        // A place is its own name.
        if (i.kind === 'place') return { ...i, id: texts.free(i.id), ...(i.joinedWith !== undefined ? { joinedWith: texts.free(i.joinedWith) } : {}) };
        return i;
    });
    const target = { ...plan.target, name: texts.free(plan.target.name) };
    // A group is named after its people ("Name and children").
    const groups = plan.groups?.map(g => {
        const named = g.persons.some(id => hidden.source(id));
        const title = named ? sourceName(g.persons[0]) : texts.free(g.title);
        if (g.ownTreeName === undefined) return { ...g, title };
        return { ...g, title, ownTreeName: named ? strings.mergeWizard.ownTreeName(target.name, title) : texts.free(g.ownTreeName) };
    });
    return {
        ...plan, items, target, source: { ...plan.source, label: texts.free(plan.source.label) },
        notTaken: plan.notTaken.map(d => ({ ...d, ...(d.label ? { label: texts.free(d.label) } : {}), example: examples ? texts.free(d.example) : '' })),
        ...(groups ? { groups } : {}),
    };
}

/**
 * "Save list…" of step 1: the lines of the file the tree does not take over,
 * protected as the saved plan protects them (`target`: the open tree, whose
 * living may be named in them too). Each line's first value belongs to
 * somebody of the file: with anyone living in it none is written.
 */
export function exportNotTaken(sourceLabel: string, dropped: readonly GedcomDroppedTag[], ctx: PlanExportContext): string {
    const mode = ctx.privacy ?? 'initials';
    if (mode === 'full') return notTakenText(sourceLabel, dropped);
    const year = ctx.year ?? new Date().getFullYear();
    const hidden: Hidden = { tree: namer(ctx.target, mode, year).living, source: namer(ctx.source, mode, year).living };
    const texts = planTexts(ctx, hidden, mode);
    const examples = !(Object.keys(ctx.source.persons) as PersonId[]).some(id => hidden.source(id));
    return notTakenText(texts.free(sourceLabel), dropped.map(d => ({
        ...d, ...(d.label ? { label: texts.free(d.label) } : {}), example: examples ? texts.free(d.example) : '',
    })));
}

/** The plan as text (group by group) and as JSON. */
export function exportPlan(plan: MergePlan, ctx: PlanExportContext): { txt: string; json: string } {
    const t = strings.mergeWizard;
    const mode = ctx.privacy ?? 'initials';
    const year = ctx.year ?? new Date().getFullYear();
    const src = namer(ctx.source, mode, year);
    const tree = namer(ctx.target, mode, year);
    // The people of the import joined with each of the tree: more than one may be.
    const joined = new Map<PersonId, PersonId[]>();
    const joinedTo = new Map<PersonId, PersonId>();
    for (const i of plan.items) {
        if (i.kind !== 'person-join' || !i.on) continue;
        const list = joined.get(i.target);
        if (list) list.push(i.id); else joined.set(i.target, [i.id]);
        joinedTo.set(i.id, i.target);
    }
    // The tree's person, or any of the import joined with it, is living (a death the tree knows decides).
    const hiddenInTree = (id: PersonId): boolean => {
        if (tree.living(id)) return true;
        const p = ctx.target.persons[id];
        return !p?.deathDate && !p?.isDeceased && (joined.get(id) ?? []).some(from => src.living(from));
    };
    const hidden: Hidden = {
        tree: hiddenInTree,
        source: id => {
            const to = joinedTo.get(id);
            return src.living(id) || (!!to && hiddenInTree(to));
        },
    };
    const treeName = (id: string): string => tree.name(id, hidden.tree(id as PersonId));
    const sourceName = (id: string): string => src.name(id, hidden.source(id as PersonId));
    const texts: Texts = mode === 'full' ? { free: t => t, record: t => t } : planTexts(ctx, hidden, mode);
    // A line not taken over comes with its first value ("Name: value"), whoever it belongs to.
    const examples = mode === 'full' || !(Object.keys(ctx.source.persons) as PersonId[]).some(id => hidden.source(id));
    const label = (field: string): string => (t.fieldNames as Record<string, string>)[field] ?? field;
    const on = <K extends PlanItem['kind']>(kind: K): Array<PlanItem & { kind: K }> =>
        plan.items.filter((i): i is PlanItem & { kind: K } => i.kind === kind && (!('on' in i) || i.on));

    const lines: string[] = [`${t.planTitle}: ${texts.free(plan.source.label)} → ${texts.free(plan.target.name)}`, plan.createdAt, ''];
    const group = (title: string, items: string[]): void => {
        if (!items.length) return;
        lines.push(`${title} (${items.length})`, ...items.map(i => `  ${i}`), '');
    };

    group(t.gNew, on('person-add').map(i => `+ ${sourceName(i.id)}`));
    group(t.gJoined, on('person-join').filter(i => !i.standIn).map(i => `= ${sourceName(i.id)} · ${t.joinedWith(treeName(i.target))}`));
    group(t.gFields, [
        ...on('field').filter(changesValue).map(i => hidden.tree(i.person)
            ? `~ ${treeName(i.person)}: ${label(i.field)}`
            : `~ ${treeName(i.person)}: ${label(i.field)}: ${texts.free(i.before) || '—'} → ${texts.free(afterText(i.field, i.before, i.after)) || '—'}`),
        ...on('field-both').map(i => `~ ${treeName(i.person)}: ${label(i.field)}${hidden.tree(i.person) ? '' : `: + ${texts.free(i.value)}`}`),
    ]);
    group(t.gFills, on('fill').map(i => `~ ${treeName(i.person)}: ${label(i.field)}`));
    group(t.gCoupleFills, on('couple-fill').map(i => {
        const u = ctx.target.partnerships[i.couple];
        return `~ ${u ? `${treeName(u.person1Id)} & ${treeName(u.person2Id)}` : i.couple}: ${t.coupleFieldNames[i.field]}`;
    }));
    group(t.gLinks, [
        ...on('partnership-add').map(i => {
            const u = ctx.source.partnerships[i.id as keyof StromData['partnerships']];
            return `+ ${u ? `${sourceName(u.person1Id)} & ${sourceName(u.person2Id)}` : i.id}`;
        }),
        ...on('link-add').map(i => {
            const [child, parent] = i.id.split('<');
            return `+ ${sourceName(child)} ← ${sourceName(parent)}`;
        }),
    ]);
    const record = (kind: 'source' | 'place' | 'media', title: (id: string) => string, joined: (id: string) => string): string[] =>
        on(kind).map(i => i.joinedWith ? `= ${title(i.id)} · ${t.joinedWith(joined(i.joinedWith))}` : `+ ${title(i.id)}`);
    group(t.gSources, record('source',
        id => texts.record(ctx.source.sources?.[id]?.title || id),
        id => texts.record(ctx.target.sources?.[id]?.title || id)));
    group(t.gPlaces, record('place', texts.free, texts.free));
    group(t.gMedia, record('media',
        id => texts.free(ctx.source.media?.[id]?.name || id),
        id => texts.free(ctx.target.media?.[id]?.name || id)));
    const skipped = plan.items.flatMap(i => i.kind === 'skip' || (i.kind === 'person-add' && !i.on) ? [i.id] : []);
    group(t.gSkipped, skipped.map(id => `- ${sourceName(id)}`));
    group(t.cntPending, plan.items
        .filter((i): i is Extract<PlanItem, { kind: 'person-pending' | 'group-pending' }> => i.kind === 'person-pending' || i.kind === 'group-pending')
        .map(i => `? ${sourceName(i.id)}`));
    group(t.gNotTaken, plan.notTaken.filter(d => d.count > 0).map(d => t.notTakenItem(d.label ? `${d.tag} – ${texts.free(d.label)}` : d.tag, d.count, examples ? texts.free(d.example) : '')));

    const c = planCounts(plan);
    lines.push(`${t.cntJoined} ${c.joined} · ${t.cntNew} ${c.added} · ${t.cntSkipped} ${c.skipped} · ${t.cntPending} ${c.pending} · ${t.cntTotal(c.total, isTreeSource(plan.source))}`, '');
    return { txt: lines.join('\n'), json: JSON.stringify(mode === 'full' ? plan : protectedPlan(plan, hidden, sourceName, texts, examples), null, 2) };
}
