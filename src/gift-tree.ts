/**
 * "Give a family tree" (spec 093): the cut of the tree a person (or a couple)
 * gets as a gift, the protection of the living applied once over it, and the
 * model of the gift's settings. No DOM: the guide, the package and the cover
 * page build on these.
 *
 * The cut is one rule on familySet (src/lineage.ts): the recipient with all
 * ancestors and their partners, all descendants with partners, the siblings
 * of the recipient and of every ancestor, the families (descendants) of the
 * ancestors' siblings up to the chosen depth, per-sibling exceptions
 * (`branches`), and the recipient's stepchildren with their families. Not in
 * it: the ancestors of partners (of the recipient's and of the ancestors'),
 * people linked only through partners, islands. The extended cut (spec 163,
 * a choice) adds to it the families outside the tree that a hypothesis of
 * the research would join to someone of the cut, for the files that carry on
 * the research (the app, GEDCOM, sending, the JSON backup); the book, the
 * pages, the fan and the poster keep the cut by blood (giftTreeCut).
 */

import type { CardDensity, PartnershipId, PersonId, StromData, TreeSpacing } from './types.js';
import type { CardFieldSettings, CardPhoto } from './card-fields.js';
import {
    ancestorGenerations, descentParentIds, descentSiblingsOf, familySet, partnersOf, sortByBirth,
    type FamilySpec, type LineageIndex,
} from './lineage.js';
import { extractSubtree } from './subtree.js';
import {
    applyHouseLocations, applyPrivatePictures, cutOutside, inferBirthUpperBounds, isLivingPerson, livingPersonIds,
    type DeceasedDetails, type LivingSensitive, type PrivacyMode,
} from './privacy.js';
import { stripMedia } from './attachments.js';
import type { FanStyle } from './fan-colors.js';
import { dropDanglingPortraitSources } from './photo.js';
import { protectForOutput } from './output-privacy.js';
import { getStringsForLang } from './strings.js';
import { applyGiftAlerts, defaultGiftAlertLists, hasAlertLists, hasItemAlertLists, orderedGiftPlans, planGiftAlerts, planGiftItemLists, type GiftAlertPlan } from './gift-alerts.js';

// ==================== Model ====================

/** How far the families of the ancestors' siblings reach: none / first cousins / second cousins / all. */
export type GiftDepth = 0 | 1 | 2 | 'all';

export const GIFT_DEPTHS: readonly GiftDepth[] = [0, 1, 2, 'all'];

/** Who the tree is for and how wide it is. */
export interface GiftCut {
    /** One person, or two for a couple (the cut is the union of both). */
    recipients: PersonId[];
    depth: GiftDepth;
    /** Exceptions by sibling of an ancestor: true = with their family, false = alone (with partners). */
    branches: Record<PersonId, boolean>;
    /**
     * The extended cut (spec 163 K1.1, K1.2): also the families outside the
     * tree that a hypothesis of the research would join to someone of the cut
     * (giftIslandFamilies). Absent or false: the cut as it always was.
     */
    extended?: boolean;
    /** Families outside the tree left out by hand (K1.3), by their key (GiftIslandFamily.key). */
    islandsOff?: PersonId[];
}

/**
 * A family outside the tree (spec 163, group A): people of the research's
 * island (`research.island`) joined by real links, which a hypothesis of
 * joining (`edge.hypos[].joins`, or the island's own `hypos[].join`) would
 * link to someone of the cut.
 */
export interface GiftIslandFamily {
    /** The family's key: the first of its joined people by id (stable while the research keeps them). */
    key: PersonId;
    /** Its people not in the cut already ("?" stand-ins not counted: extractSubtree glues them). */
    ids: PersonId[];
    /** The island people the hypotheses name, by id. */
    joinIds: PersonId[];
    /** The people of the cut it would join to (a family named by several: all), by id. */
    anchorIds: PersonId[];
    /** The hypotheses of joining (ids), sorted. */
    hypos: string[];
    /** Whether it is in the extended cut now (not left out by hand). */
    included: boolean;
}

/** One sibling of an ancestor whose family can be added or left out. */
export interface GiftBranch {
    siblingId: PersonId;
    /** The ancestor they are a sibling of (the nearest one). */
    ancestorId: PersonId;
    /** 1 = sibling of a parent, 2 = of a grandparent… */
    generation: number;
    /** People in the cut when the family is left out: the sibling and their partners. */
    aloneCount: number;
    /** People in the cut with the family: the sibling, all descendants, everyone's partners. */
    familyCount: number;
    /** Whether the family is in the cut now (depth or exception). */
    included: boolean;
    /** A half-sibling of the ancestor (one parent in common). */
    half: boolean;
    /** For a half-sibling, their parent the ancestor does not share. */
    otherParentId: PersonId | null;
}

/** The details of the living shown in full, by kind (true = kept). */
export type GiftSensitive = LivingSensitive;

