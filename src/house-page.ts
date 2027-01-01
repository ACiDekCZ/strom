/**
 * The house page (spec 030 §3, K3.1, K3.2, K7.1): a sibling of the person
 * page (src/person-page.ts), built here as plain HTML for the window
 * (`mode: 'app'`) and for the saved file (`mode: 'file'`).
 *
 * Order: the header (kicker, the house, its name after the farm, the facts),
 * In brief, Numbers over time, Timeline, Holders and residents, The building,
 * Map (§4, `mapHtml`), What is not known, What was searched (+ Only in the
 * reading room), Sources and materials. A section without content is left
 * out, and so is its entry in the contents. A house the research has no
 * result of (only the tree, queued, no research) shows the header, In brief,
 * the numbers, the tree's timeline, "Residents from the tree" and one quiet
 * sentence instead of the research's sections.
 *
 * The app shows everything. The file goes through houseOutputFilter
 * (src/house-privacy.ts, K1.4a, K3.3): people of the last ~100 years by name
 * and role only, their facts left out, the living named as an output names
 * them (by the mode of the save, spec 151 §7, and so the people of the last
 * ~100 years), today's owners and residents never, sensitive events until a
 * person reveals them, the location unless hidden by hand or left out by the
 * save's "House location and map" (spec 145 T10). The file calls the network only for the pictures of
 * the house and the town under a free licence (spec 145 T8, `webPhotos`, on by
 * default): plain http(s) <img> without the referrer, never a script, a font
 * or a frame; without the network their caption with the link stays. With
 * "Embed in file" (1129) the save puts them in as data URLs afterwards
 * (src/web-pictures.ts).
 */

import type { HousePortraitSource, HouseUserData, PersonId, PlaceRecord, StromData } from './types.js';
import type {
    HouseCertainty, HouseEvent, HouseFamily, HouseHolder, HouseMaterial, HouseNumberItem, HouseResearch, HouseResident, HouseSource, HouseState,
    HouseLookImage, HouseManual, HouseUnknown,
} from './house-bridge.js';
import type { HouseSameWhy, HouseStoryText } from './house-bridge.js';
import { storyProseHtml } from './story-text.js';
import type { LiveHouseLayer } from './research-link.js';
import { generationsOf, houseFacts, houseLabel, houseTitle, type HouseFact, type TreeHouse } from './houses.js';
import { houseKey } from './places.js';
import { sortHouses, type HouseDoneOf, type HousesSort } from './houses-view.js';
import {
    houseHoldersChronological, houseOutputFilter, houseRowPerson, housePrivacyContext, houseStoryForOutput, type HouseOutput, type HousePrivacyContext,
} from './house-privacy.js';
import { type PrivacyMode } from './privacy.js';
import { protectForOutput } from './output-privacy.js';
import { shownHouse, shownPlace } from './living-places.js';
import { getStringsForLang, joinAnd, type Language } from './strings.js';
import { formatFlexDate, yearOf } from './dates.js';
import { shownName } from './person-name.js';
import { lifeEventLabel, coupleEventLabelIn } from './person-sources.js';
import { researchSourceRef, researchTaskRef } from './research-link.js';
import { researchBridgeActionLabel } from './ui/research-open-mark.js';
import { safeHttpUrl } from './validation.js';
import { guessGender } from './given-name-gender.js';
import { asciiSlug } from './filenames.js';
import { createdWithStromHtml, personPageDocumentShell } from './person-page.js';
import { HOUSE_PAGE_CSS, HOUSE_PAGE_FILE_TOKENS } from './house-page-css.js';
import { houseElsewhereLinks, houseInCzSk, houseMapHtml, type HouseMapInput, type HouseMapPoint } from './house-map.js';
import { imageAddrAttr } from './image-ref.js';
import type { HouseMapShots } from './house-map-shot.js';

export type HousePageMode = 'app' | 'file';

/** The system whose steps of a street snapshot are shown (spec 145 T28 §6; `screenshotOs` in ui/misc.ts). */
export type ScreenshotOs = 'mac' | 'win' | 'other' | 'touch';

/** What the window adds to the page in the app (none in the file). */
export interface HousePageApp {
    /**
     * The sources of the region not gone through for the house yet (spec 210 §5), drawn after what was searched:
     * `rows` in their order, `open` all of them shown, `actionHtml` the house's action under them ('' none),
     * `running` the house is being researched (a sentence instead of the action). Absent: an older research.
     */
    unpassed?: { region: string; rows: { text: string; lang?: string; meta: string }[]; open: boolean; actionHtml: string; running: boolean };
    /** The symbols of the lists that highlight the house (spec 191 §6), after its heading; '' none. */
    alertSymsHtml?: string;
    /** The research's state of the house with its action (§2), drawn by the window; '' none. */
    stateHtml?: string;
    /** The materials' actions (Attach material…, Take over research from a file…), drawn by the window; '' none. */
    materialActionsHtml?: string;
    /** Attach material… under a look not known (spec 145 T1: `house.material`, a tree that can be changed); '' none. */
    lookAttachHtml?: string;
    /**
     * "Show in Materials ›" beside House materials (spec 145 T9 §8: the Materials window filtered to the house, a
     * research that says which houses a file is material of), drawn by the window; '' none. Shown only with materials.
     */
    materialsLinkHtml?: string;
    /** A renumbering's Confirm / Not the same house (`house.confirm`, a tree that can be changed). */
    canConfirm?: boolean;
    /** The name after the farm, the reveal of a sensitive event: a tree that can be changed. */
    canEdit?: boolean;
    /**
     * The story's actions, drawn by the window (spec 145 T4): Approve under a draft, Compare beside the notice of a
     * new version (the research's links; '' none).
     */
    storyApproveHtml?: string;
    storyCompareHtml?: string;
    /**
     * The house's portrait (spec 145 T14 §1): there are pictures to cut one from and the tree can be changed —
     * without a portrait the header offers "Add house portrait…" (state 2); false: the header as before (state 3).
     */
    portraitPick?: boolean;
    /**
     * Taking over the house's picture (spec 145 T14 §9), only with `house.takePicture`: the live task of the
     * take-over (`state`), or its button (`button`, the window's markup; none in a tree that cannot be changed).
     * Present: the research can take pictures over (the reason of one not taken is shown then).
     */
    lookTake?: { state?: 'queued' | 'running'; button?: string };
    /**
     * Looking up the house's portrait (spec 145 T15), only with `house.findPicture`: the live task of the search
     * (`state`); none: "Portrait not found" after a search that found nothing.
     */
    portraitFind?: { state?: 'queued' | 'running' };
    /**
     * The street view at the house (spec 145 T28 §2, §6): a tree that can be changed and a house with a point. `how`:
     * the steps open (no portrait, or only the view from above) or folded under "How it works"; `os` the system whose
     * steps are shown; `howOpen` the folded steps opened by a person (kept over a redraw). Absent: no row (a house
     * without a point gets the sentence pointing to the Map section where the tree can be changed).
     * `linksOnly` (spec 145 T38): a tree that cannot be changed, the links alone; 'followed' also says that a snapshot
     * can be pasted once following ends, with "End following".
     */
    street?: { how: 'open' | 'closed'; os: ScreenshotOs; howOpen?: boolean; linksOnly?: 'followed' | 'readOnly' };
    /** A photo among House materials by its SHA-256: the app's blob URL of its small preview (128 px); null while it comes. */
    materialThumb?: (sha: string) => string | null;
    /** A photo among House materials with the house's frame (spec 188 §8): the frame's centre "x% y%" its preview aims at; null: none. */
    materialFocus?: (m: HouseMaterial) => string | null;
    /**
     * A row off the tree that may be family (spec 145 T34 §2), only with `house.family`: its name opens its detail under
     * the row. `canAct` a tree that can be changed (Reject); `agent` Follow up (`house.familyCheck`, the bridge's agent
     * allowed); `link` Add to the tree… (`house.residentLink`); `inResearchCard` the person's card of the research has
     * the hypothesis ("Show in What the research knows ›"); `rejected` hypotheses rejected here, not sent yet (Undo).
     */
    family?: {
        canAct: boolean;
        agent: boolean;
        link: boolean;
        /** "It is a person of the tree…" and a linked row's detail with "Unlink" (`house.residentSame`, spec 145 T36). */
        same?: boolean;
        inResearchCard?: (personId: PersonId, hypothesis: string) => boolean;
        rejected?: ReadonlySet<string>;
        /**
         * Reject is offered (1221): decided here as the app paired with the research, through a device's gateway, or
         * after pairing (`pair`); false where the hypothesis is not decided on this device (none: offered).
         */
        reject?: boolean;
        /** The pairing that waits for a rejection (1221): its block in the detail of its hypothesis, in place of Reject. */
        pairHtml?: (hypothesis: string) => string;
    };
    /** The row (h…/r…) whose detail is open (one at a time, kept by the window). */
    openRow?: string;
    /**
     * The years the house's research went through (spec 145 T35 §6), only with `house.window`: the sentence under
     * Holders; `canExtend` Further back / forward (`house.extend`, a tree that can be changed, the bridge's agent allowed).
     */
    window?: { canExtend: boolean };
    /**
     * A contradiction (spec 208 K2), only in a tree that can be changed and with `house.reread`: `reread` Read again…
     * where the research offers it (the bridge's agent allowed), `settle` Settled and its undo. Absent: only shown.
     */
    contradiction?: { reread: boolean; settle: boolean };
}

export interface HousePageOptions {
    lang: Language;
    /** "Now" for the ~100 years and the file's date (fixed in tests). */
    now: Date;
    /** The tree has a research that knows houses (`house`): the sentence of a house without a result says so. */
    research?: boolean;
    /** The research's state of the house (none: it does not know the house). */
    state?: HouseState | null;
    /** The house's live task is its location, not its look (spec 208): the look is not said to be queued. */
    locationTask?: boolean;
    /** The research knows the look of houses (`house.look`): a researched house without one says it is not known. */
    look?: boolean;
    /** The research's map layers (`/status.houses.layers`), for the map (§4). */
    layers?: readonly LiveHouseLayer[];
    app?: HousePageApp;
    /**
     * A house page in a set of family pages (spec 145 T6), the file only: the
     * link to a person's page in the set (`html` the escaped name), null the
     * name alone (no page in the set, a protected living person).
     */
    personLink?: (id: PersonId, html: string) => string | null;
    /** A set of family pages: the names as the set's privacy gives them (its protected tree); default by `privacyMode`. */
    names?: StromData;
    /**
     * The saved page of one house (spec 151 §7, K2.4): the mode of the protection of the living, which names the
     * living and the people of the last ~100 years alike (their other details stay out, K1.4a). None: the living
     * by initials, the others of those years by their name. 'omit' (also a set of family pages, beside `names`):
     * the living are not on the page at all, nor counted (spec 151 P2, story 4).
     */
    privacyMode?: PrivacyMode;
    /**
     * The file (spec 145 T10, "House location and map"): the location, its cuts and its links shown (default) or
     * left out; a location hidden by hand stays out either way.
     */
    location?: boolean;
    /**
     * A set of family pages: the living, the last ~100 years and the research's
     * people judged on the whole tree (a protected copy has lost the dates and
     * refs they are judged by); default judged on `data`.
     */
    privacy?: HousePrivacyContext;
    /**
     * The file (spec 145 T3): the cuts of the map made for the output (src/house-map-shot.ts), shown only where the
     * file shows the location; none: the location in words.
     */
    mapShots?: HouseMapShots | null;
    /**
     * The file (spec 145 T8, setting "Web photos in outputs"): the pictures of the house and the town come from the
     * web (default) — an <img> of their http(s) address beside the caption; false: the caption and the link only.
     */
    webPhotos?: boolean;
    /**
     * The file of a bulk output (spec 145 T8, the family pages' option "Stories of houses with living people"):
     * false leaves out the house's story when a living person appears in it; default the story goes. The saved page
     * of one house always shows it.
     */
    storyLiving?: boolean;
    /**
     * The research's stored picture of the house by its SHA-256 (spec 145 T14 §6): the app's blob URL of its
     * preview from the bridge, the file's data URL put in by the save; null or none: not here (its caption alone).
     */
    storedPicture?: (sha: string) => string | null;
    /**
     * "House gallery ›" under a shown portrait (spec 145 T29 §6, §8): the app's button or the set's link, as HTML;
     * none: no link (a saved house page, a page opened from the gallery).
     */
    galleryLinkHtml?: string;
    /**
     * The house's portrait from the tree (spec 145 T14 §8, D6): shown (default; the saved page of one house always);
     * false leaves it out, as an output's group of photos leaves the people's portraits out (the family pages'
     * "no photos").
     */
    portrait?: boolean;
    /**
     * Outputs for others (spec 145 T15: Share, Gift, Send to family, the web): false shows a picture for private use
     * (no known licence, `private`) only as a link to its source, without the picture; default shown (the book, the
     * saved page of one house) with its caption.
     */
    privatePictures?: boolean;
}

export type { HouseMapInput } from './house-map.js';

/** The map section's body (§4, the map of the house, src/house-map.ts): '' = no section. */
export function mapHtml(input: HouseMapInput): string {
    return houseMapHtml(input);
}

/** A section of the page: its key, its id and the contents' label. */
export interface HousePageSection {
    key: HousePageSectionKey;
    id: string;
    label: string;
}

export type HousePageSectionKey = 'sum' | 'story' | 'numbers' | 'timeline' | 'people' | 'treeResidents' | 'look' | 'map' | 'unknown' | 'passed' | 'sources';

const SECTION_KEYS: readonly HousePageSectionKey[] = ['sum', 'story', 'numbers', 'timeline', 'people', 'treeResidents', 'look', 'map', 'unknown', 'passed', 'sources'];

export const housePageSectionId = (key: HousePageSectionKey): string => `hp-sec-${key}`;

