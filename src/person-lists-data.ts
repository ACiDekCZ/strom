/**
 * Lists of people as the tree stores them (spec 084, data version 22):
 * reading them back from any stored or imported tree, keeping them right when
 * people are deleted or merged, narrowing them for a part of the tree, and
 * the date a person came into the tree (Person.addedAt). No DOM, no lineage,
 * no strings: the data layer, the subtree export, the research link and the
 * importers use it. Evaluating a list (who is in it) is src/person-lists.ts.
 */

import type {
    CustomRule, HouseCondName, HouseHasWhat, ItemPeople, MediaCondName, MediaKindName, PersonId, PersonList, PersonListAlert, PersonListAlertPreset, PersonListAlertSymbol, PersonListNote, PersonListOrigin, PersonListProposed, PersonListRequest, PersonListRule, PersonListSort, RuleCond, RuleCondName, RuleGroup,
    RuleHasWhat, RuleNearEvent, RuleNode, RuleParamsMap, RulePeriod, RuleYears, StromData,
} from './types.js';
import { mergeListsIn, withFields } from './ged-lists.js';
import { AUTO_ITEM_SORT, isItemList, isPeopleList, peopleListsOf, sanitizeOtherList, type ItemList, type ItemListKind } from './list-kinds.js';
import { clipText, graphemes } from './text-clip.js';

/** The id of the ready-made "Added in the last 30 days" (spec 084 §8, Q3). */
export const ADDED30_ID = 'added30';
export const ADDED30_DAYS = 30;

export const PERSON_LIST_SORTS: readonly PersonListSort[] = ['old', 'gen', 'name', 'added', 'manual'];

function isObject(v: unknown): v is Record<string, unknown> {
    return !!v && typeof v === 'object' && !Array.isArray(v);
}

function ids(v: unknown): PersonId[] {
    if (!Array.isArray(v)) return [];
    const seen = new Set<string>();
    const out: PersonId[] = [];
    for (const x of v) {
        if (typeof x !== 'string' || !x || seen.has(x)) continue;
        seen.add(x);
        out.push(x as PersonId);
    }
    return out;
}

function generations(v: unknown): number | undefined {
    return typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.floor(v) : undefined;
}

function optName(v: unknown): string | undefined {
    return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

/** One stored rule as the app can use it, or null. */
export function sanitizePersonListRule(raw: unknown): PersonListRule | null {
    if (!isObject(raw)) return null;
    switch (raw.kind) {
        case 'rods': {
            const rodIds = Array.isArray(raw.rodIds) ? raw.rodIds.filter((x): x is string => typeof x === 'string' && x !== '') : [];
            return rodIds.length ? { kind: 'rods', rodIds: [...new Set(rodIds)] } : null;
        }
        case 'ancestors':
        case 'descendants': {
            if (typeof raw.personId !== 'string' || !raw.personId) return null;
            const rule: Extract<PersonListRule, { kind: 'ancestors' | 'descendants' }> = { kind: raw.kind, personId: raw.personId as PersonId };
            const g = generations(raw.generations);
            if (g !== undefined) rule.generations = g;
            const n = optName(raw.personName);
            if (n) rule.personName = n;
            return rule;
        }
        case 'line': {
            if (typeof raw.directionId !== 'string' || !raw.directionId) return null;
            const n = optName(raw.lineName);
            return n ? { kind: 'line', directionId: raw.directionId, lineName: n } : { kind: 'line', directionId: raw.directionId };
        }
        case 'tableFilter': {
            if (raw.rowType !== 'persons' && raw.rowType !== 'unions') return null;
            const filterRaw = isObject(raw.filter) ? raw.filter : {};
            const items = (Array.isArray(filterRaw.items) ? filterRaw.items : []).filter(isObject).map(i => ({ ...i }));
            const sort = (Array.isArray(raw.sort) ? raw.sort : [])
                .filter(isObject)
                .filter(s => typeof s.col === 'string' && s.col !== '')
                .map(s => ({ col: s.col as string, dir: (s.dir === -1 ? -1 : 1) as 1 | -1 }));
            return { kind: 'tableFilter', rowType: raw.rowType, filter: { op: 'and', items }, sort };
        }
        case 'added': {
            const days = typeof raw.days === 'number' && Number.isFinite(raw.days) && raw.days >= 1 ? Math.floor(raw.days) : null;
            return days ? { kind: 'added', days } : null;
        }
        default:
            return null;
    }
}

/**
 * Whether a list is worked out each time (automatic): a custom rule by its
 * `auto` (spec 136 D3; such a list is stored with `dynamic: false` for older
 * apps), else by `dynamic`.
 */
export function listIsAuto(list: PersonList): boolean {
    return list.custom ? list.custom.auto === true : !!list.dynamic;
}

/**
 * Whether a list of houses or files is kept by its rule, also by one only a newer app can read (`customUnknown`): this
 * app shows its last content, and nothing goes in or out by hand (the newer app would drop it).
 */
export function itemsByRule(list: PersonList): boolean {
    return listIsAuto(list) || (!list.custom && list.customUnknown?.auto === true);
}

// ---------------------------------------------------------------------------
// Custom rules (spec 136): read back as the app can use them
// ---------------------------------------------------------------------------

/** The deepest a custom rule may nest (the root = 1). */
const CUSTOM_MAX_DEPTH = 3;

const HAS_WHAT: readonly RuleHasWhat[] = [
    'birthDate', 'birthPlace', 'deathDate', 'deathPlace', 'photo', 'source',
    'parents', 'partner', 'children', 'story', 'note', 'material', 'conflict', 'openTask',
];
const NEAR_EVENTS: readonly RuleNearEvent[] = ['birth', 'death', 'marriage', 'residence'];

function str(v: unknown): string {
    return typeof v === 'string' ? v : '';
}

function int(v: unknown): number | undefined {
    return typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : undefined;
}

function depth(v: unknown): number | 'all' | undefined {
    if (v === 'all') return 'all';
    const n = int(v);
    return n !== undefined && n >= 0 ? n : undefined;
}

function years(raw: Record<string, unknown>): RuleYears {
    const y: RuleYears = {};
    const from = int(raw.from);
    const to = int(raw.to);
    if (from !== undefined) y.from = from;
    if (to !== undefined) y.to = to;
    return y;
}

function period(raw: Record<string, unknown>): RulePeriod | null {
    if (raw.hours === 24) return { hours: 24 };
    const days = int(raw.days);
    if (days !== undefined && days >= 1) return { days };
    if (typeof raw.since === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.since)) return { since: raw.since };
    return null;
}

function strings(v: unknown): string[] {
    return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x !== ''))] : [];
}