/** The protection of the living (spec 093 §4), applied once to the cut before every output. */
export interface GiftPrivacy {
    /** The living outside the household and the exceptions; default 'initials'. */
    others: PrivacyMode;
    /** Exceptions shown in full besides the recipient's household. */
    fullIds: PersonId[];
    /** What the living shown in full (the household and the exceptions) keep. */
    sensitive: GiftSensitive;
    /** Under others 'full': what the other living keep (spec 093 K6.5); unused under the other modes. */
    othersSensitive: GiftSensitive;
    dead: DeceasedDetails;
}

/** The parts of the package; the cover page ("Start here") is always there. */
export interface GiftParts {
    app: boolean;
    pages: boolean;
    book: boolean;
    fan: boolean;
    gedcom: boolean;
}

export type GiftLang = 'cs' | 'en' | 'de' | 'pl';

/** The cover letter (spec 093 §6). */
export interface GiftLetter {
    lang: GiftLang;
    motif: 'none' | 'xmas';
    /** How the letter greets the recipient; each language's placeholder in the message ('[oslovení]', '[name]', '[Name]', '[imię]') is replaced by it. */
    salutation: string;
    message: string;
    signature: string;
    /** ISO date; today by default. */
    date: string;
}

/**
 * The ancestor fan of the package (spec 093 K5.6): one poster per chosen
 * style (two-way when the recipient has descendants in the cut, else a half
 * circle; with portraits when `photos`), or `asTree` one poster in the fan's
 * current look and shape in the app.
 */
export interface GiftFan {
    asTree: boolean;
    /** At least one; in the order of FAN_STYLES. */
    styles: FanStyle[];
    photos: boolean;
}

/**
 * The detail of the cards in the package's app (spec 093 K5.7); 'tree' = the card type of the app now (a custom set too);
 * 'custom' = the package's own card settings (`GiftSettings.cardLook`, 1221 E551), the app's Settings untouched.
 */
export type GiftCards = 'compact' | 'normal' | 'detailed' | 'register' | 'tree' | 'custom';

export const GIFT_CARDS: readonly GiftCards[] = ['compact', 'normal', 'detailed', 'register', 'tree', 'custom'];

/** The cards by default: Detailed. */
export const GIFT_DEFAULT_CARDS: GiftCards = 'detailed';

/**
 * The package's own card settings ("Custom…", 1221 E551): everything Settings › Person card sets for the card's
 * look — the type, the details of a Custom card with their look (`fields`), the photo on the card — and the
 * diagram's spacing (Normal / Dense, 1221: the recipient's app opens with it).
 */
export interface GiftCardLook {
    density: CardDensity;
    fields: CardFieldSettings;
    photo: CardPhoto;
    spacing: TreeSpacing;
}

/** What the package's app opens with: the envelope's `view` and, for the package's own settings, its `cardPhoto`. */
export interface GiftCardView {
    view: { cardDensity: CardDensity; cardFields?: CardFieldSettings; treeSpacing?: TreeSpacing };
    cardPhoto?: CardPhoto;
}

/**
 * The cards of the package's app (K5.7, 1221 E551): a type as it is; 'tree' the app's own now (`tree()`, a custom
 * set with its details); 'custom' the package's own settings with the photo (without them: the default type).
 */
export function giftCardView(cards: GiftCards, look: GiftCardLook | undefined,
    tree: () => { density: CardDensity; fields: CardFieldSettings }): GiftCardView {
    if (cards === 'tree') {
        const { density, fields } = tree();
        return { view: density === 'custom' ? { cardDensity: density, cardFields: fields } : { cardDensity: density } };
    }
    if (cards === 'custom') {
        if (!look) return { view: { cardDensity: GIFT_DEFAULT_CARDS as CardDensity } };
        const spacing = { treeSpacing: look.spacing === 'dense' ? 'dense' as const : 'normal' as const };
        return {
            view: look.density === 'custom' ? { cardDensity: 'custom', cardFields: structuredClone(look.fields), ...spacing } : { cardDensity: look.density, ...spacing },
            cardPhoto: { ...look.photo },
        };
    }
    return { view: { cardDensity: cards } };
}

/** The fan by default: Antique with portraits, the shape by the recipient's descendants. */
export function defaultGiftFan(): GiftFan {
    return { asTree: false, styles: ['antique'], photos: true };
}

