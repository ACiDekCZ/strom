/**
 * The Places dialog's rules (spec 034 §1–§5), without the DOM: which actions
 * a row offers in each state, which places a bulk step takes, the years a place was used in, the texts of the app's
 * own check, the rows of "Why here" and when the steps "How a place gets
 * onto the map" stand open. The dialog (ui/places-manager-ui.ts)
 * only draws what these say.
 */

import type { PlaceGeo, PlaceRecordName, StromData } from './types.js';
import type { CheckFinding } from './place-check.js';
import { formatPlaceDate, isPersonOrigin, type PlaceIdentity, type PlaceOrigin } from './place-identity.js';
import type { PlacesResearchAccess } from './places-bridge.js';
import type { PlaceMemberTag, PlaceVariantGroup } from './place-groups.js';
import { forEachPlaceFact, placeKey } from './places.js';
import { yearOf } from './dates.js';
import { foldText } from './streets.js';
import { getStringsForLang, type Language } from './strings.js';

// ==================== ROW ACTIONS ====================

/**
 * What a row's state frame offers (DEV mista-dohledani §2, §4): one verb per
 * way — "Find" is the map's, "Look up" and "Check" the research's, "Place",
 * "Keep" and "Change" a person's.
 * find: Find on the map; findAgain: Search differently (the map, another name);
 * look / lookAgain: Look up in the research; unqueue: Remove from the queue;
 * answer: Answer in Waiting; why: Why here ▾; keep: Keep; change: Change
 * location (the search); check: Check in the research; hand: Place by hand;
 * remove: Remove.
 */
export type PlaceRowAction =
    | 'find' | 'findAgain' | 'look' | 'lookAgain' | 'unqueue' | 'answer'
    | 'why' | 'keep' | 'change' | 'check' | 'hand' | 'remove';

export interface RowActionContext {
    /** The research's actions go (placesResearchContext().canResearch). */
    canResearch: boolean;
    /** The tree has a location of its own for the place (data.places). */
    hasGeo: boolean;
    /** That location is "by the town" (no Remove: the town's point is shared). */
    byTown?: boolean;
}

/** The actions of a row, in the order they show. */
export function placeRowActions(id: PlaceIdentity, ctx: RowActionContext): PlaceRowAction[] {
    const res = ctx.canResearch;
    switch (id.state) {
        case 'none': return res ? ['find', 'look'] : ['find'];
        case 'missed': return res ? ['findAgain', 'look', 'hand'] : ['findAgain', 'hand'];
        case 'queued': return res ? ['unqueue'] : [];
        case 'running': return [];
        case 'confirm': return ['answer'];
        case 'undet': return res ? ['why', 'lookAgain', 'find', 'hand'] : ['why', 'find', 'hand'];
        // "Check in the research" only where the bubble and the bulk step take it (canCheck):
        // never a location a person placed, picked or decided.
        case 'check': return res && canCheck(id) ? ['keep', 'change', 'check', 'why'] : ['keep', 'change', 'why'];
        case 'town':
        case 'placed':
        case 'verified': {
            const out: PlaceRowAction[] = ['why', 'change'];
            if (res && canCheck(id)) out.push('check');
            if (ctx.hasGeo && !ctx.byTown) out.push('remove');
            return out;
        }
    }
}

/** Can "Look up" take this place (a single row, a selection, the bulk step)? */
export function canLookUp(id: PlaceIdentity): boolean {
    return id.state === 'none' || id.state === 'missed' || id.state === 'undet' || id.state === 'town' || id.state === 'check';
}

/** Can "Check" take this place? Located, and not placed or picked by a person. */
export function canCheck(id: PlaceIdentity): boolean {
    return (id.state === 'placed' || id.state === 'verified' || id.state === 'town' || id.state === 'check') && !isPersonOrigin(id.origin);
}

/** Does "Why here" have anything to say for this state? */
export function hasWhyHere(id: PlaceIdentity): boolean {
    return id.state === 'undet' || id.state === 'check' || id.state === 'placed' || id.state === 'verified' || id.state === 'town';
}

// ==================== SELECTION ====================

/** A group head's checkbox: all its places, none, or some of them ("mixed"). */
export function groupCheckState(selected: readonly boolean[]): 'true' | 'false' | 'mixed' {
    if (selected.length === 0) return 'false';
    const n = selected.filter(Boolean).length;
    return n === 0 ? 'false' : n === selected.length ? 'true' : 'mixed';
}

/** The counts of the selection bar: what Look up selected / Check selected would take. */
export function selectionCounts(ids: Iterable<PlaceIdentity>): { look: number; check: number; total: number } {
    let look = 0;
    let check = 0;
    let total = 0;
    for (const id of ids) {
        total++;
        if (canLookUp(id)) look++;
        if (canCheck(id)) check++;
    }
    return { look, check, total };
}