function esc(text: string): string {
    return String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

type HS = ReturnType<typeof getStringsForLang>['houses'];

interface Ctx {
    mode: HousePageMode;
    app: boolean;
    lang: Language;
    H: HS;
    P: HS['page'];
    /** The data the names come from: the app's own, the file's under the living privacy (initials). */
    names: StromData;
    data: StromData;
    house: TreeHouse;
    /** The house as the page writes it (a living person's name in its address, B078); what is kept with it is under `house`. */
    shown: TreeHouse;
    research: HouseResearch | null;
    /** The file's filter (null in the app). */
    out: HouseOutput | null;
    opts: HousePageOptions;
    /** The tree's person of a research person ref (P…). */
    personOfRef: (ref: string | undefined) => PersonId | null;
    /** The file: the house has people of the last ~100 years (its name after the farm stays out, as in privacy.ts). */
    recentHouse: boolean;
    /** The file: the first year of the last ~100 years (the tree's years from it stay out); null in the app. */
    recentFrom: number | null;
    privacy: HousePrivacyContext;
    /** The page has the Map section (the sentence of a house without a point links to it, spec 145 T28 N5). */
    hasMap?: boolean;
}

const cap = (s: string, lang: Language): string => (s ? s.charAt(0).toLocaleUpperCase(lang) + s.slice(1) : s);

function quoted(text: string, lang: Language): string {
    return lang === 'en' ? `“${text}”` : lang === 'pl' ? `„${text}”` : `„${text}“`;
}

function dayText(iso: string | undefined, lang: Language): string {
    const day = iso?.slice(0, 10);
    return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? formatFlexDate(day, lang) : '';
}

function yearsSpan(c: Ctx, from: string | number | undefined, to: string | number | undefined): string {
    const a = typeof from === 'number' ? String(from) : from ? (formatFlexDate(from, c.lang) || from) : '';
    const b = typeof to === 'number' ? String(to) : to ? (formatFlexDate(to, c.lang) || to) : '';
    if (a && b) return a === b ? a : `${a}–${b}`;
    if (a) return c.P.fromYear(a);
    if (b) return c.P.untilYear(b);
    return '';
}

function personName(c: Ctx, id: PersonId): string {
    const p = c.names.persons[id];
    return p ? shownName(p) : '';
}

/** A person of the tree: a link in the app, a name in the file (in a set of family pages the link to the person's page). */
function personHtml(c: Ctx, id: PersonId, fallback = ''): string {
    const name = personName(c, id) || fallback;
    if (!name) return '';
    if (c.app) return `<button type="button" class="pp-link hp-person" data-person-id="${esc(id)}">${esc(name)}</button>`;
    return c.opts.personLink?.(id, esc(name)) ?? `<span class="hp-nm">${esc(name)}</span>`;
}

function tag(cls: string, text: string): string {
    return `<span class="hp-otag hp-otag--${cls}">${esc(text)}</span>`;
}

function certaintyTag(c: Ctx, certainty: HouseCertainty | undefined): string {
    if (certainty === 'guess') return tag('guess', c.P.origin.guess);
    if (certainty === 'probable') return tag('guess', c.P.origin.probable);
    return '';
}

/** The tag of an item of the research: a conjecture, else where it came from. */
function originTag(c: Ctx, origin: 'research' | 'import' | undefined, certainty?: HouseCertainty): string {
    if (certainty === 'guess') return tag('guess', c.P.origin.guess);
    return origin === 'import' ? tag('own', c.P.origin.own) : tag('res', c.P.origin.research);
}

// ==================== SOURCES ====================

interface CitedSource {
    key: string;
    title: string;
    url: string | null;
    pages: string[];
}

function sourceRecord(c: Ctx, ref: string): { title: string; url: string | null } | null {
    for (const s of Object.values(c.data.sources ?? {})) {
        if (researchSourceRef(s.refn) === ref) return { title: s.title, url: safeHttpUrl(s.url) };
    }
    return null;
}

function hostOf(url: string): string {
    try { return new URL(url).host.replace(/^www\./, ''); } catch { return url; }
}

/** One source of an item as a citation: "Title, p. 12" (↗ only for the web). */
function citeHtml(c: Ctx, s: HouseSource): string {
    if ('url' in s) {
        const url = safeHttpUrl(s.url);
        return url ? `<a class="hp-src" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(hostOf(url))} ↗</a>` : '';
    }
    const rec = sourceRecord(c, s.source);
    if (!rec) return '';
    const text = [rec.title, s.page].filter(Boolean).join(', ');
    return rec.url
        ? `<a class="hp-src" href="${esc(rec.url)}" target="_blank" rel="noopener noreferrer">${esc(text)} ↗</a>`
        : `<span class="hp-src">${esc(text)}</span>`;
}

function citesHtml(c: Ctx, sources: readonly HouseSource[]): string {
    return sources.map(s => citeHtml(c, s)).filter(Boolean).join('');
}

/** A source's key in the list of sources: its research ref, or the web's safe URL (null when the list leaves it out). */
function sourceKey(c: Ctx, s: HouseSource): string | null {
    if ('url' in s) return safeHttpUrl(s.url);
    return sourceRecord(c, s.source) ? s.source : null;
}

const SOURCE_NUMBERS = new WeakMap<Ctx, Map<string, number>>();

/**
 * Each source of the list "Sources and materials" by its number (spec 145 T33): 1…n in the list's order, the same
 * source one number on the whole page whatever its page. Counted from what the page shows (an output's filter
 * included), so a row the output leaves out shifts no number.
 */
function sourceNumbers(c: Ctx): Map<string, number> {
    let got = SOURCE_NUMBERS.get(c);
    if (!got) {
        got = new Map(citedSources(c).map((s, i) => [s.key, i + 1]));
        SOURCE_NUMBERS.set(c, got);
    }
    return got;
}

/** A row's sources as their numbers, each a link to its source in the list (none without a numbered source). */
function citeMarksHtml(c: Ctx, sources: readonly HouseSource[]): string {
    const nums = sourceNumbers(c);
    const marks = new Map<number, { title: string; pages: string[] }>();
    for (const s of sources) {
        const key = sourceKey(c, s);
        const n = key ? nums.get(key) : undefined;
        if (!key || !n) continue;
        const got = marks.get(n) ?? marks.set(n, { title: 'url' in s ? hostOf(key) : sourceRecord(c, s.source)!.title, pages: [] }).get(n)!;
        if (!('url' in s) && s.page && !got.pages.includes(s.page)) got.pages.push(s.page);
    }
    if (!marks.size) return '';
    const links = [...marks].map(([n, m]) => {
        const title = [m.title, ...m.pages].join(', ');
        return `<a class="hp-cite" href="#hp-src-${n}" title="${esc(title)}" aria-label="${esc(c.P.citeAria(n, title))}">${n}</a>`;
    });
    return `<span class="hp-cites">${links.join('')}</span>`;
}

// ==================== THE TREE'S RECORDS ====================

/** One record of the tree at the house (a wedding with both partners), by year. */
export interface HouseTreeRow {
    year?: number;
    factRef: string;
    kind: HouseFact['kind'];
    label: string;
    persons: PersonId[];
    marriedIn?: 'm' | 'f';
}

function factLabel(f: HouseFact, data: StromData, S: ReturnType<typeof getStringsForLang>): string {
    const ev = S.houses.ev;
    const fem = data.persons[f.personId]?.gender === 'female';
    if (f.kind === 'birth') return isBaptism(f, data) ? (fem ? ev.baptizedF : ev.baptizedM) : (fem ? ev.bornF : ev.bornM);
    if (f.kind === 'death') return fem ? ev.diedF : ev.diedM;
    if (f.kind === 'marriage') return ev.marriage;
    if (f.kind === 'census') return ev.census;
    if (f.kind === 'residence') return ev.residence;
    const at = f.factRef.indexOf(':');
    const [kind, id] = [f.factRef.slice(0, at), f.factRef.slice(at + 1)];
    if (kind === 'event') {
        const e = data.persons[f.personId]?.events?.find(x => x.id === id);
        if (e) return lifeEventLabel(e, S);
    }
    if (kind === 'coupleEvent') {
        for (const u of Object.values(data.partnerships)) {
            const e = u.events?.find(x => x.id === id);
            if (e) return coupleEventLabelIn(e, S);
        }
    }
    return ev.event;
}

/** A baptism the tree keeps as a person's event: the house's records count it as a birth, its row says "baptized". */
function isBaptism(f: HouseFact, data: StromData): boolean {
    if (!f.factRef.startsWith('event:')) return false;
    const id = f.factRef.slice('event:'.length);
    return data.persons[f.personId]?.events?.some(e => e.id === id && e.type === 'baptism') ?? false;
}

/** Whether two people are partners in the tree (a couple's residences of one year are one row). */
function partnersIn(data: StromData, a: PersonId, b: PersonId): boolean {
    return (data.persons[a]?.partnerships ?? []).some(id => {
        const u = data.partnerships[id];
        return !!u && ((u.person1Id === a && u.person2Id === b) || (u.person1Id === b && u.person2Id === a));
    });
}

/**
 * The rows without repeating what one row already says: a person's birth and
 * baptism of one year are one row (born; a baptism alone says "baptized"),
 * the residences of a person, or of a couple, in one year are one row with
 * them all ("residence X and Y", as a wedding). Deaths, weddings and other
 * records stay one row each.
 */
function joinRepeatedRows(rows: HouseTreeRow[], data: StromData): HouseTreeRow[] {
    const out: HouseTreeRow[] = [];
    const births = new Map<string, { row: HouseTreeRow; baptism: boolean }>();
    for (const row of rows) {
        if (row.kind === 'birth' && row.persons.length === 1) {
            const key = `${row.persons[0]}\u0000${row.year ?? ''}`;
            const baptism = isBaptism({ personId: row.persons[0], kind: row.kind, factRef: row.factRef }, data);
            const had = births.get(key);
            if (!had) {
                births.set(key, { row, baptism });
                out.push(row);
            } else if (had.baptism && !baptism) {
                // The birth says more than the baptism: the one row is the birth's.
                Object.assign(had.row, { factRef: row.factRef, label: row.label });
                had.baptism = false;
            }
            continue;
        }
        if (row.kind === 'residence' && row.year !== undefined) {
            const same = out.find(r => r.kind === 'residence' && r.year === row.year
                && r.persons.some(p => row.persons.some(q => p === q || partnersIn(data, p, q))));
            if (same) {
                for (const p of row.persons) if (!same.persons.includes(p)) same.persons.push(p);
                continue;
            }
        }
        out.push(row);
    }
    return out;
}

/** The house's records of the tree as rows (one per fact, a couple's fact once, nothing said twice), by year. */
export function houseTreeRows(house: TreeHouse, facts: readonly HouseFact[], data: StromData, lang: Language): HouseTreeRow[] {
    const S = getStringsForLang(lang);
    const married = new Map(house.marriedIn.map(m => [m.personId, m.sex]));
    const rows = new Map<string, HouseTreeRow>();
    for (const f of houseFacts({ facts: [...facts] })) {
        const row = rows.get(f.factRef);
        if (row) {
            if (!row.persons.includes(f.personId)) row.persons.push(f.personId);
            continue;
        }
        rows.set(f.factRef, { year: f.year, factRef: f.factRef, kind: f.kind, label: factLabel(f, data, S), persons: [f.personId] });
    }
    for (const row of rows.values()) {
        if (row.kind !== 'marriage') continue;
        const inPerson = row.persons.find(p => married.has(p));
        if (inPerson) row.marriedIn = married.get(inPerson);
    }
    return joinRepeatedRows([...rows.values()], data);
}

// ==================== CONTEXT ====================

function makeCtx(data: StromData, house: TreeHouse, research: HouseResearch | null, mode: HousePageMode, opts: HousePageOptions): Ctx {
    const S = getStringsForLang(opts.lang);
    const app = mode === 'app';
    const pctx = opts.privacy ?? housePrivacyContext(data, opts.now);
    // "Leave out the living" (spec 151 P2, story 4): the living are not among the house's people at all.
    const choice = { ...(opts.location === false ? { location: false } : {}), ...(opts.privacyMode === 'omit' ? { omitLiving: true } : {}) };
    const out = app ? null : houseOutputFilter(house, research, data, opts.now, pctx, choice);
    const recentHouse = !!out && (out.persons.some(p => p.recent || p.living) || !!out.livingLeft
        || house.facts.some(f => f.year !== undefined && f.year >= pctx.from));
    const names = app ? data : opts.names ?? houseFileNames(data, opts.privacyMode, pctx, opts.now.getFullYear(), S.privacy.recentPerson);
    return {
        mode, app, lang: opts.lang, H: S.houses, P: S.houses.page,
        names, data, house, shown: app ? house : shownHouse(names, house), research, out, opts, personOfRef: pctx.personOfRef, recentHouse, recentFrom: app ? null : pctx.from, privacy: pctx,
    };
}

/**
 * The names the file gives (spec 151 §7): the living by `mode`, and with a
 * mode chosen the people of the last ~100 years named the same way (only
 * their name and role show, K1.4a). No mode: the living by initials.
 */
function houseFileNames(data: StromData, mode: PrivacyMode | undefined, pctx: HousePrivacyContext, year: number, recentLabel: string): StromData {
    // A house page is text: "Leave out the living" names them as "Hide names" does (spec 151 P2).
    // One protection for the outputs (spec 166 K1.5): the house page's row of OUTPUT_STEPS (names only).
    return protectForOutput(data, mode ?? 'initials', 'housePage', {
        year, recentNamed: { isRecent: (id) => pctx.recent(id), label: recentLabel },
    });
}

/** The protected tree a saved house page names people, the house and its town from. */
export function housePageNames(data: StromData, opts: Pick<HousePageOptions, 'privacy' | 'privacyMode' | 'now' | 'lang'>): StromData {
    return houseFileNames(data, opts.privacyMode, opts.privacy ?? housePrivacyContext(data, opts.now), opts.now.getFullYear(),
        getStringsForLang(opts.lang).privacy.recentPerson);
}

/** The house's facts the page shows (the file's filtered). */
const factsOf = (c: Ctx): HouseFact[] => (c.out ? c.out.facts : c.house.facts);

/** The research's timeline the page shows: the app's whole (sensitive ones marked), the file's filtered. */
function timelineOf(c: Ctx): HouseEvent[] {
    if (!c.research) return [];
    return c.out ? c.out.timeline : c.research.timeline;
}

/** The research has something of the house to show beyond its state. */
function hasResult(r: HouseResearch | null): boolean {
    if (!r) return false;
    return r.timeline.length > 0 || r.holders.length > 0 || r.residents.length > 0 || !!r.look?.text || (r.look?.images.length ?? 0) > 0
        || r.passed.length > 0 || r.unknown.length > 0 || r.archiveOnly.length > 0 || r.materials.length > 0
        || r.numbers.length > 0 || !!r.location;
}

function shownHouseName(c: Ctx): string {
    const name = c.data.houses?.[c.house.id]?.name ?? c.house.name ?? c.research?.name ?? '';
    return c.out && c.recentHouse ? '' : (c.app ? name : shownPlace(c.names, name)).trim();
}

/** The research's place record of the town, when the research names one. */
function townRecord(c: Ctx): PlaceRecord | null {
    const id = c.research?.place.id ?? c.research?.town?.place?.id;
    return id ? c.data.placeRecords?.[id] ?? null : null;
}

function jurisdiction(rec: PlaceRecord | null, kind: 'parish' | 'district'): string {
    const list = (rec?.jurisdictions ?? []).filter(j => j.kind === kind);
    const now = list.filter(j => j.to === undefined).sort((a, b) => (b.from ?? 0) - (a.from ?? 0))[0] ?? list[list.length - 1];
    return now?.name ?? '';
}

// ==================== SECTIONS ====================

function section(key: HousePageSectionKey, title: string, body: string, head = ''): string {
    return `<section class="pp-sec hp-sec hp-sec--${key}" id="${housePageSectionId(key)}">`
        + `<div class="pp-sec-head"><h2>${esc(title)}</h2>${head}</div>${body}</section>`;
}

/** The period of the house's records the page shows ("1781–1934"). */
function periodText(c: Ctx): string {
    const years = factsOf(c).map(f => f.year).filter((y): y is number => y !== undefined);
    if (!years.length) return '';
    const a = Math.min(...years);
    const b = Math.max(...years);
    return a === b ? String(a) : `${a}–${b}`;
}

/**
 * The house's generations as the page counts them, in its header and its summary alike: the living left out
 * (spec 151 P2, story 4) neither counted nor their generation (1201 N2).
 */
function generationsShown(c: Ctx): number {
    return c.out?.livingLeft ? generationsOf(c.data, new Set(c.out.persons.map(p => p.personId))) : c.house.generations;
}

function heroHtml(c: Ctx): string {
    const { P, house } = c;
    const name = shownHouseName(c);
    const edit = c.app && c.opts.app?.canEdit;
    const nameLine = name || edit
        ? `<p class="hp-aka">${name ? `<span class="hp-name">${esc(quoted(name, c.lang))}</span>` : ''}`
            + (edit ? `<button type="button" class="hp-name-edit" data-hp-act="name">${esc(name ? P.nameLink : P.nameAdd)}</button>` : '')
            + '</p>'
        : '';
    const rec = townRecord(c);
    const district = jurisdiction(rec, 'district');
    const parish = jurisdiction(rec, 'parish');
    const facts: [string, string][] = [[P.factTown, esc(district ? `${c.shown.ref.town} (${district})` : c.shown.ref.town)]];
    if (parish) facts.push([P.factParish, esc(parish)]);
    const persons = c.out ? c.out.persons.length : house.persons;
    const tree = P.treeLine(periodText(c), generationsShown(c), persons);
    if (tree) facts.push([P.factTree, esc(tree)]);
    const state = c.app ? c.opts.app?.stateHtml ?? '' : '';
    if (state) facts.push([P.factResearch, `<span class="hp-state">${state}</span>`]);
    const hidden = c.app && c.research ? houseOutputFilter(house, c.research, c.data, c.opts.now).hidden : null;
    const byHand = hidden?.locationBy === 'manual' ? 'manual' : null;
    const outLine = hidden && (hidden.events || byHand)
        ? `<p class="hp-out">${esc(c.H.hiddenSummary(hidden.events, byHand))}</p>` : '';
    const syms = c.app ? c.opts.app?.alertSymsHtml ?? '' : '';
    const main = `<p class="pp-kicker">${esc(P.kicker)}</p>`
        + `<h1 class="pp-name">${esc(houseTitle(c.shown))}${syms ? `<span class="hp-name-syms">${syms}</span>` : ''}</h1>${nameLine}`
        + `<dl class="pp-facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>${outLine}${privatePortraitLinkHtml(c)}`
        + houseStreetHtml(c);
    const portrait = housePortraitHtml(c);
    if (!portrait) return `<header class="pp-sec hp-hero" id="hp-sec-facts">${main}</header>`;
    return `<header class="pp-sec hp-hero pp-hero pp-hero--photo" id="hp-sec-facts">${portrait}<div class="pp-hero-main">${main}</div></header>`
        + housePortraitLightbox(c);
}

// ==================== THE HOUSE'S PORTRAIT (spec 145 T14 §1, §6) ====================

/** The house's portrait as the page shows it: the tree's (a file only as a data URL put in by the save); null none. */
function shownPortrait(c: Ctx): HouseShownPortrait | null {
    const user = c.data.houses?.[c.house.id];
    if (!c.app) return houseFilePortrait(user, c.opts);
    const src = user?.portrait;
    return src ? { src, ...(user.portraitSource ? { source: user.portraitSource } : {}) } : null;
}

/** A house's portrait as a page shows it: the picture, its source, `top` the view from above in a snapshot's place. */
export interface HouseShownPortrait { src: string; source?: HousePortraitSource; top?: true }

/**
 * A house's portrait in an output (a file): only as a data URL put in by the save, none without the group of photos
 * (`portrait: false`); a street snapshot for private use in an output for others gives way to the view from above
 * (spec 145 T28 §7, N9), without one the house has none. One rule for the house page and the house gallery (T29 §7).
 */
export function houseFilePortrait(user: HouseUserData | undefined, opts: { portrait?: boolean; privatePictures?: boolean }): HouseShownPortrait | null {
    const src = user?.portrait;
    if (!src || !src.startsWith('data:') || opts.portrait === false) return null;
    if (user.portraitSource?.private && opts.privatePictures === false) {
        const top = user.topView;
        return top?.startsWith('data:') && user.topViewSource && !user.topViewSource.private ? { src: top, source: user.topViewSource, top: true } : null;
    }
    return { src, ...(user.portraitSource ? { source: user.portraitSource } : {}) };
}

/**
 * A portrait for private use left out of an output for others (spec 145 T15): its link alone under the facts
 * ("Picture for private use only · Source: host ↗") — a page saved with `privatePictures: false`, or a tree sent
 * without it (the portrait's source kept, its picture not); '' otherwise.
 */
function privatePortraitLinkHtml(c: Ctx): string {
    const user = c.data.houses?.[c.house.id];
    if (!user || c.opts.portrait === false) return '';
    // An output's copy whose street snapshot gave way to the view from above (spec 145 T28 §7): its source kept apart.
    const leftOut = user.privateLeft;
    if (!leftOut && !user.portraitSource?.private) return '';
    const left = !!leftOut || !user.portrait || (!c.app && c.opts.privatePictures === false);
    if (!left) return '';
    const url = leftOut ? safeHttpUrl(leftOut.source ?? '') : housePortraitSourceUrl(user.portraitSource);
    const link = url ? ` · <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(c.H.portrait.source(hostOf(url)))}</a>` : '';
    return `<p class="hp-portrait-by hp-portrait-private">${esc(c.H.portrait.privateOnlyLink)}${link}</p>`;
}

/** The page of a portrait's picture (the Source link): the picture's own page, else a web picture's address. */
export function housePortraitSourceUrl(src: HousePortraitSource | undefined): string | null {
    // A snapshot of a panorama (spec 145 T15) is the person's own picture that keeps its source.
    if (!src || (src.from.kind === 'own' && !src.source)) return null;
    return safeHttpUrl(src.source ?? (src.from.kind === 'web' ? src.from.url : '') ?? '');
}

/**
 * "author · licence" of a portrait's picture ('' a photo of one's own, or neither known); a view from above says so
 * first ("View from above · ČÚZK – on-line · CC BY 4.0"), a picture for private use says its licence is not known
 * (spec 145 T15). A street snapshot is the person's own picture with its source and the date it shows (T28 §1):
 * "Street view · Google Street View · 2023 · licence unknown · private use".
 */
export function housePortraitCredit(src: HousePortraitSource | undefined, lang?: Language): string {
    if (!src) return '';
    const PT = getStringsForLang(lang ?? 'en').houses.portrait;
    const view = src.view === 'map' ? PT.mapView : src.view === 'street' ? PT.streetView : '';
    const taken = src.taken ? formatTaken(src.taken) : '';
    if (src.from.kind === 'own' && !src.private) return [view, taken].filter(Boolean).join(' · ');
    return [view, src.credit?.trim(), taken, src.private ? PT.privateUse : src.license?.trim()].filter(Boolean).join(' · ');
}

/** The date a street snapshot shows as the caption says it (spec 145 T28 §1): "2023", "6/2023" (in every language). */
export function formatTaken(taken: string): string {
    const m = /^(\d{4})(?:-(\d{2}))?$/.exec(taken);
    if (!m) return '';
    return m[2] ? `${Number(m[2])}/${m[1]}` : m[1];
}

/**
 * The date a street snapshot shows as written (spec 145 T28 §3): "2023", "6/2023", "06/2023" or "2023-06" stored as
 * "2023" / "2023-06"; '' nothing written; null another form (the editor shows the error and saves nothing).
 */
export function parseSnapshotDate(text: string): string | null {
    const t = text.trim();
    if (!t) return '';
    if (/^\d{4}$/.test(t)) return t;
    const m = /^(\d{1,2})\s*[/.]\s*(\d{4})$/.exec(t);
    const iso = m ? null : /^(\d{4})-(\d{1,2})$/.exec(t);
    const year = m?.[2] ?? iso?.[1];
    const month = Number(m?.[1] ?? iso?.[2]);
    if (!year || !(month >= 1 && month <= 12)) return null;
    return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * The line under the portrait (§6): "author · licence" and "Source: host ↗" (a new window, no referrer) of a
 * picture from the research or the web; a photo of one's own none; without author and licence the link alone.
 */
function portraitByHtml(c: Ctx, src: HousePortraitSource | undefined): string {
    const credit = housePortraitCredit(src, c.lang);
    const url = housePortraitSourceUrl(src);
    const link = url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(c.H.portrait.source(hostOf(url)))}</a>` : '';
    if (!credit && !link) return '';
    return `<p class="hp-portrait-by">${esc(credit)}${credit && link ? '<br>' : ''}${link}</p>`;
}

/** The little house of a house without a portrait that has pictures to cut one from (the list's mark, 44 px). */
const HOUSE_SYMBOL = '<svg viewBox="0 0 16 16" width="44" height="44" aria-hidden="true" focusable="false">'
    + '<path d="M2.5 7.5 8 3l5.5 4.5M4 6.5V13h8V6.5M6.75 13V9.75h2.5V13" fill="none" stroke="currentColor" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/**
 * The portrait's column of the header (§1): the portrait with its line of the source (state 1; in a tree that
 * cannot be changed the same, state 4: its zoom changes nothing), the file's link to its light box (state 5);
 * without one the little house and "Add house portrait…" where there is something to cut it from and the tree can
 * be changed (state 2); else '' (state 3, the header as before).
 */
function housePortraitHtml(c: Ctx): string {
    const shown = shownPortrait(c);
    const PT = c.H.portrait;
    if (shown) {
        const by = portraitByHtml(c, shown.source) + (c.opts.galleryLinkHtml ?? '');
        const top = shown.top ? '' : topViewHtml(c);
        if (!c.app) {
            return `<div class="pp-portrait-col"><a class="pp-portrait" href="#obr-hp" aria-label="${esc(PT.zoom)}">`
                + `<img class="pp-photo" src="${esc(shown.src)}" alt=""></a>${by}${top}</div>`;
        }
        const title = shown.source?.by === 'auto' ? ` title="${esc(PT.auto)}"` : '';
        return `<div class="pp-portrait-col"><button type="button" class="pp-portrait" data-pp-zoom aria-label="${esc(PT.zoom)}"${title}>`
            + `<img class="pp-photo" ${imageAddrAttr(shown.src)} alt=""><span class="pp-portrait-zoom" aria-hidden="true">⤢</span></button>${by}${top}</div>`;
    }
    if (!c.app || !c.opts.app?.portraitPick || !c.opts.app.canEdit) return '';
    const label = esc(PT.add);
    return `<div class="pp-portrait-col pp-portrait-col--pick">`
        + `<button type="button" class="pp-portrait hp-portrait-add" data-hp-act="portrait-pick" aria-haspopup="dialog" aria-label="${label}" title="${label}">`
        + `<span class="hp-portrait-sym">${HOUSE_SYMBOL}</span></button>`
        + `<button type="button" class="link-button pp-portrait-link" data-hp-act="portrait-pick" aria-haspopup="dialog">${label}</button></div>`;
}

/**
 * The view from above kept beside a street snapshot (spec 145 T28 §1, N2): a small picture under the portrait's line,
 * "View from above" and its source; in the app a button that opens it large (`top-zoom`), in the file a figure
 * (N9). '' none (also in a file without the portrait, or with the picture not put in).
 */
function topViewHtml(c: Ctx): string {
    const user = c.data.houses?.[c.house.id];
    const top = user?.topView;
    if (!top || !user.topViewSource) return '';
    if (!c.app && (!top.startsWith('data:') || c.opts.portrait === false || (user.topViewSource.private && c.opts.privatePictures === false))) return '';
    const PT = c.H.portrait;
    const by = housePortraitCredit({ ...user.topViewSource, view: undefined }, c.lang);
    const text = `<span class="hps-top-t"><span class="hps-top-h">${esc(PT.mapView)}</span>`
        + (by ? `<span class="hps-top-by">${esc(by)}</span>` : '') + '</span>';
    if (!c.app) return `<figure class="hps-top"><img class="hps-top-img" src="${esc(top)}" alt="">${text}</figure>`;
    return `<button type="button" class="hps-top" data-hp-act="top-zoom" aria-label="${esc(PT.topZoom)}">`
        + `<img class="hps-top-img" ${imageAddrAttr(top)} alt="">${text}</button>`;
}

/** The file's light box of the portrait (state 5, `#obr-hp` as the person's `#obr-p`): the portrait and its source. */
function housePortraitLightbox(c: Ctx): string {
    const shown = c.app ? null : shownPortrait(c);
    if (!shown) return '';
    const name = houseTitle(c.shown);
    const credit = housePortraitCredit(shown.source, c.lang);
    const url = housePortraitSourceUrl(shown.source);
    const cap = esc(credit || name) + (url ? ` · <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(c.H.portrait.source(hostOf(url)))}</a>` : '');
    return `<div class="pp-lb hp-lb" id="obr-hp" role="dialog" aria-label="${esc(name)}">`
        + `<div class="pp-lb-top"><span class="pp-lb-count"></span><a class="pp-lb-close" href="#hp-sec-facts" data-pp-lb="close">${esc(getStringsForLang(c.lang).personPage.gal.closeZoom)}</a></div>`
        + `<img class="pp-lb-img" src="${esc(shown.src)}" alt="${esc(name)}">`
        + `<div class="pp-lb-foot"><span class="pp-lb-cap">${cap}</span></div></div>`;
}

/** One family's years at the house; the file's no longer than the records it shows (no year of the last ~100 years by sum). */
function familyYearsOf(c: Ctx): number {
    const all = c.house.familyYears ?? 0;
    if (!c.out || all <= 0) return all;
    const years = factsOf(c).map(f => f.year).filter((y): y is number => y !== undefined);
    return years.length ? Math.min(all, Math.max(...years) - Math.min(...years)) : 0;
}

/** In brief (K3.2): one family N years, the house numbers, the generations, the oldest record — each when it says something. */
function summaryHtml(c: Ctx): string {
    const { P, house } = c;
    const cells: [string, string][] = [];
    const family = familyYearsOf(c);
    if (family > 0) cells.push([P.sumYears(family), P.sumFamily]);
    const numbers = new Set(numberRows(c).map(r => houseKey(r.text))).size;
    // One number says nothing; two or more: the house was renumbered (as houseInteresting, src/houses.ts).
    if (numbers >= 2) cells.push([String(numbers), P.sumNumbers(numbers)]);
    const generations = generationsShown(c);
    if (generations > 0) cells.push([String(generations), P.sumGenerations(generations)]);
    const years = factsOf(c).map(f => f.year).filter((y): y is number => y !== undefined);
    if (years.length) cells.push([String(Math.min(...years)), P.sumOldest]);
    if (!cells.length) return '';
    return `<section class="pp-sec hp-sec hp-sec--sum" id="${housePageSectionId('sum')}" aria-label="${esc(P.sum)}">`
        + `<div class="pp-sum${cells.length < 4 ? ` pp-sum--${cells.length}` : ''}">`
        + cells.map(([big, lab]) => `<div class="pp-sum-cell"><span class="pp-sum-big">${esc(big)}</span><span class="pp-sum-lab">${esc(lab)}</span></div>`).join('')
        + '</div></section>';
}

interface NumberRow {
    text: string;
    from?: string | number;
    to?: string | number;
    tree: boolean;
    item?: HouseNumberItem;
}

/** A research's bare number written as the tree writes the house ("9" → "čp. 9" beside "čp. 16"). */
function numberText(c: Ctx, number: string): string {
    const n = number.trim();
    if (!/^\d+[a-z]?$/i.test(n)) return n;
    const prefix = /^(\D*?)\s*\d/.exec(c.shown.text)?.[1] ?? '';
    return prefix ? `${prefix} ${n}` : n;
}

/** The numbers over time: the tree's (with houses joined by hand) and the research's, a proposal included. */
function numberRows(c: Ctx): NumberRow[] {
    const rows: NumberRow[] = [];
    const byKey = new Map<string, NumberRow>();
    for (const n of c.shown.numbers) {
        if (n.source === 'research') continue;
        const key = houseKey(n.house);
        if (byKey.has(key)) continue;
        // The file leaves out a tree's year of the last ~100 years (it dates a person's fact).
        const keep = (y: number | undefined): number | undefined => (y !== undefined && c.recentFrom !== null && y >= c.recentFrom ? undefined : y);
        const row: NumberRow = { text: n.house, from: keep(n.from), to: keep(n.to), tree: true };
        byKey.set(key, row);
        rows.push(row);
    }
    for (const item of c.research?.numbers ?? []) {
        const key = houseKey(item.number);
        const have = byKey.get(key);
        if (have && !item.proposed) {
            have.item = item;
            if (item.from) have.from = item.from;
            if (item.to) have.to = item.to;
            continue;
        }
        const row: NumberRow = { text: numberText(c, item.number), from: item.from, to: item.to, tree: false, item };
        if (!item.proposed) byKey.set(key, row);
        rows.push(row);
    }
    const start = (r: NumberRow): number => (typeof r.from === 'number' ? r.from : yearOf(r.from) ?? Number.POSITIVE_INFINITY);
    return rows.sort((a, b) => start(a) - start(b));
}

function numbersHtml(c: Ctx): string {
    const { P } = c;
    const rows = numberRows(c);
    if (!rows.length) return '';
    const single = rows.length === 1;
    const html = rows.map(r => {
        const it = r.item;
        const what: string[] = [];
        if (it?.proposed) {
            what.push(`<span class="hp-num-what">${esc(it.text || P.proposed)}</span>`);
        } else {
            if (it) what.push(certaintyTag(c, it.certainty));
            if (it?.confirmed) what.push(`<span>${esc(P.confirmedOn(dayText(it.confirmed, c.lang) || it.confirmed))}</span>`);
            if (it?.text) what.push(`<span>${esc(it.text)}</span>`);
            else if (r.tree && single && !it) what.push(`<span>${esc(P.treeRecords(factsOf(c).length))}</span>`);
        }
        if (it) for (const s of it.sources) {
            if ('url' in s) {
                const url = safeHttpUrl(s.url);
                if (url) what.push(`<a class="hp-src" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(P.evidence)} ↗</a>`);
            } else {
                what.push(citeHtml(c, s));
            }
        }
        const acts = it?.proposed && c.app && c.opts.app?.canConfirm
            ? `<span class="hp-num-acts"><button type="button" class="hp-mini hp-mini--primary" data-hp-act="renumber" data-number="${esc(it.id)}">${esc(P.confirm)}</button>`
                + `<button type="button" class="hp-mini" data-hp-act="not-same" data-number="${esc(it.id)}">${esc(P.notSame)}</button></span>`
            : '';
        return `<div class="hp-num${it?.proposed ? ' hp-num--prop' : ''}"><span class="hp-num-y">${esc(yearsSpan(c, r.from, r.to))}</span>`
            + `<b class="hp-num-n">${esc(houseLabel(r.text))}</b><span class="hp-num-w">${what.filter(Boolean).join('')}${acts}</span></div>`;
    }).join('');
    return section('numbers', P.sec.numbers, `<div class="hp-nums">${html}</div>`);
}

interface TimelineRow {
    year: number | null;
    html: string;
}

function treeTimelineRows(c: Ctx): TimelineRow[] {
    const H = c.H;
    return houseTreeRows(c.house, factsOf(c), c.data, c.lang).map(r => {
        const names = joinAnd(c.lang, r.persons.map(id => personHtml(c, id)).filter(Boolean));
        const married = r.marriedIn ? tag('mar', r.marriedIn === 'f' ? H.marriedInF : H.marriedInM) : '';
        return {
            year: r.year ?? null,
            html: `<div class="hp-tl-r hp-tl-r--tree"><span class="hp-tl-y">${r.year ?? '—'}</span><span class="hp-tl-d" aria-hidden="true"></span>`
                + `<div class="hp-tl-t"><span>${esc(cap(r.label, c.lang))} ${names}</span>${married ? `<span class="hp-tl-m">${married}</span>` : ''}</div></div>`,
        };
    });
}

function researchTimelineRows(c: Ctx): TimelineRow[] {
    const sensitive = new Set(c.research?.sensitive ?? []);
    const revealed = new Set(c.data.houses?.[c.house.id]?.revealInOutputs ?? []);
    return timelineOf(c).map(e => {
        const y = yearOf(e.date);
        const hiddenOut = c.app && sensitive.has(e.id) && !revealed.has(e.id);
        const shownOut = c.app && sensitive.has(e.id) && revealed.has(e.id);
        const reveal = c.app && sensitive.has(e.id) && c.opts.app?.canEdit
            ? `<button type="button" class="hp-reveal" data-hp-act="reveal" data-event="${esc(e.id)}" data-reveal="${hiddenOut ? 'show' : 'hide'}">${esc(hiddenOut ? c.H.reveal : c.H.hide)}</button>`
            : '';
        const meta = [
            originTag(c, e.origin, e.certainty),
            citesHtml(c, e.sources),
            hiddenOut ? `<span class="hp-hid">${esc(c.H.hiddenOut)}</span>` : '',
            reveal,
        ].filter(Boolean).join('');
        const cls = e.origin === 'import' ? 'own' : 'res';
        return {
            year: y,
            html: `<div class="hp-tl-r hp-tl-r--${cls}${hiddenOut ? ' hp-tl-r--hidden' : ''}${shownOut ? ' hp-tl-r--shown' : ''}" data-event="${esc(e.id)}">`
                + `<span class="hp-tl-y">${y ?? '—'}</span><span class="hp-tl-d" aria-hidden="true"></span>`
                + `<div class="hp-tl-t"><span>${esc(e.text)}</span>${meta ? `<span class="hp-tl-m">${meta}</span>` : ''}</div></div>`,
        };
    });
}

function timelineHtml(c: Ctx): string {
    const tree = treeTimelineRows(c);
    const research = researchTimelineRows(c);
    if (!tree.length && !research.length) return '';
    const all = [...research, ...tree].map((r, i) => ({ ...r, i }));
    all.sort((a, b) => (a.year ?? Number.POSITIVE_INFINITY) - (b.year ?? Number.POSITIVE_INFINITY) || a.i - b.i);
    const note = `<span class="hp-sec-note">${esc(research.length ? c.P.tlBoth : c.P.tlTree)}</span>`;
    return section('timeline', c.P.sec.timeline, `<div class="hp-tl">${all.map(r => r.html).join('')}</div>`, note);
}

/** A holder's or a resident's name: the tree's person (a link in the app), else the research's name "· outside the tree". */
function holderName(c: Ctx, item: HouseHolder | HouseResident, personId: PersonId | null, living: boolean): string {
    if (personId) {
        // The file names the living as its privacy does (from the tree), never by the research's name.
        const html = personHtml(c, personId, living && c.out ? '' : item.name);
        if (html) return html + citeMarksHtml(c, item.sources) + linkedMarkHtml(c, item);
        // A living person the file's tree does not name: nor by the research's name.
        if (living && c.out) return `?${citeMarksHtml(c, item.sources)}`;
    }
    // An output in italics, one legend above the tables (spec 145 T34 §5); the app keeps the label.
    if (c.out) return `<span class="hp-ext hp-ext--out">${esc(item.name)}</span>${citeMarksHtml(c, item.sources)}`;
    // A research that knows the family of rows off the tree (spec 145 T34 §2): the name opens the row's detail.
    if (c.opts.app?.family) {
        const fam = familyOpen(c, item.family);
        const open = c.opts.app.openRow === item.id;
        return `<span class="hp-ext"><button type="button" class="hp-ext-btn" aria-expanded="${open}" aria-controls="hp-dt-${esc(item.id)}"`
            + ` data-hp-row="${esc(item.id)}"><span class="hp-ext-nm">${esc(item.name)}</span></button>${citeMarksHtml(c, item.sources)}`
            + ` <span class="hp-ext-rl${fam ? ' hp-ext-rl--fam' : ''}">· ${esc(fam ? c.P.maybeFamily : c.P.outsideTree)}`
            + ' <span class="hp-ext-chev" aria-hidden="true">›</span></span></span>';
    }
    return `<span class="hp-ext">${esc(item.name)} <span class="hp-ext-rl">· ${esc(c.P.outsideTree)}</span></span>${citeMarksHtml(c, item.sources)}`;
}

/** The mark of a row that is a person of the tree, "· linked ›" (spec 145 T36): it opens the row's detail with "Unlink". */
function linkedMarkHtml(c: Ctx, item: HouseHolder | HouseResident): string {
    if (c.out || !c.opts.app?.family?.same) return '';
    const open = c.opts.app.openRow === item.id;
    return ` <span class="hp-lk"><button type="button" class="hp-ext-btn" aria-expanded="${open}" aria-controls="hp-dt-${esc(item.id)}"`
        + ` aria-label="${esc(`${c.P.linked}: ${item.name}`)}" data-hp-row="${esc(item.id)}"><span class="hp-ext-rl">· ${esc(c.P.linked)}`
        + ' <span class="hp-ext-chev" aria-hidden="true">›</span></span></button></span>';
}

/** The reasons of a match in words ("name, spouse, this house"), '' without any (spec 145 T36). */
export function houseSameWhyText(why: readonly HouseSameWhy[], words: Readonly<Record<HouseSameWhy, string>>): string {
    return why.map(w => words[w]).join(', ');
}

/** The detail of a row that is a person of the tree (spec 145 T36): its sources, who linked it and why, the record's own name, "Unlink". */
function linkedRowDetailHtml(c: Ctx, item: HouseHolder | HouseResident): string {
    const P = c.P;
    const facts = rowSourcesFact(c, item);
    const who = item.link ? [P.linkBy[item.link.by], item.link.at ? dayText(item.link.at, c.lang) : ''].filter(Boolean).join(' · ') : '';
    const why = houseSameWhyText(item.link?.why ?? [], P.linkWhy);
    // The row shows the person's name now: the name the record has is said here.
    const lines = [...(why ? [`${P.linkMatch} ${why}`] : []), P.linkRecord(item.name)];
    facts.push(`<dt>${esc(P.dt.link)}</dt><dd>${esc(who)}${lines.map(l => `<span class="hp-dt-m">${esc(l)}</span>`).join('')}</dd>`);
    return rowDetailBox(item, facts, '', c.opts.app?.family?.canAct ? [unlinkButton(c, item)] : [], '');
}

const unlinkButton = (c: Ctx, item: HouseHolder | HouseResident): string =>
    `<button type="button" class="hp-mini" data-hp-act="family-unlink" data-hp-row="${esc(item.id)}">${esc(c.P.act.unlink)}</button>`;

/** A row's sources with their numbers, the first fact of its detail. */
function rowSourcesFact(c: Ctx, item: HouseHolder | HouseResident): string[] {
    const srcs = item.sources.map(s => { const cite = citeHtml(c, s); return cite ? cite + citeMarksHtml(c, [s]) : ''; }).filter(Boolean);
    return srcs.length ? [`<dt>${esc(c.P.dt.sources)}</dt><dd>${srcs.join('<br>')}</dd>`] : [];
}

function rowDetailBox(item: HouseHolder | HouseResident, facts: string[], note: string, acts: string[], after: string): string {
    return `<div class="hp-dt-box" id="hp-dt-${esc(item.id)}">${facts.length ? `<dl class="pp-facts">${facts.join('')}</dl>` : ''}${note}`
        + (acts.length ? `<div class="hp-dt-acts">${acts.join('')}</div>` : '') + after + '</div>';
}

/** A hypothesis of a row rejected: by the research, or here (sent once its Undo is gone). */
function familyRejected(c: Ctx, f: HouseFamily): boolean {
    return f.status === 'abandoned' || !!c.opts.app?.family?.rejected?.has(f.hypothesis);
}

/** A hypothesis the research refuted: still open, the research proposing to reject it. */
const familyRefuted = (f: HouseFamily): boolean => f.proposal === 'abandon' || f.check.outcome === 'refuted';

/** The row's hypothesis is open (not decided, rejected or refuted): "maybe family", counted in the summary. */
function familyOpen(c: Ctx, f: HouseFamily | undefined): f is HouseFamily {
    return !!f && f.status === 'open' && !familyRejected(c, f) && !familyRefuted(f);
}

/** The state of a hypothesis' follow-up in the words and tags of a house's research state (src/ui/house-state-ui.ts). */
function familyCheckHtml(c: Ctx, f: HouseFamily): string {
    const st = c.H.st;
    const ck = f.check;
    const code = researchTaskRef(ck.task);
    const codeHtml = code ? `<span class="hs-code task-code">${esc(code)}</span>` : '';
    let html: string;
    switch (ck.status) {
        case 'queued': html = `<span class="hs" data-state="queued">${esc(st.queued)}</span>${codeHtml}`; break;
        case 'running': html = `<span class="hs" data-state="running"><span class="hs-pulse" aria-hidden="true"></span>${esc(st.running)}</span>${codeHtml}`; break;
        case 'waiting':
            // Its task waits for a person's answer: the question as an item of Awaiting action (the task's id).
            html = `<span class="hs is-wait" data-state="waiting">${esc(st.waiting)}</span>`
                + (code ? `<button type="button" class="hs-act house-answer" data-question="${esc(code)}">${esc(c.H.answer)}</button>` : '');
            break;
        case 'done':
            html = `<span class="hs is-done" data-state="done"><span class="hs-ok" aria-hidden="true">✓</span>${esc(st.done(dayText(ck.at, c.lang)).trim())}</span>`;
            break;
        default: html = `<span class="hs is-text" data-state="none">${esc(c.P.check.none)}</span>`;
    }
    const outcome = ck.outcome ? `<span class="hs-note">${esc(c.P.check[ck.outcome])}</span>` : '';
    const propose = familyRefuted(f) && !familyRejected(c, f) ? `<span class="hp-dt-m">${esc(c.P.check.propose)}</span>` : '';
    return `<span class="hp-state">${html}${outcome}</span>${propose}`;
}

/**
 * The relation of a row off the tree to the hypothesis' person in the word of the row's sex ("sister", not "sibling",
 * 1221): the sex its name's given name says (any word of it, all agreeing), else the general word.
 */
function familyRelWord(c: Ctx, relation: HouseFamily['relation'], name: string): string {
    if (relation === 'relative') return c.P.familyRel.relative;
    const words = name.normalize('NFC').split(/\s+/).filter(Boolean);
    const said = new Set(words.map(w => guessGender(w)).filter((g): g is 'male' | 'female' => g !== null));
    // A name of the list unknown: a Czech or Slovak woman's surname (…ová) says it.
    if (!said.size && words.some(w => /ov\u00e1$/i.test(w))) said.add('female');
    const sex = said.size === 1 ? [...said][0] : null;
    const rel = c.H.add.relOpt[relation];
    return sex === 'male' ? rel[0] : sex === 'female' ? rel[1] : c.P.familyRel[relation];
}

/**
 * The research's "why" of a hypothesis without its internal ids (1221): a source's id (S…) as its number in the
 * list (a link, as the rows have), else its title, else left out; a person's id in parentheses "(P…)" left out.
 */
function familyTextHtml(c: Ctx, text: string): string {
    const marks: string[] = [];
    const titles: string[] = [];
    const plain = text
        .replace(/\s*\((?:P|I|F)\d{1,9}\)/g, '')
        .replace(/\(?\bS\d{1,9}\b\)?[,;:]?/g, (m) => {
            const ref = researchSourceRef(m.replace(/[^S\d]/g, ''));
            if (ref) {
                const mark = citeMarksHtml(c, [{ source: ref }]);
                const title = mark ? '' : sourceRecord(c, ref)?.title ?? '';
                if (mark && !marks.includes(mark)) marks.push(mark);
                if (title && !titles.includes(title)) titles.push(title);
            }
            return '';
        })
        .replace(/\s{2,}/g, ' ').replace(/\s+([,.;:)])/g, '$1').trim();
    if (!plain) return '';
    return esc(plain) + marks.join('') + (titles.length ? ` (${esc(titles.join(', '))})` : '');
}

/**
 * The detail of a row off the tree (spec 145 T34 §2), under the row: its sources with their numbers, the research's
 * hypothesis (the app's sentence of the tie and how sure, to whom, based on what, the research's "why"), its
 * follow-up, and the actions of a tree that can be changed. Only in the app with `house.family`.
 */
function houseRowDetailHtml(c: Ctx, item: HouseHolder | HouseResident): string {
    const P = c.P;
    const fam = c.opts.app?.family;
    const facts = rowSourcesFact(c, item);
    // "It is a person of the tree…" (spec 145 T36); a row whose person is not in this tree: its link can be undone.
    const same = !fam?.canAct || !fam.same ? '' : item.person ? unlinkButton(c, item)
        : `<button type="button" class="hp-mini" data-hp-act="family-same" data-hp-row="${esc(item.id)}">${esc(P.act.same)}</button>`;
    const f = item.family;
    const acts: string[] = [];
    let note = '';
    let pair = '';
    if (f) {
        const rejected = familyRejected(c, f);
        // The person of the hypothesis: one merged meanwhile is found by the research's ref it keeps; one gone says so.
        const to = c.personOfRef(f.to);
        const toHtml = to ? personHtml(c, to) : '';
        if (!rejected) {
            const sentence = [familyRelWord(c, f.relation, item.name), f.certainty ? P.certainty[f.certainty] : ''].filter(Boolean).join(' · ');
            const own = new Set(item.sources.map(s => sourceKey(c, s) ?? ''));
            const based = f.sources.filter(s => !own.has(sourceKey(c, s) ?? '')).map(s => citeHtml(c, s)).filter(Boolean);
            const meta = [toHtml ? `${esc(P.toPerson)} ${toHtml}` : '', based.length ? `${esc(P.basedOn)} ${based.join(', ')}` : ''].filter(Boolean);
            const why = f.text ? familyTextHtml(c, f.text) : '';
            facts.push(`<dt>${esc(P.dt.research)}</dt><dd>${esc(sentence)}`
                + (meta.length ? `<span class="hp-dt-m">${meta.join(' · ')}</span>` : '')
                + (toHtml ? '' : `<span class="hp-dt-m">${esc(P.personGone)}</span>`)
                + (why ? `<span class="hp-dt-m">${why}</span>` : '') + '</dd>');
            facts.push(`<dt>${esc(P.dt.check)}</dt><dd>${familyCheckHtml(c, f)}</dd>`);
        } else {
            // Rejected (here or by the research): one quiet line in place of the research's block (no date: the bridge says none).
            note = `<p class="hp-dt-note">${esc(P.rejected)}</p>`;
        }
        const live = f.status === 'open' && !rejected;
        const hyp = esc(f.hypothesis);
        if (fam?.canAct && fam.agent && live && !familyRefuted(f) && f.check.status === 'none') {
            acts.push(`<button type="button" class="hp-mini" data-hp-act="family-check" data-hp-row="${esc(item.id)}" data-hypothesis="${hyp}">`
                + `${researchBridgeActionLabel(P.act.check, 'house-family-check')}</button>`);
        }
        if (fam?.canAct && fam.link) acts.push(`<button type="button" class="hp-mini" data-hp-act="family-add" data-hp-row="${esc(item.id)}">${esc(P.act.add)}</button>`);
        if (same) acts.push(same);
        pair = live ? fam?.pairHtml?.(f.hypothesis) ?? '' : '';
        if (fam?.canAct && live && fam.reject !== false && !pair) {
            acts.push(`<button type="button" class="hp-mini" data-hp-act="family-reject" data-hp-row="${esc(item.id)}" data-hypothesis="${hyp}">${esc(P.act.reject)}</button>`);
        }
        if (to && !rejected && fam?.inResearchCard?.(to, f.hypothesis)) {
            acts.push(`<button type="button" class="pp-act" data-hp-act="family-card" data-hp-person="${esc(to)}" data-hypothesis="${hyp}">${esc(P.act.card)}</button>`);
        }
    } else {
        if (fam?.canAct && fam.link) acts.push(`<button type="button" class="hp-mini" data-hp-act="family-add" data-hp-row="${esc(item.id)}">${esc(P.act.add)}</button>`);
        if (same) acts.push(same);
    }
    return rowDetailBox(item, facts, note, acts, pair);
}

/** A row of the holders' or the residents' table, with its detail under it when it is the open one (spec 145 T34 §2). */
function personRow(c: Ctx, v: HolderView<HouseHolder | HouseResident>, cells: string): string {
    const fam = c.out ? undefined : c.opts.app?.family;
    const open = !!fam && (!v.personId || !!fam.same) && c.opts.app?.openRow === v.item.id;
    const row = `<tr id="hp-row-${esc(v.item.id)}"${open ? ' class="is-open"' : ''}><td class="hp-nmc">${holderName(c, v.item, v.personId, v.living)}</td>${cells}</tr>`;
    return open ? `${row}<tr class="hp-dt"><td colspan="3">${v.personId ? linkedRowDetailHtml(c, v.item) : houseRowDetailHtml(c, v.item)}</td></tr>` : row;
}

/** The open hypotheses of the house's rows off the tree (the residents' note says how many, spec 145 T34 §2). */
function familyOpenCount(c: Ctx): number {
    if (c.out || !c.opts.app?.family) return 0;
    return [...holdersOf(c), ...residentsOf(c)].filter(v => !v.personId && familyOpen(c, v.item.family)).length;
}

/**
 * "Researched 1840–1955" under Holders (spec 145 T35 §6), only in the app with `house.window` and a house whose
 * history was researched: an edge with nothing further says so, a live extension says which way, Further back /
 * forward (AI) where it may go further and nothing extends it.
 */
function houseWindowHtml(c: Ctx): string {
    const w = c.app && c.opts.app?.window ? c.research?.window : undefined;
    if (!w) return '';
    const P = c.P;
    const notes: string[] = [];
    if (w.past === 'none' && w.future === 'none') notes.push(P.edgeBoth);
    else if (w.past === 'none') notes.push(P.edgePast);
    else if (w.future === 'none') notes.push(P.edgeFuture);
    if (w.extending) notes.push(w.extending.status === 'waiting' ? c.H.st.waiting : P.extending[w.extending.dir]);
    const can = !!c.opts.app?.window?.canExtend && !w.extending;
    const link = (dir: 'past' | 'future', label: string): string =>
        `<button type="button" class="hmap-act" data-hp-act="extend" data-dir="${dir}">${researchBridgeActionLabel(label, 'house-extend')}</button>`;
    const acts = can ? [w.past === 'more' ? link('past', P.extendPast) : '', w.future === 'more' ? link('future', P.extendFuture) : ''].join('') : '';
    return `<p class="hp-win"><span>${esc([P.window(w.from, w.to), ...notes].join(' · '))}</span>`
        + (acts ? `<span class="hp-win-acts">${acts}</span>` : '') + '</p>';
}

interface HolderView<T> {
    item: T;
    personId: PersonId | null;
    living: boolean;
    noYears: boolean;
}

function holdersOf(c: Ctx): HolderView<HouseHolder>[] {
    if (c.out) return c.out.holders;
    return houseHoldersChronological(c.research?.holders ?? [])
        .map(item => ({ item, personId: houseRowPerson(c.data, c.house.id, c, item), living: false, noYears: false }));
}

function residentsOf(c: Ctx): HolderView<HouseResident>[] {
    if (c.out) return c.out.residents;
    return houseHoldersChronological(c.research?.residents ?? [])
        .map(item => ({ item, personId: houseRowPerson(c.data, c.house.id, c, item), living: false, noYears: false }));
}

function holdersTable(c: Ctx): string {
    const { P } = c;
    const list = holdersOf(c);
    if (!list.length) return '';
    const rows: string[] = [];
    let lastTo: number | null = null;
    for (const h of list) {
        const from = yearOf(h.item.from);
        // A gap between two holders: "not known", see What is not known. None before the first (outside the
        // research's window nothing was looked for, spec 145 T35 §6).
        if (!h.noYears && lastTo !== null && from !== null && from > lastTo) {
            rows.push(`<tr class="hp-gap"><td class="hp-unk">${esc(P.unknownHolder)}</td><td class="hp-y">${lastTo}–${from}</td>`
                + `<td class="hp-unk">${sectionUnknowns(c).length ? `<a href="#${housePageSectionId('unknown')}">${esc(P.seeUnknown)}</a>` : ''}</td></tr>`);
        }
        // Held up to the latest "to" so far (a holder within another's years leaves no false gap, 1221); one
        // without an end held at least from its "from".
        const held = yearOf(h.item.to) ?? from;
        if (!h.noYears && held !== null) lastTo = lastTo === null ? held : Math.max(lastTo, held);
        const how = h.item.how ? esc(P.how[h.item.how]) : '';
        const origin = h.item.origin === 'import' ? ` ${tag('own', P.origin.own)}` : '';
        rows.push(personRow(c, h, `<td class="hp-y">${h.noYears ? '' : esc(yearsSpan(c, h.item.from, h.item.to))}</td><td class="hp-role">${how}${origin}</td>`));
    }
    return `<h3 class="hp-h3">${esc(P.holders)}</h3><table class="hp-table"><thead><tr><th>${esc(P.colHolder)}</th><th>${esc(P.colWhen)}</th>`
        + `<th>${esc(P.colHow)}</th></tr></thead><tbody>${rows.join('')}</tbody></table>${houseWindowHtml(c)}`;
}

function residentsTable(c: Ctx): string {
    const { P } = c;
    const list = residentsOf(c);
    if (!list.length) return '';
    const rows = list.map(r => personRow(c, r, `<td class="hp-role">${r.item.role ? esc(P.role[r.item.role]) : ''}</td>`
        + `<td class="hp-y">${r.noYears ? '' : esc(yearsSpan(c, r.item.from, r.item.to))}</td>`)).join('');
    const fam = familyOpenCount(c);
    const note = fam ? `${P.notOwner} · ${P.familySummary(fam)}` : P.notOwner;
    return `<div class="hp-h3-row"><h3 class="hp-h3">${esc(P.residents)}</h3><span class="hp-sec-note">${esc(note)}</span></div>`
        + `<table class="hp-table"><thead><tr><th>${esc(P.colResident)}</th><th>${esc(P.colRole)}</th><th>${esc(P.colWhen)}</th></tr></thead>`
        + `<tbody>${rows}</tbody></table>`;
}

function peopleHtml(c: Ctx): string {
    const body = holdersTable(c) + residentsTable(c);
    if (!body) return '';
    // An output's legend of the italic names, only where the tables have both the tree's people and others.
    const rows = [...holdersOf(c), ...residentsOf(c)];
    const legend = c.out && rows.some(r => r.personId) && rows.some(r => !r.personId)
        ? `<p class="pp-legend">${esc(c.P.outLegend)}</p>` : '';
    return section('people', c.P.sec.people, legend + body);
}

/** Residents from the tree (a house without the research's result): person, years in the house, the records. */
function treeResidentsHtml(c: Ctx): string {
    const { P } = c;
    const facts = factsOf(c);
    const order: PersonId[] = [];
    const byPerson = new Map<PersonId, HouseFact[]>();
    for (const f of houseFacts({ facts })) {
        if (!byPerson.has(f.personId)) { byPerson.set(f.personId, []); order.push(f.personId); }
        byPerson.get(f.personId)!.push(f);
    }
    const S = getStringsForLang(c.lang);
    const rows = order.map(id => {
        const list = byPerson.get(id)!;
        const years = list.map(f => f.year).filter((y): y is number => y !== undefined);
        const span = years.length ? (Math.min(...years) === Math.max(...years) ? String(years[0]) : `${Math.min(...years)}–${Math.max(...years)}`) : '';
        const labels = [...new Set(list.map(f => {
            const l = factLabel(f, c.data, S);
            return f.kind === 'census' && f.year ? `${l} ${f.year}` : l;
        }))];
        const name = personHtml(c, id);
        return name ? `<tr><td class="hp-nmc">${name}</td><td class="hp-y">${esc(span)}</td><td>${esc(labels.join(', '))}</td></tr>` : '';
    }).filter(Boolean).join('');
    if (!rows) return '';
    return section('treeResidents', P.sec.treeResidents, `<table class="hp-table"><thead><tr><th>${esc(P.colPerson)}</th>`
        + `<th>${esc(P.colInHouse)}</th><th>${esc(P.colRecords)}</th></tr></thead><tbody>${rows}</tbody></table>`);
}

/** The house's items of what of its look is not known: The building shows them, What is not known does not. */
const lookUnknowns = (r: HouseResearch | null): HouseUnknown[] => r?.unknown.filter(u => u.about === 'look') ?? [];

/**
 * What of the house's look is not known, as a sentence for a person (1214): the research writes it with its working
 * label in front ("podoba: víc automaticky nejde – …") and may point at its steps by hand by their ids ("ruční krok
 * o1"); the section's heading says the first, the steps are listed below by their names. The rest as written.
 */
export function lookUnknownText(text: string, manual: readonly Pick<HouseManual, 'id'>[] = []): string {
    const ids = manual.map(m => m.id).filter(id => /^[\p{L}\p{N}_-]+$/u.test(id));
    const id = `(?:[oO]\\d+${ids.length ? `|${ids.map(i => i.replace(/[-]/g, '\\-')).join('|')}` : ''})`;
    const step = '(?:ruční\\s+krok|ručního\\s+kroku|ruční\\s+kroky|manual\\s+steps?|manuelle[rn]?\\s+Schritte?|krok(?:i|u)?\\s+ręczn\\p{L}*|ręczn\\p{L}*\\s+krok\\p{L}*)';
    const t = text
        // "(ruční krok o1)", "(o1)", "(viz ruční krok o1)": the whole parenthesis.
        .replace(new RegExp(`\\s*\\((?:[^()]*?\\s)?(?:${step}\\s+)?${id}(?:\\s*,\\s*${id})*\\s*\\)`, 'giu'), '')
        // "… viz ruční krok o1", "ruční krok o1": the reference alone.
        .replace(new RegExp(`\\s*(?:\\b(?:viz|see|siehe|zob\\.)\\s+)?${step}\\s+${id}(?:\\s*,\\s*${id})*\\b`, 'giu'), '')
        // The working label of the look in front.
        .replace(/^\s*(?:podoba(?:\s+domu)?|vzhled|look|aussehen|wygl[aą]d)\s*:\s*/iu, '')
        .replace(/\s{2,}/g, ' ')
        .replace(/\s+([,.;:)])/g, '$1')
        // The reference's own punctuation before the sentence's end: "1880; viz ruční krok o1." → "1880.", not "1880;.".
        .replace(/[,;:]+([.!?])(?=\s|$)/gu, '$1')
        .replace(/[\s,;:–-]+$/u, '')
        .trim();
    if (!t) return text.trim();
    return t.charAt(0).toLocaleUpperCase() + t.slice(1);
}

