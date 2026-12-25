/**
 * What of a tree its research was not told yet, of what the tree's
 * fingerprint (contentFingerprint) does not count: its files, their titles,
 * notes, kinds and dates, what was said about its houses, its lists and saved
 * views. Added, changed or taken off with nothing else changed, it read as
 * nothing to send. Kept per thing touched (ResearchAutoState.filesTold): what
 * the research has of it as last told. A send is due while the tree differs
 * from that — a thing added, changed or taken off, or put back (Undo) after
 * its removal went; changed and put back before any send, nothing is due.
 *
 * Only what a person's step touched is ever noted, so a tree linked by an
 * older app has nothing noted and nothing due (the fingerprint stays as it
 * was: no link is converted).
 */

import { placeKey } from './media.js';
import { fnvHash, imageToken } from './image-meta.js';
import { ruleWithListNames } from './list-kinds.js';
import { isPendingImageUrl } from './research-image-refs.js';
import type { Attachment, HouseUserData, PartnershipId, PersonId, PersonList, StromData } from './types.js';

/**
 * `<file id>|<place>` (the file itself: `<file id>|`), `<file id>|~title` (~note, ~date, ~kind, ~name, ~data),
 * `~p|<person>` a portrait, `~u|<couple>` a couple's photo (once a step put it on or took it off), `~h|<house>|<what>`, `~l|<list>`, `~v|<view>`, `~d|<ready-made list deleted>` → what the research has of it as last
 * told: `false` nothing, `true` it has it, a string the token of the value it has (TWIN: it has it, and the same content stays there here).
 */
export type FilesTold = Record<string, boolean | string>;

/** At most so many are kept: one that differs is enough for a send, and a send carries them all. */
export const FILES_TOLD_MAX = 500;
export const FILES_TOLD_KEY_MAX = 300;
/** The longest token kept (valueToken). */
export const FILES_TOLD_VALUE_MAX = 40;

type Told = Pick<StromData, 'media' | 'houses' | 'personLists' | 'personListsDropped' | 'tableViews'> & Partial<Pick<StromData, 'persons' | 'partnerships'>>;

/** `file`: where a file is and what is in it; `text`: its title, name, note, kind or date; `house`: what was said of a house; `list`: a list or a saved view. */
export type ToldKind = 'file' | 'text' | 'house' | 'list';
export function toldKind(key: string): ToldKind {
    if (key.startsWith('~h|')) return 'house';
    if (/^~[lvd]\|/.test(key)) return 'list';
    return /\|~(title|note|date|kind|name)$/.test(key) ? 'text' : 'file';
}

/** How the tree differs from what its research was told: a thing the research lacks, one it has otherwise, one taken off here. */
export type ToldHow = 'add' | 'edit' | 'off';
/** `twin`: taken off, but the same content stays with that person or couple (it was there twice). */
export interface ToldDifference { key: string; how: ToldHow; twin?: true }

/** Noted of a file at a place taken off while the same content stays there. */
const TWIN = '=';

/** The kinds a send tells the research of: `put` what is added or changed, `off` what is taken off (what is missing in a send reads so). */
export interface ToldKinds { put: readonly ToldKind[]; off: readonly ToldKind[] }

/** What the tree has under a key: nothing more than that it is there (null), or its value, tokened only when it is compared with one noted. */
type Value = null | { raw: readonly unknown[]; token: () => string; /** The token as noted before 3.41.0-beta.2. */ was?: () => string; /** What decides whether a step changed it, when not all of it does. */ alike?: () => string };

/** A short stand-in of a value: its length and two hashes. */
function valueToken(text: string): string {
    return `${text.length.toString(36)}.${fnvHash(text, 0, 1, 0x811c9dc5).toString(36)}.${fnvHash(text, 0, 1, 0x1000193).toString(36)}`;
}
const text = (raw: string): Value => ({ raw: [raw], token: () => valueToken(raw) });

const FILE_TEXTS = ['title', 'name', 'note', 'date', 'kind'] as const;