// ==================== GROUPS OF SPELLINGS (§4) ====================

/**
 * What a spelling's row offers: "Unify as <head>…" in the tree, or with the
 * research here "Fix the entry in the research" with the terminal mark (the research owns its
 * entries). The main form and a house with a location of its own: nothing.
 */
export function variantRowAction(tag: PlaceMemberTag, same: boolean, canResearch: boolean): 'unify' | 'resFix' | null {
    if (tag === 'main' || !same) return null;
    return canResearch ? 'resFix' : 'unify';
}

/**
 * The town groups (031) that still stand beside the groups of spellings: a
 * town whose place (or one of whose houses) is in a group of spellings goes
 * into that group whole, so its own group is not drawn.
 */
export function townGroupsBesideVariants<T extends { townKey: string; ownKey?: string; members: readonly { key: string }[] }>(
    towns: readonly T[], variants: readonly PlaceVariantGroup[],
): T[] {
    if (!variants.length) return [...towns];
    const taken = new Set<string>();
    for (const g of variants) {
        taken.add(g.ownKey);
        for (const m of g.members) taken.add(m.key);
    }
    return towns.filter(t => !taken.has(t.townKey) && !(t.ownKey && taken.has(t.ownKey)) && !t.members.some(m => taken.has(m.key)));
}

/** A member row of a group of spellings, as the dialog's search and state chip see it. */
export interface VariantMemberFilter {
    /** A way of writing the place itself (on the map as the head): no state of its own. */
    same: boolean;
    /** The main form's row (the head's own place once more). */
    main: boolean;
    /** The query is in the row's own names. */
    textMatch: boolean;
    /** The chip lets the row's state through (true without a chip). */
    statePass: boolean;
}

export interface VariantGroupFilterInput {
    /** A query is typed. */
    query: boolean;
    /** A state chip is on. */
    chip: boolean;
    expanded: boolean;
    showAll: boolean;
    /** Members shown in an opened group before "Show all". */
    first: number;
    /** The query is in the group's names (the head, its record, every member). */
    groupMatch: boolean;
    /** The chip lets the head's state through (true without a chip). */
    headStatePass: boolean;
    members: readonly VariantMemberFilter[];
}

export interface VariantGroupFilterView {
    hidden: boolean;
    open: boolean;
    head: boolean;
    /** Each member row shown. */
    members: boolean[];
    /** "Show all N" shown. */
    more: boolean;
    /** Places counted as found (the main form's row is the head's place, not counted twice). */
    found: number;
}

/**
 * Which rows of a group of spellings the search and the state chip let
 * through (§4): the group passes when its head or one of its members does.
 * Without a chip a query only the head's names hold (its record's names,
 * Unify's other names) shows the group as it is (opened or closed); a query
 * a member's own text holds opens the group on those members. A chip passes the head and the members by their own
 * states; the spellings have no state of their own (they are on the map as
 * the head), so a chip never shows them.
 */
export function variantGroupView(o: VariantGroupFilterInput): VariantGroupFilterView {
    const memberHit = o.query && o.members.some(m => !m.main && m.textMatch);
    if (!o.chip && o.groupMatch && (!o.query || !memberHit)) {
        const open = o.expanded;
        return {
            hidden: false, open, head: true,
            members: o.members.map((_, i) => open && (o.showAll || i < o.first)),
            more: open && !o.showAll && o.members.length > o.first,
            found: 1 + o.members.filter(m => !m.main).length,
        };
    }
    const members = o.members.map(m => {
        if (m.main) return false;
        if (m.same) return !o.chip && o.query && m.textMatch;
        return m.statePass && (!o.query || m.textMatch || (o.chip && o.groupMatch));
    });
    const head = o.headStatePass && (!o.query || o.groupMatch);
    const shown = members.filter(Boolean).length;
    return { hidden: shown === 0 && !head, open: shown > 0, head: shown > 0 || head, members, more: false, found: shown + (head ? 1 : 0) };
}

// ==================== STEPS (§3) ====================

/** The screen the steps are drawn on: a phone held sideways has no room for them. */
export type PlacesStepsScreen = 'wide' | 'phone' | 'landscape';

export interface PlacesStepsInput {
    /** Places counted in the summary, and those of them done (on the map). */
    total: number;
    done: number;
    /** Places not looked up yet or not found by the map (`none`, `missed`). */
    unlooked: number;
    /** Places were never opened on this device. */
    firstOpen: boolean;
    /** The choice remembered on this device (null: none made). */
    stored: boolean | null;
    screen: PlacesStepsScreen;
}