/** Everything the guide sets for one package. */
export interface GiftSettings {
    cut: GiftCut;
    privacy: GiftPrivacy;
    parts: GiftParts;
    photos: boolean;
    /** The fan's variants (K5.6). */
    fan: GiftFan;
    /** The app's cards (K5.7). */
    cards: GiftCards;
    /** The package's own card settings ("Custom…", 1221 E551); kept while another choice is made, used with 'custom'. */
    cardLook?: GiftCardLook;
    letter: GiftLetter;
    fileName?: string;
    /**
     * The houses' locations and maps (spec 145 T10, "House location and map"): false leaves the coordinates out of
     * every part; absent: the app's Settings → Data (the guide fills it in). A house hidden by hand never has them.
     */
    houseLocations?: boolean;
    /**
     * The houses' portraits for private use (spec 145 T15, "Also private pictures"): true puts them in every part;
     * absent or false leaves only their link (applyPrivatePictures).
     */
    privatePictures?: boolean;
    /**
     * The stories of houses in which a living person appears (spec 145 T8, "Stories of houses with living people"):
     * true puts every story of a house in the pages and the book; absent or false leaves such a story out.
     */
    houseStoriesLiving?: boolean;
    /**
     * The source images only in the research (1220, "Source images from the research"): put into the package's
     * sources, those the app has not loaded yet loaded while the research runs (with the photos only). Absent: on;
     * false leaves them out. Either way the package's sources carry no mark of an image held in the research.
     */
    researchImages?: boolean;
    /**
     * A copy of the tree as the gift has it stays in the browser, for a reply to be compared with later
     * (exportBaseline). Absent: on; false keeps none.
     */
    replies?: boolean;
    /**
     * Each fact's reliability mark in the whole package (spec 167 §4, "Fact reliability"): the app's file carries
     * it (its envelope), the pages and the book mark each fact, the cover page explains the marks; false leaves
     * out all a mark is read from (applyReliability). Absent: on (the guide fills in Settings › Outputs).
     */
    reliability?: boolean;
    /**
     * The lists with a highlight the package carries (spec 189 §13): ids. Absent: the lists for recipients
     * (D2: the guide starts from them each time, the memory never keeps the choice).
     */
    alertLists?: string[];
}

/** What the tree remembers for one person or couple (spec 093 §9). */
export interface GiftMemory {
    /** ISO time the settings were last used: a package made, or the guide closed. */
    lastAt: string;
    /** ISO time of the last package made (the person menu's date, §9 [66]); absent while none was made. */
    madeAt?: string;
    settings: GiftSettings;
    /** People in the cut then (to say what changed since). */
    cutSize: number;
}

/** What the other living keep under 'full' by default (spec 093 K6.5): birth dates and photos only. */
export function defaultGiftOthersSensitive(): GiftSensitive {
    return { birthDates: true, photos: true, addresses: false, contacts: false, notes: false, religion: false, sources: false };
}

/** The default protection (spec 093 §4, K6.5). */
export function defaultGiftPrivacy(): GiftPrivacy {
    return {
        others: 'initials',
        fullIds: [],
        sensitive: { birthDates: true, addresses: true, contacts: false, photos: true, notes: false, religion: true, sources: true },
        othersSensitive: defaultGiftOthersSensitive(),
        dead: { causes: true, notes: true, sources: true },
    };
}

/** All parts on (the default). */
export function defaultGiftParts(): GiftParts {
    return { app: true, pages: true, book: true, fan: true, gedcom: true };
}

/** The default depth: second cousins. */
export const GIFT_DEFAULT_DEPTH: GiftDepth = 2;

// ==================== Cut ====================

function dataOf(source: StromData | LineageIndex): StromData {
    return 'rodByPerson' in source ? source.data : source;
}

function exceptionsOf(cut: GiftCut): Map<PersonId, boolean> {
    const out = new Map<PersonId, boolean>();
    for (const [id, on] of Object.entries(cut.branches ?? {})) if (typeof on === 'boolean') out.set(id as PersonId, on);
    return out;
}

/** The recipient's stepchildren: their partners' children not descending from them, and children recorded as step or foster. */
function stepchildrenOf(data: StromData, id: PersonId): PersonId[] {
    const p = data.persons[id];
    if (!p) return [];
    const own = new Set(p.childIds.filter(ch => descentParentIds(data, ch).includes(id)));
    const out = new Set<PersonId>();
    for (const ch of p.childIds) if (!own.has(ch)) out.add(ch);
    for (const partner of partnersOf(data, id)) {
        for (const ch of data.persons[partner]?.childIds ?? []) if (!own.has(ch)) out.add(ch);
    }
    return [...out].filter(ch => !!data.persons[ch]);
}

/** The people of one recipient's cut at a depth (the one rule). */
function recipientCut(source: StromData | LineageIndex, id: PersonId, depth: GiftDepth, exceptions: Map<PersonId, boolean>): Set<PersonId> {
    const data = dataOf(source);
    const spec: FamilySpec = {
        personId: id, up: 'all', via: 'both', down: 'all', width: 'cousins', cousins: depth,
        spouses: 'spouses', siblingFamilies: exceptions,
    };
    const out = familySet(source, spec);
    // D5: the recipient's stepchildren and their families (not those of the ancestors' families).
    for (const step of stepchildrenOf(data, id)) {
        for (const x of familySet(source, { personId: step, up: 0, via: 'both', down: 'all', width: 'line', spouses: 'spouses' })) out.add(x);
    }
    return out;
}

