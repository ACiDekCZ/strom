/**
 * One protection of the living for every output that leaves the tree (spec 166
 * K1.5, C9 of the review of 4 Dec 2026). Each output names its kind; the table
 * OUTPUT_STEPS says what the kind's protection does, so two outputs differ only
 * by a row of it (with the reason), never by code of their own.
 *
 * The steps, in order:
 * 0. a list of people whose rule leads to a list of houses or files goes out
 *    fixed, without its rule, wherever those lists do not go (withListsPinned,
 *    spec 202 K3.3);
 *    whom a value came from is in no output, under full data either (withoutHandedFrom, spec 201 U9);
 * 1. the living as the mode shows them (applyLivingPrivacy): the deceased keep
 *    their sources and attachments (spec 151 K1.4), a share never carries a
 *    house's location hidden by hand (spec 145 T10);
 * 2. "Leave out the living" as the kind leaves them out: a file without them
 *    and their links, a drawing with blank stand-ins, a text written from the
 *    tree without them (omitLivingForText), a list of names naming them as
 *    "Hide names" does; the lists of people naming them as the output does,
 *    a highlight's note too (protectTreeLists, spec 166 C3, 189 U3), and the
 *    texts of the people, couples, sources and files as well, in every kind
 *    (protectTexts, B078: the living of the whole tree, not only of a cut); a list
 *    without its brief and the agent's proposals in a gift, a share and any
 *    protected output (spec 190 N2);
 * 3. the research's texts naming the protected living no more than the output
 *    does (protectResearchRefs, spec 163 K1.4), a cut not even the living of
 *    the tree outside it;
 * 4. the research's workshop gone (stripResearchWork);
 * 5. the mark of a protected file (spec 151 §13).
 * Pure: never touches `data`.
 */

import { strings, getStringsForLang, type Language } from './strings.js';
import type { PersonId, StromData } from './types.js';
import {
    PRIVACY_MARK_FIELD, PRIVACY_ORDER, applyLivingPrivacySteps, cutOutside, dropListNotes, livingPersonIds, namedAsLiving,
    omitLivingForTextSteps, privacyMarkFor, privacyMarkJson, setLineNames, stripResearchWork, textPrivacyMode,
    type LivingPrivacyOptions, type PrivacyMode,
} from './privacy.js';
import { livingNames, protectResearchRefs, type CutOutside } from './gift-research-trace.js';
import { protectTextsSteps } from './living-texts.js';
import { runToEnd } from './steps.js';
import { keepShownPlaces } from './living-places.js';
import { lineNamesOfCut } from './lineage.js';
import { dropItemLists } from './list-kinds.js';
import { withoutHandedFrom } from './handed-from.js';
import { withListsPinned } from './lists-out.js';
import { withoutAgentWork } from './person-lists-data.js';

/** An output that leaves the tree. */
export type OutputKind =
    | 'html' | 'share' | 'sharePacket' | 'table' | 'book' | 'personPage' | 'familyPages' | 'poster' | 'gedcom'
    | 'csv' | 'gift' | 'housePage' | 'statsCsv' | 'treeHealth' | 'print';

/** What a kind's protection does (OUTPUT_STEPS). */
export interface OutputSteps {
    /**
     * How "Leave out the living" leaves them out:
     * - 'file': out of the data with their links (applyLivingPrivacy, omitLivingPersons);
     * - 'blank': kept as blank stand-ins named "Living person" (a drawing keeps their places);
     * - 'textNames': named as "Hide names" names them, then the text's tree without them;
     * - 'names': named as "Hide names" names them, nobody left out (a list of names).
     */
    omit: 'file' | 'blank' | 'textNames' | 'names';
    /** A share with someone else: a house's location hidden by hand is not written even under full data. */
    shared: boolean;
    /** The research's texts: 'protected' under a protection, 'always' also under full data (a gift's own choices), or not at all. */
    researchRefs: 'protected' | 'always' | false;
    /** The research's workshop left out (stripResearchWork). */
    researchWork: boolean;
    /** A protected result carries the file's mark (`privacy`). */
    mark: boolean;
}

