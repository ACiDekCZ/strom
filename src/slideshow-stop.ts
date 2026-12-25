/**
 * What a stop of the slideshow may say (spec 056 §5–§7): a WHITELIST. A stop
 * is built only of the fields named here, so nothing the research works with
 * ever reaches the family screen: no notes, citations, archive references,
 * hypotheses, ids, file names or statuses; a fact marked as a lead or only
 * possible is left out without a question mark. A new field of the tree is
 * not shown until somebody adds it here.
 *
 * With the living left out a text somebody wrote (a story, a title, a house's
 * name, a place) names them as every protected output does (`say`,
 * living-texts.ts); the tree itself is never changed.
 *
 * Pure: reads the tree, draws nothing. The sentence made of a person's facts
 * is slideshow-sentence.ts, the times slideshow-tempo.ts.
 */

import type { Attachment, FactStatus, HouseId, Person, PersonId, Partnership, StromData } from './types.js';
import type { HouseResearch } from './house-bridge.js';
import { houseLocationOk } from './house-bridge.js';
import { slideshowFile, type SlideshowFiles, type SlideshowGeneration, type SlideshowItem, type SlideshowKind, type SlideshowLiving } from './slideshow-items.js';
import { zoomFaces, type FrameBox } from './slideshow-photo.js';
import { peopleOfFile } from './file-people.js';
import { cardOccupation } from './card-fields.js';
import { shownCitationsOn } from './citation-order.js';
import { ageBetween, parseFlexDate, readableYear, yearOf } from './dates.js';
import { excerptImageUrl } from './excerpts.js';
import { parseGedcomDate } from './gedcom-date-read.js';
import { collectHouses, houseLabel, houseTitle, type TreeHouse } from './houses.js';
import { findRelationship } from './kinship.js';
import { geoOfKey } from './live-follow-map.js';
import { livingTextScrub } from './living-texts.js';
import { marriagesInOrder } from './marriage-order.js';
import { materialDate } from './materials.js';
import { treeMedia } from './media.js';
import { PARTNERSHIP_CITATION_FIELDS } from './model-values.js';
import { shownName } from './person-name.js';
import { clampRegion, regionOrder } from './photo-regions.js';
import { compareHouses, placeKey, townOfPlace } from './places.js';
import { graphemes } from './text-clip.js';
import { deathAgeOf } from './tree-overview.js';
import { getStringsForLang, type Language } from './strings.js';

export type SlideshowSex = 'f' | 'm' | 'u';

// ==================== DETAILS ====================

/** What can be switched on and off in the dialog, by kind, in its order. */
export const SLIDESHOW_DETAILS = {
    persons: ['yearsPlaces', 'occupation', 'partnerChildren', 'story', 'relationship', 'house', 'birthMap', 'morePhotos', 'registerEntry', 'timeline'],
    houses: ['whoLived', 'period', 'bornHere', 'oldNumbers', 'houseStory'],
    photos: ['date', 'faceNames', 'faceZoom', 'ages', 'house', 'yearCards'],
} as const satisfies Record<SlideshowKind, readonly string[]>;

export type SlideshowDetail = typeof SLIDESHOW_DETAILS[SlideshowKind][number];

/** What is on until somebody chooses otherwise: the calm form. */
export const SLIDESHOW_DEFAULT_DETAILS: Readonly<Record<SlideshowKind, readonly SlideshowDetail[]>> = {
    persons: ['yearsPlaces', 'occupation', 'partnerChildren', 'story'],
    houses: ['whoLived', 'period'],
    photos: ['date'],
};

// ==================== CONTEXT ====================

/** What every stop of one show shares, worked out once (stopContext). */
export interface StopContext {
    data: StromData;
    lang: Language;
    /** The details switched on. */
    details: ReadonlySet<string>;
    living: SlideshowLiving;
    livingIds: ReadonlySet<PersonId>;
    /** The tree's default person, whom the relationship is told to. */
    homeId?: PersonId | null;
    /** What the research knows of the files (photos). */
    files?: SlideshowFiles;
    houses(): readonly TreeHouse[];
    /** Refs of facts (PlaceFact.ref) marked as a lead or only possible. */
    unsureRefs(): ReadonlySet<string>;
    /** The pictures of each person. */
    pictures(): ReadonlyMap<PersonId, readonly Attachment[]>;
    /** The sources whose entry names, as far as the tree knows, a living person. */
    livingSources(): ReadonlySet<string>;
    /** A text with the living named as an output that leaves them out names them (say() asks only then). */
    withoutLiving(text: string): string;
}

export function stopContext(data: StromData, opts: {
    lang: Language; details: Iterable<string>; living: SlideshowLiving; livingIds: ReadonlySet<PersonId>;
    homeId?: PersonId | null; houses?: readonly TreeHouse[]; files?: SlideshowFiles;
}): StopContext {
    let houses = opts.houses;
    let refs: Set<string> | undefined;
    let pictures: Map<PersonId, Attachment[]> | undefined;
    let livingSources: Set<string> | undefined;
    let scrub: ((text: string) => string) | undefined;
    const said = new Map<string, string>();
    return {
        data, lang: opts.lang, details: new Set(opts.details), living: opts.living, livingIds: opts.livingIds, homeId: opts.homeId, files: opts.files,
        houses: () => houses ??= collectHouses(data),
        unsureRefs: () => refs ??= unsureFactRefs(data),
        pictures: () => pictures ??= picturesByPerson(data),
        livingSources: () => livingSources ??= sourcesNamingLiving(data, opts.livingIds),
        withoutLiving: text => {
            let out = said.get(text);
            if (out === undefined) said.set(text, out = (scrub ??= livingScrub(data, opts.livingIds, opts.lang))(text));
            return out;
        },
    };
}

