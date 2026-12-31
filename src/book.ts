/**
 * The family book ("Kniha rodu 2", 1031 §5, §6): the orchestrator. It takes
 * the tree and the book's options, protects the living, builds the chapter
 * model from the lineages and sets the blocks of src/book-blocks.ts into one
 * self-contained HTML document: the title page, the contents, a part per
 * lineage (its opening page, its line tree, its families), "Other families",
 * the sources and the index — as the enabled parts say.
 *
 * Pure and DOM-free; the same data and options give the same document (the
 * date and "now" are injected). Typesetting lives in src/book-css.ts.
 */

import { HouseId, Partnership, Person, PersonId, PartnershipId, Source, StromData, Story, StoryDraft } from './types.js';
import { partnershipSourceIds, personSourceIds } from './model-values.js';
import { shownCitationsOn } from './citation-order.js';
import { inferBirthUpperBounds, isLivingPerson, isRecentPerson, omitLivingForText, textPrivacyMode } from './privacy.js';
import { protectForOutput } from './output-privacy.js';
import { stripMedia, stripPhotosKeepFiles } from './attachments.js';
import { formatFlexDate, yearOf, yearSpanOf, yearSpanText } from './dates.js';
import { getStringsForLang } from './strings.js';
import { researchOpenSvg } from './history-symbols.js';
import { researchLinkMark } from './research-link.js';
import { proseHtml } from './story-text.js';
import { sourceCodeNamer, storyBasisShown, storyBasisSourceIds, storyBasisWords, storyFactText } from './story-sources.js';
import { storyCompareHtml } from './story-compare.js';
import { shownName } from './person-name.js';
import { buildLineages, type LineageIndex } from './lineage.js';
import { PersonPageContext } from './person-page.js';
import { BookChapter, BookModel, BookTextTree, buildBookModel } from './book-model.js';
import {
    BookLang, BookOptions, BookParts, autoBookTitle, bookChapterHouses, bookFanCenter, bookHouseMaps, bookHouseRecent, bookHouses, clampBookFanGenerations,
    defaultBookOptions, effectiveBookParts, estimateBook,
} from './book-options.js';
import { bookFanHtml, bookFanTitle } from './book-fan.js';
import { fanKeepWithoutLiving } from './fan-chart.js';
import { fanZoomInlineScript } from './fan-zoom.js';
import type { FanStyle } from './fan-colors.js';
import { collectHouses, houseLabel, withResearchNumbers, type TreeHouse } from './houses.js';
import type { HouseResearch } from './house-bridge.js';
import { houseOutputFilter, housePrivacyContext, houseStoryForOutput } from './house-privacy.js';
import { keepShownPlaces, shownHouse } from './living-places.js';
import { bookHouseAnchor, housesChapterHtml, type BookHouseChapterEntry } from './book-houses.js';
import type { HouseMapShot } from './house-map-shot.js';
import {
    BookCtx, BookHouseEntry, BookLinkTarget, BookSourceNumbers, BookStoryExtras, bookHowtoHtml, familyChapterHtml, houseIndexHtml, indexHtml, pairFirstNames, pairName, personBookHtml,
    rodHasMaleLine, rodLabelOf, rodLineageHtml, rodOverviewHtml, smallRodsHtml, sourcesHtml,
} from './book-blocks.js';
import { BOOK_CSS, rodPagesCss } from './book-css.js';
import { OutputMarkOptions, reliabilityOptionsOf } from './reliability.js';
import { treeHasAnySource } from './evidence-level.js';
import { BOOK_FAN_PRINT_SCRIPT, BOOK_WINDOW_CSS, BOOK_WINDOW_SCRIPT, BookSideEntry, bookSideHtml, bookToolbarHtml } from './book-window.js';

export type { BookOptions, BookLang, BookDetail, BookParts, BookPreset, BookSelectionSpec, BookEstimate } from './book-options.js';
export { estimateBook, defaultBookOptions } from './book-options.js';

/** The options of one book: anything left out takes the default (defaultBookOptions). */
export type BookBuildOptions = Partial<BookOptions> & { lang: BookLang };