/**
 * The protection of each kind. Rows differ only where an output needs it:
 * - html, share, sharePacket: the file of the app and its change packet go
 *   through the same steps, so a packet never carries more than the first
 *   file did (spec 166 C3); the packet carries no mark (it is no file of a
 *   tree), the share's received data had one;
 * - table: a table's file is cells, its research columns are read from the
 *   protected data (spec 151 C4), so the workshop stays for them;
 * - book: a book of a house names people of the last ~100 years by name
 *   (`houseRecent`); its "Living person" in the book's language (as every
 *   output with a `lang`, a gift's package too);
 * - personPage, familyPages: a page is text ("Leave out the living" names them
 *   as "Hide names", then leaves them out);
 * - poster, print: a drawing keeps the places of the living blank, its
 *   texts are names only (no research's texts drawn); a view's print goes
 *   through the poster's print (spec 166 C7);
 * - gedcom, csv: files; GEDCOM writes the research's links, so it takes the
 *   research's texts protected too;
 * - gift: the gift's own choices (`gift`: people shown in full, masks by kind)
 *   and the research's texts even under full data (its others' mode);
 * - housePage, statsCsv: names only — a house page names people of the last
 *   ~100 years too (`recentNamed`), the statistics' file names the scope's person;
 * - treeHealth: the report's rows are text, written from the protected tree
 *   (its findings of the living alone left out under "Leave out the living").
 */
export const OUTPUT_STEPS: Readonly<Record<OutputKind, Readonly<OutputSteps>>> = {
    html: { omit: 'file', shared: false, researchRefs: 'protected', researchWork: true, mark: true },
    share: { omit: 'file', shared: true, researchRefs: 'protected', researchWork: true, mark: true },
    sharePacket: { omit: 'file', shared: true, researchRefs: 'protected', researchWork: true, mark: false },
    table: { omit: 'file', shared: false, researchRefs: 'protected', researchWork: false, mark: false },
    book: { omit: 'textNames', shared: false, researchRefs: 'protected', researchWork: true, mark: false },
    personPage: { omit: 'textNames', shared: false, researchRefs: 'protected', researchWork: true, mark: false },
    familyPages: { omit: 'textNames', shared: false, researchRefs: 'protected', researchWork: true, mark: false },
    poster: { omit: 'blank', shared: false, researchRefs: false, researchWork: false, mark: false },
    print: { omit: 'blank', shared: false, researchRefs: false, researchWork: false, mark: false },
    gedcom: { omit: 'file', shared: false, researchRefs: 'protected', researchWork: false, mark: false },
    csv: { omit: 'file', shared: false, researchRefs: false, researchWork: false, mark: false },
    gift: { omit: 'file', shared: true, researchRefs: 'always', researchWork: true, mark: false },
    housePage: { omit: 'names', shared: false, researchRefs: false, researchWork: false, mark: false },
    statsCsv: { omit: 'names', shared: false, researchRefs: false, researchWork: false, mark: false },
    treeHealth: { omit: 'textNames', shared: false, researchRefs: false, researchWork: false, mark: false },
};

/** What an output adds to its kind's protection. */
export interface ProtectOptions {
    /** The year the living are judged by (default: this year). */
    year?: number;
    /** The output's language: its "Living person" and the research's "left out". Default: the app's. */
    lang?: Language;
    /** A cut: the whole tree it is from (its research's texts name no living person of the tree outside it either). */
    whole?: StromData;
    /** Who is living, judged on `data` before protection (computed when missing). */
    living?: ReadonlySet<string>;
    /** A book of a house: people of the last ~100 years by name only (spec 030 K1.4a). */
    houseRecent?: boolean;
    /** A house page: people of the last ~100 years named as the living, by `label` where the mode leaves no name (spec 151 §7). */
    recentNamed?: { isRecent: (id: PersonId) => boolean; label: string };
    /** A gift's choices (spec 093 §4): people in full, masks by kind, the deceased's details. */
    gift?: Pick<LivingPrivacyOptions, 'fullIds' | 'sensitive' | 'othersSensitive' | 'dead'>;
    /** Called with the protected tree before the research's workshop goes (a screen keeps a story's new version aside). */
    beforeWorkshop?: (tree: StromData) => void;
    /**
     * People who go as under full data whatever the mode, with their photos,
     * attachments, notes, sources and places (spec 179 K1.2): those a relative
     * added to a share, which the share never protected. Their links to the
     * protected stay ids; the protected stay protected.
     */
    keepFull?: ReadonlySet<PersonId>;
    /** The tree's texts as the versions before 3.42 wrote them (`livingTextScrub`): to know the texts of a share sent then. */
    textsBefore?: boolean;
    /** The app's own saved file: no lists of houses and files under full data either (spec 191 P3). */
    withoutItemLists?: boolean;
}