/** A file's picture and its original: the picture's own token (never the whole picture read when it did not change). '' while it is on its way. */
function fileData(a: Attachment): Value {
    const sha = a.original?.sha256?.toLowerCase() ?? '';
    return { raw: [a.dataUrl, sha, a.original?.orientation], token: () => !a.originalOnly && (!a.dataUrl || isPendingImageUrl(a.dataUrl)) ? ''
        : valueToken(`${sha}|${a.original?.orientation ?? ''}|${a.originalOnly || !a.dataUrl ? '' : imageToken(a.dataUrl)}`) };
}

/** A list or a view as it goes to the research, without the time of its change. */
function item(o: { updated?: string }): Value {
    const { updated: _at, ...rest } = o;
    return text(JSON.stringify(rest));
}

/** A list kept up to date by its rule is the rule: its people (houses, files) now (added in the last 24 hours…) change by themselves (1223). */
function listItem(l: PersonList): Value {
    if (!l.custom?.auto) return { ...item(l)!, ...namesAside(l) };
    const { personIds: _now, houses: _houses, media: _media, dynamic: _dynamic, ...rule } = l;
    return { ...item(rule)!, was: item(l)!.token, ...namesAside(rule) };
}

/** The names of the lists a rule leads to follow those lists: a deleted one leaves its last name there, which alone is no change to tell (spec 202). */
function namesAside(l: { custom?: PersonList['custom']; updated?: string }): { alike?: () => string } {
    if (!l.custom?.root) return {};
    const root = ruleWithListNames(l.custom.root, () => '');
    const plain = { ...l, custom: { ...l.custom, root } };
    return root === l.custom.root ? {} : { alike: () => item(plain)!.token() };
}

function houseThings(out: Map<string, Value>, id: string, h: HouseUserData): void {
    if (h.name?.trim()) out.set(`~h|${id}|name`, text(h.name.trim()));
    if (h.location) out.set(`~h|${id}|location`, text(`${h.location.lat},${h.location.lng},${h.location.how}`));
    if (h.hideLocation) out.set(`~h|${id}|hide`, null);
    for (const m of h.merged ?? []) out.set(`~h|${id}|merged ${m}`, null);
    for (const s of h.split ?? []) out.set(`~h|${id}|split ${s}`, null);
    for (const e of h.revealInOutputs ?? []) out.set(`~h|${id}|reveal ${e}`, null);
}

/** The portraits and couples' photos of the tree: only that one is there (which picture, the fingerprint tells). */
function photosOf(data: Told): string[] {
    return [...Object.entries(data.persons ?? {}).filter(([, p]) => p?.photo).map(([id]) => `~p|${id}`),
        ...Object.entries(data.partnerships ?? {}).filter(([, u]) => u?.photo).map(([id]) => `~u|${id}`)];
}

/**
 * Those a step put on or took off a person or a couple. The fingerprint tells it too, but after a send that only adds it
 * is the sent one, though the research still has the photo taken off (1223). One gone with its person is told by that.
 */
function photosChanged(before: Told, after: Told): [string, boolean][] {
    if (before.persons === after.persons && before.partnerships === after.partnerships) return [];
    const was = new Set(photosOf(before)), now = new Set(photosOf(after));
    const there = (k: string) => !!(k.startsWith('~p|') ? after.persons?.[k.slice(3) as PersonId] : after.partnerships?.[k.slice(3) as PartnershipId]);
    return [...[...now].filter(k => !was.has(k)).map((k): [string, boolean] => [k, false]),
        ...[...was].filter(k => !now.has(k) && there(k)).map((k): [string, boolean] => [k, true])];
}

function thingsOf(data: Told): Map<string, Value> {
    const out = new Map<string, Value>(photosOf(data).map(k => [k, null]));
    for (const [id, a] of Object.entries(data.media ?? {})) {
        if (!a) continue;
        out.set(`${id}|`, null);
        for (const p of a.places ?? []) out.set(`${id}|${placeKey(p)}`, null);
        for (const f of FILE_TEXTS) if (a[f]?.trim()) out.set(`${id}|~${f}`, text(a[f]!));
        out.set(`${id}|~data`, fileData(a));
    }
    for (const [id, h] of Object.entries(data.houses ?? {})) houseThings(out, id, h);
    for (const l of data.personLists ?? []) out.set(`~l|${l.id}`, listItem(l));
    for (const d of data.personListsDropped ?? []) out.set(`~d|${d}`, null);
    for (const v of data.tableViews ?? []) out.set(`~v|${v.id}`, item(v));
    return out;
}