/** The years of a condition that may be without them. */
function optYears(raw: unknown): { years?: RuleYears } {
    const y = isObject(raw) ? years(raw) : {};
    return y.from !== undefined || y.to !== undefined ? { years: y } : {};
}

const HOUSE_COND_NAMES: ReadonlySet<string> = new Set<HouseCondName>([
    'hPeople', 'hMarriedIn', 'hHas', 'hHistory', 'hCount', 'hNear', 'hYears', 'hItem', 'hList', 'hText',
]);
const HOUSE_HAS_WHAT: readonly HouseHasWhat[] = ['portrait', 'location', 'story', 'research', 'name'];

/** A condition of a rule of a list of houses (spec 202). */
export function isHouseCondName(c: string): c is HouseCondName {
    return HOUSE_COND_NAMES.has(c);
}

const MEDIA_COND_NAMES: ReadonlySet<string> = new Set<MediaCondName>([
    'mPeople', 'mNoPerson', 'mHouse', 'mKind', 'mBatch', 'mYears', 'mAdded', 'mItem', 'mList', 'mText',
]);
const MEDIA_KINDS: readonly MediaKindName[] = ['photo', 'document', 'record', 'other', 'none', 'tree'];

/** A condition of a rule of a list of materials (spec 202). */
export function isMediaCondName(c: string): c is MediaCondName {
    return MEDIA_COND_NAMES.has(c);
}

function sanitizeItemPeople(raw: Record<string, unknown>): ItemPeople | null {
    switch (raw.by) {
        case 'rod': return { by: 'rod', rodIds: strings(raw.rodIds), rodName: str(raw.rodName) };
        case 'line': return { by: 'line', directionId: str(raw.directionId), lineName: str(raw.lineName) };
        case 'list': return { by: 'list', listId: str(raw.listId), listName: str(raw.listName) };
        case 'person': return { by: 'person', personId: str(raw.personId) as PersonId, personName: str(raw.personName) };
        default: return null;
    }
}

/** sanitizeCondParams of a condition about houses. */
function sanitizeHouseCond(c: HouseCondName, raw: Record<string, unknown>): RuleParamsMap[HouseCondName] | null {
    switch (c) {
        case 'hPeople': {
            const people = sanitizeItemPeople(raw);
            const min = int(raw.min);
            return people ? { ...people, ...(min !== undefined && min > 1 ? { min } : {}), ...optYears(raw.years) } : null;
        }
        case 'hMarriedIn': return optYears(raw.years);
        case 'hHas': return HOUSE_HAS_WHAT.includes(raw.what as HouseHasWhat) ? { have: raw.have !== false, what: raw.what as HouseHasWhat } : null;
        case 'hHistory': return {};
        case 'hCount': {
            const n = int(raw.n);
            if ((raw.what !== 'persons' && raw.what !== 'generations') || n === undefined || n < 0) return null;
            return { what: raw.what, cmp: raw.cmp === 'max' ? 'max' : 'min', n };
        }
        case 'hNear': {
            const km = typeof raw.km === 'number' && Number.isFinite(raw.km) && raw.km >= 0 ? raw.km : 0;
            return { placeKey: str(raw.placeKey), placeName: str(raw.placeName), km, ...(raw.below === true ? { below: true as const } : {}) };
        }
        case 'hYears': return years(raw);
        case 'hItem': return { house: str(raw.house), houseName: str(raw.houseName) };
        case 'hList': return { listId: str(raw.listId), listName: str(raw.listName) };
        case 'hText': return { query: str(raw.query) };
    }
}

/** sanitizeCondParams of a condition about files. */
function sanitizeMediaCond(c: MediaCondName, raw: Record<string, unknown>): RuleParamsMap[MediaCondName] | null {
    switch (c) {
        case 'mPeople': return sanitizeItemPeople(raw);
        case 'mNoPerson': return {};
        case 'mHouse':
            if (raw.by === 'any') return { by: 'any' };
            if (raw.by === 'house') return { by: 'house', house: str(raw.house), houseName: str(raw.houseName) };
            return raw.by === 'list' ? { by: 'list', listId: str(raw.listId), listName: str(raw.listName) } : null;
        case 'mKind': {
            // A kind this app does not know: without it the rule would give other files, so it is not read at all.
            const kinds = strings(raw.kinds);
            return kinds.every(k => (MEDIA_KINDS as readonly string[]).includes(k)) ? { kinds: kinds as MediaKindName[] } : null;
        }
        case 'mBatch': return { batch: str(raw.batch), batchName: str(raw.batchName) };
        case 'mYears': return years(raw);
        case 'mAdded': return period(raw);
        case 'mItem': {
            const sha = str(raw.sha).toLowerCase(), att = str(raw.att), file = str(raw.file);
            return { ...(sha ? { sha } : {}), ...(att ? { att } : {}), ...(file ? { file } : {}), name: str(raw.name) };
        }
        case 'mList': return { listId: str(raw.listId), listName: str(raw.listName) };
        case 'mText': return { query: str(raw.query) };
    }
}

/**
 * The parameters of one condition as the app can use them, or null when the
 * condition is unknown or its parameters cannot be read. A parameter still
 * "to fill in" (an empty person, place, list…) is kept: the condition then
 * counts as empty (incomplete or missing, §11).
 */
