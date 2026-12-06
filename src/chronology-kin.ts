/**
 * The relation to the person in a chronology (spec 164 §12, K1.7): every row
 * about another person says what that person is to the one whose life it is,
 * as one sentence in the nominative ("Son Josef Lísek born", "Narodila se
 * dcera Marie …"). The verb follows the other person's sex, so the name is
 * never declined; the relation word is muted (`span.ev-rel`) right before the
 * name, which stays the surface's own link. Two people of one shown name in a
 * chronology carry their birth year after it ("(* 1868)").
 *
 * One pattern for every surface of a person's chronology: the detail on the
 * Timeline, the person card, the person page (the window, the exported family
 * pages and the family book). Pure: no DOM; the surfaces give the escaping and
 * the name's link.
 */

import type { StromData, Gender, PersonId } from './types.js';
import type { Language, StringsType } from './strings.js';
import type { LifelinePoint } from './timeline.js';
import { findRelationship, type KinshipTerm } from './kinship.js';
import { shownNameOrEmpty } from './person-name.js';
import { yearOf, ageReached, type AgeReached } from './dates.js';
import { formatAge } from './card-fields.js';
import { joinAnd } from './strings.js';

/** A person's sex as the texts take it: male, female, unknown. */
export type KinG = 'm' | 'f' | 'u';

/** What another person is to the chronology's person, in one language, and that person's sex for the verb. */
export interface KinWord {
    word: string;
    g: KinG;
}

export function kinG(gender: Gender | undefined): KinG {
    return gender === 'male' ? 'm' : gender === 'female' ? 'f' : 'u';
}

type Words = Record<Language, string>;
const CHILD: Record<KinG, Words> = {
    m: { cs: 'syn', en: 'son', de: 'Sohn', pl: 'syn' },
    f: { cs: 'dcera', en: 'daughter', de: 'Tochter', pl: 'córka' },
    u: { cs: 'dítě', en: 'child', de: 'Kind', pl: 'dziecko' },
};
const PARENT: Record<KinG, Words> = {
    m: { cs: 'otec', en: 'father', de: 'Vater', pl: 'ojciec' },
    f: { cs: 'matka', en: 'mother', de: 'Mutter', pl: 'matka' },
    u: { cs: 'rodič', en: 'parent', de: 'Elternteil', pl: 'rodzic' },
};
const SPOUSE: Record<KinG, Words> = {
    m: { cs: 'manžel', en: 'husband', de: 'Ehemann', pl: 'mąż' },
    f: { cs: 'manželka', en: 'wife', de: 'Ehefrau', pl: 'żona' },
    u: { cs: 'choť', en: 'spouse', de: 'Ehepartner', pl: 'małżonek' },
};
const PARTNER: Record<KinG, Words> = {
    m: { cs: 'partner', en: 'partner', de: 'Partner', pl: 'partner' },
    f: { cs: 'partnerka', en: 'partner', de: 'Partnerin', pl: 'partnerka' },
    u: { cs: 'partner', en: 'partner', de: 'Partner', pl: 'partner' },
};

/**
 * What `yId` is to `xId`: a child, a parent or a partner straight from the
 * data (a partner of a marriage — `unionId`'s, else any of theirs — is the
 * husband / wife, of a partnership without one the partner), anyone else by
 * `findRelationship` (the words of the Family section). Null: no relation.
 */
export function kinWordFor(data: StromData, xId: string, yId: string, lang: Language,
    opts: { unionId?: string } = {}): KinWord | null {
    if (xId === yId) return null;
    const x = data.persons[xId as PersonId];
    const y = data.persons[yId as PersonId];
    if (!x || !y) return null;
    const g = kinG(y.gender);
    if (x.childIds.includes(yId as PersonId) || y.parentIds.includes(xId as PersonId)) return { word: CHILD[g][lang], g };
    if (x.parentIds.includes(yId as PersonId)) return { word: PARENT[g][lang], g };
    const partner = partnerTerm(data, xId, yId, opts.unionId);
    if (partner) return { word: partner[lang], g };
    const term = findRelationship(data, xId as PersonId, yId as PersonId)?.term;
    return term ? { word: term[lang], g } : null;
}

/**
 * The word for `yId` as `xId`'s partner, in every language: of a marriage
 * (`unionId`'s, else any of theirs; a divorce ends a marriage) the husband /
 * wife, of a partnership without one the partner. Null: not partners.
 */
export function partnerTerm(data: StromData, xId: string, yId: string, unionId?: string): KinshipTerm | null {
    const y = data.persons[yId as PersonId];
    if (!y || xId === yId) return null;
    const unions = Object.values(data.partnerships).filter(u =>
        (u.person1Id === xId && u.person2Id === yId) || (u.person1Id === yId && u.person2Id === xId));
    if (!unions.length) return null;
    const own = unionId ? unions.find(u => u.id === unionId) : undefined;
    const married = own ? own.status === 'married' || own.status === 'divorced'
        : unions.some(u => u.status === 'married' || u.status === 'divorced');
    return { ...(married ? SPOUSE : PARTNER)[kinG(y.gender)] };
}