/** A row of what of the house's look is not known: the section's note (not a question's heading), its answer when asked. */
function lookUnknownRow(c: Ctx, u: HouseUnknown, manual: readonly HouseManual[]): string {
    const answer = c.app && u.question
        ? `<span class="hp-ql-r"><button type="button" class="hp-mini" data-hp-act="answer" data-question="${esc(u.question)}">${esc(c.H.answer)}</button></span>` : '';
    const note = c.app && u.question ? `<span class="hp-ql-s">${esc(c.P.questionNote)}</span>` : '';
    return `<div class="hp-ql-i"><span class="hp-look-unk-t">${esc(lookUnknownText(u.text, manual))}</span>${answer}${note}</div>`;
}

/** A source's title by its research ref, as the tree has it; null: not in the tree. */
export function houseSourceTitle(data: StromData, ref: string | undefined): string | null {
    if (!ref) return null;
    return Object.values(data.sources ?? {}).find(s => researchSourceRef(s.refn) === ref)?.title ?? null;
}

/**
 * A contradiction (spec 208 K2): what was not found is found elsewhere. In the app its source may be read again (the
 * agent's task), its live reading says its state instead, the readings done stand under it, and the person settles it
 * or takes that back. A file and a book print its text alone.
 */
function contradictionRow(c: Ctx, u: HouseUnknown): string {
    if (!c.app) return `<div class="hp-ql-i"><span class="hp-qt">${esc(u.text)}</span></div>`;
    const { P } = c;
    const can = c.opts.app?.contradiction;
    const act = (name: string, html: string): string => `<button type="button" class="hp-mini" data-hp-act="${name}" data-unknown="${esc(u.id)}">${html}</button>`;
    const acts = [
        u.question ? `<button type="button" class="hp-mini" data-hp-act="answer" data-question="${esc(u.question)}">${esc(c.H.answer)}</button>` : '',
        can?.reread && u.reread?.offer && !u.settled && !u.reread.state ? act('reread', researchBridgeActionLabel(P.reread, 'house-reread')) : '',
        can?.settle ? (u.settled ? act('unsettle', esc(P.unsettle)) : act('settle', esc(P.settle))) : '',
    ].join('');
    const st = u.reread?.state;
    const live = st ? `<span class="hp-ql-s hp-reread-live" data-state="${st}"><span class="hs-pulse" aria-hidden="true"></span>${esc(P.rereadState[st])}</span>` : '';
    const settled = u.settled ? `<span class="hp-ql-s hp-settled">${esc(P.settled(u.settled.at ? dayText(u.settled.at, c.lang) : ''))}</span>` : '';
    const reads = (u.reread?.reads ?? []).map(r => {
        const head = [r.at ? P.rereadAt(dayText(r.at, c.lang)) : '', r.from === r.to ? String(r.from) : `${r.from}–${r.to}`, r.found ? P.rereadFound : P.rereadNotFound];
        const cite = [houseSourceTitle(c.data, r.source), r.page].filter(Boolean).join(', ');
        return `<div class="hp-reread-read"><span class="hp-reread-h">${esc(head.filter(Boolean).join(' · '))}</span>`
            + `<span>${esc(r.text)}</span>${cite ? `<span class="hp-reread-h">${esc(cite)}</span>` : ''}</div>`;
    }).join('');
    const note = u.question ? `<span class="hp-ql-s">${esc(P.questionNote)}</span>` : '';
    return `<div class="hp-ql-i hp-contra" data-unknown="${esc(u.id)}"><span class="hp-qt">${esc(u.text)}</span>`
        + `${acts ? `<span class="hp-ql-r hp-contra-acts">${acts}</span>` : ''}${note}${live}${settled}${reads ? `<div class="hp-reread-reads">${reads}</div>` : ''}</div>`;
}

