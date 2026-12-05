/**
 * One mark of reliability per fact (spec 066 §2): a small pill beside the
 * fact — confirmed by a person (✓), proven (●● / ●○), the research's
 * probable / possible, from the family tree (○○, dashed), a lead, no source
 * (dotted). Steps differ by dots, ✓ and the frame, never by colour.
 * Read-only: the research and the app's import record decide it, the pill
 * only shows it. No step, no pill.
 *
 * The pill is a button: its title says the whole step; a click (on touch a
 * tap) opens the same text under the row with a link into the help, a second
 * click, a click elsewhere or Esc closes it.
 */

import { FactPart, FactStatus, ImportRecord, Person, StromData } from '../types.js';
import { strings, getCurrentLanguage, getStringsForLang } from '../strings.js';
import { formatFlexDate } from '../dates.js';
import { importDateText, importProgramLabel } from '../import-next.js';
import { isMergedTreeImport } from '../import-origin.js';
import {
    CardStatus, CardStatusClass, CardStatusOptions, FACT_MARK_KEYS, FactMark, FactMarkKey, FactMarkStep, FactReliability, MarkStep,
    PersonOriginSummary, cardStatus, factMarkKey, reliabilityStep, sameStep,
} from '../reliability.js';
import { StatusTipHost, closeStatusTip, installStatusTips } from './status-tip.js';