/** The rules of the protected outputs (living-texts.ts) over the tree without the living. */
function livingScrub(data: StromData, livingIds: ReadonlySet<PersonId>, lang: Language): (text: string) => string {
    if (!livingIds.size) return text => text;
    const persons = Object.fromEntries(Object.entries(data.persons).filter(([id]) => !livingIds.has(id as PersonId))) as StromData['persons'];
    return livingTextScrub({ ...data, persons }, data, getStringsForLang(lang).giftTree.trace.omitted)?.free ?? (text => text);
}

/** A text of the tree as the show may say it: with the living left out it names none of them. */
export function say(ctx: StopContext, text: string): string {
    return text && ctx.living === 'omit' ? ctx.withoutLiving(text) : text;
}

/** The same show with other details (the shared work is kept). */
export function withDetails(ctx: StopContext, details: Iterable<string>): StopContext {
    return { ...ctx, details: new Set(details) };
}

// ==================== WHAT IS SURE ====================

/** A fact the show may tell: not a lead and not only possible (no status = the person's own entry). */
export function isTold(status: FactStatus | undefined): boolean {
    return status !== 'lead' && status !== 'possible';
}

function unsureFactRefs(data: StromData): Set<string> {
    const out = new Set<string>();
    for (const p of Object.values(data.persons)) {
        if (!isTold(p.birthStatus)) out.add(`birth:${p.id}`);
        if (!isTold(p.deathStatus)) out.add(`death:${p.id}`);
        for (const e of p.events ?? []) if (!isTold(e.status)) out.add(`event:${e.id}`);
    }
    for (const u of Object.values(data.partnerships)) {
        if (!isTold(u.startStatus)) out.add(`wedding:${u.id}`);
        if (!isTold(u.endStatus)) out.add(`divorce:${u.id}`);
        for (const e of u.events ?? []) if (!isTold(e.status)) out.add(`coupleEvent:${e.id}`);
    }
    return out;
}

/** The person with only the facts the show may tell: the same reading as elsewhere (deathAgeOf, cardOccupation), fed nothing else. */
function toldPerson(p: Person): Person {
    const out: Person = { ...p, events: (p.events ?? []).filter(e => isTold(e.status)) };
    if (!isTold(p.birthStatus)) { delete out.birthDate; delete out.birthPlace; }
    if (!isTold(p.deathStatus)) { delete out.deathDate; delete out.deathPlace; delete out.deathAge; }
    return out;
}

/** Marks of the research's records in a text (person, source, evidence, family numbers), a link or a bracketed note. */
const WORK_TEXT = /\b[PSEF]\d+\b|\[|\]|https?:|www\./;
/** An archive reference in a file's title ("sign. 12", "inv. č. 5", "fol. 23"). */
const REFERENCE_TEXT = /(?:^|[^\p{L}])(?:sign|sygn|inv|fol|kart|fond)\.?\s*(?:č\.|nr\.|no\.)?\s*\d/iu;

/** A one-line value of the tree as the show says it; '' when it carries working marks. */
function plainLine(text: string | undefined): string {
    const line = (text ?? '').trim().split(/\r?\n/)[0].trim();
    return WORK_TEXT.test(line) ? '' : line;
}

// ==================== STORY ====================

const STORY_SENTENCES = 2;
/** A text without full stops never fills the screen. */
const STORY_MAX = 420;
/** A full stop after these ends no sentence (compared in lower case; single letters and one or two figures never do). */
const ABBREVIATIONS = new Set(['sv', 'čp', 'tzv', 'tj', 'např', 'nar', 'zemř', 'roz', 'ing', 'mudr', 'judr', 'phdr', 'dr', 'prof', 'st', 'ml',
    'okr', 'arch', 'mr', 'mrs', 'ms', 'no', 'nr', 'geb', 'gest', 'bzw', 'str', 'ks', 'ur', 'zm', 'św', 'ul', 'ca', 'cca', 'bl', 'jr', 'sr']);