/** What the caller supplies besides the options (the window's world). */
export interface BookBuildEnv {
    /** The tree's name: the title of a whole-tree book. */
    treeName?: string;
    /**
     * People the caller protected before the book (the gift's package under Full details over its protected
     * data): their records stay out of the title page's and the lineages' periods (spec 166 B1, B2).
     */
    periodHidden?: ReadonlySet<PersonId>;
    /** "compiled …" on the title page (supplied so the output is deterministic). */
    dateLabel?: string;
    /** The @font-face rules of the book's serif (the app's embedded faces + the italic). */
    fontCss?: string;
    /** The document is saved as a file: no research controls, the toolbar has Print only (§6.3). */
    forSave?: boolean;
    /** Today, for who is living and the person blocks (default: the clock). */
    now?: Date;
    /** The lineages of `data`, built once by the caller. */
    index?: ReturnType<typeof buildLineages>;
    /** The tree has a history layer (the "Period" part is possible). */
    hasHistory?: boolean;
    /** A person's history layer, as the person page gets it. */
    personHistory?: (personId: PersonId) => PersonPageContext['history'];
    /**
     * The strom-research:// link approving a person's draft story, or null
     * (a research tree whose research announced it). On screen only.
     */
    approveStoryUrl?: (person: Person) => string | null;
    /**
     * An approved story with a new version waiting (Story.draft): the links
     * that take it or keep the approved one ({} without links: the comparison
     * is read-only). On screen only: a banner above the story and the
     * comparison in a dialog of the book's window; never printed or saved.
     */
    storyDraftUrls?: (owner: { person: Person } | { couple: Partnership }) => { final?: string; keep?: string };
    /**
     * The research's result of a house of the tree, when read (spec 030 §8, §10): its numbers over time and
     * its events for the index of houses, filtered as outputs show a house (src/house-privacy.ts).
     */
    houseResearch?: (house: TreeHouse) => HouseResearch | null;
    /** The tree's houses whose history the research has done: in the Houses chapter even below the threshold (K7.3). */
    finishedHouses?: ReadonlySet<HouseId>;
    /**
     * The cut of today's map around a house of the Houses chapter, made before the book (spec 145 T3,
     * src/house-map-shot.ts); none: its coordinates and how sure the location is, without a picture.
     */
    houseMapShot?: (house: TreeHouse) => HouseMapShot | null;
    /**
     * The pictures of the houses and their towns from the web (spec 145 T8, the setting "Web photos in outputs";
     * default true): false gives their captions with the links only.
     */
    webPhotos?: boolean;
    /**
     * The research's stored picture of a house by its SHA-256 (spec 145 T14 §8), a data URL read from the bridge
     * before the book; none: its caption with the link to its page. With `webPhotos` only.
     */
    houseStoredPicture?: (sha: string) => string | null;
    /**
     * How the facts' marks are worked out when the book has them (spec 167 §3; the app's outputMarkOptionsNow);
     * none: from the tree alone (no bridge, not the research's tree).
     */
    marks?: OutputMarkOptions;
    /**
     * The ancestor fan's look (spec 169 D3): Settings' default style and the Kekulé numbers (the app's
     * readFanLookDefault, SettingsManager.isFanKekuleEnabled); default the colour style without numbers.
     */
    fanLook?: { style: FanStyle; kekule: boolean };
    /** The person in focus of the view: the fan's centre of a book without a main person and without a chosen one (D1). */
    focusId?: PersonId;
}

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Full options from a partial set (parts merged key by key). */
export function resolveBookOptions(options: BookBuildOptions): BookOptions {
    const base = defaultBookOptions(options.lang);
    return { ...base, ...options, parts: { ...base.parts, ...(options.parts ?? {}) } };
}

function linkTo(target: BookLinkTarget): string | null {
    if ('chapter' in target) return `#kap-${target.chapter}`;
    if ('rod' in target) return `#rod-${target.rod}`;
    return null;
}

/** "5" or "5–19". */
function range(chapters: readonly BookChapter[]): string {
    if (!chapters.length) return '';
    const a = chapters[0].no, b = chapters[chapters.length - 1].no;
    return a === b ? String(a) : `${a}–${b}`;
}

/** One line of the contents: "{no} {couple} · {gen}. gen. · {wedding year}", indented 18 px per generation. */
function tocFamilyHtml(ctx: BookCtx, ch: BookChapter): string {
    const B = getStringsForLang(ctx.lang).book;
    const u = ctx.tree.partnerships[ch.unionId];
    if (!u) return '';
    const wed = yearOf(u.startDate);
    const bits = [pairName(ctx, u), esc(B.generationsShort(ch.gen)), wed !== null ? String(wed) : ''].filter(Boolean).join(' · ');
    const indent = (Math.max(0, ch.gen - 1) + (ch.sub ? 1 : 0)) * 18;
    return `<li class="book-toc-fam${ch.sub ? ' book-toc-sub' : ''}" style="padding-left:${indent}px">`
        + `<a href="#kap-${ch.no}"><span class="book-toc-no">${ch.no}</span>${bits}</a></li>`;
}

/**
 * The contents (§5.2): the chapters in the line's order, without page numbers
 * (browsers cannot count them). A book of lineages lists each lineage with its
 * chapter range, its families under it; then the back of the book.
 */
export function tocHtml(ctx: BookCtx, parts: BookParts): string {
    const B = getStringsForLang(ctx.lang).book;
    const rows: string[] = [];
    // "How to read this book" first, when the book has the facts' marks (spec 167 §3).
    if (ctx.marks) rows.push(`<li class="book-toc-rod"><a href="#book-howto">${esc(B.howto)}</a></li>`);
    // The ancestor fan's page after it (spec 169 §2).
    if (parts.fan) rows.push(`<li class="book-toc-rod"><a href="#book-fan">${esc(B.parts.fan)}</a></li>`);
    if (ctx.model.groups.length) {
        ctx.model.groups.forEach((g, i) => {
            if (!g.chapters.length) return;
            const label = rodLabelOf(ctx, g.rod.id);
            rows.push(`<li class="book-toc-rod"><a href="#rod-${i + 1}">${esc(B.rodName(label))}</a> <span class="book-muted">· ${esc(B.chaptersRef(range(g.chapters)))}</span></li>`);
            for (const ch of g.chapters) rows.push(tocFamilyHtml(ctx, ch));
        });
    } else {
        for (const ch of ctx.model.chapters) rows.push(tocFamilyHtml(ctx, ch));
    }
    const back = (id: string, label: string): string => `<li class="book-toc-rod"><a href="#${id}">${esc(label)}</a></li>`;
    if (ctx.model.otherIds.length) rows.push(back('book-others', B.otherPersons));
    if (parts.smallRods && ctx.model.smallRods.length) rows.push(back('book-small-rods', B.parts.smallRods));
    if (parts.houses) rows.push(back('book-houses', B.parts.houses));
    if (parts.sources && ctx.sources.no.size) rows.push(back('book-sources', B.sources));
    if (parts.index) rows.push(back('book-index', B.index));
    if (parts.houseIndex) rows.push(back('book-house-index', B.parts.houseIndex));
    return `<h2>${esc(B.contents)}</h2><ol>${rows.join('')}</ol>`;
}

