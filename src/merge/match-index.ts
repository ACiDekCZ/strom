/**
 * Lookups a merge asks for every person and every couple, each answered from
 * one pass over the list instead of a search of it: a merge of two large trees
 * asked them tens of thousands of times over tens of thousands of entries.
 */

import { Attachment, Partnership, PersonId, StromData } from '../types.js';
import { imageLength, sameImageSync } from '../image-equal.js';
import { PersonMatch } from './types.js';

/** Per list of matches: the first match of each incoming person, for the list as long as it was then. */
const byIncoming = new WeakMap<readonly PersonMatch[], { length: number; first: Map<PersonId, PersonMatch> }>();

/**
 * The first match of an incoming person in `matches`, as `matches.find` gives
 * it. A list that grew or shrank is read again; one replaced is another list.
 */
export function matchOfIncoming(matches: readonly PersonMatch[], incomingId: PersonId): PersonMatch | undefined {
    let known = byIncoming.get(matches);
    if (!known || known.length !== matches.length) {
        known = { length: matches.length, first: new Map() };
        for (const m of matches) if (!known.first.has(m.incomingId)) known.first.set(m.incomingId, m);
        byIncoming.set(matches, known);
    }
    return known.first.get(incomingId);
}

/**
 * The couples of a tree by their two people, whichever stands first; of more
 * couples of the same two, the first in the tree's order.
 */
export class CoupleIndex {
    private readonly byPair = new Map<PersonId, Map<PersonId, Partnership>>();

    constructor(data: StromData) {
        for (const u of Object.values(data.partnerships)) this.add(u);
    }

    /** A couple added to the tree after the ones it has. */
    add(u: Partnership): void {
        const [a, b] = u.person1Id < u.person2Id ? [u.person1Id, u.person2Id] : [u.person2Id, u.person1Id];
        const of = this.byPair.get(a) ?? new Map<PersonId, Partnership>();
        if (!of.has(b)) of.set(b, u);
        this.byPair.set(a, of);
    }

    get(one: PersonId, other: PersonId): Partnership | null {
        const [a, b] = one < other ? [one, other] : [other, one];
        return this.byPair.get(a)?.get(b) ?? null;
    }
}

/** Two attachments are the same document when they carry the same bytes. */
function sameAttachment(a: Attachment, b: Attachment): boolean {
    if (a.id === b.id) return true;
    // Originals only share the page icon as their data: the same document by the original's hash.
    if (a.originalOnly || b.originalOnly) return !!a.originalOnly && !!b.originalOnly && !!a.original?.sha256 && a.original.sha256 === b.original?.sha256;
    // The same file in either form: the tree's pooled reference, the import's data URL.
    return !!a.dataUrl && !!b.dataUrl && sameImageSync(a.dataUrl, b.dataUrl);
}

/**
 * The files of a tree, asked for the first that is the same as a given one
 * (sameAttachment). Only those that can be it are compared: of the same id, an
 * original of the same hash, a picture of the same length or of a length the
 * catalog does not know.
 */
export class AttachmentIndex {
    private readonly files: Attachment[] = [];
    private readonly byId = new Map<string, number[]>();
    private readonly byOriginal = new Map<string, number[]>();
    private readonly byLength = new Map<number | undefined, number[]>();

    constructor(files: readonly Attachment[]) {
        for (const a of files) this.add(a);
    }

    /** A file added after the ones it has. */
    add(a: Attachment): void {
        const at = this.files.push(a) - 1;
        const put = <K>(map: Map<K, number[]>, key: K): void => {
            const list = map.get(key);
            if (list) list.push(at); else map.set(key, [at]);
        };
        put(this.byId, a.id);
        if (a.originalOnly) { if (a.original?.sha256) put(this.byOriginal, a.original.sha256); }
        else if (a.dataUrl) put(this.byLength, imageLength(a.dataUrl));
    }

    same(a: Attachment): Attachment | undefined {
        const length = a.dataUrl ? imageLength(a.dataUrl) : undefined;
        const at = new Set(this.byId.get(a.id));
        if (a.originalOnly) for (const i of this.byOriginal.get(a.original?.sha256 ?? '') ?? []) at.add(i);
        // A picture of an unknown length can be any of them.
        else if (a.dataUrl && length === undefined) this.files.forEach((_, i) => at.add(i));
        else if (a.dataUrl) for (const key of [length, undefined]) for (const i of this.byLength.get(key) ?? []) at.add(i);
        for (const i of [...at].sort((x, y) => x - y)) if (sameAttachment(this.files[i], a)) return this.files[i];
        return undefined;
    }
}