/** The value as noted: its token, or only that it is there. */
const noted = (v: Value): boolean | string => (v ? v.token() || true : true);

/** The same value? A picture on its way is no other one (it stands for the file as it was). */
function same(a: Value, b: Value): boolean {
    if (!a || !b || a.raw.every((x, i) => x === b.raw[i])) return true;
    if (a.alike && b.alike) return a.alike() === b.alike();
    const x = a.token(), y = b.token();
    return !x || !y || x === y;
}

/** The key of the file `key` is a part of; '' for the file itself and everything that is no file. */
const fileOf = (key: string): string => (key.startsWith('~') || key.endsWith('|') ? '' : key.slice(0, key.indexOf('|') + 1));

/** `told` with what a person's step from `before` to `after` changed; the same object when nothing. `files`: the research has the tree's files. */
export function noteFilesChanged(told: FilesTold | undefined, before: Told, after: Told, files = true): FilesTold | undefined {
    const photos = photosChanged(before, after).filter(([k, had]) => told?.[k] === undefined && (files || !had));
    if (!photos.length && before.media === after.media && before.houses === after.houses && before.personLists === after.personLists
        && before.personListsDropped === after.personListsDropped && before.tableViews === after.tableViews) return told;
    const was = thingsOf(before);
    const now = thingsOf(after);
    const add: [string, boolean | string][] = [...photos];
    for (const k of new Set([...was.keys(), ...now.keys()])) {
        if (told?.[k] !== undefined || k.length > FILES_TOLD_KEY_MAX || /^~[pu]\|/.test(k)) continue;
        const a = was.get(k), b = now.get(k);
        if (a !== undefined && b !== undefined && same(a, b)) continue;
        const kind = toldKind(k), file = fileOf(k);
        // A file new here is told as that, its places and texts with it; one gone whole never also its texts.
        if (file && (!was.has(file) || (!now.has(file) && k.includes('|~')))) continue;
        if (a === undefined) add.push([k, false]);
        else if (files || kind === 'house' || kind === 'list') {
            const at = b === undefined && file ? placeIn(k) : '';
            add.push([k, at && twinAt(after, before.media?.[file.slice(0, -1)], at) ? TWIN : noted(a)]);
        }
    }
    if (!add.length) return told;
    return Object.fromEntries([...Object.entries(told ?? {}), ...add].slice(-FILES_TOLD_MAX));
}

/** What of `kinds` the tree has otherwise than its research was last told. */
export function toldDifferences(told: FilesTold | undefined, data: Told, kinds: ToldKinds): ToldDifference[] {
    const keys = Object.entries(told ?? {}).filter(([k]) => kinds.put.includes(toldKind(k)) || kinds.off.includes(toldKind(k)));
    if (!keys.length) return [];
    const now = thingsOf(data);
    const out: ToldDifference[] = [];
    for (const [key, has] of keys) {
        const v = now.get(key);
        const file = fileOf(key);
        // The file itself is not here: told as that; one the research never had, nothing of it is.
        if (file && !now.has(file) && (key.includes('|~') || told![file] === false)) continue;
        let how: ToldHow | null = null;
        if (v === undefined) how = has === false ? null : 'off';
        else if (has === false) how = 'add';
        else if (typeof has === 'string' && v) {
            const t = v.token();
            how = t && t !== has && v.was?.() !== has ? 'edit' : null;
        }
        if (how && (how === 'off' ? kinds.off : kinds.put).includes(toldKind(key))) out.push({ key, how, ...(how === 'off' && has === TWIN ? { twin: true as const } : {}) });
    }
    return out;
}