/** The span of the book's dated records over the protected tree ('' without dates). */
function protectedPeriod(tree: StromData, model: BookModel, hidden: ReadonlySet<PersonId>): string {
    // Each end keeps the uncertainty of its record: "~1798–2015" (spec 166 C19). A protected living person's years
    // and a union with one say nothing (spec 166 B4: the rule of a line's period, the same for every choice): the
    // period ends with the last unprotected record.
    const dates: (string | undefined)[] = [];
    const see = (date: string | undefined): void => { dates.push(date); };
    for (const id of model.personIds) {
        const p = tree.persons[id];
        if (!p || p.isPlaceholder || hidden.has(id)) continue;
        see(p.birthDate);
        see(p.deathDate);
    }
    for (const ch of model.chapters) {
        const u = tree.partnerships[ch.unionId];
        if (u && !hidden.has(u.person1Id) && !(u.person2Id && hidden.has(u.person2Id))) see(u.startDate);
    }
    const span = yearSpanOf(dates);
    return span ? yearSpanText(span) : '';
}

/** Who is living, judged on the data before protection (the protection strips the very dates it reads). */
function bookLiving(data: StromData, year: number): Set<PersonId> {
    const bounds = inferBirthUpperBounds(data);
    const living = new Set<PersonId>();
    for (const p of Object.values(data.persons)) if (!p.isPlaceholder && isLivingPerson(p, year, bounds)) living.add(p.id);
    return living;
}

/**
 * The tree a book is drawn from: the privacy mode, people of the last ~100 years by name only in a book of a
 * house (spec 030 K1.4a), "Living person" in the book's language, not the app's. `omit` ("Leave out the living",
 * spec 151 P2, story 4): then the living left out of it altogether (omitLivingForText, judged on `data`).
 */
function protectedBookTree(
    data: StromData, opts: BookOptions, year: number, living: ReadonlySet<PersonId>, omit = false, beforeWorkshop?: (tree: StromData) => void,
): StromData {
    // One protection for the outputs (spec 166 K1.5): the book's row of OUTPUT_STEPS (the research's texts, its workshop gone).
    return protectForOutput(data, omit ? 'omit' : opts.privacy, 'book', {
        year, lang: opts.lang, living, ...(bookHouseRecent(opts) ? { houseRecent: true } : {}), ...(beforeWorkshop ? { beforeWorkshop } : {}),
    });
}

/** The tree without the living a book under "Leave out the living" tells (its families, lineages, people). */
function bookTextTree(data: StromData, living: ReadonlySet<PersonId>): BookTextTree {
    const text = omitLivingForText(data, living);
    return { data: text, index: buildLineages(text) };
}

/** The person a book of one person starts from (ancestors, descendants, a person's family tree), or null. */
function startPerson(spec: BookOptions['selection']): PersonId | null {
    if (spec.kind === 'ancestors' || spec.kind === 'descendants') return spec.person;
    if (spec.kind === 'gift' || spec.kind === 'family') return spec.personId;
    return null;
}

/**
 * The title page's automatic title and period, from the protected tree (one rule for the book and its dialog).
 * A book of a living person under "Leave out the living" (`omit`) is named without the person: "Ancestors".
 */
function titlePageOf(data: StromData, tree: StromData, opts: BookOptions, model: BookModel, living: ReadonlySet<PersonId>,
    index: LineageIndex, treeName: string | undefined, omit = false, periodHidden?: ReadonlySet<PersonId>): { title: string; period: string } {
    const start = startPerson(opts.selection);
    const own: ReadonlySet<PersonId> = opts.privacy !== 'full' || omit ? living : new Set();
    const hidden: ReadonlySet<PersonId> = periodHidden?.size ? new Set([...own, ...periodHidden]) : own;
    if (omit && start && living.has(start)) {
        const B = getStringsForLang(opts.lang).book;
        const kind = opts.selection.kind;
        const title = kind === 'ancestors' ? B.titleAncestorsOnly : kind === 'descendants' ? B.titleDescendantsOnly
            : kind === 'family' ? B.titleFamilyOnly : B.titleGiftOnly;
        return { title, period: protectedPeriod(tree, model, hidden) };
    }
    // A house's name after the farm stays out under privacy where people of the last ~100 years lived (spec 030 §10).
    const titleData = (start && living.has(start) || opts.selection.kind === 'house') && opts.privacy !== 'full' ? tree : data;
    const title = autoBookTitle(titleData, opts.selection, opts.lang, {
        ...(titleData === data ? { index } : {}), ...(treeName ? { treeName } : {}),
        // A list's name names the living as the book does (spec 166 C29); a lineage's takes nothing of theirs (D-b).
        ...(opts.privacy !== 'full' ? { shown: tree, hidden: living } : {}),
    });
    return { title, period: protectedPeriod(tree, model, hidden) };
}

/**
 * The automatic title and the period the book's title page will show (the book dialog's title field and
 * cover): the same protected tree as the book, so the dialog never shows a name or a year the book leaves out.
 */