function sanitizeCondParams(c: RuleCondName, raw: Record<string, unknown>): RuleParamsMap[RuleCondName] | null {
    if (isHouseCondName(c)) return sanitizeHouseCond(c, raw);
    if (isMediaCondName(c)) return sanitizeMediaCond(c, raw);
    switch (c) {
        case 'family': {
            const up = depth(raw.up);
            const down = depth(raw.down);
            const via = raw.via === 'father' || raw.via === 'mother' ? raw.via : 'both';
            const width = raw.width === 'siblings' || raw.width === 'cousins' ? raw.width : 'line';
            const spouses = raw.spouses === 'spouses' || raw.spouses === 'families' ? raw.spouses : 'none';
            if (up === undefined || down === undefined) return null;
            const p: RuleParamsMap['family'] = { personId: str(raw.personId) as PersonId, personName: str(raw.personName), up, via, down, width, spouses };
            const cousins = depth(raw.cousins);
            if (width === 'cousins' && cousins !== undefined) p.cousins = cousins;
            if (raw.ring === 1 || raw.ring === 2 || raw.ring === 3 || raw.ring === 4 || raw.ring === 'all') p.ring = raw.ring;
            return p;
        }
        case 'ancestors':
        case 'descendants': {
            const p: RuleParamsMap['ancestors'] = { personId: str(raw.personId) as PersonId, personName: str(raw.personName) };
            const g = generations(raw.generations);
            if (g !== undefined) p.generations = g;
            return p;
        }
        case 'rod': return { rodIds: strings(raw.rodIds), rodName: str(raw.rodName) };
        case 'line': return { directionId: str(raw.directionId), lineName: str(raw.lineName) };
        case 'list': return { listId: str(raw.listId), listName: str(raw.listName) };
        case 'born': case 'died': case 'married': case 'livedIn': case 'deathAge': return years(raw);
        case 'alive': return raw.value === 'living' || raw.value === 'deceased' ? { value: raw.value } : null;
        case 'near': {
            const km = typeof raw.km === 'number' && Number.isFinite(raw.km) && raw.km >= 0 ? raw.km : 0;
            const events = strings(raw.events).filter((e): e is RuleNearEvent => (NEAR_EVENTS as readonly string[]).includes(e));
            const p: RuleParamsMap['near'] = { placeKey: str(raw.placeKey), placeName: str(raw.placeName), events, km };
            if (raw.below === true) p.below = true;
            return p;
        }
        case 'livedInHouse': {
            const p: RuleParamsMap['livedInHouse'] = { house: str(raw.house), houseName: str(raw.houseName) };
            const y = isObject(raw.years) ? years(raw.years) : null;
            if (y && (y.from !== undefined || y.to !== undefined)) p.years = y;
            return p;
        }
        case 'livedInHouseList': return { listId: str(raw.listId), listName: str(raw.listName), ...optYears(raw.years) };
        case 'hasHouse': return {};
        case 'livedInHistoryHouse': {
            const p: RuleParamsMap['livedInHistoryHouse'] = {};
            const y = isObject(raw.years) ? years(raw.years) : null;
            if (y && (y.from !== undefined || y.to !== undefined)) p.years = y;
            return p;
        }
        case 'marriedIntoHouse': {
            const p: RuleParamsMap['marriedIntoHouse'] = { house: str(raw.house), houseName: str(raw.houseName) };
            const y = isObject(raw.years) ? years(raw.years) : null;
            if (y && (y.from !== undefined || y.to !== undefined)) p.years = y;
            return p;
        }
        case 'gender': return raw.value === 'male' || raw.value === 'female' || raw.value === 'unknown' ? { value: raw.value } : null;
        case 'occupation': {
            const values = Array.isArray(raw.values) ? raw.values.filter((x): x is string => typeof x === 'string' && x !== '') : [];
            const labels = Array.isArray(raw.labels) ? raw.labels.map(x => str(x)) : [];
            return { values, labels: values.map((v, i) => labels[i] || v) };
        }
        case 'has': {
            const what = HAS_WHAT.includes(raw.what as RuleHasWhat) ? raw.what as RuleHasWhat : null;
            return what ? { have: raw.have !== false, what } : null;
        }
        case 'count': {
            const what = raw.what === 'children' || raw.what === 'marriages' || raw.what === 'sources' ? raw.what : null;
            const n = int(raw.n);
            return what && n !== undefined && n >= 0 ? { what, cmp: raw.cmp === 'max' ? 'max' : 'min', n } : null;
        }
        case 'text': {
            const where = raw.where === 'story' || raw.where === 'note' ? raw.where : 'both';
            return { query: str(raw.query), where };
        }
        case 'added':
        case 'changed': return period(raw);
        case 'tableFilter': {
            const rule = sanitizePersonListRule({ ...raw, kind: 'tableFilter' });
            if (!rule || rule.kind !== 'tableFilter') return null;
            return { viewName: str(raw.viewName), rowType: rule.rowType, filter: rule.filter, sort: rule.sort };
        }
    }
}

const COND_NAMES: ReadonlySet<string> = new Set<RuleCondName>([
    'family', 'ancestors', 'descendants', 'rod', 'line', 'list', 'born', 'died', 'married', 'livedIn', 'deathAge', 'alive',
    'near', 'gender', 'occupation', 'has', 'count', 'text', 'added', 'changed', 'tableFilter', 'livedInHouse',
    'hasHouse', 'livedInHistoryHouse', 'marriedIntoHouse', 'livedInHouseList',
]);

/** The conditions a rule of a list may have, by what the list is of; one of another kind is not readable there. */
const CONDS_OF: Readonly<Record<'people' | ItemListKind, ReadonlySet<string>>> = {
    people: COND_NAMES,
    houses: HOUSE_COND_NAMES,
    media: MEDIA_COND_NAMES,
};

function sanitizeNode(raw: unknown, level: number, known: ReadonlySet<string>): RuleNode | null {
    if (!isObject(raw)) return null;
    if (raw.t === 'group') {
        if (level > CUSTOM_MAX_DEPTH || !Array.isArray(raw.items)) return null;
        const items: RuleNode[] = [];
        for (const r of raw.items) {
            const n = sanitizeNode(r, level + 1, known);
            if (!n) return null;
            items.push(n);
        }
        const g: RuleGroup = { t: 'group', op: raw.op === 'any' ? 'any' : 'all', items };
        if (raw.not === true) g.not = true;
        return g;
    }
    if (raw.t !== 'cond' || typeof raw.c !== 'string' || !known.has(raw.c) || !isObject(raw.p)) return null;
    const c = raw.c as RuleCondName;
    const p = sanitizeCondParams(c, raw.p);
    if (!p) return null;
    const cond = { t: 'cond', c, p } as RuleCond;
    if (raw.not === true) cond.not = true;
    return cond;
}

/**
 * A stored custom rule as the app can use it, or null: version 1, the root a
 * group, at most 3 levels, every condition one the app knows with readable
 * parameters. A rule the app cannot read whole is not used at all (the list
 * stays fixed with its stored people) rather than used in part. `kind`: what
 * the list is of; a condition of another kind's rule cannot be read.
 */
export function sanitizeCustomRule(raw: unknown, kind: 'people' | ItemListKind = 'people'): (CustomRule & { auto: boolean }) | null {
    if (!isObject(raw) || raw.v !== 1) return null;
    const root = sanitizeNode(raw.root, 1, CONDS_OF[kind]);
    if (!root || root.t !== 'group') return null;
    return { v: 1, root, auto: raw.auto === true };
}

/** A stored origin of a list (spec 136 K1.10), or null. */
export function sanitizeListOrigin(raw: unknown): PersonListOrigin | null {
    if (!isObject(raw) || typeof raw.at !== 'string') return null;
    if (raw.by === 'template' && typeof raw.template === 'string' && raw.template) {
        return { by: 'template', template: raw.template, name: str(raw.name), at: raw.at };
    }
    if (raw.by === 'agent') {
        const agent = optName(raw.agent);
        return agent ? { by: 'agent', at: raw.at, agent } : { by: 'agent', at: raw.at };
    }
    return null;
}