/** The people `data` holds for living (K1.1), judged on the data before any protection. */
export function livingIdsOf(data: StromData, year: number): Set<PersonId> {
    return livingPersonIds(data, year);
}

/**
 * The living of a cut judged by the whole tree it is from (N4 of 3.39/1.44): a person of the cut whom only
 * someone outside it dates (a great-aunt whose daughter was born in 1860) is not living, as the research's
 * output judges her; a person of the cut the whole tree does not hold is judged on the cut.
 */
export function cutLivingIds(cut: StromData, whole: StromData, year: number): Set<PersonId> {
    const inWhole = livingIdsOf(whole, year);
    let inCut: Set<PersonId> | null = null;
    const out = new Set<PersonId>();
    for (const p of Object.values(cut.persons)) {
        if (p.isPlaceholder) continue;
        const living = whole.persons[p.id] ? inWhole.has(p.id) : (inCut ??= livingIdsOf(cut, year)).has(p.id);
        if (living) out.add(p.id);
    }
    return out;
}

/**
 * The lists of people of a protected output (`out`, `source` before the
 * protection; mutates `out`): a list's name, the person its rule is about (a custom
 * rule's too) and its highlight's note (spec 189 U3) name the living as the output does. (People
 * left out are out of the lists and the lineages' corrections already:
 * omitLivingPersons keeps them for the people who stay; the notes on the
 * protected went with their own notes, applyLivingPrivacy.)
 */
function protectTreeLists(out: StromData, source: StromData, omittedLabel: string, outside?: () => CutOutside): void {
    if (!out.personLists?.length) return;
    const scrub = livingNames(out, source, omittedLabel, outside?.());
    out.personLists = out.personLists.map(list => {
        const rule = list.rule;
        const named = rule && (rule.kind === 'ancestors' || rule.kind === 'descendants') && rule.personName
            ? { ...rule, personName: scrub(rule.personName) } : rule;
        const alert = list.alert?.note ? { ...list.alert, note: scrub(list.alert.note) } : list.alert;
        // A custom rule's conditions name people too ("family of", at any depth), one this app cannot read whole as well.
        const custom = list.custom ? { custom: scrubPersonNames(list.custom, scrub) } : {};
        const unknown = list.customUnknown ? { customUnknown: scrubPersonNames(list.customUnknown, scrub) } : {};
        // The research's description of a list (spec 190 W4), which the app keeps and does not show.
        const described = (list as { description?: unknown }).description;
        const description = typeof described === 'string' ? { description: scrub(described) } : {};
        return { ...list, name: scrub(list.name), ...(named ? { rule: named } : {}), ...(alert ? { alert } : {}), ...custom, ...unknown, ...description };
    });
}

/** A list's rule with every `personName` in it through `scrub` (a copy). */
function scrubPersonNames<T>(value: T, scrub: (text: string) => string): T {
    if (Array.isArray(value)) return value.map(v => scrubPersonNames(v, scrub)) as T;
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([k, v]) =>
        [k, k === 'personName' && typeof v === 'string' ? scrub(v) : scrubPersonNames(v, scrub)])) as T;
}

/** The outputs that never carry a list's brief and the agent's proposals, protected or not (spec 190 N2). */
const AGENT_WORK_OUT: ReadonlySet<OutputKind> = new Set<OutputKind>(['gift', 'share', 'sharePacket']);

/**
 * The outputs that carry the lists of houses and files (spec 191), of full data only: the backup and the file of the
 * tree. A gift, a share and any output protecting the living go without them (their names and notes are free
 * text about people), the app's own saved file too (src/export.ts). A gift gets the chosen ones back after its
 * protection, made anew of what is in it (spec 203, planGiftItemLists).
 */
const ITEM_LISTS_OUT: ReadonlySet<OutputKind> = new Set<OutputKind>(['html', 'gedcom']);

/** The lists of `out` without their briefs and the agent's proposals (spec 190 N2; mutates `out`). */
function dropListAgentWork(out: StromData): void {
    if (!out.personLists?.some(l => l.request !== undefined || l.proposed !== undefined)) return;
    out.personLists = out.personLists.map(withoutAgentWork);
}

/**
 * `data` protected for the output `kind` under `mode` (OUTPUT_STEPS): a new
 * tree, `data` untouched.
 */