/** How many files (attachments, portraits, couples' photos) were taken off here, whole or off one of their places, and the research was not told. */
export function filesTakenOff(told: FilesTold | undefined, data: Told): number {
    const off = toldDifferences(told, data, { put: [], off: ['file'] });
    return new Set(off.map(d => (d.key.startsWith('~') ? d.key : d.key.slice(0, d.key.indexOf('|'))))).size;
}

/**
 * After the research has the copy `sent` (a send of it, or its own version), of `kinds`: what that copy left out stays
 * noted (put back later, it is due), and so does what the tree (`now`) has otherwise since — a step made while the
 * send was on its way. Other kinds as they were.
 */
export function filesToldAfterSend(told: FilesTold | undefined, sent: Told, now: Told, kinds: ToldKinds): FilesTold | undefined {
    if (!told) return undefined;
    const there = thingsOf(sent);
    const here = sent === now ? there : thingsOf(now);
    const left: [string, boolean | string][] = [];
    for (const [k, has] of Object.entries(told)) {
        const kind = toldKind(k);
        const v = there.get(k), h = here.get(k);
        if (v === undefined) left.push([k, kinds.off.includes(kind) ? false : has]);
        else if (!kinds.put.includes(kind)) left.push([k, has]);
        else if (h === undefined || !same(v, h)) left.push([k, noted(v)]);
    }
    return left.length ? Object.fromEntries(left) : undefined;
}

/** `told` without `kinds` (a version of the research with them was loaded: the tree has them as it does). */
export function filesToldWithout(told: FilesTold | undefined, kinds: readonly ToldKind[]): FilesTold | undefined {
    const left = Object.entries(told ?? {}).filter(([k]) => !kinds.includes(toldKind(k)));
    return left.length ? Object.fromEntries(left) : undefined;
}

/** Whose a place is, by its key (placeKey): the person or the couple, whichever fact or event of theirs. '' = a source, or no place. */
const ownerOf = (place: string): string => /^[pu]:/.test(place) ? place.split(':', 2).join(':') : '';
/** The place in the key of a file at a place; '' for the file itself, its texts and everything that is no file. */
const placeIn = (key: string): string => { const i = key.indexOf('|'); return key.startsWith('~') || key[i + 1] === '~' ? '' : key.slice(i + 1); };

/** The person or the couple of `place` has the content of `was` in `data` too: the same original, or the same picture. */
function twinAt(data: Told, was: Attachment | undefined, place: string): boolean {
    const owner = ownerOf(place);
    if (!owner || !was) return false;
    const sha = was.original?.sha256?.toLowerCase();
    return Object.values(data.media ?? {}).some(a => {
        if (!a?.places?.some(p => ownerOf(placeKey(p)) === owner)) return false;
        if (a.id === was.id || (sha && a.original?.sha256?.toLowerCase() === sha)) return true;
        const url = was.dataUrl, other = a.dataUrl;
        return !!url && !!other && !isPendingImageUrl(url) && !isPendingImageUrl(other) && (url === other || imageToken(url) === imageToken(other));
    });
}

/**
 * The changes of files (their titles, notes…) a send of `sent` carries. A file new there is told with its places (whose
 * it is); one that went with its person or couple is not told: that is their removal.
 */
export function filesCarried(told: FilesTold | undefined, sent: Told, kinds: ToldKinds): ToldDifference[] {
    const files = (of: readonly ToldKind[]) => of.filter(k => k === 'file' || k === 'text');
    const out = new Map<string, ToldDifference>();
    for (const d of toldDifferences(told, sent, { put: files(kinds.put), off: files(kinds.off) })) {
        const owner = ownerOf(placeIn(d.key)), id = owner.slice(2);
        if (d.how === 'off' && owner && !(owner[0] === 'p' ? sent.persons?.[id as PersonId] : sent.partnerships?.[id as PartnershipId])) continue;
        out.set(d.key, d);
        if (d.how !== 'add' || !d.key.endsWith('|')) continue;
        for (const p of sent.media?.[d.key.slice(0, -1)]?.places ?? []) out.set(d.key + placeKey(p), { key: d.key + placeKey(p), how: 'add' });
    }
    return [...out.values()];
}