// ---------------------------------------------------------------------------
// The highlight of a list (spec 189)
// ---------------------------------------------------------------------------

/** The longest note of a list and of a person in it (spec 189 §3). */
export const ALERT_NOTE_MAX = 500;
export const ALERT_PERSON_NOTE_MAX = 300;

export const ALERT_PRESETS: readonly PersonListAlertPreset[] = ['story', 'soldier', 'document', 'photo', 'house', 'verify', 'memory'];

/** The text cut to `max` user-perceived characters (never inside an emoji or a letter with its marks). */
export function clipGraphemes(text: string, max: number): string {
    if (text.length <= max) return text;
    const chars = graphemes(text);
    return chars.length <= max ? text : chars.slice(0, max).join('');
}

/** How many user-perceived characters the text has. */
export function graphemeCount(text: string): number {
    return graphemes(text).length;
}

/** A regional indicator (the letters of a flag emoji). */
export const FLAG_LETTER = /[\u{1F1E6}-\u{1F1FF}]/u;
const SHORT_TEXT = /^[\p{L}\p{N}]{1,3}$/u;

/**
 * A stored or typed emoji as kept: one grapheme with no letter or digit in it
 * and no flag, with U+FE0F after a lone symbol that has a text form; null when
 * it is none.
 */
export function cleanEmoji(raw: string): string | null {
    const v = raw.trim();
    if (!v || v.length > 32 || graphemeCount(v) !== 1 || FLAG_LETTER.test(v) || /[\p{L}\p{N}]/u.test(v) && !/\p{Extended_Pictographic}/u.test(v)) return null;
    if (!/\p{Extended_Pictographic}|\p{Emoji_Presentation}/u.test(v)) return null;
    // A single pictograph without its presentation selector gets one (shown as emoji, not as a text glyph).
    return [...v].length === 1 && !/\p{Emoji_Presentation}/u.test(v) ? v + '\uFE0F' : v;
}

/** A short text symbol as kept (1–3 letters or digits), else null. */
export function cleanShortText(raw: string): string | null {
    const v = raw.trim();
    return SHORT_TEXT.test(v) ? v : null;
}

function sanitizeAlertSymbol(raw: unknown): PersonListAlertSymbol {
    if (!isObject(raw) || typeof raw.v !== 'string') return null;
    if (raw.t === 'emoji') { const v = cleanEmoji(raw.v); return v ? { t: 'emoji', v } : null; }
    if (raw.t === 'text') { const v = cleanShortText(raw.v); return v ? { t: 'text', v } : null; }
    return null;
}

/** A note as kept: line ends as \n, no blank ends, cut to `max`; undefined when empty. */
export function cleanNote(raw: unknown, max: number): string | undefined {
    if (typeof raw !== 'string') return undefined;
    const v = clipGraphemes(raw.replace(/\r\n?/g, '\n').trim(), max).trim();
    return v || undefined;
}

/** A stored highlight as the app can use it, or null. */
export function sanitizePersonListAlert(raw: unknown): PersonListAlert | null {
    if (!isObject(raw)) return null;
    const where = isObject(raw.where) ? raw.where : {};
    const alert: PersonListAlert = {
        on: raw.on === true,
        symbol: sanitizeAlertSymbol(raw.symbol),
        where: { card: where.card !== false, table: where.table === true },
        gift: raw.gift === true,
    };
    if (ALERT_PRESETS.includes(raw.preset as PersonListAlertPreset)) alert.preset = raw.preset as PersonListAlertPreset;
    const note = cleanNote(raw.note, ALERT_NOTE_MAX);
    if (note) alert.note = note;
    return alert;
}

/** The notes of a fixed list's people: only its people, each once (the first wins), cut and without empty ones. */
export function sanitizePersonNotes(raw: unknown, people: readonly string[]): PersonListNote[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const inList = new Set(people);
    const seen = new Set<string>();
    const out: PersonListNote[] = [];
    for (const r of raw) {
        if (!isObject(r) || typeof r.person !== 'string' || !inList.has(r.person) || seen.has(r.person)) continue;
        const note = cleanNote(r.note, ALERT_PERSON_NOTE_MAX);
        if (!note) continue;
        seen.add(r.person);
        out.push({ person: r.person as PersonId, note });
    }
    return out.length ? out : undefined;
}

// ---------------------------------------------------------------------------
// A list from the agent (spec 190)
// ---------------------------------------------------------------------------

/** The longest brief of a list (the research's limit, as an instruction's: spec 190, 173 V1). */
export const LIST_REQUEST_MAX = 2000;
/** The most sources one proposed person names. */
export const PROPOSED_SOURCES_MAX = 20;
const TASK_REF = /^T\d{1,9}$/;
const SOURCE_REF = /^S\d{1,9}$/;

/** An ISO time as stored, else ''. */
function isoOrEmpty(v: unknown): string {
    return typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? v : '';
}

/** A brief's text as kept: NFC, line ends as \n, the ends trimmed, at most LIST_REQUEST_MAX characters; '' when none. */
export function cleanListRequestText(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    return clipText(raw.normalize('NFC').replace(/\r\n?/g, '\n').trim(), LIST_REQUEST_MAX).trim();
}

/** A stored brief as the app can use it (its text cut to 2 000 characters, `task` a T… only); undefined without a text. */
export function sanitizePersonListRequest(raw: unknown): PersonListRequest | undefined {
    if (!isObject(raw)) return undefined;
    const text = cleanListRequestText(raw.text);
    if (!text) return undefined;
    const out: PersonListRequest = { text, at: isoOrEmpty(raw.at) };
    if (typeof raw.task === 'string' && TASK_REF.test(raw.task)) out.task = raw.task;
    return out;
}

/**
 * The people the agent proposed (spec 190 §6): only a fixed list's people,
 * each once (the first wins), sources only S… (each once, at most 20), the
 * task a T… only; undefined when none is left.
 */
export function sanitizeProposed(raw: unknown, people: readonly string[]): PersonListProposed[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const inList = new Set(people);
    const seen = new Set<string>();
    const out: PersonListProposed[] = [];
    for (const r of raw) {
        if (!isObject(r) || typeof r.person !== 'string' || !inList.has(r.person) || seen.has(r.person)) continue;
        seen.add(r.person);
        const row: PersonListProposed = { person: r.person as PersonId, at: isoOrEmpty(r.at) };
        const sources = Array.isArray(r.sources)
            ? [...new Set(r.sources.filter((x): x is string => typeof x === 'string' && SOURCE_REF.test(x)))].slice(0, PROPOSED_SOURCES_MAX) : [];
        if (sources.length) row.sources = sources;
        if (typeof r.task === 'string' && TASK_REF.test(r.task)) row.task = r.task;
        out.push(row);
    }
    return out.length ? out : undefined;
}