export function protectForOutput(data: StromData, mode: PrivacyMode, kind: OutputKind, opts: ProtectOptions = {}): StromData {
    return runToEnd(protectForOutputSteps(data, mode, kind, opts));
}

/** protectForOutput in steps (src/steps.ts); `data` must not change before the last one. */
export function* protectForOutputSteps(data: StromData, mode: PrivacyMode, kind: OutputKind, opts: ProtectOptions = {}): Generator<void, StromData, void> {
    const steps = OUTPUT_STEPS[kind];
    const year = opts.year ?? new Date().getFullYear();
    const S = opts.lang ? getStringsForLang(opts.lang) : strings;
    const namesOnly = steps.omit === 'textNames' || steps.omit === 'names';
    const applied = namesOnly ? textPrivacyMode(mode) : mode;
    const keepFull = applied !== 'full' && opts.keepFull?.size ? opts.keepFull : null;
    // A cut judged by the whole tree it is from (N4 of 3.39/1.44), as the research's outputs judge it.
    const whole = opts.whole && opts.whole !== data ? opts.whole : null;
    const judged: ReadonlySet<string> | undefined = opts.living ?? (whole ? cutLivingIds(data, whole, year) : undefined);
    let living: ReadonlySet<string> | undefined;
    // The living the output protects: those kept in full aside.
    const livingNow = (): ReadonlySet<string> => (living ??= keepFull
        ? new Set([...(judged ?? livingIdsOf(data, year))].filter(id => !keepFull.has(id as PersonId)))
        : judged ?? livingIdsOf(data, year));

    // 0. A list of people whose rule leads to a list that does not go out is fixed with its people now (spec 202 K3.3),
    // worked out on the whole data; from then on it is a list as any other.
    const itemLists = ITEM_LISTS_OUT.has(kind) && mode === 'full' && !opts.withoutItemLists;
    const source = itemLists ? data : withListsPinned(data);
    // Whom a value came from (spec 201 U9) goes out in no mode: first of all, so nothing worked out below has it.
    // 1. The living as the mode shows them; the deceased whole with their sources.
    // "Living person" in the output's language (`lang`), not the app's: a book, a gift's package (spec 166 C32).
    let out = yield* applyLivingPrivacySteps(withoutHandedFrom(source), applied, year, {
        keepDeceasedSources: true, livingLabel: S.privacy.livingPerson,
        ...(steps.shared ? { shared: true } : {}),
        ...(steps.omit === 'blank' && mode === 'omit' ? { omitAsBlank: true } : {}),
        ...(mode === 'omit' ? { dropRegions: true } : {}),
        ...(opts.houseRecent ? { recentByName: true } : {}),
        ...(opts.gift ?? {}),
        ...(keepFull ? { fullIds: [...(opts.gift?.fullIds ?? []), ...keepFull] } : {}),
        ...(whole && judged ? { living: judged } : {}),
    });
    if (opts.recentNamed && applied !== 'full') {
        const { isRecent, label } = opts.recentNamed;
        const named = new Set<PersonId>();
        for (const p of Object.values(data.persons)) {
            if (p.isPlaceholder || livingNow().has(p.id) || keepFull?.has(p.id) || !isRecent(p.id)) continue;
            out.persons[p.id] = namedAsLiving(p, applied, label);
            named.add(p.id);
        }
        // Their notes in the lists go with their own (spec 189 U3).
        dropListNotes(out, id => named.has(id));
    }
    // 2. A text without the living (judged on `data`: judged again on a tree without them, a parent dated only by a living child would count as living).
    if (mode === 'omit' && steps.omit === 'textNames') out = yield* omitLivingForTextSteps(out, livingNow());
    // 2a. A cut's lineages named by hand tell no surname that in the whole tree only the living carry (spec 207 K1.4).
    const lineNames = out.lineageOverrides?.names;
    if (whole && applied !== 'full' && lineNames) {
        const inFull = new Set<string>([...(opts.gift?.fullIds ?? []), ...(keepFull ?? [])]);
        const hidden = new Set([...livingIdsOf(whole, year), ...livingNow()].filter(id => !inFull.has(id)) as PersonId[]);
        setLineNames(out, lineNamesOfCut(lineNames, whole, hidden));
    }
    // 2b. The lists of people name the living as the output does (spec 166 C3), every output that may carry them (spec 189 U3).
    let beyond: CutOutside | undefined;
    const outside = whole ? (): CutOutside => (beyond ??= cutOutside(whole, data, year)) : undefined;
    if (applied !== 'full') {
        protectTreeLists(out, data, S.giftTree.trace.omitted, outside);
        // The tree's own texts too: a deceased's note names the living as the output does (B078).
        yield* protectTextsSteps(out, data, S.giftTree.trace.omitted, outside, opts.textsBefore);
    }
    const texted = out;
    // 2c. A gift, a share and an output protecting the living carry a list as a finished fixed one: no brief, no
    // proposed people (spec 190 N2); the backup and an unprotected file of the tree keep both.
    if (AGENT_WORK_OUT.has(kind) || applied !== 'full') dropListAgentWork(out);
    if (!itemLists) dropItemLists(out);
    yield;
    // 3. The research's texts.
    if (steps.researchRefs === 'always' || (steps.researchRefs === 'protected' && mode !== 'full')) {
        out = protectResearchRefs(out, data, S.giftTree.trace.omitted, outside);
    }
    yield;
    // 4. The workshop.
    opts.beforeWorkshop?.(out);
    if (steps.researchWork) out = stripResearchWork(out);
    yield;
    // 5. The mark.
    if (steps.mark) {
        const found = privacyMarkFor(data, mode, year, whole ? judged : undefined);
        // The people kept in full are not among the file's protected.
        const mark = found && keepFull ? (livingNow().size ? { ...found, living: livingNow().size } : null) : found;
        if (mark) (out as StromData & { privacy?: unknown })[PRIVACY_MARK_FIELD] = privacyMarkJson(mark);
    }
    if (out !== texted) keepShownPlaces(texted, out);
    return out;
}