export function bookTitlePage(data: StromData, bookOptions: BookOptions, env: Pick<BookBuildEnv, 'index' | 'treeName' | 'now'> = {}): { title: string; period: string } {
    const omit = bookOptions.privacy === 'omit';
    const options: BookOptions = { ...bookOptions, privacy: textPrivacyMode(bookOptions.privacy) };
    const year = (env.now ?? new Date()).getFullYear();
    const index = env.index && env.index.data === data ? env.index : buildLineages(data);
    const living = bookLiving(data, year);
    const model = buildBookModel(data, options.selection, index, omit ? bookTextTree(data, living) : undefined, options.privacy !== 'full' ? living : undefined);
    return titlePageOf(data, protectedBookTree(data, options, year, living, omit), options, model, living, index, env.treeName, omit);
}

/**
 * The sources whose images the book shows, of `wanted` (those with images the research holds or the app keeps from
 * it, B094): of the people it describes, after its protection. "All" shows every image of a source; the standard
 * detail one under a birth, marriage and death, so such a source comes with its first mark alone and a fact with
 * an image in the tree's file asks for none. None for a book without the images or in the brief detail.
 */
export function bookImageSources(data: StromData, bookOptions: BookOptions, wanted: ReadonlySet<string>,
    env: Pick<BookBuildEnv, 'index' | 'now'> = {}): Source[] {
    if (!wanted.size || bookOptions.detail === 'brief') return [];
    const all = bookOptions.detail === 'all';
    const index = env.index && env.index.data === data ? env.index : buildLineages(data);
    const parts = effectiveBookParts(data, bookOptions, { index });
    if (!parts.media || !(all || parts.chart)) return [];
    const omit = bookOptions.privacy === 'omit';
    const options: BookOptions = { ...bookOptions, privacy: textPrivacyMode(bookOptions.privacy) };
    const year = (env.now ?? new Date()).getFullYear();
    const living = bookLiving(data, year);
    const model = buildBookModel(data, options.selection, index, omit ? bookTextTree(data, living) : undefined, options.privacy !== 'full' ? living : undefined);
    const tree = protectedBookTree(data, options, year, living, omit);
    const bounds = bookHouseRecent(options) ? inferBirthUpperBounds(data) : null;
    const catalog = tree.sources ?? {};
    const out = new Map<string, Source>();
    const whole = (ids: Iterable<string>): void => {
        for (const id of ids) if (wanted.has(id) && catalog[id] && data.sources?.[id]) out.set(id, data.sources[id]);
    };
    const first = (ids: readonly string[]): void => {
        for (const id of ids) {
            const src = catalog[id] && data.sources?.[id];
            if (!src) continue;
            if (src.excerpts?.length) return;
            if (!wanted.has(id)) continue;
            out.set(id, src.heldClips ? { ...src, heldClips: src.heldClips.slice(0, 1) } : src);
            return;
        }
    };
    const told = new Set<PersonId>(model.otherIds);
    for (const ch of model.chapters) {
        const u = data.partnerships[ch.unionId];
        for (const id of [u?.person1Id, u?.person2Id]) if (id) told.add(id);
    }
    for (const id of told) {
        const p = tree.persons[id];
        if (!p || p.isPlaceholder || (options.privacy !== 'full' && living.has(id)) || (bounds && isRecentPerson(data, data.persons[id] ?? p, year, bounds))) continue;
        const unions = (p.partnerships ?? []).map(uid => tree.partnerships[uid]).filter(u => !!u);
        if (all) {
            whole(personSourceIds(p));
            if (p.story?.text?.trim()) whole(storyBasisSourceIds(catalog, p.story));
            for (const u of unions) {
                whole(partnershipSourceIds(u));
                if (u.story?.text?.trim()) whole(storyBasisSourceIds(catalog, u.story));
            }
            continue;
        }
        const event = (type: string): string[] => (p.events ?? []).filter(e => e.type === type).flatMap(e => e.sourceIds ?? []);
        first([...shownCitationsOn(tree, p, { personId: id, fact: 'birth' }, p.birthSourceIds), ...event('baptism')]);
        first([...shownCitationsOn(tree, p, { personId: id, fact: 'death' }, p.deathSourceIds), ...event('burial')]);
        for (const u of unions) first(shownCitationsOn(tree, u, { partnershipId: u.id }, u.sourceIds));
    }
    return [...out.values()];
}

/**
 * The side contents (§6.1): the title page, the contents, each lineage with
 * its line tree and chapters ("5 · Jan and Marie"), the back of the book.
 */