/**
 * What a relative is to the person in the views of a family (spec 164 §2, §4,
 * K1.7): the Family section of the detail, the axis' label and its pill. A
 * partner by `partnerTerm`, as the chronology names them; anyone else by
 * `findRelationship`.
 */
export function familyRelTerm(data: StromData, xId: PersonId, yId: PersonId): KinshipTerm | null {
    return partnerTerm(data, xId, yId) ?? findRelationship(data, xId, yId)?.term ?? null;
}

/** The ids of the other people a chronology's point names. */
function namedIds(pt: LifelinePoint): string[] {
    if (pt.kind === 'participation') return pt.participation?.subjects ?? [];
    return pt.relatedId ? [pt.relatedId] : [];
}

/**
 * The shown names that more than one person carries in this chronology (two
 * sons Josef): each such name gets its birth year after it. `extraIds` are
 * further people the chronology names (the detail's family rows).
 */
export function twinNames(points: readonly LifelinePoint[], data: StromData, extraIds: Iterable<string> = []): Set<string> {
    const byName = new Map<string, Set<string>>();
    const add = (id: string): void => {
        const p = data.persons[id as PersonId];
        const name = p ? shownNameOrEmpty(p) : '';
        if (!name) return;
        let ids = byName.get(name);
        if (!ids) byName.set(name, ids = new Set());
        ids.add(id);
    };
    for (const pt of points) namedIds(pt).forEach(add);
    for (const id of extraIds) add(id);
    return new Set([...byName].filter(([, ids]) => ids.size > 1).map(([name]) => name));
}

/**
 * A person's age at their death as precisely as both dates allow (ageReached, as the family pages say it,
 * spec 166 C19): exact, "about 28" of an estimated date, a range; none when the dates say nothing (">1880").
 */
export function deathAgeReached(data: StromData, id: string): AgeReached | undefined {
    const p = data.persons[id as PersonId];
    return p?.deathDate && yearOf(p.birthDate) !== null ? ageReached(p.birthDate, p.deathDate) ?? undefined : undefined;
}

/** A person's age at their death in full years, when both dates give it exactly. */
export function childAgeAtDeath(data: StromData, id: string): number | undefined {
    const a = deathAgeReached(data, id);
    return a?.kind === 'exact' ? a.years : undefined;
}

/** How a surface writes a kin row: its language and texts, escaping and the name's link. */
export interface KinRowCtx {
    data: StromData;
    /** Whose chronology it is. */
    xId: string;
    lang: Language;
    S: StringsType;
    /** `twinNames` of the chronology. */
    twins: ReadonlySet<string>;
    esc: (text: string) => string;
    /** A name as the surface shows it (a link to the person), HTML. */
    nameHtml: (id: string | undefined, name: string) => string;
    /** A protected living person: the relation, but no birth year or age (spec 151). */
    shielded?: (id: string) => boolean;
}

const REL_OPEN = '\u0001';
const REL_CLOSE = '\u0002';
const WHO = '\u0003';

/**
 * A sentence with the relation and the name in it as HTML: the text escaped,
 * the relation in `span.ev-rel`, a no-break space between it and the name
 * (the relation never stays at a line's end without its name).
 */
function fillKin(esc: (t: string) => string, raw: string, whoHtml: string): string {
    return esc(raw)
        .replace(REL_OPEN, '<span class="ev-rel">')
        .replace(`${REL_CLOSE} ${WHO}`, `</span>&nbsp;${WHO}`)
        .replace(REL_CLOSE, '</span>')
        .replace(WHO, () => whoHtml);
}

/** The relation word as a text function takes it (marked; the HTML follows in `fillKin`). */
function relMark(word: string): string {
    return `${REL_OPEN}${word}${REL_CLOSE}`;
}

/**
 * The muted parenthesis after a name: the birth year of a name two people
 * carry, the age at a death ("(* 1868, 2 roky)", "(2 roky)"); '' when there is
 * nothing to say.
 */
function afterName(k: KinRowCtx, id: string | undefined, withAge: boolean): string {
    if (!id || k.shielded?.(id)) return '';
    const p = k.data.persons[id as PersonId];
    if (!p) return '';
    const pm = k.S.personModal;
    const year = k.twins.has(shownNameOrEmpty(p)) ? yearOf(p.birthDate) : null;
    const age = withAge ? deathAgeReached(k.data, id) : undefined;
    // "(2 roky)" of exact dates, "(asi 28)" / "(etwa 28)" of an estimated one, as the family pages and the card say it.
    const ageText = !age ? undefined : age.kind === 'exact' ? pm.kinAge(age.years) : formatAge(age, k.S.card);
    const text = year !== null ? pm.kinTwin(year, ageText) : ageText !== undefined ? `(${ageText})` : '';
    return text ? ` <span class="ev-rel">${k.esc(text)}</span>` : '';
}

/** The name with its parenthesis, as HTML. */
function whoHtml(k: KinRowCtx, id: string | undefined, name: string, withAge = false): string {
    return k.nameHtml(id, name) + afterName(k, id, withAge);
}