/**
 * Do the steps "How a place gets onto the map" stand open (DEV
 * mista-dohledani §3, §10)? Folded on a phone held sideways; open the first
 * time Places open; on a phone otherwise folded unless opened before; open
 * while a place waits for anyone to look it up; folded when all is on the
 * map; else as last chosen (open by default).
 */
export function placesStepsOpen(o: PlacesStepsInput): boolean {
    if (o.screen === 'landscape') return false;
    if (o.firstOpen) return true;
    if (o.screen === 'phone') return o.stored === true;
    if (o.unlooked > 0) return true;
    if (o.total > 0 && o.done === o.total) return false;
    return o.stored ?? true;
}

/**
 * The offer after a tree was imported or linked with a research ("N places
 * not on the map – look them up?", spec 034 U5 point 7), by where the
 * research's place actions stand: `idle` not armed; `ask` count and offer
 * now; `drop` never for this tree (no research, or one that does not look up
 * places); `wait` until the research here answers (a phone, its bridge not
 * answering yet).
 */
export function placesOfferStep(armed: boolean, access: PlacesResearchAccess): 'idle' | 'ask' | 'drop' | 'wait' {
    if (!armed) return 'idle';
    if (access === 'ok') return 'ask';
    return access === 'none' || access === 'old' ? 'drop' : 'wait';
}

// ==================== YEARS ====================

/** The years each place is used in (placeKey → [first, last]), from the facts' own dates. */
export function placeYearSpans(data: StromData): Map<string, [number, number]> {
    const out = new Map<string, [number, number]>();
    forEachPlaceFact(data, fact => {
        const key = fact.place?.trim() ? placeKey(fact.place) : '';
        const y = yearOf(fact.date);
        if (!key || y === null) return;
        const span = out.get(key);
        if (!span) out.set(key, [y, y]);
        else { if (y < span[0]) span[0] = y; if (y > span[1]) span[1] = y; }
    });
    return out;
}

/** "1820–1871", or "1866" for one year. */
export function formatYearSpan(span: readonly [number, number] | undefined): string {
    if (!span) return '';
    return span[0] === span[1] ? String(span[0]) : `${span[0]}–${span[1]}`;
}

// ==================== TEXTS ====================

/**
 * Words that say a name is already a district's full title ("okresní
 * hejtmanství Kolín", "Bezirk Kolin", "Kolin District"), folded: such a name
 * gets no district word of its own in front or behind.
 */
const DISTRICT_TITLE_WORDS: ReadonlySet<string> = new Set([
    'okres', 'okresni', 'okresu', 'hejtmanstvi', 'kraj', 'soudni',
    'district', 'county',
    'bezirk', 'bezirkshauptmannschaft', 'kreis', 'landkreis', 'amt', 'oberamt', 'gerichtsbezirk',
    'powiat', 'okrug', 'megye', 'jaras',
]);

/** Does a district's name carry its own title ("okres Kolín", "okresní hejtmanství Kolín", "Kolin District")? */
export function districtNameHasTitle(name: string): boolean {
    return foldText(name).split(/[^\p{L}\p{N}]+/u).some(w => DISTRICT_TITLE_WORDS.has(w));
}

/** A district as a label shows it: "okres Kolín", or the name alone when it carries its title already. */
export function districtText(name: string, lang: Language): string {
    return districtNameHasTitle(name) ? name : getStringsForLang(lang).places.dialog.district(name);
}

/** The sentence of a finding of the app's own check (§5). */
export function checkFindingText(f: CheckFinding, lang: Language): string {
    const d = getStringsForLang(lang).places.dialog;
    switch (f.kind) {
        case 'far': return d.checkFar(f.km, f.family, f.years[0], f.years[1]);
        case 'district': return d.checkDistrict(f.expected, f.actual, f.jurisdiction === 'parish', districtNameHasTitle(f.expected));
        case 'label': return f.type === 'street' ? d.checkStreet : f.type === 'area' ? d.checkArea : d.checkOtherTown;
        case 'multi': return d.checkMulti(f.count ?? 2);
    }
}

/** A language as the UI language names it ("de" → "German"): a code through Intl, anything else as written. */
export function languageName(code: string | undefined, lang: Language): string {
    const c = code?.trim() ?? '';
    if (!c) return '';
    try {
        return new Intl.DisplayNames([lang], { type: 'language' }).of(c) ?? c;
    } catch {
        return c;
    }
}

/** A country as the UI language names it: a two-letter code through Intl, anything else as written. */
export function countryName(country: string | undefined, lang: Language): string {
    const c = country?.trim() ?? '';
    if (!/^[A-Za-z]{2}$/.test(c)) return c;
    try {
        return new Intl.DisplayNames([lang], { type: 'region' }).of(c.toUpperCase()) ?? c;
    } catch {
        return c;
    }
}