/** The cut by blood (spec 093): the recipients' rule, a couple's the union of both. */
function bloodCutIds(source: StromData | LineageIndex, cut: GiftCut): Set<PersonId> {
    const data = dataOf(source);
    const exceptions = exceptionsOf(cut);
    const out = new Set<PersonId>();
    for (const r of cut.recipients) {
        if (!data.persons[r]) continue;
        for (const id of recipientCut(source, r, cut.depth, exceptions)) out.add(id);
    }
    return out;
}

/**
 * The people of the gift (no placeholders); a couple's is the union of both.
 * The extended cut (spec 163 K1.5, the same rule) adds the families outside
 * the tree not left out by hand; without it the cut is the one of spec 093.
 */
export function giftCutIds(source: StromData | LineageIndex, cut: GiftCut): Set<PersonId> {
    const out = bloodCutIds(source, cut);
    if (!cut.extended) return out;
    for (const f of islandFamiliesOf(dataOf(source), out, cut)) if (f.included) for (const id of f.ids) out.add(id);
    return out;
}

/** The cut as spec 093 has it (the extended part off): the book, the pages, the fan and the poster (spec 163 K2.2). */
export function giftTreeCut(cut: GiftCut): GiftCut {
    if (!cut.extended && !cut.islandsOff) return cut;
    const { extended: _e, islandsOff: _o, ...rest } = cut;
    return rest;
}

/** How many people the extended cut can add to this cut, every family counted (spec 163 K1.1: the choice is offered only above 0). */
export function giftIslandCount(source: StromData | LineageIndex, cut: GiftCut): number {
    let n = 0;
    for (const f of giftIslandFamilies(source, cut)) n += f.ids.length;
    return n;
}

/** How many people outside the tree the cut has now: 0 unless extended, the families left out by hand not counted. */
export function giftIslandsIn(source: StromData | LineageIndex, cut: GiftCut): number {
    if (!cut.extended) return 0;
    let n = 0;
    for (const f of giftIslandFamilies(source, cut)) if (f.included) n += f.ids.length;
    return n;
}

/**
 * The families outside the tree the extended cut can add to this cut
 * (spec 163 K1.2), each with whom it would join and whether it is in; by key.
 * Computed whether the cut is extended or not (the guide offers the choice by them).
 */
export function giftIslandFamilies(source: StromData | LineageIndex, cut: GiftCut): GiftIslandFamily[] {
    return islandFamiliesOf(dataOf(source), bloodCutIds(source, cut), cut);
}

/** The research's person numbers → the app's ids (a number held by two people left out). */
function refnIndex(data: StromData): Map<string, PersonId> {
    const out = new Map<string, PersonId>();
    const twice = new Set<string>();
    for (const [id, p] of Object.entries(data.persons)) {
        const refn = p?.refn?.trim();
        if (!refn) continue;
        if (out.has(refn)) twice.add(refn);
        else out.set(refn, id as PersonId);
    }
    for (const refn of twice) out.delete(refn);
    return out;
}

/** The person numbers an edge's hypothesis would join (each join, else the first one of an older research). */
function hypoJoins(h: { join?: string; joins?: { person: string }[] }): string[] {
    if (h.joins?.length) return h.joins.map(j => j.person);
    return h.join ? [h.join] : [];
}