const escText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s: string): string => escText(s).replace(/"/g, '&quot;');

type Lang = 'cs' | 'en' | 'de' | 'pl';

function uiLang(): Lang {
    const l = getCurrentLanguage();
    return l === 'cs' || l === 'de' || l === 'pl' ? l : 'en';
}

/** The words of a language: an output's (book, pages, a saved file) when it says one, else the UI's. */
const wordsOf = (lang?: Lang) => (lang ? getStringsForLang(lang) : strings);

/** The status's name in the UI language ('' for none). */
export function factStatusLabel(status: FactStatus | undefined): string {
    return status ? strings.factStatus[status] : '';
}

/** The pill's short text of a step (`cited`: the tree card's "documented by sources"). */
export function reliabilityLabel(step: FactMarkStep, lang?: Lang): string {
    const S = wordsOf(lang);
    const r = S.reliability;
    if (step === 'human') return r.human;
    if (step === 'proven') return r.proven;
    if (step === 'import') return r.import;
    if (step === 'none') return r.none;
    if (step === 'cited') return S.card.evTitle.full;
    return S.factStatus[step];
}

/**
 * `{prog}` and `{date}` of an import record, in the UI language. A merged tree of the app says its name
 * when the merge kept one (1128: "Strom „Jilmovi“"; the tree's, the file's or the sender's name).
 */
export function importOriginParts(rec: ImportRecord, lang: Lang = uiLang()): { prog: string; date: string; loaded: string } {
    const day = rec.at.slice(0, 10);
    const name = isMergedTreeImport(rec) ? rec.file?.trim() ?? '' : '';
    return {
        prog: name ? getStringsForLang(lang).reliability.mergedTreeProg(importProgramLabel(rec), name) : importProgramLabel(rec),
        date: importDateText(rec, lang),
        loaded: /^\d{4}-\d{2}-\d{2}$/.test(day) ? formatFlexDate(day, lang) : rec.at,
    };
}

/** "date and place" of a fact's parts. */
function partsText(parts: readonly FactPart[], lang?: Lang): string {
    const r = wordsOf(lang).reliability;
    return r.joinParts(parts.map(p => r.part[p]));
}

export interface ReliabilityTitleOptions {
    /** The tree is the research's with origin: no "no source yet" note (the research tells). */
    research?: boolean;
    /** The output's language (book, pages, a saved file); absent: the UI's. */
    lang?: Lang;
}

/**
 * The whole step in words (the pill's title, aria-label and the tap
 * tooltip's text): who stands behind the value, and where an imported value
 * came from. A fact partly from the family tree says which part (and in a
 * tree without the research, that no source backs it yet).
 */
export function reliabilityTitle(r: MarkStep & Partial<Pick<FactReliability, 'importRecord' | 'fromParts' | 'changedParts'>>,
    opts: ReliabilityTitleOptions = {}): string {
    const S = wordsOf(opts.lang);
    const s = S.reliability;
    const origin = r.importRecord ? importOriginParts(r.importRecord, opts.lang) : null;
    const withImport = (t: string): string => (origin && r.fromImport ? `${t} ${s.fromImport(origin.prog, origin.date)}` : t);
    switch (r.step) {
        case 'human': return withImport(s.titleHuman);
        case 'proven': return withImport(r.dots === 2 ? s.titleProven2 : s.titleProven1);
        case 'none': return s.titleNone;
        case 'cited': return s.titleCited;
        case 'import': {
            if (!origin) return reliabilityLabel('import', opts.lang);
            const from = r.fromParts ?? [];
            const changed = r.changedParts ?? [];
            if (from.length > 0 && changed.length > 0) {
                const text = s.partial(partsText(from, opts.lang), partsText(changed, opts.lang));
                return opts.research ? text : `${text} ${s.noSourceYet}`;
            }
            return s.titleImport(origin.prog, origin.date);
        }
        default: return withImport(S.factStatus.title(reliabilityLabel(r.step, opts.lang)));
    }
}

/** The pill's glyphs: ✓ for a person's, dots for proven (by readers; `cited` as two) and from the family tree. */
export function glyphsHtml(r: MarkStep): string {
    if (r.step === 'human') return '<span class="fs-check" aria-hidden="true">✓</span>';
    if (r.step === 'cited') return '<span class="fs-dots" aria-hidden="true"><i class="on"></i><i class="on"></i></span>';
    if (r.step === 'proven') return `<span class="fs-dots" aria-hidden="true"><i class="on"></i><i${r.dots === 2 ? ' class="on"' : ''}></i></span>`;
    if (r.step === 'import') return '<span class="fs-dots" aria-hidden="true"><i></i><i></i></span>';
    return '';
}

export interface ReliabilityHtmlOptions {
    /** A plain span (inside another button, where a button cannot be): the title only, no tap tooltip. */
    inert?: boolean;
    /** Extra classes (e.g. where it stands). */
    className?: string;
    /** The fact it marks (data-fact), for the places that look it up. */
    fact?: string;
    /** The person whose fact it marks (the status tip lists the fact's sources). */
    personId?: string;
    /** The couple whose fact it marks (a wedding, a couple's event). */
    partnershipId?: string;
    /** The person-origin row's pill: the facts sharing its step (the tip says what it applies to). */
    facts?: string[];
    /**
     * In an output (a saved file, a print, the book, the pages; spec 167 §1): a span with the whole
     * sentence as its title (as `inert`), no background (`fact-status--out`), never waiting.
     */
    out?: boolean;
    /** The output's language for the pill's word (absent: the UI's). */
    lang?: Lang;
}

/** Whose fact a pill marks (a person's or a couple's). */
export interface FactPillTarget {
    personId?: string;
    partnershipId?: string;
}

/** Whether a fact waits for re-verification (spec 065 §10.1, 10d); set by the verifying UI. */
export type FactPendingResolver = (target: FactPillTarget, fact: string) => boolean;

let pendingResolver: FactPendingResolver | null = null;

/** Tell the pills which facts wait for re-verification (null: none). */
export function setFactPendingResolver(resolver: FactPendingResolver | null): void {
    pendingResolver = resolver;
}

/** A small clock after the pill's text: the fact waits to be verified. */
const PENDING_CLOCK = '<span class="fs-clock" aria-hidden="true"><svg width="10" height="10" viewBox="0 0 10 10" focusable="false">'
    + '<circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" stroke-width="1.1"/>'
    + '<path d="M5 2.6V5l1.7 1" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg></span>';

/** The pill's facts wait for re-verification (any of the origin row's). */
function pillPending(opts: ReliabilityHtmlOptions): boolean {
    if (!pendingResolver || (!opts.personId && !opts.partnershipId)) return false;
    const facts = opts.facts?.length ? opts.facts : opts.fact ? [opts.fact] : [];
    const target = { personId: opts.personId, partnershipId: opts.partnershipId };
    return facts.some(f => pendingResolver!(target, f));
}

/** A step's pill ('' for none). */
export function reliabilityHtml(step: MarkStep | null | undefined, title: string, opts: ReliabilityHtmlOptions = {}): string {
    if (!step) return '';
    const label = reliabilityLabel(step.step, opts.lang);
    // An output shows what the tree says, not what this app waits for.
    const pending = !opts.out && pillPending(opts);
    const cls = `fact-status fact-status-${step.step}${opts.out ? ' fact-status--out' : ''}${pending ? ' is-pending' : ''}`
        + `${opts.className ? ` ${opts.className}` : ''}`;
    const attrs = `class="${cls}" data-fact-status="${step.step}"${step.step === 'proven' ? ` data-dots="${step.dots ?? 1}"` : ''}`
        + `${opts.fact ? ` data-fact="${escAttr(opts.fact)}"` : ''}`;
    const inner = `${glyphsHtml(step)}<span class="fs-text">${escText(label)}</span>${pending ? PENDING_CLOCK : ''}`;
    const said = pending ? `, ${strings.verify.pendingAria}` : '';
    if (opts.inert || opts.out) return `<span ${attrs} title="${escAttr(`${title}${said}`)}">${inner}</span>`;
    // A button's words are its status tip's (no native title over it).
    const holder = `${opts.personId ? ` data-st-person="${escAttr(opts.personId)}"` : ''}`
        + `${opts.partnershipId ? ` data-st-partnership="${escAttr(opts.partnershipId)}"` : ''}`
        + `${opts.facts?.length ? ` data-st-facts="${escAttr(opts.facts.join(','))}"` : ''}`;
    return `<button type="button" ${attrs}${holder} data-st-title="${escAttr(title)}" aria-label="${escAttr(`${label}: ${title}${said}`)}" aria-expanded="false">${inner}</button>`;
}

/** A fact's pill from its reliability ('' for none). */
export function factReliabilityHtml(r: FactReliability | null | undefined, opts: ReliabilityHtmlOptions & ReliabilityTitleOptions = {}): string {
    return factMarkHtml(r, opts);
}

/**
 * A fact's mark (outputFactMark) as its pill, the one way every place draws it (spec 167 §1): the
 * person dialog and the page in the app as a button with its status tip, an output (`out`) as a
 * span with the whole sentence as its title. '' for none.
 */
export function factMarkHtml(mark: FactMark | null | undefined, opts: ReliabilityHtmlOptions & ReliabilityTitleOptions = {}): string {
    return mark ? reliabilityHtml(mark, reliabilityTitle(mark, opts), opts) : '';
}

/** The legend's word of a row of the counts (spec 167 Texts: `reliability.legend.*`). */
export function factMarkLegendText(key: FactMarkKey, lang?: Lang): string {
    const l = wordsOf(lang).reliability.legend;
    switch (key) {
        case 'probable': case 'possible': case 'lead': return l.research;
        default: return l[key];
    }
}

/**
 * A row's mark in words, where no pill can stand (the statistics' CSV, spec 167 §6): the pill's word and
 * the key's ("Confirmed – confirmed by a person"); one of them when they say the same.
 */
export function factMarkWords(key: FactMarkKey, lang?: Lang): string {
    const pill = reliabilityLabel(key === 'proven2' || key === 'proven1' ? 'proven' : key, lang);
    const legend = factMarkLegendText(key, lang);
    return pill.toLocaleLowerCase() === legend.toLocaleLowerCase() ? pill : `${pill} – ${legend}`;
}

/** A row's mark: the pill of its shape, as an output draws it (no fact behind it, the legend's title). */
export function factMarkKeyHtml(key: FactMarkKey, lang?: Lang): string {
    const step: MarkStep = key === 'proven2' ? { step: 'proven', dots: 2 } : key === 'proven1' ? { step: 'proven', dots: 1 } : { step: key };
    return reliabilityHtml(step, reliabilityTitle(step, { lang }), { out: true, lang });
}

export interface OutputLegendOptions {
    /** The output has an open conflict: one line of text more. */
    conflict: boolean;
    /** The list's classes (the book's `book-legend`, the pages' `pp-marks pp-marks-items`). */
    cls: string;
    /** `ul` (default): each row a `<li>` of the pill and its word; `dl`: a `<dt>` pill and a `<dd>` word (the book). */
    form?: 'ul' | 'dl';
    /** `dl`: the conflict's own mark in its `<dt>` (the book's half dot). */
    conflictMarkHtml?: string;
}

/**
 * The key of an output (spec 167 §1): one row per shape of pill the output has, in the order of the
 * marks' table (proven by its readers; probable, possible and a lead share one row "not proven by the
 * research yet"), and the conflict as a line of text when the output has one. '' when nothing to say.
 */
export function outputLegendHtml(marks: readonly MarkStep[], lang: Lang, opts: OutputLegendOptions): string {
    const have = new Set(marks.map(m => factMarkKey(m)));
    const rows: string[] = [];
    let researchShown = false;
    for (const key of FACT_MARK_KEYS) {
        if (!have.has(key)) continue;
        const research = key === 'probable' || key === 'possible' || key === 'lead';
        if (research && researchShown) continue;
        researchShown ||= research;
        // The research's row shows the first of its words present (probable, else possible, else a lead).
        const pill = factMarkKeyHtml(key, lang);
        const text = escText(factMarkLegendText(key, lang));
        rows.push(opts.form === 'dl' ? `<dt>${pill}</dt><dd>${text}</dd>` : `<li>${pill}<span>${text}</span></li>`);
    }
    if (opts.conflict) {
        const text = escText(wordsOf(lang).reliability.legend.conflict);
        rows.push(opts.form === 'dl' ? `<dt>${opts.conflictMarkHtml ?? ''}</dt><dd>${text}</dd>` : `<li class="fs-legend-conflict"><span>${text}</span></li>`);
    }
    if (rows.length === 0) return '';
    const tag = opts.form === 'dl' ? 'dl' : 'ul';
    return `<${tag} class="${escAttr(opts.cls)}">${rows.join('')}</${tag}>`;
}

/** The research's status alone as a pill ('' for none): what the research holds of a fact, with no origin known. */
export function factStatusHtml(status: FactStatus | undefined, opts: ReliabilityHtmlOptions = {}): string {
    const step = reliabilityStep({ status });
    return step ? reliabilityHtml(step, reliabilityTitle(step), opts) : '';
}

/**
 * Where the person card shows the marks (the "same marks" rule): when every
 * fact shown has the same step and they come from a family tree, one pill in
 * the person-origin row and none at the facts; otherwise (also when a fact is
 * only partly from the file) the row (when any fact is from a family tree)
 * explains the mark and each fact has its own.
 */
export function personMarksLayout(summary: PersonOriginSummary, lang?: Lang): {
    row: null | { text: string; step?: MarkStep };
    atFacts: boolean;
} {
    const rec = summary.importRecord;
    if (!rec) return { row: null, atFacts: true };
    const o = importOriginParts(rec, lang ?? uiLang());
    const r = wordsOf(lang).reliability;
    // A fact partly changed since says so at itself, so the facts then keep their own pills.
    const partial = summary.facts.some(f => f.changedParts.length > 0);
    if (summary.allSameStep && !partial) {
        return { row: { text: r.originAll(o.prog, o.date, o.loaded), step: summary.allSameStep }, atFacts: false };
    }
    // The facts came from the family tree, but none is from it alone any more
    // (each documented or confirmed since): the row says so as history (066 K6.3).
    if (!partial && !summary.facts.some(f => f.step === 'import')) {
        return { row: { text: r.originHistory(o.prog, o.date, o.loaded) }, atFacts: true };
    }
    return { row: { text: r.originMixed(o.prog, o.date, o.loaded) }, atFacts: true };
}

/** The pill of the person-origin row: the step every fact shares, said with the record. */
export function originRowPillHtml(summary: PersonOriginSummary, step: MarkStep,
    opts: ReliabilityTitleOptions & Pick<ReliabilityHtmlOptions, 'personId' | 'out'> = {}): string {
    const sharing = summary.facts.filter(f => sameStep(f, step));
    const first = sharing[0];
    const facts = sharing.map(f => f.fact);
    const html = { ...opts, facts: facts.length > 0 ? facts : undefined, fact: facts[0] };
    return first ? factMarkHtml(first, html) : reliabilityHtml(step, reliabilityTitle(step, opts), html);
}

/** The glyphs of the tree card's mark: ✓, two dots (full or hollow), one hollow dot, or none (a dotted frame alone). */
function cardStatusGlyphsHtml(cls: CardStatusClass): string {
    const dots = (...on: boolean[]): string => `<span class="fs-dots" aria-hidden="true">${on.map(o => (o ? '<i class="on"></i>' : '<i></i>')).join('')}</span>`;
    switch (cls) {
        case 'cs-human': return '<span class="fs-check" aria-hidden="true">✓</span>';
        case 'cs-p2': return dots(true, true);
        case 'cs-p1': return dots(true, false);
        case 'cs-res': return dots(false);
        case 'cs-import': return dots(false, false);
        default: return '';
    }
}

export interface CardStatusMarkOptions {
    /** Extra classes (e.g. inline in a tooltip or a menu row). */
    className?: string;
    /** The tree card's own mark: it opens the status tip (data-mark="status"). */
    mark?: boolean;
}

/**
 * The tree card's one mark of sources and reliability (spec 066 P4 §1) for a
 * status ('' for none): a small pill with no text and no title (the card's
 * bubble, the person menu and the aria-label say it in words). The same pill
 * stands in the bubble and the menu.
 */
export function statusMarkHtml(status: CardStatus | null | undefined, opts: CardStatusMarkOptions = {}): string {
    if (!status) return '';
    const cls = `card-status-mark ${status.cls}${opts.className ? ` ${opts.className}` : ''}`;
    return `<span class="${cls}" data-status="${status.cls}"${opts.mark ? ' data-mark="status"' : ''} aria-hidden="true">${cardStatusGlyphsHtml(status.cls)}</span>`;
}

const lowerFirst = (t: string): string => (t ? t.charAt(0).toLocaleLowerCase() + t.slice(1) : t);
const upperFirst = (t: string): string => (t ? t.charAt(0).toLocaleUpperCase() + t.slice(1) : t);

/** The facts that share the mark's step, in words ("name, birth and death"). */
function cardStatusFactsText(status: CardStatus): string {
    const r = strings.reliability;
    return r.joinParts(status.facts.map(f => r.cardFact[f]));
}

/** A step of the research that has not proven the fact yet (one hollow dot on the card). */
const isResearchStep = (step: FactMarkStep): boolean => step === 'probable' || step === 'possible' || step === 'lead';

/**
 * The card's mark in words (spec 066 P4 §5), as the bubble and the person
 * menu say it: `main` the step (or the level of the citations) and the facts
 * it stands for, `sub` a quieter line of where the citations came from and
 * how many there are. `originKnown`: the tree knows where its facts came from
 * (citations then were made in Strom, unless the step says the family tree).
 */
export function cardStatusWords(status: CardStatus, originKnown: boolean): { main: string; sub: string } {
    const r = strings.reliability;
    const c = strings.card;
    const ev = status.evidence;
    const sources = ev && ev.sources > 0 ? c.ttSources(ev.sources) : '';
    if (status.source === 'step' && !status.step) {
        // The facts of the mark share no step, or the person's other facts give it: the mark's meaning.
        const facts = cardStatusFactsText(status);
        const title = upperFirst(cardStatusLegendLabel(status.cls));
        return { main: facts ? `${title} · ${facts}` : title, sub: sources };
    }
    if (status.source === 'step' && status.step) {
        const step = status.step;
        const title = step.step === 'human' ? r.titleHuman
            : step.step === 'proven' ? (step.dots === 2 ? r.titleProven2 : r.titleProven1)
            : step.step === 'import' ? r.titleImportShort
            : step.step === 'none' ? r.titleNone
            : reliabilityLabel(step.step);
        const facts = cardStatusFactsText(status);
        const sub = step.step === 'import'
            ? (sources ? `${r.citedInImport} · ${sources}` : '')
            : isResearchStep(step.step) ? [r.notProven, sources].filter(Boolean).join(' · ')
            : sources;
        return { main: facts ? `${title} · ${facts}` : title, sub };
    }
    const level = ev?.level ?? 'none';
    const main = sources ? `${c.evTitle[level]} · ${sources}` : c.evTitle[level];
    const facts: string[] = [];
    if (ev && level === 'partial') {
        if (ev.hasBirth) facts.push(ev.birthCited ? c.ttBirthCited : c.ttBirthMissing);
        if (ev.hasDeath && !ev.deathCited) facts.push(c.ttDeathMissing);
    }
    const sub = [originKnown && sources ? r.citedInApp : '', facts.join(', ')].filter(Boolean).join(' · ');
    return { main, sub };
}

/**
 * The mark as a label in lower case (the card's aria-label): its meaning as the
 * tree legend says it ("partly documented", "from the family tree (unverified)"),
 * or the citations' level in a tree without origin.
 */
export function cardStatusLabel(status: CardStatus): string {
    if (status.source === 'evidence') return strings.card.ariaEv[status.evidence?.level ?? 'none'];
    return cardStatusLegendLabel(status.cls);
}

/** The mark for a screen reader: "from the family tree (unverified): name, birth and death". */
export function cardStatusAria(status: CardStatus): string {
    const facts = cardStatusFactsText(status);
    return facts ? strings.card.ariaStatus(cardStatusLabel(status), facts) : cardStatusLabel(status);
}

/**
 * One mark's class in the tree legend's words (K5.1), one set for every tree: ✓ confirmed by a
 * person, ●● documented, ●○ partly documented, ○ only a trace, ○○ from the family tree, no source.
 * In a tree without the origin ●● and ●○ are all or some of the facts with a source.
 */
export function cardStatusLegendLabel(cls: CardStatusClass): string {
    const r = strings.reliability;
    const m = r.cardMark;
    switch (cls) {
        case 'cs-human': return m.human;
        case 'cs-p2': return m.full;
        case 'cs-p1': return m.partial;
        case 'cs-res': return m.trace;
        case 'cs-import': return lowerFirst(r.titleImportShort);
        default: return lowerFirst(r.none);
    }
}

/** The tree card's one mark of a person ('' for none: a placeholder, the switch off, or nothing to say). */
export function cardStatusMarkHtml(data: StromData, person: Person, opts: CardStatusOptions): string {
    return statusMarkHtml(cardStatus(data, person, opts));
}

/** Close the open status tip, if any. */
export function closeReliabilityTip(): void {
    closeStatusTip();
}

/**
 * The status tip of every pill and card mark (listeners on the document,
 * installed once, status-tip.ts); the UI gives it the host once, later calls
 * from the dialogs only make sure it is there.
 */
export function installReliabilityTips(host?: StatusTipHost): void {
    if (host) installStatusTips(host);
}