/**
 * The filter of a file that leaves the tree (spec 151 §12, K1.4): the living
 * as `mode` says, the deceased whole with their sources, citations and
 * attachments; a protected result carries its mark (§13); `shared`: a share
 * with someone else, `whole`: the tree a cut is from.
 */
export function applyOutputPrivacy(
    data: StromData, mode: PrivacyMode, currentYear: number = new Date().getFullYear(),
    opts: { shared?: boolean; whole?: StromData; keepFull?: ReadonlySet<PersonId> } = {},
): StromData {
    return protectForOutput(data, mode, opts.shared ? 'share' : 'html', {
        year: currentYear, ...(opts.whole ? { whole: opts.whole } : {}), ...(opts.keepFull ? { keepFull: opts.keepFull } : {}),
    });
}

// ─── The remembered mode ────────────────────────────────────────────────────

/** A mode remembered for a tree's output. */
export interface OutputPrivacyMemory {
    /** The mode chosen (missing: the output follows Settings). */
    mode?: PrivacyMode;
    /** The mode of Settings when it was chosen (since 3.36): a stricter one set later wins over the choice. */
    settings?: PrivacyMode;
    /** Chosen in the dialog (an entry of 3.36 betas without `settings`, spec 151 N11). */
    chosen?: boolean;
}

/** The mode every output starts with when nobody chose one (3.35 wrote it into memories nobody chose). */
const IMPLICIT_DEFAULT: PrivacyMode = 'initials';

const stricterThan = (a: PrivacyMode, b: PrivacyMode): boolean => PRIVACY_ORDER.indexOf(a) > PRIVACY_ORDER.indexOf(b);

/**
 * The remembered mode that still applies (spec 166 K1.5; the rule of spec 151
 * N11): a mode chosen for the tree stands, unless Settings is stricter now
 * and was changed after the choice (the entry's `settings` differs). An older
 * entry without `settings`: a mode chosen stands, the default "Initials" a
 * 3.35 output wrote without a choice does not stand over a stricter Settings.
 */
export function rememberedOutputPrivacy(memory: OutputPrivacyMemory | null | undefined, settings: PrivacyMode): PrivacyMode | undefined {
    const saved = memory?.mode;
    if (!saved || !PRIVACY_ORDER.includes(saved)) return undefined;
    if (!stricterThan(settings, saved)) return saved;
    if (memory.settings) return memory.settings === settings ? saved : undefined;
    return !memory.chosen && saved === IMPLICIT_DEFAULT ? undefined : saved;
}

/**
 * The entry to remember after an output under `mode` with Settings at
 * `settings`: the mode only when it is not Settings' own (an output that kept
 * the default follows Settings later, whatever it becomes).
 */
export function outputPrivacyEntry(mode: PrivacyMode, settings: PrivacyMode): OutputPrivacyMemory {
    return mode === settings ? { settings } : { mode, settings };
}