function unknownRow(c: Ctx, u: HouseUnknown): string {
    if (u.against) return contradictionRow(c, u);
    const answer = c.app && u.question
        ? `<span class="hp-ql-r"><button type="button" class="hp-mini" data-hp-act="answer" data-question="${esc(u.question)}">${esc(c.H.answer)}</button></span>` : '';
    const note = c.app && u.question ? `<span class="hp-ql-s">${esc(c.P.questionNote)}</span>` : '';
    return `<div class="hp-ql-i"><span class="hp-qt">${esc(u.text)}</span>${answer}${note}</div>`;
}

/** A link out of the page (↗, a new window). */
const outLink = (url: string, text: string): string =>
    `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)} ↗</a>`;

/** The house has pictures an output may show (its own under a free licence, its town's): the switch Web photos is offered. */
export function housePicturesOf(r: HouseResearch | null): boolean {
    const shown = (url: string | undefined): boolean => { const u = url ? safeHttpUrl(url) : null; return !!u && !!pictureSrc(u); };
    return !!r && ((r.look?.images ?? []).some(im => im.license && shown(im.url))
        || (r.town?.pictures ?? []).some(p => shown(p.url)));
}

/** The file namespace of a wiki address (Commons says File:, a Wikipedia its own language's word). */
const WIKI_FILE_NS = /^(?:File|Image|Soubor|Súbor|Datei|Bild|Plik|Fichier|Archivo)$/i;
/** A path that is a picture itself (by its extension). */
const IMAGE_PATH = /\.(?:jpe?g|png|webp|gif|svg|tiff?)$/i;
/** Hosts whose addresses are pictures themselves. */
const IMAGE_HOSTS = new Set(['upload.wikimedia.org']);