/**
 * A list without what the agent's work keeps on it (spec 190 N2): no brief
 * and no proposed people — the list as a finished fixed one, for a gift, a
 * share and an output that protects the living (a backup keeps both).
 */
export function withoutAgentWork(list: PersonList): PersonList {
    if (list.request === undefined && list.proposed === undefined) return list;
    const { request: _request, proposed: _proposed, ...rest } = list;
    return rest;
}

/**
 * A list with its people's notes and proposed people right: none on an
 * automatic list, only of its people (after a change of its people or kind).
 * Its brief stays (an automatic list keeps it as text, spec 190 §11).
 */
export function withNotesFitted(list: PersonList): PersonList {
    if (!list.personNotes && !list.proposed) return list;
    const auto = listIsAuto(list);
    const notes = auto || !list.personNotes ? undefined : sanitizePersonNotes(list.personNotes, list.personIds ?? []);
    const proposed = auto || !list.proposed ? undefined : sanitizeProposed(list.proposed, list.personIds ?? []);
    if (notes?.length === list.personNotes?.length && proposed?.length === list.proposed?.length) return list;
    const next = { ...list };
    if (notes) next.personNotes = notes; else delete next.personNotes;
    if (proposed) next.proposed = proposed; else delete next.proposed;
    return next;
}

/** The fields of a list this app knows; any other one (a newer app's) is kept as it came (spec 189 D1). */
const LIST_KEYS: ReadonlySet<string> = new Set([
    'id', 'name', 'dynamic', 'rule', 'personIds', 'removed', 'sort', 'checklist', 'done', 'builtin', 'updated',
    'custom', 'customUnknown', 'origin', 'alert', 'personNotes', 'request', 'proposed',
]);

/**
 * A stored list of houses or files with its rule as the app can use it (spec 202), as sanitizePersonList does for
 * people: one it cannot read whole is kept as it came (`customUnknown`) and the list stays fixed with its items.
 */
function withItemRuleRead(list: ItemList): ItemList {
    const raw: unknown = list.custom !== undefined ? list.custom : list.customUnknown;
    if (raw === undefined) return list;
    const { custom: _custom, customUnknown: _unknown, ...rest } = list;
    const custom = sanitizeCustomRule(raw, list.kind);
    if (!custom) return { ...rest, ...(isObject(raw) ? { customUnknown: raw } : {}) } as ItemList;
    // An automatic list has no order made by hand.
    const sort = custom.auto && (rest.sort as string) === 'manual' ? AUTO_ITEM_SORT[list.kind] as PersonListSort : rest.sort;
    return { ...rest, sort, custom } as ItemList;
}

/** One stored list as the app can use it, or null (an automatic list without a usable rule is no list). */
export function sanitizePersonList(raw: unknown): PersonList | null {
    if (!isObject(raw)) return null;
    const { id } = raw;
    if (typeof id !== 'string' || !id) return null;
    // A list of houses, of files or of a newer app's kind (spec 191) is kept whole, by its own rules.
    if (!isPeopleList(raw)) {
        const other = sanitizeOtherList(raw);
        return other && isItemList(other) ? withItemRuleRead(other) : other;
    }
    const builtin = raw.builtin === 'added30' ? 'added30' as const : undefined;
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!name && !builtin) return null;
    // A custom rule (spec 136 D3) replaces the one-condition rule; it is stored with dynamic: false and its last people.
    // One this app cannot read whole is kept as it came (customUnknown, K1.8); a later app reads it back from there.
    const rawCustom = raw.custom !== undefined ? raw.custom : raw.customUnknown;
    const custom = rawCustom === undefined ? null : sanitizeCustomRule(rawCustom);
    const customUnknown = !custom && isObject(rawCustom) ? rawCustom : null;
    const rule = custom || raw.rule === undefined ? null : sanitizePersonListRule(raw.rule);
    const dynamic = !custom && raw.dynamic === true && !!rule;
    if (!custom && raw.dynamic === true && !rule) return null;
    const auto = dynamic || !!custom?.auto;
    const sort = PERSON_LIST_SORTS.includes(raw.sort as PersonListSort) ? raw.sort as PersonListSort : 'old';
    const list: PersonList = {
        id, name, dynamic,
        // A manual order belongs to a fixed list only.
        sort: auto && sort === 'manual' ? 'old' : sort,
        updated: typeof raw.updated === 'string' ? raw.updated : '',
    };
    if (rule) list.rule = rule;
    if (custom) list.custom = custom;
    if (customUnknown) list.customUnknown = customUnknown;
    if (!dynamic) {
        // A kept-up-to-date custom list keeps its last people too: what an older app shows.
        list.personIds = ids(raw.personIds);
        const removed = ids(raw.removed);
        if (removed.length && !auto) list.removed = removed;
    }
    if (raw.checklist === true && !auto) list.checklist = true;
    const done = ids(raw.done);
    if (done.length) list.done = done;
    if (builtin) list.builtin = builtin;
    const origin = raw.origin === undefined ? null : sanitizeListOrigin(raw.origin);
    if (origin) list.origin = origin;
    const alert = raw.alert === undefined ? null : sanitizePersonListAlert(raw.alert);
    if (alert) list.alert = alert;
    // A person's note belongs to a fixed list's person (spec 189 §3).
    const notes = auto ? undefined : sanitizePersonNotes(raw.personNotes, list.personIds ?? []);
    if (notes) list.personNotes = notes;
    // A list from the agent (spec 190): its brief stays on any list (an automatic one keeps it as text, §11);
    // the people it proposed belong to a fixed list's people only.
    const request = raw.request === undefined ? undefined : sanitizePersonListRequest(raw.request);
    if (request) list.request = request;
    const proposed = auto ? undefined : sanitizeProposed(raw.proposed, list.personIds ?? []);
    if (proposed) list.proposed = proposed;
    // A newer app's fields stay as they came and are written back (spec 189 D1): nothing it added is lost here.
    for (const [k, v] of Object.entries(raw)) {
        if (!LIST_KEYS.has(k) && v !== undefined && !k.startsWith('__')) (list as unknown as Record<string, unknown>)[k] = v;
    }
    return list;
}

/** The stored lists as the app can use them (one per id and per built-in, the first wins); undefined when none. */
export function sanitizePersonLists(raw: unknown): PersonList[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const seen = new Set<string>();
    const out: PersonList[] = [];
    for (const r of raw) {
        const l = sanitizePersonList(r);
        if (!l || seen.has(l.id) || (l.builtin && seen.has(`builtin:${l.builtin}`))) continue;
        seen.add(l.id);
        if (l.builtin) seen.add(`builtin:${l.builtin}`);
        out.push(l);
    }
    return out.length ? out : undefined;
}