function bookSideEntries(ctx: BookCtx, parts: BookParts): BookSideEntry[] {
    const B = getStringsForLang(ctx.lang).book;
    const out: BookSideEntry[] = [{ kind: 'link', href: '#book-title-page', label: esc(B.win.titlePage) }];
    if (parts.toc) out.push({ kind: 'link', href: '#book-toc', label: esc(B.contents) });
    if (ctx.marks) out.push({ kind: 'link', href: '#book-howto', label: esc(B.howto) });
    if (parts.fan) out.push({ kind: 'link', href: '#book-fan', label: esc(B.parts.fan) });
    const chapter = (ch: BookChapter, kind: 'link' | 'sub'): BookSideEntry | null => {
        const u = ctx.tree.partnerships[ch.unionId];
        return u ? { kind, href: `#kap-${ch.no}`, label: B.win.chapter(ch.no, pairFirstNames(ctx, u)) } : null;
    };
    if (ctx.model.groups.length) {
        ctx.model.groups.forEach((g, i) => {
            if (!g.chapters.length) return;
            out.push({ kind: 'link', href: `#rod-${i + 1}`, label: esc(B.rodName(rodLabelOf(ctx, g.rod.id))) });
            if (parts.tree) out.push({ kind: 'sub', href: `#rod-${i + 1}-tree`, label: esc(B.parts.tree) });
            for (const ch of g.chapters) { const e = chapter(ch, 'sub'); if (e) out.push(e); }
        });
    } else {
        for (const ch of ctx.model.chapters) { const e = chapter(ch, 'link'); if (e) out.push(e); }
    }
    if (ctx.model.otherIds.length) out.push({ kind: 'link', href: '#book-others', label: esc(B.otherPersons) });
    if (parts.smallRods && ctx.model.smallRods.length) out.push({ kind: 'link', href: '#book-small-rods', label: esc(B.parts.smallRods) });
    if (parts.houses) out.push({ kind: 'link', href: '#book-houses', label: esc(B.parts.houses) });
    if (parts.sources && ctx.sources.no.size) out.push({ kind: 'link', href: '#book-sources', label: esc(B.sources) });
    if (parts.index) out.push({ kind: 'link', href: '#book-index', label: esc(B.index) });
    if (parts.houseIndex) out.push({ kind: 'link', href: '#book-house-index', label: esc(B.parts.houseIndex) });
    return out;
}

/**
 * The ancestor fan's page (spec 169 §2, §4), or '' (no centre, no known ancestor). The fan is drawn from the
 * book's protected tree of the whole tree; under "Leave out the living" from the tree protected as "Living person"
 * with the living as empty outlines (`keepOnly`), a living centre an empty disc and the heading without a name.
 * A sector of a person told by a chapter links to it (the index's target), in the window only (print: no links).
 */
function bookFanPage(data: StromData, opts: BookOptions, env: BookBuildEnv,
    book: { tree: StromData; living: ReadonlySet<PersonId>; omit: boolean; year: number; index: LineageIndex; model: BookModel }): string {
    const centerId = bookFanCenter(data, opts, { ...(env.focusId ? { focusId: env.focusId } : {}) });
    if (!centerId) return '';
    const { living, omit, model } = book;
    // Under "Leave out the living" the book's tree has lost them and the ancestors above them: the fan keeps their places.
    const fanTree = omit ? protectedBookTree(data, opts, book.year, living, false) : book.tree;
    const keepOnly = omit ? fanKeepWithoutLiving(fanTree, null, living) : undefined;
    const blankFocus = omit && living.has(centerId);
    const others = new Set(model.otherIds);
    const chapterOf = (id: PersonId): string | null => {
        const n = model.ownChapter.get(id) ?? model.birthChapter.get(id);
        return n !== undefined ? `#kap-${n}` : others.has(id) ? '#book-others' : null;
    };
    return bookFanHtml({
        data: fanTree, centerId, generations: clampBookFanGenerations(opts.fanGenerations),
        look: env.fanLook ?? { style: 'color', kekule: false }, lineages: book.index, lang: opts.lang,
        ...(keepOnly ? { keepOnly } : {}), ...(blankFocus ? { blankFocus } : {}), chapterOf,
    }, bookFanTitle(fanTree, centerId, opts.lang, blankFocus));
}

/** The license notice of the embedded serif (OFL 1.1 asks it to travel with the font). */
const FONT_NOTICE = 'Strom Serif: a modified (subsetted) version of Source Serif 4 (designed by Frank Grießhammer for Adobe), '
    + 'renamed as its Reserved Font Name requires. Copyright 2014 - 2021 Adobe Systems Incorporated, with Reserved Font Name "Source". '
    + 'Licensed under the SIL Open Font License, Version 1.1 (https://openfontlicense.org).';

/** Generate the complete family-book HTML for `data`. */
/** A step of the book being built: chapter `k` of `n` is next (waiting buttons §8, 8c). */
export interface BookStep { k: number; n: number }

/** The book in one go (the same document as `buildFamilyBookSteps` run to its end). */
export function buildFamilyBook(data: StromData, options: BookBuildOptions, env: BookBuildEnv = {}): string {
    const steps = buildFamilyBookSteps(data, options, env);
    for (;;) {
        const r = steps.next();
        if (r.done) return r.value;
    }
}

/**
 * The book chapter by chapter: yields before each family chapter ("chapter 4 of 12") so a caller can let the
 * page paint and say the step between them; returns the document.
 */
export async function buildFamilyBookAsync(
    data: StromData, options: BookBuildOptions, env: BookBuildEnv,
    onStep: (step: BookStep) => Promise<void> | void,
): Promise<string> {
    const steps = buildFamilyBookSteps(data, options, env);
    for (;;) {
        const r = steps.next();
        if (r.done) return r.value;
        await onStep(r.value);
    }
}