/** The file's name from a wiki title ("File:Náves 1912.jpg" → "Náves_1912.jpg"), null when it is not a file. */
function wikiFileName(title: string): string | null {
    let t = title;
    try { t = decodeURIComponent(title); } catch { /* left as written */ }
    const at = t.indexOf(':');
    if (at <= 0 || !WIKI_FILE_NS.test(t.slice(0, at))) return null;
    const name = t.slice(at + 1).trim().replace(/ /g, '_');
    return name ? name : null;
}

/**
 * The address an <img> of a house or town picture takes (issue 1128): the research often gives the Wikimedia
 * Commons page of the file (`…/wiki/File:<name>`, also a Wikipedia's file page or its `#/media/File:` view), which
 * is a page, not a picture — it becomes Commons' `Special:FilePath/<name>?width=800`, which redirects to the
 * picture. A picture's own address (upload.wikimedia.org, or a path ending in an image extension) stays as it is.
 * Any other address is a page: null, no <img> (the caption with its author, licence and link stays).
 */
export function pictureSrc(url: string): string | null {
    let u: URL;
    try { u = new URL(url); } catch { return null; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const host = u.hostname.toLowerCase();
    if (IMAGE_HOSTS.has(host)) return url;
    if (/(^|\.)(wikimedia|wikipedia)\.org$/.test(host)) {
        const fromPath = u.pathname.startsWith('/wiki/') ? u.pathname.slice(6) : '';
        // Already the picture (Special:FilePath / Special:Redirect/file): as it is.
        if (/^Special(?::|%3A)(?:FilePath|Redirect)\b/i.test(fromPath)) return url;
        const media = u.hash.match(/^#\/media\/(.+)$/)?.[1] ?? '';
        const name = wikiFileName(media) ?? wikiFileName(fromPath) ?? wikiFileName(u.searchParams.get('title') ?? '');
        if (name) return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(name)}?width=800`;
    }
    return IMAGE_PATH.test(u.pathname) ? url : null;
}

/** The page shows the pictures from the web: always in the app, in the file by the setting (spec 145 T8, default on). */
const webPictures = (c: Ctx): boolean => c.app || c.opts.webPhotos !== false;

/**
 * A picture of the house or the town ('' when the page only links to it, or its address is a page: `pictureSrc`). In the file an empty alt and no fixed
 * height (`hp-img--web`): without the network the picture takes no room and no broken mark shows — the caption with
 * its author, licence and link says what it is. No script (no onerror): the file stays without one.
 */
function pictureImg(c: Ctx, url: string, alt: string): string {
    const src = webPictures(c) ? pictureSrc(url) : null;
    if (!src) return '';
    return c.app
        ? `<img class="hp-img" src="${esc(src)}" alt="${esc(alt)}" loading="lazy" referrerpolicy="no-referrer">`
        : `<img class="hp-img hp-img--web" src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">`;
}

/**
 * The research's stored picture of the house in The building (§6): its preview where the page has it
 * (`storedPicture`), else its caption alone (the research does not run, the file without it); "author · licence ·
 * Source: host ↗". The picture the portrait is cut from carries no mark.
 */
function storedPictureFig(c: Ctx, im: HouseLookImage): string {
    // In a file by the setting "Web photos in outputs" as the house's other pictures (§8, D6); off: the caption alone.
    // A picture for private use in an output for others: its link alone (spec 145 T15).
    const hidden = privateHidden(c, im);
    const src = im.sha && webPictures(c) && !hidden ? c.opts.storedPicture?.(im.sha) ?? null : null;
    const url = im.url ? safeHttpUrl(im.url) : null;
    const img = src ? `<img class="hp-img" src="${esc(src)}" alt="${c.app ? esc(im.credit ?? '') : ''}"${c.app ? '' : ' loading="lazy"'}>` : '';
    const parts = pictureCredit(c, im).map(t => esc(t));
    if (url) parts.push(`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(c.H.portrait.source(hostOf(url)))}</a>`);
    const caption = parts.length ? parts.join(' · ') : esc(c.H.portrait.housePhoto);
    return `<figure class="hp-fig hp-fig--stored">${img}<figcaption>${caption}</figcaption></figure>`;
}

/**
 * A picture's caption before its link (spec 145 T15): "View from above" for a cut of the map (T28 N3), the author, the
 * licence — for a picture for private use "licence unknown · private use", in an output for others "Picture for
 * private use only" (its link alone).
 */
function pictureCredit(c: Ctx, im: HouseLookImage): string[] {
    const PT = c.H.portrait;
    if (privateHidden(c, im)) return [PT.privateOnlyLink];
    return [im.kind === 'map' ? PT.mapView : '', im.credit ?? '', im.private ? PT.privateUse : im.license ?? ''].filter(Boolean);
}

/** A picture for private use (spec 145 T15) in an output for others (`privatePictures: false`): its link alone. */
const privateHidden = (c: Ctx, im: { private?: true }): boolean => !c.app && !!im.private && c.opts.privatePictures === false;

/** A house number without its marker ("čp. 16" → "16"), to tell a field name at this house. */
const bareNumber = (n: string | undefined): string => (n ?? '').replace(/[^\p{N}/]+/gu, ' ').trim();

/**
 * The building (spec 145 T1): the short look with its certainty and the house's pictures, the town's pictures
 * (the town is not the house), its field names (this house's first), what the check of the look said (researched
 * further, or what is not known with Attach material… and the steps by hand). Shown with `house.look` or when the
 * research's data carry a look; the file links the pictures (it calls no network) and has no buttons.
 */
function lookHtml(c: Ctx): string {
    const r = c.research;
    if (!r) return '';
    const { P } = c;
    const look = r.look;
    // Its certainty (a conjecture, probable), else where it came from, as elsewhere on the page.
    const tags = look ? certaintyTag(c, look.certainty) || (look.origin ? originTag(c, look.origin) : '') : '';
    const text = look?.text ? `<p class="hp-look">${esc(look.text)}${tags ? ` ${tags}` : ''}</p>` : '';
    // The house's picture the research took over and keeps (spec 145 T14 §6): always, whatever its licence (R.3); an
    // address it took over is not drawn twice. Other pictures only with a free licence; the file shows them from the
    // web or links to them (webPhotos, spec 145 T8).
    const all = look?.images ?? [];
    const stored = (im: HouseLookImage): boolean => !!im.file && !!im.sha && im.house === true;
    const takenUrls = new Set(all.filter(stored).map(im => im.url).filter((u): u is string => !!u));
    // A picture for private use (spec 145 T15, no known licence) as one with a free licence, marked so.
    const images = all.filter(im => stored(im)
        || ((!!im.license || !!im.private) && !!im.url && !!safeHttpUrl(im.url) && !(!im.file && takenUrls.has(im.url))));
    const figs = images.map(im => {
        if (stored(im)) return storedPictureFig(c, im);
        const url = safeHttpUrl(im.url)!;
        const img = privateHidden(c, im) ? '' : pictureImg(c, url, im.credit ?? '');
        const caption = pictureCredit(c, im).map(t => esc(t)).join(' · ') + ` · ${outLink(url, hostOf(url))}`;
        return `<figure class="hp-fig">${img}<figcaption>${caption}</figcaption></figure>`;
    }).join('');
    // Taking the house's picture over (§9, the app): its live task, the reason it was not taken, or its button.
    // The check of the look ("next: none") says nothing about a take-over (13. 12., A0079): the button stays.
    const take = c.app ? c.opts.app?.lookTake : undefined;
    const pending = all.some(im => im.house !== false && !im.file && !!im.url) && !all.some(stored);
    let takeHtml = '';
    if (take?.state) takeHtml = `<p class="hp-note hp-look-take">${esc(take.state === 'running' ? c.H.portrait.takeRunning : c.H.portrait.takeQueued)}</p>`;
    else if (take?.button && pending) takeHtml = `<div class="hp-acts">${take.button}</div>`;
    const findHtml = portraitFindHtml(c);
    // What the check of the look said: researched further (until the task of the look is done), or not known.
    const check = r.lookCheck;
    const lookDone = r.lookTask === true && r.state === 'done';
    const more = check && check.next !== 'none' && !lookDone
        ? `<p class="hp-note hp-look-more">${esc(P.lookMore(check.text.replace(/[.\s]+$/, '')))}${r.lookTask && !c.opts.locationTask && r.state === 'queued' ? ` ${esc(P.lookQueued)}` : ''}</p>` : '';
    const unknowns = openUnknowns(c, lookUnknowns(r));
    const notKnown = !look?.text && !images.length && !more
        && (check?.next === 'none' || unknowns.length > 0 || (!!c.opts.look && r.state === 'done'));
    let unknown = '';
    if (unknowns.length) unknown = `<div class="hp-ql hp-look-unk">${unknowns.map(u => lookUnknownRow(c, u, r.manual)).join('')}</div>`;
    else if (notKnown) unknown = `<p class="hp-note hp-look-unk">${esc(P.lookUnknown)}</p>`;
    // The steps by hand (a sketch of the cadastre to download and attach) and Attach material…, only while not known.
    const manual = notKnown && r.manual.length
        ? `<div class="hp-ql hp-look-hand">${r.manual.map(m => `<div class="hp-ql-i"><span>${outLink(m.url, m.what)}</span>`
            + `${m.why ? `<span class="hp-ql-s">${esc(m.why)}</span>` : ''}</div>`).join('')}</div>` : '';
    const attach = notKnown && c.app && c.opts.app?.lookAttachHtml ? `<div class="hp-acts">${c.opts.app.lookAttachHtml}</div>` : '';
    // The town's pictures and field names.
    const pictures = (r.town?.pictures ?? []).filter(p => safeHttpUrl(p.url)).map(p => {
        const img = pictureImg(c, safeHttpUrl(p.url)!, p.shows);
        const by = [p.credit, p.license].filter(Boolean).map(t => esc(t!)).join(' · ');
        return `<figure class="hp-fig">${img}<figcaption><span class="hp-fig-what">${esc(p.shows)}</span>`
            + `<span class="hp-fig-by">${by} · ${outLink(p.url, hostOf(p.url))}</span></figcaption></figure>`;
    }).join('');
    const own = bareNumber(r.house);
    const atThis = (n: string | undefined): boolean => !!own && bareNumber(n) === own;
    // The field names (1211, Milan 11. 12.): those at this house as rows first, with their kind and number; the
    // rest of the town's on one wrapped line in smaller muted type, " · " between them, no kind (they took a screen).
    const fieldNames = r.town?.fieldNames ?? [];
    const names = fieldNames.filter(f => atThis(f.house)).map(f => {
        const sub = [f.kind ? esc(f.kind) : '', f.house ? esc(P.lookAtHouse(f.house)) : ''].filter(Boolean).join(' · ');
        const name = f.url ? outLink(f.url, f.name) : esc(f.name);
        return `<div class="hp-ql-i hp-fn--this"><span class="hp-fn">${name}</span>`
            + `${sub ? `<span class="hp-ql-s">${sub}</span>` : ''}</div>`;
    }).join('');
    const town = fieldNames.filter(f => !atThis(f.house));
    const townNames = town.map(f => `<span class="hp-fn">${f.url ? outLink(f.url, f.name) : esc(f.name)}</span>`).join(' · ');
    const body = text + figs + takeHtml + findHtml + more + unknown + manual + attach
        + (pictures ? `<h3 class="hp-h3">${esc(P.lookPictures)}</h3><div class="hp-figs${webPictures(c) ? ' hp-figs--img' : ''}">${pictures}</div>` : '')
        + (names ? `<h3 class="hp-h3">${esc(P.lookFieldNames)}</h3><div class="hp-ql hp-fns">${names}</div>` : '')
        + (townNames ? `<h3 class="hp-h3">${esc(P.lookTownFieldNames(town.length))}</h3><p class="hp-fns-town">${townNames}</p>` : '');
    return body ? section('look', P.sec.look, body) : '';
}

/** A person's pin of the house (data.houses[…].location); null none. */
export function housePersonPoint(data: StromData, house: TreeHouse): HouseMapPoint | null {
    const own = data.houses?.[house.id]?.location;
    return own ? { lat: own.lat, lng: own.lng } : null;
}

/** The house's point as its page shows it: a person's first, else the research's; null none. */
export function houseShownPoint(data: StromData, house: TreeHouse, research: HouseResearch | null): HouseMapPoint | null {
    return housePersonPoint(data, house)
        ?? (research?.location ? { lat: research.location.lat, lng: research.location.lon } : null);
}

/**
 * The house still wants a portrait (spec 145 T28 §4, drobnosti 18. 12.): none in the tree, or the view from above
 * alone (a map picture, not the house from the street or the research's picture). "Go through the town's houses"
 * and "Look up house portrait" go by it.
 */
export function houseWantsPortrait(data: StromData, house: TreeHouse): boolean {
    const user = data.houses?.[house.id];
    return !user?.portrait || user.portraitSource?.view === 'map';
}

/**
 * The houses "Go through the town's houses" visits (spec 145 T28 §4): every house given (all of a town, not only those
 * the filter shows) with a point and without a portrait, or with the view from above alone; in the Houses list's
 * order (`sort`), the houses below the threshold ("More houses") after, by number.
 */
export function houseWalkHouses(houses: readonly TreeHouse[], data: StromData,
    researchOf: (house: TreeHouse) => HouseResearch | null | undefined, sort: HousesSort = 'number', doneOf?: HouseDoneOf): TreeHouse[] {
    const need = houses.filter(h => houseWantsPortrait(data, h) && !!houseShownPoint(data, h, researchOf(h) ?? null));
    return [
        ...sortHouses(need.filter(h => h.overThreshold), sort, doneOf),
        ...sortHouses(need.filter(h => !h.overThreshold), sort === 'researched' ? sort : 'number', doneOf),
    ];
}

/**
 * The street view at the house (spec 145 T28 §2): Mapy.com (only at a point in Czechia or Slovakia, O1; it opens its
 * map there, its panorama is switched on by hand: no documented address opens it) and Google Street View at the
 * house's point; a house without a point: none. Links only, nothing is fetched.
 */
export function housePanoramaLinks(data: StromData, house: TreeHouse, research: HouseResearch | null, lang: Language): { id: string; label: string; url: string }[] {
    return housePanoramaLinksAt(houseShownPoint(data, house, research), lang);
}

/** The street view's links at a point (housePanoramaLinks; an output's: the location it may show, spec 145 T32). */
export function housePanoramaLinksAt(point: HouseMapPoint | null | undefined, lang: Language): { id: string; label: string; url: string }[] {
    if (!point) return [];
    const PT = getStringsForLang(lang).houses.portrait;
    const links = houseElsewhereLinks(point, lang);
    const ids = houseInCzSk(point) ? ['mapy', 'streetview'] : ['streetview'];
    return ids.map(id => links.find(l => l.id === id)).filter((l): l is NonNullable<typeof l> => !!l)
        .map(l => ({ ...l, label: l.id === 'mapy' ? PT.streetMapy : PT.streetGoogle }));
}

/**
 * The row of the street view's links (spec 145 T28 §2): "Street view: Mapy.com ↗ · Google ↗", each in a new window
 * without the referrer; `data-pano` says which one was opened (the snapshot's source). '' without links. The house's
 * page and the walk through a town's houses (§4) alike.
 */
export function houseStreetLinksHtml(links: readonly { id: string; label: string; url: string }[], lang: Language): string {
    if (!links.length) return '';
    const PT = getStringsForLang(lang).houses.portrait;
    return `<p class="hps-links"><span class="hps-l">${esc(PT.streetLabel)}</span>`
        + links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" data-pano="${esc(l.id)}"`
            + `${l.id === 'mapy' ? ` title="${esc(PT.mapyNote)}"` : ''}>${esc(l.label)} ↗</a>`)
            .join('<span class="hps-sep" aria-hidden="true">·</span>')
        + '</p>';
}

/**
 * The steps of a street snapshot for one system (spec 145 T28 §6): `{k:…}` a key, drawn as `<span class="kbd">`
 * (the text escaped first). `how` 'open' the list itself, 'closed' folded under "How it works" (`open`: unfolded by
 * a person, kept over a redraw). The house's page and the walk through a town's houses (§4) alike.
 */
export function houseStreetStepsHtml(os: ScreenshotOs, how: 'open' | 'closed', lang: Language, open = false): string {
    const PT = getStringsForLang(lang).houses.portrait;
    const steps = PT.streetSteps[os] ?? PT.streetSteps.other;
    const list = '<ol class="hps-steps">'
        + steps.map(t => `<li>${esc(t).replace(/\{k:([^}]+)\}/g, '<span class="kbd">$1</span>')}</li>`).join('')
        + '</ol>';
    if (how === 'open') return list;
    return `<details class="hps-how"${open ? ' open' : ''}><summary>${esc(PT.streetHow)}</summary>${list}</details>`;
}

/**
 * The street view under the header's facts (spec 145 T28 §2, N1): the row of links, the steps and "Paste
 * snapshot…" in the app with `opts.app.street` (a tree that can be changed, a house with a point); a house without a
 * point there the muted sentence pointing to the Map section (N5, only when the page has it). In a tree that cannot
 * be changed the links alone, in one followed live with the way out (T38). Nothing of it in the file.
 */
function houseStreetHtml(c: Ctx): string {
    const app = c.app ? c.opts.app : undefined;
    if (!app?.canEdit && !app?.street?.linksOnly) return '';
    const PT = c.H.portrait;
    const links = app.street ? housePanoramaLinks(c.data, c.house, c.research, c.lang) : [];
    if (app.street?.linksOnly) {
        if (!links.length) return '';
        const followed = app.street.linksOnly === 'followed' ? `<p class="hps-followed">${esc(PT.streetFollowed)} `
            + `<button type="button" class="link-button" data-hp-act="stop-following">${esc(getStringsForLang(c.lang).research.stop)}</button></p>` : '';
        return `<div class="hps" data-hps="links">${houseStreetLinksHtml(links, c.lang)}${followed}</div>`;
    }
    if (app.street && links.length) {
        const { how, os, howOpen } = app.street;
        return `<div class="hps" data-hps="${how}">${houseStreetLinksHtml(links, c.lang)}`
            + houseStreetStepsHtml(os, how, c.lang, !!howOpen)
            + `<div class="hps-acts"><button type="button" class="hp-mini" data-hp-act="street-paste">${esc(PT.streetPaste)}</button></div></div>`;
    }
    if (!c.hasMap || houseShownPoint(c.data, c.house, c.research)) return '';
    const N = PT.streetNoPoint;
    return `<p class="hps-none">${esc(N.before)}<a href="#${housePageSectionId('map')}" class="hps-none-a">${esc(N.link)}</a>${esc(N.after)}</p>`;
}

/**
 * The look-up of the portrait alone in The building, for a house the research has no other result of yet (spec 145
 * T15): its live search, or "Portrait not found" (the street view is under the header's facts, T28 §2). The app only.
 */
function portraitFindSection(c: Ctx): string {
    const html = portraitFindHtml(c);
    return html ? section('look', c.P.sec.look, html) : '';
}

function portraitFindHtml(c: Ctx): string {
    const find = c.app ? c.opts.app?.portraitFind : undefined;
    if (!find) return '';
    const PT = c.H.portrait;
    if (find.state) return `<p class="hp-note hp-look-find">${esc(find.state === 'running' ? PT.findRunning : PT.findQueued)}</p>`;
    const search = c.research?.pictureSearch;
    if (!search || search.found !== false || !houseWantsPortrait(c.data, c.house)) return '';
    const why = search.text?.trim().replace(/[.\s]+$/, '');
    // The street view is offered once, under the header's facts (spec 145 T28 §2), not here too.
    return `<div class="hp-look-nf"><p class="hp-note">${esc(why ? PT.notFoundWhy(why) : PT.notFound)}</p></div>`;
}

// ==================== THE STORY (spec 145 T4) ====================

/**
 * The story's text the page shows: the approved one or the draft (a new version beside an approved one only
 * through its notice in the app); in the file as houseStoryForOutput gives it: always, a draft as the story, left
 * out only by a bulk output's option when a living person appears in it (spec 145 T8).
 */
function shownStory(c: Ctx): HouseStoryText | null {
    const st = c.research?.story;
    if (!st || st.status === null) return null;
    return c.out ? houseStoryForOutput(c.research, c.opts.storyLiving === false ? c.privacy : null) : st;
}

const STORY_TASK_LIVE: readonly string[] = ['open', 'doing', 'parked', 'waiting'];

function storyHtml(c: Ctx): string {
    const st = c.research?.story;
    if (!st) return '';
    const { P } = c;
    const app = c.opts.app;
    const live = c.app && st.task && STORY_TASK_LIVE.includes(st.task.state)
        ? `<p class="hp-note hp-story-task">${esc(P.storyTask(st.task.state))}</p>` : '';
    if (st.status === null) return live ? section('story', P.sec.story, live) : '';
    const shown = shownStory(c);
    if (!shown) return '';
    // A draft is tagged in the app only, with Approve and Compare; a file prints it as the story (spec 145 T8).
    const draft = c.app && st.status === 'draft';
    const tag = draft ? `<span class="hp-story-tag">${esc(P.storyDraft)}</span>` : '';
    const nv = c.app && st.status === 'final' && st.draft
        ? `<div class="hp-story-nv" role="status"><span>${esc(P.storyNew(dayText(st.draft.at, c.lang) || undefined))}</span>${app?.storyCompareHtml ?? ''}</div>` : '';
    const title = shown.title ? `<h3 class="hp-story-title">${esc(shown.title)}</h3>` : '';
    const cites = citesHtml(c, shown.sources);
    const approve = draft && app?.storyApproveHtml ? `<div class="hp-acts">${app.storyApproveHtml}</div>` : '';
    const body = `${nv}<div class="hp-story${draft ? ' hp-story--draft' : ''}">${title}<div class="hp-story-prose pp-prose">${storyProseHtml(shown.text, { headingLevel: 4 })}</div>`
        + `${cites ? `<div class="hp-story-src">${cites}</div>` : ''}</div>${approve}${live}`;
    return section('story', P.sec.story, body, tag);
}

/** What of a list is not known as shown: a file, a book and a gift leave out a contradiction a person settled. */
const openUnknowns = (c: Ctx, list: readonly HouseUnknown[] | undefined): HouseUnknown[] =>
    (list ?? []).filter(u => !!c.app || !(u.against && u.settled));

/** The items of the section What is not known: the house's (its look's are in The building) and its town's. */
const sectionUnknowns = (c: Ctx): HouseUnknown[] =>
    [...openUnknowns(c, c.research?.unknown).filter(u => u.about !== 'look'), ...openUnknowns(c, c.research?.town?.unknown)];

function unknownHtml(c: Ctx): string {
    const list = sectionUnknowns(c);
    if (!list.length) return '';
    return section('unknown', c.P.sec.unknown, `<div class="hp-ql">${list.map(u => unknownRow(c, u)).join('')}</div>`);
}

/** The sources not gone through yet: the first three, the rest on request; the house's action under them (never a source's). */
function unpassedHtml(c: Ctx, u: NonNullable<HousePageApp['unpassed']>): string {
    const SHOWN = 3;
    const rows = (u.open ? u.rows : u.rows.slice(0, SHOWN)).map((s, i) =>
        `<div class="hp-ql-i"${i === SHOWN ? ' tabindex="-1"' : ''}><span class="hpp-t"${s.lang ? ` lang="${esc(s.lang)}"` : ''}>${esc(s.text)}</span><span class="hp-ql-s">${esc(s.meta)}</span></div>`).join('');
    const more = !u.open && u.rows.length > SHOWN
        ? `<button type="button" class="hp-reveal" data-hp-act="unpassed-more">${esc(c.H.loadMore(u.rows.length - SHOWN))}</button>` : '';
    const act = u.running ? `<p class="hp-note">${esc(c.P.unpassedRunning)}</p>` : u.actionHtml ? `<div class="hp-acts">${u.actionHtml}</div>` : '';
    return `<div class="hp-unpassed"><h3 class="hp-h3">${esc(c.P.unpassedTitle(u.region))}</h3><div class="hp-ql">${rows}</div>${more}${act}</div>`;
}

function passedHtml(c: Ctx): string {
    const r = c.research;
    if (!r) return '';
    const seen = new Set<string>();
    const passed = [...r.passed, ...(r.town?.passed ?? [])].filter(p => !seen.has(p.id) && seen.add(p.id));
    const archive = [...r.archiveOnly, ...(r.town?.archiveOnly ?? [])].filter(a => !seen.has(a.id) && seen.add(a.id));
    const left = c.app && c.opts.app?.unpassed?.rows.length ? unpassedHtml(c, c.opts.app.unpassed) : '';
    if (!passed.length && !archive.length && !left) return '';
    // What was read of a source and "nothing in evidence in what was read" stand in the research's own text (spec 208 K1).
    const passedRows = passed.map(p => {
        const sub = [p.found === false && !p.range ? c.P.foundNothing : '', p.at ? c.P.searched(dayText(p.at, c.lang) || p.at) : '']
            .filter(Boolean).join(' · ');
        const url = safeHttpUrl(p.url);
        const what = url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(p.what)} ↗</a>` : esc(p.what);
        return `<div class="hp-ql-i"><span>${what}</span>${sub ? `<span class="hp-ql-s">${esc(sub)}</span>` : ''}</div>`;
    }).join('');
    const archiveRows = archive.map(a => `<div class="hp-ql-i"><span>${esc(a.what)}</span>`
        + `<span class="hp-ql-s">${esc([a.archive, a.fond, a.signature].filter(Boolean).join(', '))}</span></div>`).join('');
    return section('passed', c.P.sec.passed,
        (passedRows ? `<div class="hp-ql">${passedRows}</div>` : '')
        + left
        + (archiveRows ? `<h3 class="hp-h3">${esc(c.P.sec.archiveOnly)}</h3><div class="hp-ql">${archiveRows}</div>` : ''));
}

/** Every source the research cites for the house, once, with the pages cited. */
function citedSources(c: Ctx): CitedSource[] {
    const r = c.research;
    if (!r) return [];
    const all: HouseSource[] = [
        ...r.numbers.flatMap(n => n.sources), ...timelineOf(c).flatMap(e => e.sources),
        ...holdersOf(c).flatMap(h => h.item.sources), ...residentsOf(c).flatMap(h => h.item.sources),
        ...(c.out && !c.out.location ? [] : r.location?.sources ?? []),
        ...(shownStory(c)?.sources ?? []),
    ];
    const map = new Map<string, CitedSource>();
    for (const s of all) {
        if ('url' in s) {
            const url = safeHttpUrl(s.url);
            if (url && !map.has(url)) map.set(url, { key: url, title: hostOf(url), url, pages: [] });
            continue;
        }
        const rec = sourceRecord(c, s.source);
        if (!rec) continue;
        const got = map.get(s.source) ?? map.set(s.source, { key: s.source, title: rec.title, url: rec.url, pages: [] }).get(s.source)!;
        if (s.page && !got.pages.includes(s.page)) got.pages.push(s.page);
    }
    return [...map.values()];
}

function materialHtml(c: Ctx, m: HouseMaterial): string {
    const H = c.H;
    const memory = m.kind === 'memory';
    const image = !memory && (/^image\//i.test(m.mime ?? '') || (!!m.file && /\.(png|jpe?g|gif|webp|heic|heif|tiff?|bmp)$/i.test(m.file)));
    const title = memory ? (m.title ? `${H.memoryTitle}: ${m.title}` : H.memoryTitle)
        : m.kind === 'own-research' ? H.ownResearch : (m.title || m.file || H.matKind.file);
    // A witness's name stays in the app (the file never names who told it).
    const who = memory ? [H.familyMemory, c.app ? (m.witness ? H.witnessBy(m.witness) : H.witnessNone) : ''] : [];
    // A photo with the house's frame (spec 188 §8, the app): "house frame" in its line, the preview aimed at the frame.
    const focus = image && c.app ? c.opts.app?.materialFocus?.(m) ?? null : null;
    const sub = [...who, dayText(m.at, c.lang), focus ? getStringsForLang(c.lang).materials.regions.frameOfHouse : ''].filter(Boolean).join(' · ');
    const kind = memory ? H.matKind.text : image ? H.matKind.photo : H.matKind.file;
    // A photo's small preview in the app (from the bridge by its SHA-256); the file names it only.
    const thumb = image && m.sha && c.app ? c.opts.app?.materialThumb?.(m.sha) ?? null : null;
    const img = thumb ? `<img class="hp-mat-img" src="${esc(thumb)}" alt="" loading="lazy"${focus ? ` style="object-position:${esc(focus)}"` : ''}>` : '';
    return `<div class="hp-mat${img ? ' hp-mat--img' : ''}">${img}<span class="hp-mat-t">${esc(title)}${sub ? `<span class="hp-mat-s">${esc(sub)}</span>` : ''}</span>`
        + `<span class="hp-mat-k">${esc(kind)}</span></div>`;
}

function sourcesHtml(c: Ctx): string {
    const cited = citedSources(c);
    const mats = c.research?.materials ?? [];
    const acts = c.app ? c.opts.app?.materialActionsHtml ?? '' : '';
    if (!cited.length && !mats.length && !acts) return '';
    const srcs = cited.length ? `<div class="hp-srcs">${cited.map((s, i) => `<div class="hp-sr" id="hp-src-${i + 1}"><b><span class="hp-sr-n">${i + 1}</span>${esc(s.title)}</b>`
        + (s.pages.length ? `<span class="hp-sr-s">${esc(s.pages.join(' · '))}</span>` : '')
        + (s.url ? `<span class="hp-sr-ref"><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(hostOf(s.url))} ↗</a></span>` : '')
        + '</div>').join('')}</div>` : '';
    // "Show in Materials ›" (spec 145 T9 §8): in the app only, beside the heading of materials there are.
    const link = c.app ? c.opts.app?.materialsLinkHtml ?? '' : '';
    const head = link ? `<div class="hp-h3-row"><h3 class="hp-h3">${esc(c.P.materials)}</h3>${link}</div>` : `<h3 class="hp-h3">${esc(c.P.materials)}</h3>`;
    const matList = mats.length ? `${head}<div class="hp-mats">${mats.map(m => materialHtml(c, m)).join('')}</div>` : '';
    return section('sources', c.P.sec.sources, srcs + matList + (acts ? `<div class="hp-acts">${acts}</div>` : ''));
}

/** The quiet sentence of a house without the research's result (with the action of §2 in the app). */
function noResultHtml(c: Ctx): string {
    const { P } = c;
    const text = c.opts.state === 'queued' || c.opts.state === 'running' ? P.queued : c.opts.research && c.app ? P.treeOnly : P.noResearch;
    return `<p class="hp-note">${esc(text)}</p>`;
}

function footerHtml(c: Ctx): string {
    if (c.app) return '';
    const d = c.opts.now;
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return `<footer class="pp-foot">${createdWithStromHtml(c.lang, formatFlexDate(iso, c.lang))}</footer>`;
}

// ==================== THE PAGE ====================

/**
 * The page's body: `<article class="pp hp">` with its sections. `research`
 * is the research's whole result of the house (null: none read, or no
 * research); `mode` 'file' filters it for outputs (houseOutputFilter).
 */
export function buildHousePage(data: StromData, house: TreeHouse, research: HouseResearch | null, mode: HousePageMode, opts: HousePageOptions): string {
    const c = makeCtx(data, house, research, mode, opts);
    // The story counts as a result only where the page shows it (a draft or a task in the app, the file's filter).
    const story = storyHtml(c);
    const result = hasResult(research && { ...research, unknown: openUnknowns(c, research.unknown) }) || !!story;
    const location = c.out ? c.out.location : houseShownPoint(data, house, research);
    const townGeo = data.places?.[house.townKey];
    // The app: what outputs do with the location (spec 145 T3, T10): shown, or hidden by hand.
    const forOutputs = c.app && location ? houseOutputFilter(house, research, data, opts.now, c.privacy).hidden.locationBy : null;
    const map = mapHtml({
        mode, lang: opts.lang, house: c.shown, research, location, layers: opts.layers ?? [],
        town: townGeo ? { lat: townGeo.lat, lng: townGeo.lon } : null,
        how: c.out ? undefined : data.houses?.[house.id]?.location?.how,
        canEdit: !!opts.app?.canEdit, hasResearch: !!opts.research,
        ...(c.out ? { shots: opts.mapShots ?? null, sure: c.out.locationSure } : {}),
        ...(c.app && location ? { outputs: { hidden: forOutputs === 'manual', canEdit: !!opts.app?.canEdit } } : {}),
    });
    c.hasMap = !!map;
    const parts = result
        ? [heroHtml(c), summaryHtml(c), story, numbersHtml(c), timelineHtml(c), peopleHtml(c), lookHtml(c),
            map ? section('map', c.P.sec.map, map) : '', unknownHtml(c), passedHtml(c), sourcesHtml(c)]
        : [heroHtml(c), summaryHtml(c), numbersHtml(c), timelineHtml(c), treeResidentsHtml(c), portraitFindSection(c),
            map ? section('map', c.P.sec.map, map) : '', noResultHtml(c)];
    return `<article class="pp hp" data-house="${esc(c.shown.id)}" lang="${esc(opts.lang)}">${parts.join('')}${footerHtml(c)}</article>`;
}

/** The sections on the page, in order (the contents: In brief first). */
export function housePageSections(body: string, lang: Language): HousePageSection[] {
    const P = getStringsForLang(lang).houses.page;
    return SECTION_KEYS.filter(k => body.includes(`id="${housePageSectionId(k)}"`))
        .map(k => ({ key: k, id: housePageSectionId(k), label: k === 'sum' ? P.sum : P.sec[k] }));
}

/** The file's contents beside the page: plain anchors, no script. */
function tocNavHtml(sections: readonly HousePageSection[], lang: Language): string {
    if (sections.length < 3) return '';
    const P = getStringsForLang(lang).personPage;
    return `<nav class="pp-toc" aria-label="${esc(P.toc)}"><div class="pp-toc-h">${esc(P.toc)}</div><ol>`
        + sections.map(s => `<li><a class="pp-toc-link sel-tab" data-sel-dir="side" href="#${esc(s.id)}"><span class="sel-l" data-label="${esc(s.label)}">${esc(s.label)}</span></a></li>`).join('')
        + '</ol></nav>';
}

/** "Bělokamen čp. 16 „U Prouzalů“" (the file's title; the name only where the file may show it). */
export function housePageTitle(data: StromData, house: TreeHouse, lang: Language): string {
    const name = data.houses?.[house.id]?.name ?? house.name;
    return name ? `${houseTitle(house)} ${quoted(name, lang)}` : houseTitle(house);
}

/** The whole saved file (K7.1): self-contained, the light page with its contents. */
export function buildHousePageDocument(data: StromData, house: TreeHouse, research: HouseResearch | null, opts: HousePageOptions & { fontCss?: string }): string {
    const names = opts.names ?? housePageNames(data, opts);
    const body = buildHousePage(data, house, research, 'file', { ...opts, names, app: undefined });
    const title = houseTitle(shownHouse(names, house));
    return personPageDocumentShell(opts.lang, title, body, opts.fontCss ?? '', tocNavHtml(housePageSections(body, opts.lang), opts.lang),
        { css: HOUSE_PAGE_FILE_TOKENS + HOUSE_PAGE_CSS });
}

/** "belokamen-cp-16.html"; `names`: the tree the file names people from (housePageNames). */
export function housePageFileName(tree: TreeHouse, names?: StromData): string {
    const house = names ? shownHouse(names, tree) : tree;
    return `${asciiSlug(`${house.ref.town} ${house.text}`) || 'house'}.html`;
}