/** The deleted ready-made lists; undefined when none. */
export function sanitizePersonListsDropped(raw: unknown): 'added30'[] | undefined {
    return Array.isArray(raw) && raw.includes('added30') ? ['added30'] : undefined;
}

/** A stored ISO time of Person.addedAt, or undefined. */
export function sanitizeAddedAt(raw: unknown): string | undefined {
    return typeof raw === 'string' && raw.length >= 10 && !Number.isNaN(Date.parse(raw)) ? raw : undefined;
}

// ---------------------------------------------------------------------------
// The ready-made list
// ---------------------------------------------------------------------------

/** The ready-made "Added in the last 30 days" as it is before anything changes it (not stored). */
export function builtinAdded30(): PersonList {
    return { id: ADDED30_ID, name: '', dynamic: true, rule: { kind: 'added', days: ADDED30_DAYS }, sort: 'added', builtin: 'added30', updated: '' };
}

/**
 * The tree's lists of people: the stored ones, and the ready-made "Added in the last
 * 30 days" while it is neither stored (changed) nor deleted (spec 084 Q3:
 * also for a new tree and after an import, never again once deleted). Lists of
 * houses and of files are not among them (spec 191; allListsOf has them all).
 */
export function personListsOf(data: Pick<StromData, 'personLists' | 'personListsDropped'>): PersonList[] {
    const stored = peopleListsOf(data.personLists) ?? [];
    if (stored.some(l => l.builtin === 'added30') || data.personListsDropped?.includes('added30')) return stored;
    return [builtinAdded30(), ...stored];
}