/** "manžel Matěj Lísek": a partner's relation and name for the own rows (marriage, divorce, a couple's event), HTML. */
function partnerHtml(k: KinRowCtx, pt: LifelinePoint): string {
    const id = pt.relatedId;
    const name = pt.relatedName ?? '';
    const kin = id ? kinWordFor(k.data, k.xId, id, k.lang, { unionId: pt.partnershipId }) : null;
    const who = whoHtml(k, id, name);
    return kin ? `<span class="ev-rel">${k.esc(kin.word)}</span>&nbsp;${who}` : who;
}

/** A sentence's own text with a partner in it ("Sňatek — \0"), the partner's HTML put in. */
function withPartner(k: KinRowCtx, fn: (who: string) => string, pt: LifelinePoint): string {
    return k.esc(fn(WHO)).replace(WHO, () => partnerHtml(k, pt));
}

/**
 * The text of a chronology row about another person (HTML, without the
 * place): a child born, a child's death, burial, wedding or divorce (with
 * `merged` its death and burial in one row), the own wedding, divorce or
 * couple's event with the partner. Null for the other rows (the person's own
 * birth, death, events and parts at others' events), which the surface writes
 * as before.
 */
export function kinPointHtml(k: KinRowCtx, pt: LifelinePoint, merged = false): string | null {
    const pm = k.S.personModal;
    switch (pt.kind) {
        case 'child':
        case 'childEvent': {
            if (pt.kind === 'child' && !pt.relatedName) return k.esc(pm.lifelineChildUnknown);
            const id = pt.relatedId;
            const kin = id ? kinWordFor(k.data, k.xId, id, k.lang) : null;
            const g = kin?.g ?? 'u';
            const rel = relMark(kin?.word ?? CHILD.u[k.lang]);
            const ev = pt.kind === 'child' ? 'born' : pt.childEvent ?? 'death';
            const death = ev === 'death';
            const fn = ev === 'born' ? pm.kinBorn
                : death ? (merged ? pm.kinDiedBuried : pm.kinDied)
                : ev === 'burial' ? pm.kinBuried
                : ev === 'marriage' ? (pt.unmarried ? pm.kinPartnered : pm.kinMarried)
                : pt.unmarried ? pm.kinParted : pm.kinDivorced;
            return fillKin(k.esc, fn(g, rel, WHO), whoHtml(k, id, pt.relatedName || '?', death));
        }
        case 'marriage':
            if (pt.unmarried) return pt.relatedName ? withPartner(k, pm.lifelinePartnership, pt) : k.esc(pm.lifelinePartnershipUnknown);
            return pt.relatedName ? withPartner(k, pm.lifelineMarried, pt) : k.esc(pm.lifelineMarriedUnknown);
        case 'divorce':
            if (pt.unmarried) return pt.relatedName ? withPartner(k, pm.lifelineRelationEnded, pt) : k.esc(pm.lifelineRelationEndedUnknown);
            return pt.relatedName ? withPartner(k, pm.lifelineDivorced, pt) : k.esc(pm.lifelineDivorcedUnknown);
        default:
            return null;
    }
}

/**
 * A couple's event with the partner: "Ohlášky — manžel Matěj Lísek". `labelHtml`
 * is the event's label, already HTML.
 */
export function kinCoupleEventHtml(k: KinRowCtx, pt: LifelinePoint, labelHtml: string): string {
    if (!pt.relatedName) return labelHtml;
    const TYPE = '\u0004';
    return k.esc(k.S.personModal.lifelinePartnerEvent(TYPE, WHO))
        .replace(TYPE, () => labelHtml).replace(WHO, () => partnerHtml(k, pt));
}

/**
 * The people a part at another's event is of, each a relative with the
 * relation before the name ("vnuk Jindřich Lísek a vnučka Zdena …"), a
 * person who is no relative by the name alone; joined by "and".
 */
export function kinNamesHtml(k: KinRowCtx, ids: readonly string[]): string {
    const out = ids.filter(id => k.data.persons[id as PersonId]).map(id => {
        const p = k.data.persons[id as PersonId]!;
        const who = whoHtml(k, id, shownNameOrEmpty(p) || '?');
        const kin = kinWordFor(k.data, k.xId, id, k.lang);
        return kin ? `<span class="ev-rel">${k.esc(kin.word)}</span>&nbsp;${who}` : who;
    });
    return out.length ? joinAnd(k.lang, out) : '';
}

/**
 * A family row of the detail ("zemřel otec \0"): the relation word, which
 * every language puts right before the name, in `span.ev-rel`, the name's
 * HTML put in.
 */
export function kinFamilyHtml(esc: (t: string) => string, raw: string, whoHtmlStr: string): string {
    const marked = raw.replace(/(\S+) \u0000/u, `${REL_OPEN}$1${REL_CLOSE} ${WHO}`);
    if (marked === raw) return esc(raw).replace('\u0000', () => whoHtmlStr);
    return fillKin(esc, marked, whoHtmlStr);
}