export function* buildFamilyBookSteps(data: StromData, options: BookBuildOptions, env: BookBuildEnv = {}): Generator<BookStep, string, void> {
    // A book is text: "Leave out the living" tells the tree without them (spec 151 P2, story 4), named as
    // "Hide names" names the living, should anything still name one.
    const resolved = resolveBookOptions(options);
    const omit = resolved.privacy === 'omit';
    const opts: BookOptions = { ...resolved, privacy: textPrivacyMode(resolved.privacy) };
    const lang = opts.lang;
    const S = getStringsForLang(lang);
    const B = S.book;
    const now = env.now ?? new Date();
    const year = now.getFullYear();
    const index = env.index && env.index.data === data ? env.index : buildLineages(data);
    // The tree's houses, only for a book that asks for the Houses chapter or the index of houses (spec 030 §8).
    const treeHouses = opts.parts.houses || opts.parts.houseIndex ? collectHouses(data) : [];
    const partsEnv = {
        index, houses: treeHouses,
        ...(env.hasHistory !== undefined ? { hasHistory: env.hasHistory } : {}),
        ...(env.finishedHouses ? { finishedHouses: env.finishedHouses } : {}),
        ...(env.focusId ? { focusId: env.focusId } : {}),
    };
    const asked = effectiveBookParts(data, opts, partsEnv);

    // Who is living is judged on the data before protection (the protection strips the very dates it reads),
    // and on the whole tree: never again on the tree without the living.
    const bounds = inferBirthUpperBounds(data);
    const living = bookLiving(data, year);
    // The lineages' names take nothing of a protected living person (spec 166 D-b).
    const model = buildBookModel(data, opts.selection, index, omit ? bookTextTree(data, living) : undefined, opts.privacy !== 'full' ? living : undefined);
    // Nothing left once the living are left out (spec 151 P2, story 4): a sentence instead of the chapters, no indexes.
    const nothingLeft = omit && ![...model.personIds].some(id => !!data.persons[id] && !data.persons[id].isPlaceholder);
    const parts: BookParts = nothingLeft ? { ...asked, index: false, houseIndex: false } : asked;

    // A book of a house: people of the last ~100 years by name and role only, in the whole book (spec 030 K1.4a).
    const byName = bookHouseRecent(opts);
    const recent = new Set<PersonId>();
    if (byName) for (const p of Object.values(data.persons)) if (isRecentPerson(data, p, year, bounds)) recent.add(p.id);

    // Privacy before anything is rendered; only the living lose their sources (as on the person page).
    // New versions of stories wait in the research's workshop: kept aside for the screen, gone from the tree.
    const personDrafts = new Map<PersonId, StoryDraft>();
    const coupleDrafts = new Map<PartnershipId, StoryDraft>();
    let tree = protectedBookTree(data, opts, year, living, omit, (t) => {
        for (const p of Object.values(t.persons)) if (p.story?.draft) personDrafts.set(p.id, p.story.draft);
        for (const u of Object.values(t.partnerships)) if (u.story?.draft) coupleDrafts.set(u.id, u.story.draft);
    });
    // Without the photos and clippings the people's own images and documents stay for the Materials (spec 166 C33).
    if (!parts.media) {
        const shown = tree;
        tree = parts.materials ? stripPhotosKeepFiles(tree) : stripMedia(tree);
        keepShownPlaces(shown, tree);
    }

    // Research controls (compare a new version, approve a draft): on the screen only, never in a saved file.
    // Both are the research's story links (keep, final, approve): the mark of their group (RESEARCH_LINK_MARKS).
    const openMark = researchLinkMark('story') !== 'none'
        ? `<span class="book-open-mark" title="${esc(S.research.opensInResearchTitle)}">${researchOpenSvg(12)}</span>` : '';
    const compareDialogs: string[] = [];
    const prose = (text: string, title?: string): string => proseHtml(text, { ...(title ? { title } : {}), headingLevel: 5, softBreak: 'space', dropStrayMarks: true });
    const plainName = (p?: Person): string => p ? shownName(p) : '?';
    const extras: BookStoryExtras | undefined = env.forSave ? undefined : {
        banner: (story: Story, owner) => {
            const draft = 'person' in owner ? personDrafts.get(owner.person.id) : coupleDrafts.get(owner.couple.id);
            if (!env.storyDraftUrls || story.status !== 'final' || !draft?.text.trim()) return '';
            const id = `bc-${compareDialogs.length + 1}`;
            const L = S.story;
            const day = draft.at ? formatFlexDate(draft.at, lang) || undefined : undefined;
            const who = 'person' in owner ? plainName(owner.person)
                : L.couple(plainName(tree.persons[owner.couple.person1Id]), plainName(tree.persons[owner.couple.person2Id]));
            const urls = env.storyDraftUrls(owner);
            const close = `<button type="button" class="bc-btn" data-compare-close>${esc(S.buttons.close)}</button>`;
            const foot = urls.final && urls.keep
                ? `${close}<span class="bc-gap"></span><a class="bc-btn" href="${esc(urls.keep)}" data-compare-do="keep">${esc(L.keepOld)}${openMark}</a><a class="bc-btn bc-btn--primary" href="${esc(urls.final)}" data-compare-do="final">${esc(L.takeNew)}${openMark}</a>`
                : `<div class="bc-msg">${esc(L.decideOnDesktop)}</div>${close}`;
            const target = 'person' in owner ? `data-story-person="${esc(owner.person.id)}"` : `data-story-couple="${esc(owner.couple.id)}"`;
            compareDialogs.push(`<dialog class="book-compare" id="${id}" ${target} aria-labelledby="${id}-h">`
                + `<div class="bc-head"><div><h2 id="${id}-h">${esc(L.compareTitle)}</h2><div class="bc-sub">${esc(L.compareSub(who, day))}</div></div><button type="button" class="bc-x" data-compare-close aria-label="${esc(S.buttons.close)}">&times;</button></div>`
                + `<div class="bc-body">${storyCompareHtml({ approved: story, draft }, L, {
                    idPrefix: id, prose, name: sourceCodeNamer(tree.sources),
                    basis: {
                        shown: v => storyBasisShown(parts.sources ? tree.sources : undefined, v, f => storyFactText(f, S, lang)),
                        words: storyBasisWords(S),
                    },
                })}</div>`
                + `<div class="bc-foot${urls.final && urls.keep ? '' : ' bc-foot--note'}">${foot}</div></dialog>`);
            const sentence = esc(L.nvBook(day)).replace(/\*\*(?=\S)([^*]+?)\*\*/g, '<strong>$1</strong>');
            return `<div class="book-nv"><span>${sentence}</span><button type="button" class="book-nv-compare" data-story-compare="${id}">${esc(L.compare)}</button></div>`;
        },
        approve: (p: Person) => {
            const url = env.approveStoryUrl?.(p);
            return url ? `<p class="book-story-approve"><a href="${esc(url)}">${esc(S.research.approveStory)}${openMark}</a></p>` : '';
        },
    };

    // A house as outputs show it (spec 030 §10): judged on the data before protection, named from the protected tree.
    const hctx = parts.houses || parts.houseIndex ? housePrivacyContext(data, now) : null;
    const houseEntry = (own: TreeHouse): BookHouseChapterEntry => {
        const house = shownHouse(tree, own);
        const research = env.houseResearch?.(own) ?? null;
        const out = houseOutputFilter(own, research, data, now, hctx ?? undefined, omit ? { omitLiving: true } : {});
        return {
            house, research,
            name: tree.houses?.[house.id]?.name?.trim() ?? '',
            numbers: research ? withResearchNumbers(house, research.numbers, tree.houses?.[house.id]) : house.numbers,
            out,
            // Its story (spec 145 T4; a draft as the story, T8); one with a living person only by the book's option.
            story: hctx ? houseStoryForOutput(research, opts.houseStoriesLiving === false ? hctx : null) : null,
            // Its location with the cut of today's map (spec 145 T3): only where outputs may show it and the book does.
            ...(out.location && bookHouseMaps(opts)
                ? { map: { point: out.location, sure: out.locationSure ?? 'assumed', shot: env.houseMapShot?.(own) ?? null } } : {}),
        };
    };
    // The Houses chapter's houses, known before the chapters: a person's story links to the story of a house they
    // lived in (spec 145 T4).
    const chapterHouses = parts.houses && hctx ? bookChapterHouses(data, model.personIds, treeHouses, env.finishedHouses).map(houseEntry) : [];
    const storyHouses = new Map<PersonId, { href: string; label: string }[]>();
    for (const e of chapterHouses) {
        if (!e.story) continue;
        for (const id of e.house.personIds) {
            const list = storyHouses.get(id) ?? storyHouses.set(id, []).get(id)!;
            list.push({ href: `#${bookHouseAnchor(e.house)}`, label: S.houses.integration.houseLink(houseLabel(e.house.text)) });
        }
    }

    const ctx: BookCtx = {
        mode: 'book', lang, privacy: opts.privacy, detail: opts.detail, parts, notes: opts.notes, research: opts.research,
        linkTo, tree, living, model, now,
        ...(byName ? { recent } : {}),
        ...(env.periodHidden?.size ? { periodHidden: env.periodHidden } : {}),
        sources: new BookSourceNumbers(tree.sources ?? {}, parts.sources),
        ...(env.personHistory ? { personHistory: byName ? (id: PersonId) => (recent.has(id) ? undefined : env.personHistory!(id)) : env.personHistory } : {}),
        ...(extras ? { extras } : {}),
        ...(storyHouses.size ? { storyHouses: (id: PersonId) => storyHouses.get(id) ?? [] } : {}),
        described: new Map(),
        protectedTree: { tree, privacy: opts.privacy, living, drafts: new Set(personDrafts.keys()), lineages: model.index, rodLabels: model.labels },
        // The facts' marks over the protected tree (spec 167 §3); off: nothing of them anywhere in the book.
        ...(opts.reliability ? {
            marks: env.marks ?? { ...reliabilityOptionsOf(tree, false, false), treeHasSources: treeHasAnySource(tree) },
            marksDrawn: { marks: [], conflict: false },
        } : {}),
    };

    // ── The body: lineages (or the families of a book of ancestors / descendants) ──
    const body: string[] = [];
    const heads: string[] = [];
    // The chapters one by one, a step before each (8c: "chapter 4 of 12").
    const total = model.groups.length
        ? model.groups.reduce((sum, g) => sum + g.chapters.length, 0) : model.chapters.length;
    let done = 0;
    if (model.groups.length) {
        for (const [i, g] of model.groups.entries()) {
            if (!g.chapters.length) continue;
            const n = i + 1;
            heads[i] = B.rodName(rodLabelOf(ctx, g.rod.id));
            const lineage = parts.tree ? rodLineageHtml(g.rod, ctx, { breakBefore: rodHasMaleLine(g.rod, ctx), id: `rod-${n}-tree` }) : '';
            const chapters: string[] = [];
            for (const ch of g.chapters) {
                yield { k: ++done, n: total };
                chapters.push(familyChapterHtml(ch, ctx));
            }
            body.push(`<section class="book-sheet book-rod rod-${n}" id="rod-${n}">${rodOverviewHtml(g.rod, ctx)}${lineage}${chapters.join('')}</section>`);
        }
    } else if (model.chapters.length) {
        const chapters: string[] = [];
        for (const ch of model.chapters) {
            yield { k: ++done, n: total };
            chapters.push(familyChapterHtml(ch, ctx));
        }
        body.push(`<section class="book-sheet book-families"><h2>${esc(B.families)}</h2>${chapters.join('')}</section>`);
    } else if (nothingLeft) {
        body.push(`<section class="book-sheet book-families"><p class="book-omit-empty">${esc(B.omitNothing)}</p></section>`);
    }
    // The chosen people no chapter tells (spec 166 C29): each described after the chapters.
    if (model.otherIds.length) {
        const people = model.otherIds.map(id => personBookHtml(id, ctx, { chapter: 0 })).join('');
        body.push(`<section class="book-sheet book-families book-others" id="book-others"><h2>${esc(B.otherPersons)}</h2>`
            + `<p class="book-muted">${esc(B.otherPersonsIntro)}</p><div class="book-section book-partners">${people}</div></section>`);
    }
    // Named pages need a name for every index, even of a group without chapters.
    const rodCss = rodPagesCss(model.groups.map((g, i) => heads[i] ?? B.rodName(g.label)));

    // ── The back of the book (after the chapters: the sources are numbered by then) ──
    const back: string[] = [];
    if (parts.smallRods && model.smallRods.length) {
        back.push(`<section class="book-sheet book-back" id="book-small-rods">${smallRodsHtml(model.smallRods, ctx)}</section>`);
    }
    if (parts.houses && hctx) {
        const chapter = housesChapterHtml(ctx, chapterHouses, hctx.from, data.sources, env.webPhotos !== false, env.houseStoredPicture);
        if (chapter) back.push(`<section class="book-sheet book-back book-houses" id="book-houses">${chapter}</section>`);
        else parts.houses = false;
    }
    if (parts.sources) {
        const list = sourcesHtml(ctx);
        if (list) back.push(`<section class="book-sheet book-back book-sources-page" id="book-sources">${list}</section>`);
    }
    if (parts.index) back.push(`<section class="book-sheet book-back book-index-page" id="book-index">${indexHtml(ctx)}</section>`);
    if (parts.houseIndex && hctx) {
        const entries: BookHouseEntry[] = bookHouses(data, model.personIds, treeHouses).map(houseEntry);
        back.push(`<section class="book-sheet book-back book-index-page" id="book-house-index">${houseIndexHtml(ctx, entries, hctx.from)}</section>`);
    }

    // ── The ancestor fan's page (spec 169 §2, §4): from the protected tree of the WHOLE tree (D5) ──
    const fan = parts.fan ? bookFanPage(data, opts, env, { tree, living, omit, year, index, model }) : '';
    if (!fan) parts.fan = false;

    // ── The front: the title page and the contents ──
    // The title page's title and period from the protected tree, as the dialog shows them (bookTitlePage).
    const titlePage = titlePageOf(data, tree, opts, model, living, index, env.treeName, omit, env.periodHidden);
    const title = opts.title?.trim() || titlePage.title;
    const period = titlePage.period;
    // The people the book is about: the chosen ones of a book of chosen people, as its dialog counts them (spec 166 C29).
    const persons = model.toldIds.filter(id => tree.persons[id] && !tree.persons[id].isPlaceholder).length;
    const meta = nothingLeft ? [] : [B.persons(persons)];
    const front = `<section class="book-sheet book-front book-title-page" id="book-title-page"><div class="book-kicker">${esc(B.subtitle)}</div>`
        + `<h1>${esc(title)}</h1>${period ? `<div class="book-title-sub">${esc(period)}</div>` : ''}<hr class="book-rule">`
        + `<div class="book-title-meta">${esc(meta.join(' · '))}${env.dateLabel ? `<br>${esc(env.dateLabel)}` : ''}</div></section>`;
    const toc = parts.toc ? `<nav class="book-sheet book-front book-toc" id="book-toc">${tocHtml(ctx, parts)}</nav>` : '';
    // "How to read this book" after the contents (after the title page without them), from the marks the body drew.
    const howto = bookHowtoHtml(ctx);

    // ── The window: the toolbar, the side contents (§6.1, §6.2) ──
    const pages = estimateBook(data, opts, partsEnv).pages;
    const toolbar = bookToolbarHtml(lang, title, pages, !!env.forSave);
    const side = bookSideHtml(lang, bookSideEntries(ctx, parts));
    const fonts = (env.fontCss ?? '').replace(/<\//g, '<\\/');
    // The embedded font travels with a saved book: its notice goes with it.
    const fontNotice = fonts ? `<!-- ${FONT_NOTICE} -->\n` : '';

    return `<!DOCTYPE html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${fontNotice}<style>${fonts}
${BOOK_CSS}
${BOOK_WINDOW_CSS}
${rodCss}</style></head><body>
${toolbar}
<div class="book-layout">
${side}
<main class="book">
${front}
${toc}${howto ? `\n${howto}` : ''}${fan ? `\n${fan}` : ''}
${body.join('\n')}
${back.join('\n')}
</main>
</div>
${compareDialogs.join('\n')}
<script>${BOOK_WINDOW_SCRIPT}${fan ? `\n${fanZoomInlineScript()}\n${BOOK_FAN_PRINT_SCRIPT}` : ''}</script>
</body></html>`;
}