/** A former name with its years: "Lhotau (until 1945)". */
export function formerNameText(n: PlaceRecordName, lang: Language): string {
    const d = getStringsForLang(lang).places.dialog;
    if (n.from !== undefined && n.to !== undefined) return d.span(n.name, n.from, n.to);
    if (n.to !== undefined) return d.until(n.name, n.to);
    if (n.from !== undefined) return d.since(n.name, n.from);
    return n.name;
}

/**
 * The location's label in the state frame: today's name, district and
 * country from the research's record, else the map's label, else the
 * coordinates; '' without a location.
 */
export function placeLocationLabel(id: PlaceIdentity, geo: PlaceGeo | undefined, lang: Language): string {
    if (id.today) {
        const d = getStringsForLang(lang).places.dialog;
        return [id.today.name, id.today.district ? districtText(id.today.district, lang) : '', countryName(id.today.country, lang)]
            .filter(Boolean).join(', ');
    }
    if (!geo) return '';
    return geo.label ?? `${geo.lat.toFixed(3)}, ${geo.lon.toFixed(3)}`;
}

/**
 * "formerly Lhotau (until 1945)" when today's name is not what the tree
 * writes (the place lies in another country now, or was renamed): the
 * record's former names the tree writes, else all of them. '' otherwise.
 */
export function placeFormerLine(id: PlaceIdentity, display: string, lang: Language): string {
    if (!id.today || !id.former?.length || placeKey(id.today.name) === placeKey(display)) return '';
    // The tree writes a name still in use ("Wien" for Vídeň): not a former name, and the old ones would read as if it were.
    const key = placeKey(display);
    if (id.others?.some(n => placeKey(n.name) === key) && !id.former.some(n => placeKey(n.name) === key)) return '';
    const written = id.former.filter(n => placeKey(n.name) === key);
    const names = (written.length ? written : id.former).map(n => formerNameText(n, lang));
    return getStringsForLang(lang).places.dialog.formerly(names.join(' · '));
}

/** A row of "Why here". `origin`: the Who row carries the origin badge. */
export interface PlaceWhyRow {
    kind: 'today' | 'before' | 'alt' | 'form' | 'who' | 'why' | 'decide' | 'check' | 'source';
    /** The row's label ('' = a continuation of the row above). */
    label: string;
    text: string;
    tone?: 'warn' | 'muted';
    origin?: PlaceOrigin;
    at?: string;
    /** A source's address (http/https only). */
    url?: string;
}

const safeUrl = (u: string | undefined): string | undefined => u && /^https?:\/\//i.test(u) ? u : undefined;

/** The rows of "Why here" — only the rows that have something to say. */
export function placeWhyRows(id: PlaceIdentity, geo: PlaceGeo | undefined, lang: Language): PlaceWhyRow[] {
    const d = getStringsForLang(lang).places.dialog;
    const out: PlaceWhyRow[] = [];
    const today = placeLocationLabel(id, id.located ? geo : undefined, lang);
    if (today && id.state !== 'undet') out.push({ kind: 'today', label: d.dToday, text: today });
    // Old names under "Earlier"; a name still in use and a spelling of the facts each under their own label, as the list tags them.
    if (id.former?.length) out.push({ kind: 'before', label: d.dBefore, text: id.former.map(n => formerNameText(n, lang)).join(' · ') });
    if (id.others?.length) out.push({ kind: 'alt', label: d.dAlt, text: id.others.map(n => formerNameText(n, lang)).join(' · ') });
    if (id.spellings?.length) out.push({ kind: 'form', label: d.dForm, text: id.spellings.map(n => n.name).join(' · ') });
    if (id.origin) {
        out.push({ kind: 'who', label: d.dWho, text: '', origin: id.origin, ...(id.at ? { at: id.at } : {}) });
        const whoText = id.origin === 'hand' ? d.whoHand
            : id.origin === 'map' ? d.whoMap(geo?.townChoices ?? 0)
            : id.origin === 'pick' ? getStringsForLang(lang).places.sure.pick(formatPlaceDate(id.at, lang))
            : '';
        if (whoText) out.push({ kind: 'who', label: '', text: whoText, tone: 'muted' });
    }
    const why = id.why ?? id.checkWhy;
    if (why) out.push({ kind: 'why', label: d.dWhy, text: why });
    if (id.decide) out.push({ kind: 'decide', label: d.dDecide, text: id.decide });
    (id.checks ?? []).forEach((f, i) => out.push({
        kind: 'check', label: i === 0 ? d.dCheck : '', text: checkFindingText(f, lang), tone: f.kind === 'multi' ? 'muted' : 'warn',
    }));
    if (id.source?.title) {
        const url = safeUrl(id.source.url);
        out.push({ kind: 'source', label: d.dSource, text: id.source.title, ...(url ? { url } : {}) });
    }
    return out;
}