/** Every list of the tree, of any kind: what names and ids are unique among (spec 191). */
export function allListsOf(data: Pick<StromData, 'personLists' | 'personListsDropped'>): PersonList[] {
    const people = personListsOf(data);
    const others = (data.personLists ?? []).filter(l => !isPeopleList(l));
    return others.length ? [...people, ...others] : people;
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** A list's name as compared for uniqueness: without diacritics, case and extra spaces. */
export function foldListName(name: string): string {
    return name.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en').replace(/\s+/g, ' ').trim();
}

/** Whether another list (not `exceptId`) has this name; `shownName` gives a list's shown name (the ready-made one has none stored). */
export function isListNameTaken(lists: readonly PersonList[], name: string, exceptId?: string, shownName: (l: PersonList) => string = l => l.name): boolean {
    const f = foldListName(name);
    return !!f && lists.some(l => l.id !== exceptId && foldListName(shownName(l)) === f);
}

/** The name itself when free, else "{name} (2)" with the next free number (spec 084 §6). */
export function suggestListName(lists: readonly PersonList[], name: string, exceptId?: string, shownName: (l: PersonList) => string = l => l.name): string {
    const base = name.trim();
    if (!isListNameTaken(lists, base, exceptId, shownName)) return base;
    const stem = base.replace(/\s*\(\d+\)$/, '');
    for (let k = 2; ; k++) {
        const candidate = `${stem} (${k})`;
        if (!isListNameTaken(lists, candidate, exceptId, shownName)) return candidate;
    }
}

/** A new list id not used by the tree. */
export function newPersonListId(lists: readonly PersonList[]): string {
    const used = new Set(lists.map(l => l.id));
    for (;;) {
        const id = `pl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        if (!used.has(id)) return id;
    }
}

// ---------------------------------------------------------------------------
// Keeping lists right when people go
// ---------------------------------------------------------------------------

function without(arr: PersonId[] | undefined, id: PersonId): PersonId[] | undefined {
    if (!arr?.includes(id)) return arr;
    const out = arr.filter(x => x !== id);
    return out.length ? out : undefined;
}

/**
 * A deleted person leaves every list (its people, the taken out, the done).
 * Returns how many lists had the person among their people (for the toast
 * "also removed from k lists"). Mutates `data.personLists`.
 */
export function onPersonDeleted(data: StromData, id: PersonId): number {
    let k = 0;
    if (!data.personLists?.length) return 0;
    data.personLists = data.personLists.map(l => {
        if (!isPeopleList(l)) return l;
        const inPeople = !!l.personIds?.includes(id);
        const inOther = inPeople || !!l.removed?.includes(id) || !!l.done?.includes(id) || !!l.personNotes?.some(n => n.person === id)
            || !!l.proposed?.some(p => p.person === id);
        if (!inOther) return l;
        if (inPeople) k++;
        const next: PersonList = { ...l };
        if (l.personIds) next.personIds = l.personIds.filter(x => x !== id);
        const removed = without(l.removed, id);
        if (removed) next.removed = removed; else delete next.removed;
        const done = without(l.done, id);
        if (done) next.done = done; else delete next.done;
        // The person's note goes with the person (spec 189 §18).
        const notes = l.personNotes?.filter(n => n.person !== id);
        if (notes?.length) next.personNotes = notes; else delete next.personNotes;
        // So does the agent's proposal of the person (spec 190).
        const proposed = l.proposed?.filter(p => p.person !== id);
        if (proposed?.length) next.proposed = proposed; else delete next.proposed;
        return next;
    });
    return k;
}

/** How many highlighting lists (switched on) have the person among their people (the delete toast, spec 189 §18). */
export function alertListsWithPerson(data: Pick<StromData, 'personLists'>, id: PersonId): number {
    return (data.personLists ?? []).filter(l => isPeopleList(l) && l.alert?.on && !!l.personIds?.includes(id) && !listIsAuto(l)).length;
}

/** A custom rule with the conditions naming `removeId` naming `keepId` (a merge), or null when none names it. */
export function customWithPersonMerged(root: RuleGroup, removeId: PersonId, keepId: PersonId): RuleGroup | null {
    let changed = false;
    const walk = (node: RuleNode): RuleNode => {
        if (node.t === 'group') return { ...node, items: node.items.map(walk) };
        if ((node.c === 'family' || node.c === 'ancestors' || node.c === 'descendants' || ((node.c === 'hPeople' || node.c === 'mPeople') && node.p.by === 'person'))
            && (node.p as { personId: PersonId }).personId === removeId) {
            changed = true;
            return { ...node, p: { ...node.p, personId: keepId } } as RuleCond;
        }
        return node;
    };
    const out = walk(root) as RuleGroup;
    return changed ? out : null;
}

/**
 * Two people merged into `keepId` (spec 084 §7): the removed person's place
 * passes to the kept one; with both in a list the earlier position stays; the
 * result is done when either was, taken out only when both were. A rule's
 * person follows too (a custom rule's every condition naming the person).
 * Mutates `data.personLists`.
 */
export function onPersonsMerged(data: StromData, keepId: PersonId, removeId: PersonId): void {
    if (!data.personLists?.length || keepId === removeId) return;
    data.personLists = data.personLists.map(l => {
        const customRoot = l.custom ? customWithPersonMerged(l.custom.root, removeId, keepId) : null;
        // A list of houses or files has the person in its rule only (spec 202).
        if (!isPeopleList(l)) return customRoot && l.custom ? { ...l, custom: { ...l.custom, root: customRoot } } : l;
        const touches = l.personIds?.includes(removeId) || l.removed?.includes(removeId) || l.done?.includes(removeId)
            || l.personNotes?.some(n => n.person === removeId) || l.proposed?.some(p => p.person === removeId)
            || ((l.rule?.kind === 'ancestors' || l.rule?.kind === 'descendants') && l.rule.personId === removeId)
            || !!customRoot;
        if (!touches) return l;
        const next: PersonList = { ...l };
        if (l.personIds) {
            const out: PersonId[] = [];
            for (const x of l.personIds) {
                const y = x === removeId ? keepId : x;
                if (!out.includes(y)) out.push(y);
            }
            next.personIds = out;
        }
        const wasRemoved = (x: PersonId) => !!l.removed?.includes(x);
        if (l.removed) {
            const both = wasRemoved(keepId) && wasRemoved(removeId);
            const r = l.removed.filter(x => x !== removeId && (x !== keepId || both));
            if (r.length) next.removed = r; else delete next.removed;
        }
        if (l.done) {
            const d: PersonId[] = [];
            for (const x of l.done) {
                const y = x === removeId ? keepId : x;
                if (!d.includes(y)) d.push(y);
            }
            next.done = d;
        }
        if ((l.rule?.kind === 'ancestors' || l.rule?.kind === 'descendants') && l.rule.personId === removeId) {
            next.rule = { ...l.rule, personId: keepId };
        }
        if (customRoot && l.custom) next.custom = { ...l.custom, root: customRoot };
        if (l.personNotes) {
            // The removed person's note passes to the kept one; both with one: joined by a line "—" (spec 189 §18).
            const keep = l.personNotes.find(n => n.person === keepId);
            const gone = l.personNotes.find(n => n.person === removeId);
            const notes = l.personNotes.filter(n => n.person !== removeId && n.person !== keepId);
            const note = keep && gone ? `${keep.note}\n—\n${gone.note}` : (keep ?? gone)?.note;
            if (note) {
                const at = l.personNotes.findIndex(n => n.person === keepId || n.person === removeId);
                notes.splice(Math.min(at, notes.length), 0, { person: keepId, note });
            }
            if (notes.length) next.personNotes = notes; else delete next.personNotes;
        }
        if (l.proposed) next.proposed = mergedProposed(l.proposed, keepId, removeId, l.personIds ?? []);
        if (!next.proposed?.length) delete next.proposed;
        return next;
    });
}

/**
 * The agent's proposals after a merge into `keepId` (spec 190): the removed
 * person's passes to the kept one at the earlier place; both proposed: one
 * row, their sources joined, the earlier time, the kept one's task (else the
 * removed one's). One of the two confirmed in the list (in it, not proposed):
 * the merged person is confirmed.
 */
function mergedProposed(rows: readonly PersonListProposed[], keepId: PersonId, removeId: PersonId, people: readonly PersonId[]): PersonListProposed[] {
    const keep = rows.find(p => p.person === keepId);
    const gone = rows.find(p => p.person === removeId);
    const out = rows.filter(p => p.person !== keepId && p.person !== removeId);
    const confirmed = (id: PersonId, row: PersonListProposed | undefined) => !row && people.includes(id);
    if ((!keep && !gone) || confirmed(keepId, keep) || confirmed(removeId, gone)) return out;
    const at = rows.findIndex(p => p.person === keepId || p.person === removeId);
    const row: PersonListProposed = keep ? { ...keep } : { ...gone!, person: keepId };
    if (keep && gone) {
        const sources = [...new Set([...(keep.sources ?? []), ...(gone.sources ?? [])])].slice(0, PROPOSED_SOURCES_MAX);
        if (sources.length) row.sources = sources;
        const times = [keep.at, gone.at].filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b));
        row.at = times[0] ?? '';
        if (!row.task && gone.task) row.task = gone.task;
    }
    out.splice(Math.min(at, out.length), 0, row);
    return out;
}

/**
 * The lists for a part of the tree (a subtree export, spec 084 §7): a fixed
 * list keeps the people of the part (none left = no list), its taken-out and
 * done narrow the same way; an automatic list stays as it is (its rule works
 * on whatever the part has). A list of another kind is narrowed by `other`
 * (item-lists.ts itemListWithin); without it, it does not go along.
 */
export function subsetForSubtree(lists: readonly PersonList[] | undefined, keep: ReadonlySet<string>,
    other: (list: PersonList) => PersonList | null = () => null): PersonList[] | undefined {
    if (!lists?.length) return undefined;
    const out: PersonList[] = [];
    for (const l of lists) {
        if (!isPeopleList(l)) {
            const part = other(l);
            if (part) out.push(part);
            continue;
        }
        const next: PersonList = structuredClone(l);
        if (l.done) {
            const done = l.done.filter(id => keep.has(id));
            if (done.length) next.done = done; else delete next.done;
        }
        // No one left behind stays in the list's own data (an automatic list's kept order or removed people too).
        const removed = (l.removed ?? []).filter(id => keep.has(id));
        if (removed.length) next.removed = removed; else delete next.removed;
        const personIds = (l.personIds ?? []).filter(id => keep.has(id));
        if (!l.dynamic && !l.custom?.auto && !personIds.length) continue;
        if (personIds.length) next.personIds = personIds; else delete next.personIds;
        // The notes of people left out do not go along (spec 189).
        const notes = (l.personNotes ?? []).filter(n => keep.has(n.person));
        if (notes.length) next.personNotes = notes; else delete next.personNotes;
        // Nor the agent's proposals of them (spec 190).
        const proposed = (l.proposed ?? []).filter(p => keep.has(p.person));
        if (proposed.length) next.proposed = proposed; else delete next.proposed;
        out.push(next);
    }
    return out.length ? out : undefined;
}

// ---------------------------------------------------------------------------
// When a person came into the tree
// ---------------------------------------------------------------------------

/**
 * Writes `at` as Person.addedAt of the given people (all when `only` is
 * absent) that have none; placeholders get none. Returns `data` (mutated).
 */
export function stampAddedAt(data: StromData, at: string, only?: Iterable<string>): StromData {
    const pick = only ? [...only] : Object.keys(data.persons);
    for (const id of pick) {
        const p = data.persons[id as PersonId];
        if (!p || p.isPlaceholder || p.addedAt) continue;
        p.addedAt = at;
    }
    return data;
}

function sameValue(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
    if (Array.isArray(a)) {
        if (!Array.isArray(b) || a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false;
        return true;
    }
    if (Array.isArray(b)) return false;
    const ra = a as Record<string, unknown>;
    const rb = b as Record<string, unknown>;
    let na = 0;
    for (const k in ra) {
        if (ra[k] === undefined) continue;
        na++;
        if (!sameValue(ra[k], rb[k])) return false;
    }
    let nb = 0;
    for (const k in rb) if (rb[k] !== undefined) nb++;
    return na === nb;
}

/** Two states of a person the same but for the time of the last change. */
function samePerson(a: object, b: object): boolean {
    const ra = a as Record<string, unknown>;
    const rb = b as Record<string, unknown>;
    let na = 0;
    for (const k in ra) {
        if (k === 'changedAt' || ra[k] === undefined) continue;
        na++;
        if (!sameValue(ra[k], rb[k])) return false;
    }
    let nb = 0;
    for (const k in rb) if (k !== 'changedAt' && rb[k] !== undefined) nb++;
    return na === nb;
}

/**
 * Writes `at` as Person.changedAt (spec 136 D4) of every person of `after`
 * who was in `before` and differs from it there (their data, events,
 * citations, parents) or whose union changed (both partners). People new in
 * `after` get none (their time is addedAt); placeholders get none. Returns
 * how many were stamped; mutates `after`.
 */
export function stampChangedAt(before: StromData, after: StromData, at: string): number {
    const hit = new Set<PersonId>();
    for (const [id, p] of Object.entries(after.persons ?? {})) {
        const old = before.persons?.[id as PersonId];
        if (!p || !old || p.isPlaceholder || p === old) continue;
        if (!samePerson(old, p)) hit.add(id as PersonId);
    }
    const unions = new Set([...Object.keys(before.partnerships ?? {}), ...Object.keys(after.partnerships ?? {})]);
    for (const id of unions) {
        const a = before.partnerships?.[id as keyof StromData['partnerships']];
        const b = after.partnerships?.[id as keyof StromData['partnerships']];
        if (a === b || (a && b && sameValue(a, b))) continue;
        for (const u of [a, b]) if (u) { hit.add(u.person1Id); hit.add(u.person2Id); }
    }
    let n = 0;
    for (const id of hit) {
        const p = after.persons?.[id];
        if (!p || p.isPlaceholder || !before.persons?.[id]) continue;
        p.changedAt = at;
        n++;
    }
    return n;
}

/**
 * A step that puts people back as they were in an `earlier` state (the undo
 * of a merge, with its backup "Before merge"), after stampChangedAt(current,
 * next): each person the step stamped who is again as in `earlier` (all but
 * the time, their unions too) gets back the time of their last change of
 * `earlier` (none when it had none), as the Undo button gives it back.
 * Returns how many; mutates `next`.
 */
export function restoreChangedAt(next: StromData, current: StromData, earlier: StromData): number {
    const sameUnion = (id: string): boolean => {
        const a = next.partnerships?.[id as keyof StromData['partnerships']];
        const b = earlier.partnerships?.[id as keyof StromData['partnerships']];
        return a === b || (!!a && !!b && sameValue(a, b));
    };
    let n = 0;
    for (const [id, p] of Object.entries(next.persons ?? {})) {
        const now = current.persons?.[id as PersonId];
        const was = earlier.persons?.[id as PersonId];
        if (!p || !now || !was || p.isPlaceholder || p.changedAt === now.changedAt || !samePerson(was, p)) continue;
        if (![...p.partnerships ?? [], ...was.partnerships ?? []].every(sameUnion)) continue;
        if (was.changedAt) p.changedAt = was.changedAt; else delete p.changedAt;
        n++;
    }
    return n;
}

/**
 * An addedAt value in ms: a full ISO time as it is, a bare day (a GEDCOM
 * import's) as that day's local midnight; NaN when it is no time.
 */
export function addedTime(v: string | undefined): number {
    if (!v) return NaN;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : Date.parse(v);
}

/** The earlier of two addedAt values (a merge keeps the earlier one); undefined when neither. */
export function earlierAddedAt(a: string | undefined, b: string | undefined): string | undefined {
    if (!a) return b;
    if (!b) return a;
    return addedTime(a) <= addedTime(b) ? a : b;
}

/**
 * A version the research sends (spec 084 §8): the lists are the tree's own
 * (custom rules and origins with them, spec 136) unless the version carries
 * them (spec 168 U3: then merged item by item, src/ged-lists.ts), and so are the date a person came into the tree and
 * the date of their last change; a person new to the tree gets the research's own date
 * (`research.added`) or `now`. `next` must already carry the previous ids
 * (stabilizeIds). Returns a new object; `next` is not changed.
 */
export function keepPersonListData(next: StromData, previous: StromData, now: string): StromData {
    // A version that carries the lists (its `_STROM_LISTS` mark, spec 168 U3): merged item by item; else the tree's own kept.
    const out: StromData = withFields({ ...next }, mergeListsIn(next, previous));
    let persons: StromData['persons'] | null = null;
    for (const [id, p] of Object.entries(next.persons ?? {})) {
        if (!p || p.isPlaceholder) continue;
        const old = previous.persons?.[id as PersonId];
        // A person the tree had keeps its own date (none = earlier); a new one gets the research's or now.
        const at = old ? old.addedAt : p.addedAt ?? sanitizeAddedAt(p.research?.added) ?? now;
        // The last change (spec 136 D4) is the tree's own too: the research's GEDCOM does not carry it.
        const changed = p.changedAt ?? old?.changedAt;
        if (at === p.addedAt && changed === p.changedAt) continue;
        persons ??= { ...next.persons };
        const copy = { ...p };
        if (at) copy.addedAt = at; else delete copy.addedAt;
        if (changed) copy.changedAt = changed;
        persons[id as PersonId] = copy;
    }
    if (persons) out.persons = persons;
    // The last merge of a research's version that reads the header's marks (spec 168 U3): they go with it.
    delete out.appRecordsIn;
    return out;
}

/** A whole tree the research brings as a new tree: every person gets the research's date or `now`. Mutates `data`. */
export function stampResearchTree(data: StromData, now: string): StromData {
    for (const p of Object.values(data.persons ?? {})) {
        if (!p || p.isPlaceholder || p.addedAt) continue;
        p.addedAt = sanitizeAddedAt(p.research?.added) ?? now;
    }
    return data;
}