/** The text up to the end of its `count`-th sentence, never cut inside one; a text without an end is whole. */
export function firstSentences(text: string, count: number): string {
    const ends = /[.!?…]+["“”»«)’']*(?=\s+["„“”»«(‚']*[\p{Lu}\p{Lt}\p{Lo}\p{N}])|[。！？]+[」』”]*/gu;
    let left = count;
    for (let m = ends.exec(text); m; m = ends.exec(text)) {
        if (/^\.["“”»«)’']*$/.test(m[0])) {
            const before = text.slice(Math.max(0, m.index - 40), m.index);
            const word = /([\p{L}\p{M}\p{N}]+)$/u.exec(before)?.[1] ?? '';
            // "19. Jahrhundert" goes on, a house's number ("in Nr. 16.") ends its sentence.
            const houseNumber = /\p{L}\.\s*\d+$/u.test(before);
            if (!houseNumber && (/^(?:\p{L}\p{M}*|\d{1,2})$/u.test(word) || ABBREVIATIONS.has(word.toLowerCase()))) continue;
        }
        if (--left === 0) return text.slice(0, m.index + m[0].length);
    }
    return text;
}

/** `text` within `max` user-perceived characters, cut between words with "…" (a text without spaces between characters). */
export function clipWords(text: string, max: number): string {
    const chars = graphemes(text);
    if (chars.length <= max) return text;
    const head = chars.slice(0, max - 1);
    let end = head.length;
    while (end > 0 && !/^\s+$/u.test(head[end - 1])) end--;
    return `${(end > max / 2 ? head.slice(0, end) : head).join('').trimEnd()}…`;
}

/**
 * The first paragraph of a story in plain text, at most two sentences; '' when it carries working marks (then none
 * of it is told). `told` = the names it may say, before it is cut, so no name is met in half.
 */
export function storyLine(text: string | undefined, told: (text: string) => string = t => t): string {
    const paragraphs = (text ?? '').replace(/\r\n?/g, '\n').split(/\n\s*\n/)
        .map(p => p.split('\n').map(l => l.trim()).filter(l => l && !/^#{1,6}\s/.test(l)))
        .filter(lines => lines.length && !lines.every(l => /^[-*]\s/.test(l)));
    if (!paragraphs.length) return '';
    const plain = paragraphs[0].join(' ').replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
    if (WORK_TEXT.test(plain)) return '';
    return clipWords(firstSentences(told(plain), STORY_SENTENCES), STORY_MAX);
}

// ==================== PERSON ====================

/** A year in words ("1868", "asi 1868") and a place, each only when known. */
export interface StopFact { year?: string; place?: string }

export type PersonExtra =
    | { kind: 'morePhotos'; photos: { id: string; src: string; title?: string; year?: string }[] }
    | { kind: 'birthMap'; town: string; lat: number; lon: number }
    | { kind: 'house'; id: HouseId; number: string; houseName?: string; town: string; picture?: StopPicture }
    | { kind: 'registerEntry'; src: string }
    | { kind: 'timeline'; points: TimelinePoint[] };

export type TimelineWord = 'birth' | 'wedding' | 'children' | 'death' | 'military' | 'emigration' | 'immigration';
/** A point of the time axis: its year in words, where it lies in time, and how many children it stands for. */
export interface TimelinePoint { what: TimelineWord; year: string; at: number; children?: number }

export interface StopPicture {
    src: string;
    /** The size of a picture the tree keeps cut to a known size (256 × 256 portraits); without it the picture itself says it. */
    w?: number;
    h?: number;
    credit?: string;
}

export interface PersonStop {
    kind: 'person';
    personId: PersonId;
    living: boolean;
    sex: SlideshowSex;
    /** The generation within the scope, or the relationship to the default person. */
    kicker?: string;
    name: string;
    /** `sharp`: the picture the portrait was cut from is in the tree too (Person.photoSource), so it can be drawn larger. */
    portrait?: { src: string; sharp: boolean; w: number; h: number };
    birth?: StopFact;
    death?: StopFact;
    occupation?: string;
    /** The first partner; `wed` = the two were married, `allChildren` = every child of the person is this couple's. */
    partner?: { name: string; sex: SlideshowSex; wed: boolean; allChildren: boolean };
    children?: number;
    ageAtDeath?: { years: number; approx: boolean };
    /** At most two sentences. With a story the sentence made of the facts is not shown (factSentence). */
    story?: string;
    /** At most one: More photos before the birthplace map before the house before the register entry before the time axis. */
    extra?: PersonExtra;
}

const PORTRAIT_SIDE = 256;

const sexOf = (p: Person): SlideshowSex => (p.gender === 'female' ? 'f' : p.gender === 'male' ? 'm' : 'u');

function capFirst(text: string, lang: Language): string {
    const [first = '', ...rest] = Array.from(text);
    return first.toLocaleUpperCase(lang) + rest.join('');
}

function generationKicker(g: SlideshowGeneration | undefined, lang: Language): string {
    if (!g) return '';
    const s = getStringsForLang(lang).slideshow;
    if (g.of === 'rod') return s.genRod(g.n);
    if (g.n === 0) return '';
    return g.of === 'ancestors' ? s.genAnc(g.n) : s.genDes(g.n);
}

function relationshipKicker(ctx: StopContext, id: PersonId): string {
    if (!ctx.homeId || ctx.homeId === id) return '';
    const r = findRelationship(ctx.data, ctx.homeId, id);
    if (!r) return '';
    // A partner is told as one ("Wife"); everybody else reached through a marriage only as related by it.
    if (r.affinity && r.path.length !== 2) return getStringsForLang(ctx.lang).slideshow.byMarriage;
    return capFirst(r.term[ctx.lang], ctx.lang);
}

function factOf(ctx: StopContext, date: string | undefined, place: string | undefined): StopFact | undefined {
    const year = readableYear(date, ctx.lang);
    const where = say(ctx, plainLine(place));
    return year || where ? { ...(year ? { year } : {}), ...(where ? { place: where } : {}) } : undefined;
}

/** The person's children in the tree (stand-ins left out). */
function childrenOf(data: StromData, p: Person): PersonId[] {
    return p.childIds.filter(c => data.persons[c] && !data.persons[c].isPlaceholder);
}

function partnerOf(ctx: StopContext, p: Person, children: readonly PersonId[]): PersonStop['partner'] {
    const { data } = ctx;
    const union: Partnership | undefined = marriagesInOrder(data, p.id).map(id => data.partnerships[id]).filter(u => !!u && isTold(u.startStatus))[0];
    if (!union) return undefined;
    const id = union.person1Id === p.id ? union.person2Id : union.person1Id;
    const other = data.persons[id];
    if (!other || other.isPlaceholder || (ctx.living !== 'full' && ctx.livingIds.has(id))) return undefined;
    const own = new Set(union.childIds);
    return { name: shownName(other), sex: sexOf(other), wed: union.status !== 'partners', allChildren: children.every(c => own.has(c)) };
}

/** The age at death as the show says it; one the tree knows only within a wide range ("a child", "over 60") is not told. */
function ageOf(told: Person): PersonStop['ageAtDeath'] {
    const age = deathAgeOf(told);
    if (!age || age.max - age.min > (age.from === 'recorded' ? 1 : 6)) return undefined;
    return { years: age.years, approx: age.min !== age.max };
}

const isLivingHidden = (ctx: StopContext, id: PersonId): boolean => ctx.living !== 'full' && ctx.livingIds.has(id);

function picturesByPerson(data: StromData): Map<PersonId, Attachment[]> {
    const out = new Map<PersonId, Attachment[]>();
    for (const file of treeMedia(data)) {
        // Pictures only: a register entry or a document tells of the research, not of the person.
        if (!file.mimeType.startsWith('image/') || !file.dataUrl || (file.kind && file.kind !== 'photo')) continue;
        for (const id of peopleOfFile(data, file)) {
            const list = out.get(id);
            if (list) list.push(file); else out.set(id, [file]);
        }
    }
    return out;
}

/** A file's date as the tree's own form; '' for none. */
function fileFlexDate(file: Attachment): string {
    if (!file.date) return '';
    if (parseFlexDate(file.date)) return file.date;
    const flex = parseGedcomDate(file.date);
    return flex && parseFlexDate(flex) ? flex : '';
}

function fileTitle(file: Attachment): string {
    const title = plainLine(file.title);
    // A title that is the file's name, or tells where the archive keeps it, is no title for the family.
    return title && title !== file.name && !/\.(?:jpe?g|png|gif|webp|tiff?|heic|pdf)$/i.test(title) && !REFERENCE_TEXT.test(title) ? title : '';
}

function morePhotos(ctx: StopContext, p: Person): PersonExtra | undefined {
    const own = p.photoSource && 'attachmentId' in p.photoSource ? p.photoSource.attachmentId : undefined;
    const photos = (ctx.pictures().get(p.id) ?? [])
        .filter(f => f.id !== own && !peopleOfFile(ctx.data, f).some(id => id !== p.id && isLivingHidden(ctx, id)))
        .slice(0, 2)
        .map(f => {
            const title = say(ctx, fileTitle(f));
            const year = readableYear(fileFlexDate(f), ctx.lang);
            return { id: f.id, src: f.dataUrl, ...(title ? { title } : {}), ...(year ? { year } : {}) };
        });
    return photos.length ? { kind: 'morePhotos', photos } : undefined;
}

function birthMap(ctx: StopContext, told: Person): PersonExtra | undefined {
    const place = plainLine(told.birthPlace);
    const geo = place ? geoOfKey(ctx.data, placeKey(place)) : null;
    return geo ? { kind: 'birthMap', town: say(ctx, townOfPlace(place)?.town || place.split(',')[0].trim()), lat: geo.lat, lon: geo.lon } : undefined;
}

/** A house with only the facts the show may tell. */
function toldFacts(ctx: StopContext, house: TreeHouse): TreeHouse['facts'] {
    const unsure = ctx.unsureRefs();
    return house.facts.filter(f => !unsure.has(f.factRef));
}

/** "čp. 16" where the tree has only the number and the app speaks Czech; elsewhere as the tree writes it. */
function houseNumber(text: string, lang: Language): string {
    return lang === 'cs' && /^\d/.test(text.trim()) ? `čp.\u00a0${text.trim()}` : houseLabel(text);
}

function housePicture(ctx: StopContext, id: HouseId): StopPicture | undefined {
    const own = ctx.data.houses?.[id];
    const src = own?.photo || own?.portrait;
    if (!own || !src) return undefined;
    const from = own.portraitSource;
    const credit = say(ctx, [plainLine(from?.credit), plainLine(from?.license)].filter(Boolean).join(' · '));
    return { src, ...(own.photo ? {} : { w: PORTRAIT_SIDE, h: PORTRAIT_SIDE }), ...(credit ? { credit } : {}) };
}

/** The house the person has the latest fact at. */
function lastHouse(ctx: StopContext, id: PersonId): PersonExtra | undefined {
    let best: { house: TreeHouse; year: number } | undefined;
    for (const house of ctx.houses()) {
        if (!house.personIds.includes(id)) continue;
        const years = toldFacts(ctx, house).filter(f => f.personId === id).map(f => f.year ?? Number.NEGATIVE_INFINITY);
        if (!years.length) continue;
        const year = Math.max(...years);
        if (!best || year > best.year) best = { house, year };
    }
    if (!best) return undefined;
    const { house } = best;
    const picture = housePicture(ctx, house.id);
    const name = say(ctx, plainLine(house.name));
    return {
        kind: 'house', id: house.id, number: say(ctx, houseNumber(house.text, ctx.lang)), town: say(ctx, house.ref.town),
        ...(name ? { houseName: name } : {}), ...(picture ? { picture } : {}),
    };
}

/**
 * The sources an entry of which a living person may be read in. The tree
 * knows only who cites it: a birth names the parents too, a wedding both and
 * their parents, and everything else (a death, a source of the person as a
 * whole) the closest family; godparents and witnesses as they are linked.
 */
function sourcesNamingLiving(data: StromData, livingIds: ReadonlySet<PersonId>): Set<string> {
    const out = new Set<string>();
    const note = (sources: readonly string[] | undefined, named: () => readonly (PersonId | undefined)[]): void => {
        if (sources?.length && named().some(id => id && livingIds.has(id))) for (const id of sources) out.add(id);
    };
    const parents = (p: Person | undefined): PersonId[] => (p ? [p.id, ...p.parentIds] : []);
    const linked = (e: { participants?: { personId?: PersonId }[] }): (PersonId | undefined)[] => (e.participants ?? []).map(x => x.personId);
    for (const p of Object.values(data.persons)) {
        const family = (): PersonId[] => [...parents(p), ...p.childIds, ...p.partnerships.flatMap(id => {
            const u = data.partnerships[id];
            return u ? [u.person1Id, u.person2Id] : [];
        })];
        note(p.birthSourceIds, () => parents(p));
        note(p.deathSourceIds, family);
        note(p.sourceIds, family);
        for (const e of p.events ?? []) note(e.sourceIds, () => [...(e.type === 'baptism' ? parents(p) : family()), ...linked(e)]);
    }
    for (const u of Object.values(data.partnerships)) {
        const couple = [...parents(data.persons[u.person1Id]), ...parents(data.persons[u.person2Id])];
        for (const f of PARTNERSHIP_CITATION_FIELDS) note(u[f], () => [...couple, ...linked(u)]);
        for (const e of u.events ?? []) note(e.sourceIds, () => [...couple, ...linked(e)]);
    }
    return out;
}

/** The person's weddings the show may tell of: sure ones, the partner not hidden. */
function weddingsOf(ctx: StopContext, p: Person): Partnership[] {
    return marriagesInOrder(ctx.data, p.id).map(id => ctx.data.partnerships[id])
        .filter(u => !!u && isTold(u.startStatus) && u.status !== 'partners' && ![u.person1Id, u.person2Id].some(id => id !== p.id && isLivingHidden(ctx, id)));
}

/** The picture of the person's own entry in a register: of the birth, a wedding or the death; never one that names a living person. */
function registerEntry(ctx: StopContext, told: Person): PersonExtra | undefined {
    const { data } = ctx;
    const personId = told.id;
    const ofEvent = (type: 'baptism' | 'burial'): string[] => (told.events ?? []).filter(e => e.type === type)
        .flatMap(e => shownCitationsOn(data, told, { personId, eventId: e.id }, e.sourceIds));
    const ids = [
        ...(isTold(told.birthStatus) ? shownCitationsOn(data, told, { personId, fact: 'birth' }, told.birthSourceIds) : []), ...ofEvent('baptism'),
        ...weddingsOf(ctx, told).flatMap(u => shownCitationsOn(data, u, { partnershipId: u.id }, u.sourceIds)),
        ...(isTold(told.deathStatus) ? shownCitationsOn(data, told, { personId, fact: 'death' }, told.deathSourceIds) : []), ...ofEvent('burial'),
    ];
    for (const id of ids) {
        const clip = data.sources?.[id]?.excerpts?.find(e => !!e.dataUrl);
        if (clip && !ctx.livingSources().has(id)) return { kind: 'registerEntry', src: excerptImageUrl(clip) };
    }
    return undefined;
}

/** From so many points on there is an axis to look at; more than the most could not be read from across a room. */
const TIMELINE_MIN = 3;
const TIMELINE_MAX = 5;
/** What stays first when there are too many. */
const TIMELINE_ORDER: readonly TimelineWord[] = ['birth', 'death', 'wedding', 'children', 'emigration', 'immigration', 'military'];

/** The life as points on a time axis: only what is sure and has a year, the children together. */
function timeline(ctx: StopContext, told: Person): PersonExtra | undefined {
    const { data, lang } = ctx;
    const points: TimelinePoint[] = [];
    const add = (what: TimelineWord, date: string | undefined): void => {
        const at = yearOf(date), year = readableYear(date, lang);
        if (at !== null && year && !points.some(p => p.what === what && p.year === year)) points.push({ what, year, at });
    };
    add('birth', told.birthDate);
    add('death', told.deathDate);
    for (const u of weddingsOf(ctx, told)) add('wedding', u.startDate);
    for (const what of ['emigration', 'immigration', 'military'] as const) {
        for (const e of told.events ?? []) if (e.type === what) add(what, e.date);
    }
    // The children only when the year of each is known and may be told: a part of them would say something else.
    const children = childrenOf(data, told).map(id => data.persons[id]);
    const born = children.filter(c => isTold(c.birthStatus) && !isLivingHidden(ctx, c.id))
        .map(c => ({ at: yearOf(c.birthDate), year: readableYear(c.birthDate, lang) }))
        .filter((c): c is { at: number; year: string } => c.at !== null && !!c.year).sort((a, b) => a.at - b.at);
    if (born.length && born.length === children.length) {
        const [first, last] = [born[0], born[born.length - 1]];
        points.push({
            what: 'children', at: (first.at + last.at) / 2, children: born.length,
            year: first.at === last.at ? first.year : /^\d+$/.test(first.year + last.year) ? `${first.year}–${last.year}` : `${first.year} – ${last.year}`,
        });
    }
    if (points.length < TIMELINE_MIN) return undefined;
    const order = (p: TimelinePoint): number => TIMELINE_ORDER.indexOf(p.what);
    const kept = points.sort((a, b) => order(a) - order(b)).slice(0, TIMELINE_MAX);
    // Of one year, the birth comes first and the death last.
    const inYear = (p: TimelinePoint): number => (p.what === 'birth' ? 0 : p.what === 'death' ? 2 : 1);
    return { kind: 'timeline', points: kept.sort((a, b) => a.at - b.at || inYear(a) - inYear(b)) };
}

/** What the show says of a person; null when the person is not in the tree (any more). */
export function personStop(ctx: StopContext, item: Pick<SlideshowItem, 'id' | 'generation'>): PersonStop | null {
    const { data, details, lang } = ctx;
    const p = data.persons[item.id as PersonId];
    if (!p || p.isPlaceholder) return null;
    const living = ctx.livingIds.has(p.id);
    const nameOnly = living && ctx.living !== 'full';
    const stop: PersonStop = { kind: 'person', personId: p.id, living, sex: sexOf(p), name: shownName(p) };
    const kicker = generationKicker(item.generation, lang) || (details.has('relationship') && !nameOnly ? relationshipKicker(ctx, p.id) : '');
    if (kicker) stop.kicker = kicker;
    if (p.photo) stop.portrait = { src: p.photo, sharp: !!p.photoSource, w: PORTRAIT_SIDE, h: PORTRAIT_SIDE };
    if (nameOnly) return stop;
    const told = toldPerson(p);
    if (details.has('yearsPlaces')) {
        const birth = factOf(ctx, told.birthDate, told.birthPlace);
        const death = factOf(ctx, told.deathDate, told.deathPlace);
        if (birth) stop.birth = birth;
        if (death) stop.death = death;
        const age = living ? undefined : ageOf(told);
        if (age) stop.ageAtDeath = age;
    }
    if (details.has('occupation')) {
        const job = say(ctx, plainLine(cardOccupation(told) ?? undefined).replace(/[.\s]+$/, ''));
        if (job) stop.occupation = capFirst(job, lang);
    }
    if (details.has('partnerChildren')) {
        const children = childrenOf(data, p);
        const partner = partnerOf(ctx, p, children);
        if (partner) stop.partner = partner;
        if (children.length) stop.children = children.length;
    }
    if (details.has('story')) {
        const story = storyLine(p.story?.text, text => say(ctx, text));
        if (story) stop.story = story;
    }
    const extra = (details.has('morePhotos') ? morePhotos(ctx, p) : undefined)
        ?? (details.has('birthMap') ? birthMap(ctx, told) : undefined)
        ?? (details.has('house') ? lastHouse(ctx, p.id) : undefined)
        ?? (details.has('registerEntry') ? registerEntry(ctx, told) : undefined)
        ?? (details.has('timeline') ? timeline(ctx, told) : undefined);
    if (extra) stop.extra = extra;
    return stop;
}

// ==================== HOUSE ====================

export interface HouseStop {
    kind: 'house';
    id: HouseId;
    /** "čp. 16" in Czech, elsewhere the number as the tree writes it. */
    number: string;
    houseName?: string;
    town: string;
    olderNumbers: string[];
    /** `exact`: the house itself; otherwise only its town, which is shown without a point. */
    location?: { lat: number; lng: number; exact: boolean };
    picture?: StopPicture;
    /** The families one after another, at most three, with the years of their first and last record. */
    families: { surname: string; from?: number; to?: number }[];
    moreFamilies: number;
    period?: { from: number; to: number };
    bornHere?: string[];
    story?: string;
}

const HOUSE_FAMILIES = 3;

export function houseStop(ctx: StopContext, house: TreeHouse, research?: HouseResearch | null): HouseStop {
    const { data, details, lang } = ctx;
    const own = data.houses?.[house.id];
    const facts = toldFacts(ctx, house).filter(f => !isLivingHidden(ctx, f.personId) && data.persons[f.personId]);
    const stop: HouseStop = {
        kind: 'house', id: house.id, number: say(ctx, houseNumber(house.text, lang)), town: say(ctx, house.ref.town), olderNumbers: [], families: [], moreFamilies: 0,
    };
    const name = say(ctx, plainLine(house.name));
    if (name) stop.houseName = name;
    if (details.has('oldNumbers')) {
        const others = house.numbers.filter(n => compareHouses(n.house, house.text) !== 0).map(n => say(ctx, n.house));
        stop.olderNumbers = [...new Set(others)];
    }
    const found = research?.location;
    const town = geoOfKey(data, house.townKey);
    if (own?.location && !own.hideLocation) stop.location = { lat: own.location.lat, lng: own.location.lng, exact: true };
    else if (!own?.hideLocation && found && houseLocationOk(found)) stop.location = { lat: found.lat, lng: found.lon, exact: true };
    else if (town) stop.location = { lat: town.lat, lng: town.lon, exact: false };
    const picture = housePicture(ctx, house.id);
    if (picture) stop.picture = picture;
    if (details.has('whoLived')) {
        const families = familiesOf(data, facts);
        stop.families = families.slice(0, HOUSE_FAMILIES);
        stop.moreFamilies = Math.max(0, families.length - HOUSE_FAMILIES);
    }
    const years = facts.map(f => f.year).filter((y): y is number => y !== undefined);
    if (details.has('period') && years.length) stop.period = { from: Math.min(...years), to: Math.max(...years) };
    if (details.has('bornHere')) {
        const born = [...new Set(facts.filter(f => f.kind === 'birth').map(f => f.personId))].map(id => shownName(data.persons[id]));
        if (born.length) stop.bornHere = born;
    }
    if (details.has('houseStory')) {
        const story = research?.story;
        const text = story && story.status !== null ? storyLine(story.text, t => say(ctx, t)) : '';
        if (text) stop.story = text;
    }
    return stop;
}

/** Who lived in the house, one family after another (as TreeHouse.surnames: the men's names, the women's when there is no man). */
function familiesOf(data: StromData, facts: TreeHouse['facts']): HouseStop['families'] {
    const years = new Map<PersonId, number[]>();
    for (const f of facts) {
        const list = years.get(f.personId) ?? [];
        if (f.year !== undefined) list.push(f.year);
        years.set(f.personId, list);
    }
    const surname = (id: PersonId): string => plainLine(data.persons[id].lastName);
    const named = [...years.keys()].filter(id => surname(id));
    const men = named.filter(id => data.persons[id].gender === 'male');
    const first = (id: PersonId): number => Math.min(...years.get(id)!, Number.POSITIVE_INFINITY);
    const order = (men.length ? men : named).map((id, i) => ({ id, i, at: first(id) }))
        .sort((a, b) => (a.at === b.at ? a.i - b.i : a.at - b.at));
    const out: { surname: string; from?: number; to?: number }[] = [];
    for (const { id } of order) {
        const last = out[out.length - 1];
        const row = last?.surname === surname(id) ? last : (out.push({ surname: surname(id) }), out[out.length - 1]);
        for (const y of years.get(id)!) {
            row.from = Math.min(row.from ?? y, y);
            row.to = Math.max(row.to ?? y, y);
        }
    }
    return out;
}

// ==================== PHOTO ====================

export interface PhotoFace {
    /** The frame in fractions of the picture. */
    x: number; y: number; w: number; h: number;
    name: string;
    /** The given name alone, where there is no room for the whole. */
    given: string;
    age?: { years: number; approx: boolean };
}

export interface PhotoStop {
    kind: 'photo';
    id: string;
    src: string;
    title?: string;
    /** The date in words, as the files' list says it. */
    date?: string;
    year?: number;
    /** The year in words ("about 1912"); the plain number when it is sure. */
    yearText?: string;
    /** Named faces in reading order (rows from the top, each from the left). */
    faces: PhotoFace[];
    /** People of the photo without a frame. */
    people: string[];
    /** Faces the picture is slowly zoomed to, without a word. */
    zooms?: FrameBox[];
    house?: string;
}

export function photoStop(ctx: StopContext, id: string): PhotoStop | null {
    const { data, details } = ctx;
    const file = slideshowFile(data, id, ctx.files);
    if (!file) return null;
    const flex = fileFlexDate(file);
    const stop: PhotoStop = { kind: 'photo', id, src: file.dataUrl, faces: [], people: [] };
    const title = say(ctx, fileTitle(file));
    if (title) stop.title = title;
    if (details.has('date') && flex) stop.date = materialDate(flex);
    const year = yearOf(flex);
    if (year !== null && (details.has('date') || details.has('yearCards'))) {
        stop.year = year;
        stop.yearText = readableYear(flex, ctx.lang) || String(year);
    }
    const shown = (pid: PersonId | undefined): Person | null => {
        const p = pid ? data.persons[pid] : undefined;
        return p && !p.isPlaceholder && !(ctx.living === 'omit' && ctx.livingIds.has(p.id)) ? p : null;
    };
    // Only frames a person confirmed: an agent's proposal never names anybody.
    const frames = details.has('faceNames') || details.has('faceZoom')
        ? regionOrder((file.regions ?? []).filter(r => r.kind === 'person' && r.state === 'confirmed')) : [];
    if (details.has('faceZoom')) {
        const zooms = zoomFaces(frames.filter(r => !r.stale && shown(r.personId)).map(r => {
            const { x, y, w, h } = clampRegion(r);
            return { x, y, w, h };
        }));
        if (zooms.length) stop.zooms = zooms;
    }
    if (details.has('faceNames')) {
        const framed = new Set<PersonId>();
        for (const r of frames) {
            const p = shown(r.personId);
            // Frames that may not fit the picture any more name nobody at a face; the person stays among the people of the photo.
            if (!p || r.stale || framed.has(p.id) || shownName(p) === '?') continue;
            framed.add(p.id);
            const { x, y, w, h } = clampRegion(r);
            const face: PhotoFace = { x, y, w, h, name: shownName(p), given: p.firstName?.trim() || shownName(p) };
            if (details.has('ages') && flex && !isLivingHidden(ctx, p.id) && isTold(p.birthStatus)) {
                const age = ageBetween(p.birthDate, flex);
                if (age && age.years >= 0) face.age = age;
            }
            stop.faces.push(face);
        }
        stop.people = peopleOfFile(data, file).filter(pid => !framed.has(pid)).map(shown).filter((p): p is Person => !!p).map(p => shownName(p)).filter(n => n !== '?');
    }
    if (details.has('house')) {
        const at = (file.regions ?? []).find(r => r.kind === 'house' && r.state === 'confirmed' && r.houseId)?.houseId;
        const house = at ? ctx.houses().find(h => h.id === at) : undefined;
        if (house) stop.house = say(ctx, [houseTitle(house), plainLine(house.name)].filter(Boolean).join(' · '));
    }
    return stop;
}

// ==================== WHAT IS THERE TO SHOW ====================

export type SlideshowStop = PersonStop | HouseStop | PhotoStop;

/** The stop of an item, read from the tree as it is now; null when it is gone meanwhile. */
export function stopOf(ctx: StopContext, kind: SlideshowKind, item: SlideshowItem, research?: HouseResearch | null): SlideshowStop | null {
    if (kind === 'persons') return personStop(ctx, item);
    if (kind === 'photos') return photoStop(ctx, item.id);
    const house = ctx.houses().find(h => h.id === item.id);
    return house ? houseStop(ctx, house, research) : null;
}

/** Whether the stop has the detail. */
function hasDetail(stop: SlideshowStop, key: SlideshowDetail): boolean {
    switch (stop.kind) {
        case 'person':
            switch (key) {
                case 'yearsPlaces': return !!(stop.birth || stop.death || stop.ageAtDeath);
                case 'occupation': return !!stop.occupation;
                case 'partnerChildren': return !!(stop.partner || stop.children);
                case 'story': return !!stop.story;
                case 'relationship': return !!stop.kicker;
                default: return stop.extra?.kind === key;
            }
        case 'house':
            switch (key) {
                case 'whoLived': return stop.families.length > 0;
                case 'period': return !!stop.period;
                case 'bornHere': return !!stop.bornHere;
                case 'oldNumbers': return stop.olderNumbers.length > 0;
                default: return key === 'houseStory' && !!stop.story;
            }
        case 'photo':
            switch (key) {
                case 'date': return !!stop.date;
                case 'faceNames': return stop.faces.length > 0 || stop.people.length > 0;
                case 'faceZoom': return !!stop.zooms?.length;
                case 'ages': return stop.faces.some(f => f.age);
                case 'house': return !!stop.house;
                default: return key === 'yearCards' && stop.year !== undefined;
            }
    }
}

/**
 * How many of the items have each detail ("17 of 48"), whatever is switched
 * on now; one no item has is left out, so the dialog never offers it. The
 * relationship only where the scope gives no generation (then that is told).
 */
export function availableDetails(ctx: StopContext, kind: SlideshowKind, items: readonly SlideshowItem[],
    research?: (id: HouseId) => HouseResearch | null | undefined): { key: SlideshowDetail; count: number }[] {
    const extras: readonly SlideshowDetail[] = ['relationship', 'house', 'birthMap', 'morePhotos', 'registerEntry', 'timeline'];
    const keys: readonly SlideshowDetail[] = SLIDESHOW_DETAILS[kind];
    const counts = new Map<SlideshowDetail, number>(keys.map(k => [k, 0]));
    // The facts at one go; what stands alone on a stop (at most one extra) and the relationship each by itself.
    const facts = withDetails(ctx, kind === 'persons' ? keys.filter(k => !extras.includes(k)) : keys);
    const alone = kind === 'persons' ? extras.map(k => ({ key: k, ctx: withDetails(ctx, [k]) })) : [];
    const houses = kind === 'houses' ? new Map(ctx.houses().map(h => [h.id, h])) : null;
    for (const item of items) {
        const house = houses?.get(item.id);
        const stop = houses ? house && houseStop(facts, house, research?.(house.id)) : stopOf(facts, kind, item);
        if (!stop) continue;
        for (const key of counts.keys()) if (hasDetail(stop, key) && !(kind === 'persons' && extras.includes(key))) counts.set(key, counts.get(key)! + 1);
        for (const one of alone) {
            if (one.key === 'relationship' && item.generation) continue;
            const s = personStop(one.ctx, { id: item.id });
            if (s && hasDetail(s, one.key)) counts.set(one.key, counts.get(one.key)! + 1);
        }
    }
    return keys.map(key => ({ key, count: counts.get(key)! })).filter(d => d.count > 0);
}