function islandFamiliesOf(data: StromData, base: ReadonlySet<PersonId>, cut: GiftCut): GiftIslandFamily[] {
    const onIsland = (id: PersonId): boolean => {
        const p = data.persons[id];
        return !!p && !p.isPlaceholder && !!p.research?.island;
    };
    // The links: (a person of the cut, an island person, the hypothesis).
    const links: Array<{ anchor: PersonId; island: PersonId; hypo: string }> = [];
    let byRefn: Map<string, PersonId> | null = null;
    const idOf = (refn: string): PersonId | undefined => (byRefn ??= refnIndex(data)).get(refn.trim());
    for (const id of base) {
        for (const h of data.persons[id]?.research?.edge?.hypos ?? []) {
            for (const refn of hypoJoins(h)) {
                const target = idOf(refn);
                if (target && !base.has(target) && onIsland(target)) links.push({ anchor: id, island: target, hypo: h.id });
            }
        }
    }
    // The island's own word: its hypothesis names the person of the tree it would join.
    for (const [id, p] of Object.entries(data.persons) as [PersonId, StromData['persons'][PersonId]][]) {
        if (base.has(id) || !onIsland(id)) continue;
        for (const h of p.research!.island!.hypos) {
            const anchor = h.join ? idOf(h.join) : undefined;
            if (anchor && base.has(anchor)) links.push({ anchor, island: id, hypo: h.id });
        }
    }
    if (!links.length) return [];

    // Each island person's family: the island people reachable over real links (never through the cut).
    const familyOf = new Map<PersonId, number>();
    const families: PersonId[][] = [];
    const neighbours = (id: PersonId): PersonId[] => {
        const p = data.persons[id];
        if (!p) return [];
        const out = [...p.parentIds, ...p.childIds];
        for (const uid of p.partnerships) {
            const u = data.partnerships[uid];
            if (!u) continue;
            out.push(u.person1Id === id ? u.person2Id : u.person1Id, ...u.childIds);
        }
        return out;
    };
    const walk = (start: PersonId): number => {
        const known = familyOf.get(start);
        if (known !== undefined) return known;
        const n = families.length;
        const members: PersonId[] = [];
        const queue = [start];
        familyOf.set(start, n);
        while (queue.length) {
            const id = queue.pop()!;
            members.push(id);
            for (const x of neighbours(id)) {
                if (!x || familyOf.has(x) || base.has(x) || !onIsland(x)) continue;
                familyOf.set(x, n);
                queue.push(x);
            }
        }
        families.push(members.sort());
        return n;
    };
    const off = new Set(cut.islandsOff ?? []);
    const byFamily = new Map<number, { joins: Set<PersonId>; anchors: Set<PersonId>; hypos: Set<string> }>();
    for (const l of links) {
        const n = walk(l.island);
        const f = byFamily.get(n) ?? { joins: new Set<PersonId>(), anchors: new Set<PersonId>(), hypos: new Set<string>() };
        f.joins.add(l.island);
        f.anchors.add(l.anchor);
        f.hypos.add(l.hypo);
        byFamily.set(n, f);
    }
    const out: GiftIslandFamily[] = [];
    for (const [n, f] of byFamily) {
        const joinIds = [...f.joins].sort();
        const key = joinIds[0];
        out.push({
            key, ids: families[n], joinIds, anchorIds: [...f.anchors].sort(), hypos: [...f.hypos].sort(),
            included: !off.has(key),
        });
    }
    return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * How many people each depth gives, with the same exceptions. The four cuts
 * share the one rule; the shallower ones are skipped when the tree has no
 * ancestors deep enough for them to differ.
 */
export function giftDepthCounts(source: StromData | LineageIndex, cut: GiftCut): Record<GiftDepth, number> {
    const data = dataOf(source);
    let deepest = 0;
    for (const r of cut.recipients) if (data.persons[r]) deepest = Math.max(deepest, ancestorGenerations(data, r).length);
    const out = {} as Record<GiftDepth, number>;
    const all = giftCutIds(source, { ...cut, depth: 'all' }).size;
    out.all = all;
    for (const d of [2, 1, 0] as const) {
        // Families of the siblings of ancestors at generation d+1 and above: none when there are none.
        out[d] = deepest <= d ? all : giftCutIds(source, { ...cut, depth: d }).size;
    }
    return out;
}

/** Whether a sibling of an ancestor at `generation` has their family in the cut. */
function branchIncluded(cut: GiftCut, siblingId: PersonId, generation: number): boolean {
    const on = cut.branches?.[siblingId];
    if (typeof on === 'boolean') return on;
    return cut.depth === 'all' || generation <= cut.depth;
}

/**
 * The siblings of the recipients' ancestors (generation 1 = siblings of the
 * parents), nearest generation first, by birth: each with the size of their
 * family and whether it is in the cut now.
 */
export function giftBranchCandidates(source: StromData | LineageIndex, cut: GiftCut): GiftBranch[] {
    const data = dataOf(source);
    const found = new Map<PersonId, { ancestorId: PersonId; generation: number }>();
    const line = new Set<PersonId>(cut.recipients);
    const gensByRecipient: PersonId[][][] = [];
    for (const r of cut.recipients) {
        if (!data.persons[r]) continue;
        const gens = ancestorGenerations(data, r);
        gensByRecipient.push(gens);
        for (const g of gens) for (const id of g) line.add(id);
    }
    for (const gens of gensByRecipient) {
        gens.forEach((ancestors, i) => {
            const generation = i + 1;
            for (const a of ancestors) {
                for (const sib of descentSiblingsOf(data, a)) {
                    const p = data.persons[sib];
                    if (!p || p.isPlaceholder || line.has(sib)) continue;
                    const prev = found.get(sib);
                    if (!prev || prev.generation > generation) found.set(sib, { ancestorId: a, generation });
                }
            }
        });
    }
    const out: GiftBranch[] = [];
    for (const [siblingId, { ancestorId, generation }] of found) {
        const partners = new Set(partnersOf(data, siblingId).filter(x => data.persons[x] && !data.persons[x].isPlaceholder));
        const family = familySet(source, { personId: siblingId, up: 0, via: 'both', down: 'all', width: 'line', spouses: 'spouses' });
        const mine = descentParentIds(data, siblingId);
        const theirs = descentParentIds(data, ancestorId);
        const other = mine.filter(x => !theirs.includes(x));
        const half = mine.some(x => theirs.includes(x)) && (other.length > 0 || theirs.some(x => !mine.includes(x)));
        out.push({
            siblingId, ancestorId, generation,
            aloneCount: 1 + partners.size,
            familyCount: family.size,
            included: branchIncluded(cut, siblingId, generation),
            half,
            otherParentId: half ? (other.find(x => !data.persons[x]?.isPlaceholder) ?? null) : null,
        });
    }
    const order = new Map(sortByBirth(data, out.map(b => b.siblingId)).map((id, i) => [id, i]));
    return out.sort((a, b) => a.generation - b.generation || order.get(a.siblingId)! - order.get(b.siblingId)!);
}

/**
 * The recipients' household, always shown in full: the recipients, their
 * partners (not those they divorced or separated from; for a couple only the
 * two) and the children of each recipient.
 */
export function giftHouseholdIds(data: StromData, recipients: readonly PersonId[]): Set<PersonId> {
    const out = new Set<PersonId>();
    const present = recipients.filter(r => !!data.persons[r]);
    for (const r of present) {
        out.add(r);
        const p = data.persons[r];
        if (present.length === 1) {
            for (const uid of p.partnerships) {
                const u = data.partnerships[uid];
                if (!u || u.status === 'divorced' || u.status === 'separated') continue;
                const other = u.person1Id === r ? u.person2Id : u.person1Id;
                if (other && data.persons[other]) out.add(other);
            }
        }
        for (const ch of p.childIds) if (data.persons[ch]) out.add(ch);
    }
    for (const id of out) if (data.persons[id]?.isPlaceholder) out.delete(id);
    return out;
}

// ==================== Data ====================

/** The cut as a tree of its own (without orphans, only the cited sources), opening on the first recipient. */
export function giftCutData(source: StromData | LineageIndex, cut: GiftCut): StromData {
    const data = dataOf(source);
    const out = extractSubtree(data, giftCutIds(source, cut));
    const first = cut.recipients.find(r => !!out.persons[r]);
    if (first) out.defaultPersonId = first;
    return out;
}

/**
 * The data every part of the package gets (D4): the cut with the living
 * protected once — the household and the exceptions in full with their
 * sensitive details masked, the other living by `others` (under 'full'
 * masked by their own set, a couple by the stricter one, K6.5), the deceased's
 * details by `dead` — without the research's workshop, and without any
 * images when `photos` is off, the houses' locations by `houseLocations` (a
 * house hidden by hand never has one). The outputs apply no protection of their own.
 */
export function giftProtectedData(
    source: StromData | LineageIndex, cut: GiftCut, privacy: GiftPrivacy,
    opts: { photos: boolean; currentYear?: number; houseLocations?: boolean; privatePictures?: boolean; lang?: GiftLang; alertLists?: readonly string[] },
): StromData {
    const sub = giftCutData(source, cut);
    const fullIds = new Set<PersonId>([...giftHouseholdIds(sub, cut.recipients), ...privacy.fullIds]);
    const year = opts.currentYear ?? new Date().getFullYear();
    // The lists of people (spec 189 §13, §16): only the chosen lists with a highlight, fixed as they are now,
    // without the protected living and without a note naming one of the whole tree.
    const chosen = opts.alertLists ?? defaultGiftAlertLists(dataOf(source));
    const people = giftPeoplePlans(source, sub, cut, privacy, year);
    applyGiftAlerts(sub, people, chosen);
    // One protection for the outputs (spec 166 K1.5): the gift's row of OUTPUT_STEPS with its own choices — the
    // research's workshop gone, its texts naming the living no more than the file does (spec 163 K1.4: a hypothesis
    // joining one of them), in the package's language; nor the living of the tree outside the cut, unless the others
    // are shown in full (the whole tree's output would name them too).
    let out = protectForOutput(sub, privacy.others, 'gift', {
        year, ...(opts.lang ? { lang: opts.lang } : {}), ...(privacy.others !== 'full' ? { whole: dataOf(source) } : {}),
        gift: {
            fullIds, sensitive: privacy.sensitive, dead: privacy.dead,
            ...(privacy.others === 'full' ? { othersSensitive: privacy.othersSensitive ?? defaultGiftOthersSensitive() } : {}),
        },
    });
    if (!opts.photos) out = stripMedia(out);
    // The houses' locations (spec 145 T10): never one hidden by hand; none when the package leaves them out.
    out = applyHouseLocations(out, opts.houseLocations !== false);
    // The houses' portraits for private use (spec 145 T15): only their link unless the package says otherwise.
    out = applyPrivatePictures(out, opts.privatePictures === true);
    dropDanglingPortraitSources(out);
    // The lists of houses and files (spec 203) last, of the houses and files that are in the package now; the lists of
    // people as the protection left them.
    const items = chosen.length ? giftItemPlans(source, out, sub, year, opts.lang) : [];
    if (items.some(p => p.list && chosen.includes(p.listId))) {
        const ready = people.map(p => ({ ...p, list: out.personLists?.find(l => l.id === p.listId) ?? null }));
        applyGiftAlerts(out, [...ready, ...items], chosen);
    }
    return out;
}

/**
 * The lists with a highlight of the whole tree as a gift of `cut` would carry them (spec 189 §13, §16): the
 * people in the cut without the protected living, the notes without those naming a protected living person of
 * the whole tree; the houses and files that are in the package (spec 203; none of the files when it goes without
 * `photos`). `protectedData`: the package's data with the photos, when the caller has them.
 */
export function giftAlertPlans(
    source: StromData | LineageIndex, cut: GiftCut, privacy: GiftPrivacy, currentYear: number = new Date().getFullYear(),
    opts: { photos?: boolean; protectedData?: () => StromData } = {},
): GiftAlertPlan[] {
    const whole = dataOf(source);
    if (!hasAlertLists(whole)) return [];
    const sub = giftCutData(source, cut);
    const people = giftPeoplePlans(source, sub, cut, privacy, currentYear);
    if (!hasItemAlertLists(whole)) return people;
    const kept = opts.protectedData?.() ?? giftProtectedData(source, cut, privacy, { photos: true, currentYear, alertLists: [] });
    const { media: _media, ...without } = kept;
    return orderedGiftPlans(whole, [...people, ...giftItemPlans(source, opts.photos === false ? without : kept, sub, currentYear)]);
}

/** The lists of houses and files over the package's protected data `out`: the living outside the cut are named in none, however the others are shown. */
function giftItemPlans(source: StromData | LineageIndex, out: StromData, sub: StromData, year: number, lang?: GiftLang): GiftAlertPlan[] {
    const whole = dataOf(source);
    if (!hasItemAlertLists(whole)) return [];
    return planGiftItemLists(source, out, sub, { outside: cutOutside(whole, sub, year), ...(lang ? { omittedLabel: getStringsForLang(lang).giftTree.trace.omitted } : {}) });
}

function giftPeoplePlans(source: StromData | LineageIndex, sub: StromData, cut: GiftCut, privacy: GiftPrivacy, year: number): GiftAlertPlan[] {
    const whole = dataOf(source);
    if (!hasAlertLists(whole)) return [];
    const protectedIds = protectedLivingIn(sub, cut, privacy, year);
    // The living of the tree outside the cut, as the output's protection knows them (unless the others are shown in full).
    const outside = privacy.others !== 'full' ? cutOutside(whole, sub, year) : undefined;
    // An automatic list about the sender's home person is the first recipient's in the gift (1220).
    const recipient = cut.recipients.find(r => !!sub.persons[r]);
    return planGiftAlerts(source, sub, protectedIds, { ...(outside ? { outside } : {}), ...(recipient ? { recipient } : {}) });
}

/**
 * The living people of the cut the package protects (shown by the others' mode, not in full): no history during
 * their life in its pages and book (spec 166 O3), as a person page under a protection gives them none.
 */
export function giftProtectedLivingIds(
    source: StromData | LineageIndex, cut: GiftCut, privacy: GiftPrivacy, currentYear: number = new Date().getFullYear(),
): Set<PersonId> {
    if (privacy.others === 'full') return new Set<PersonId>();
    return protectedLivingIn(giftCutData(source, cut), cut, privacy, currentYear);
}

/** giftProtectedLivingIds on the cut's own tree. */
function protectedLivingIn(sub: StromData, cut: GiftCut, privacy: GiftPrivacy, currentYear: number): Set<PersonId> {
    const out = new Set<PersonId>();
    if (privacy.others === 'full') return out;
    const bounds = inferBirthUpperBounds(sub);
    const full = new Set<PersonId>([...giftHouseholdIds(sub, cut.recipients), ...privacy.fullIds]);
    for (const p of Object.values(sub.persons)) {
        if (!p.isPlaceholder && !full.has(p.id) && isLivingPerson(p, currentYear, bounds)) out.add(p.id);
    }
    return out;
}

/**
 * The living the package names nowhere in the rows of its houses (spec 093 K6.2, 1222): every living person of the
 * whole tree not in the gift in full, so also those outside the cut (whatever `others` is) – judged by the whole tree
 * and, as the protection of the cut judges them, by the cut's own.
 */
export function giftShieldedLivingIds(
    source: StromData | LineageIndex, cut: GiftCut, privacy: GiftPrivacy, currentYear: number = new Date().getFullYear(),
): Set<PersonId> {
    const sub = giftCutData(source, cut);
    const out = protectedLivingIn(sub, cut, privacy, currentYear);
    const full = new Set<PersonId>([...giftHouseholdIds(sub, cut.recipients), ...privacy.fullIds]);
    const shown = (id: PersonId): boolean => !!sub.persons[id] && (privacy.others === 'full' || full.has(id));
    for (const id of livingPersonIds(dataOf(source), currentYear)) if (!shown(id)) out.add(id);
    return out;
}

/**
 * The people of the cut whose sources the package's protection takes (spec 167 §4, the rule of 5 Dec 2026: an
 * output that took a person's sources gives them no reliability mark, never "No source" for a fact the tree
 * backs): the living it protects (giftProtectedLivingIds), the living it shows in full whose set keeps no sources
 * (the recipients' households and the exceptions by `sensitive`, the other living under 'full' by
 * `othersSensitive`), and the deceased when the package keeps none of their sources (`dead.sources`).
 */
export function giftSourcesTakenIds(
    source: StromData | LineageIndex, cut: GiftCut, privacy: GiftPrivacy, currentYear: number = new Date().getFullYear(),
): Set<PersonId> {
    const out = giftProtectedLivingIds(source, cut, privacy, currentYear);
    const shownKeep = privacy.sensitive.sources;
    const othersKeep = privacy.others !== 'full' || (privacy.othersSensitive ?? defaultGiftOthersSensitive()).sources;
    if (shownKeep && othersKeep && privacy.dead.sources) return out;
    const sub = giftCutData(source, cut);
    const bounds = inferBirthUpperBounds(sub);
    const full = new Set<PersonId>([...giftHouseholdIds(sub, cut.recipients), ...privacy.fullIds]);
    for (const p of Object.values(sub.persons)) {
        if (p.isPlaceholder || out.has(p.id)) continue;
        const keeps = !isLivingPerson(p, currentYear, bounds) ? privacy.dead.sources : full.has(p.id) ? shownKeep : othersKeep;
        if (!keeps) out.add(p.id);
    }
    return out;
}

/**
 * The couples of the cut whose sources the package takes though neither partner's are (giftSourcesTakenIds):
 * with the deceased's sources off (`dead.sources`), the protection takes every couple's sources, also of two
 * living shown in full keeping theirs (finding of 1205-app-170-u3). Such a couple gets no mark either.
 */
export function giftUnionsSourcesTakenIds(
    source: StromData | LineageIndex, cut: GiftCut, privacy: GiftPrivacy, takenPersons: ReadonlySet<PersonId>,
): Set<PartnershipId> {
    const out = new Set<PartnershipId>();
    if (privacy.dead.sources) return out;
    for (const u of Object.values(giftCutData(source, cut).partnerships)) {
        if (!takenPersons.has(u.person1Id) && !(u.person2Id && takenPersons.has(u.person2Id))) out.add(u.id);
    }
    return out;
}

/**
 * The living of the cut as the package shows them (the pages' footer, spec 166 D4): how many in full (the
 * recipients' households, the exceptions, everyone under 'full') and how many by the others' mode.
 */
export function giftLivingShown(
    source: StromData | LineageIndex, cut: GiftCut, privacy: GiftPrivacy, currentYear: number = new Date().getFullYear(),
): { full: number; others: number; mode: PrivacyMode } {
    const sub = giftCutData(source, cut);
    const bounds = inferBirthUpperBounds(sub);
    const living = Object.values(sub.persons).filter(p => !p.isPlaceholder && isLivingPerson(p, currentYear, bounds)).length;
    const others = giftProtectedLivingIds(source, cut, privacy, currentYear).size;
    return { full: living - others, others, mode: privacy.others };
}

/**
 * Whether the protection shortens anything of a living person in the cut (the
 * cover page's "some details of the living are shortened", §6): a living
 * person outside the household and the exceptions under a mode other than
 * 'full', or a living person shown in full while some kind of detail is masked
 * (under 'full', the other living by their own set, K6.5).
 */
export function giftShortensLiving(
    source: StromData | LineageIndex, cut: GiftCut, privacy: GiftPrivacy, currentYear: number = new Date().getFullYear(),
): boolean {
    const sub = giftCutData(source, cut);
    const bounds = inferBirthUpperBounds(sub);
    const full = new Set<PersonId>([...giftHouseholdIds(sub, cut.recipients), ...privacy.fullIds]);
    const hides = (s: GiftSensitive): boolean => Object.values(s).some(kept => !kept);
    const fullMasks = hides(privacy.sensitive);
    const othersMask = privacy.others === 'full' && hides(privacy.othersSensitive ?? defaultGiftOthersSensitive());
    for (const p of Object.values(sub.persons)) {
        if (p.isPlaceholder || !isLivingPerson(p, currentYear, bounds)) continue;
        if (full.has(p.id)) {
            if (fullMasks) return true;
        } else if (privacy.others !== 'full' || othersMask) return true;
    }
    return false;
}