/**
 * Changes of files the research was sent and wrote nothing of, without a word why, by the keys of FilesTold. One taken
 * off: it may hold it still. One added: it has that content there already (it would have written it, or said why not) —
 * kept only to pair it with one taken off, never told as not taken.
 */
export type FilesLeft = Record<string, ToldHow>;

/**
 * Files taken off here that the research still holds, as far as is known (1223)? Only one of a person or a couple who
 * got no file in its place that the research said it has; a place left by a file that is new itself (added there,
 * moved before any send) the research never had. In doubt no: a tree told as not taken with nothing missing in the
 * research has no way out by sending.
 */
export function filesNotTaken(left: FilesLeft | undefined): boolean {
    const all = Object.entries(left ?? {});
    const adds = all.filter(([k, how]) => how === 'add' && !k.startsWith('~') && toldKind(k) === 'file').map(([k]) => k);
    const has = new Set(adds.map(k => ownerOf(placeIn(k))));
    // One added without a word where: it may be in the place of any.
    const anywhere = adds.some(k => k.endsWith('|') && !adds.some(o => o !== k && o.startsWith(k)));
    return all.some(([k, how]) => {
        if (how !== 'off' || toldKind(k) !== 'file') return false;
        if (k.startsWith('~')) return true;
        if (left![fileOf(k)] === 'add') return false;
        const owner = ownerOf(placeIn(k));
        return !!owner && !anywhere && !has.has(owner);
    });
}

/** The files a write names (`media[]`, `count` in all) are all known and none of them was taken off: neither a file nor its place. */
export function noFileTakenOff(items: readonly { kind: string }[], count: number): boolean {
    return items.length > 0 && items.length >= count && !items.some(i => i.kind.endsWith('.removed') || i.kind === 'media.unlink');
}

/**
 * `left` after a send that carried `carried`. `nothing`: the research took nothing and said no reason. One put back to
 * what it was before (taken off, then added again) is as the research has it. Written: what was taken off is told, all
 * of it once the answer names files it wrote (`files`); it names none = what was added was there. It named every one
 * it wrote and none of them taken off (`offUnsaid`): what was taken off stays not taken, what was added is told.
 */
export function filesLeftAfterSend(left: FilesLeft | undefined, carried: readonly ToldDifference[],
    answer: { nothing: boolean; files?: boolean; offUnsaid?: boolean }): FilesLeft | undefined {
    if (!answer.nothing && answer.files) {
        const all = answer.offUnsaid ? filesLeftAfterSend(left, carried, { nothing: true }) : undefined;
        const off = Object.entries(all ?? {}).filter(([k, how]) => how === 'off'
            && filesNotTaken({ ...Object.fromEntries(Object.entries(all!).filter(([, h]) => h === 'add')), [k]: how }));
        return off.length ? Object.fromEntries(off) : undefined;
    }
    const out = new Map(Object.entries(left ?? {}));
    const back = new Set(carried.filter(({ key, how }) => {
        const was = out.get(key);
        return !!was && was !== how && (was === 'off' || how === 'off');
    }).map(d => d.key));
    const isBack = (key: string) => back.has(key) || back.has(fileOf(key));
    for (const key of [...out.keys()]) if (isBack(key)) out.delete(key);
    for (const { key, how, twin } of carried) {
        if (isBack(key)) continue;
        if (how === 'add' || (how === 'off' && answer.nothing && !twin)) { out.set(key, how); continue; }
        out.delete(key);
        // Written with it: nothing taken off of the same person or couple is known to be there still.
        const owner = how === 'off' && !answer.nothing ? ownerOf(placeIn(key)) : '';
        if (owner) for (const [k, was] of [...out]) if (was === 'off' && ownerOf(placeIn(k)) === owner) out.delete(k);
    }
    return out.size ? Object.fromEntries([...out].slice(-FILES_TOLD_MAX)) : undefined;
}
