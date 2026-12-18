/**
 * Tasks to look at again and a child's move on a device's Research screen (spec 194 U4 §5, §6), what its rows say:
 * the leading item "Tasks to reconsider · n" with the proposals' count and the changes, each task's buttons (the
 * agent's proposal first), what "All as proposed" does, a move's families by the names the glance carries. No tree
 * here (the screen opens without it): names come from the glance's people.
 */

import { strings } from '../strings.js';
import type { LiveReview, ReviewChange, ReviewItem } from '../research-link.js';
import type { ReviewDo } from '../research-review-write.js';
import type { ChildMove } from '../child-move.js';

type People = Readonly<Record<string, { name: string }>>;

/** How many changes the leading item names (then "and n more"). */
const LEAD_CHANGES = 2;

/** A change of the research said in plain words (a person by the glance's name, else the record's title or ID). */
export function phoneReviewChangeText(c: ReviewChange, people: People): string {
    const ch = strings.research.reconsider.change;
    const who = (ref: string | undefined): string => (ref && people[ref]?.name) || c.title || ref || c.ref;
    switch (c.kind) {
        case 'hypothesis':
            return c.outcome === 'reopened' ? ch.hypothesisOpen(c.ref) : c.outcome === 'abandoned' ? ch.hypothesisAbandoned(c.ref)
                : ch.hypothesis(c.ref, c.outcome ?? '');
        case 'conflict': return ch.conflict(c.ref);
        case 'merge': return ch.merge(who(c.outcome ?? c.ref));
        case 'detach': return ch.detach(who(c.ref));
        case 'proven': return ch.proven(/^P\d/.test(c.ref) ? who(c.ref) : c.title || c.ref);
        case 'duplicate': return ch.duplicate(c.ref);
        case 'searched': return ch.searched(c.title || c.ref);
        default: return c.title || c.ref;
    }
}

/** The leading item's meta: how many carry the agent's proposal, then the changes read (each once, the first two). */
export function phoneReviewLeadMeta(review: LiveReview, items: readonly ReviewItem[], people: People): string {
    const k = strings.research.reconsider;
    const seen = new Map<string, ReviewChange>();
    for (const item of items) for (const c of item.review.changes) {
        const key = `${c.kind}|${c.ref}|${c.outcome ?? ''}`;
        if (!seen.has(key)) seen.set(key, c);
    }
    const changes = [...seen.values()];
    return [
        review.proposed > 0 ? k.proposed(review.proposed) : k.proposedNone,
        ...changes.slice(0, LEAD_CHANGES).map(c => phoneReviewChangeText(c, people)),
        ...(changes.length > LEAD_CHANGES ? [k.more(changes.length - LEAD_CHANGES)] : []),
    ].join(' · ');
}

/** A task's change since it was made (or given up), "and n more" after the first. */
export function phoneReviewChangeNote(item: ReviewItem, people: People, lang: string): string {
    const k = strings.research.reconsider;
    const first = item.review.changes[0];
    if (!first) return '';
    let text = phoneReviewChangeText(first, people);
    if (lang !== 'de' && text) text = text[0].toLocaleLowerCase() + text.slice(1);
    const rest = item.review.changes.length - 1;
    return `${item.state === 'dropped' ? k.sinceDrop : k.since} ${text}${rest > 0 ? ` ${k.more(rest)}` : ''}`;
}

/** A task's button: what it asks of the research and its look (the proposal outlined, the rest as links). */
export interface PhoneReviewAct { what: ReviewDo; key: string; label: string; cls: string }

/** A task's buttons by the agent's proposal, the proposal first (as the computer's row, N4). */
export function phoneReviewActs(item: ReviewItem): PhoneReviewAct[] {
    const k = strings.research.reconsider;
    const drop = strings.research.drop;
    const p = item.review.proposal;
    const out: Omit<PhoneReviewAct, 'cls'>[] = [];
    if (item.state === 'dropped') {
        if (p?.do === 'restore') out.push({ what: 'proposal', key: 'restore', label: k.restore });
        out.push({ what: 'keep', key: 'keep', label: k.keepDropped });
    } else if (p?.do === 'drop') {
        out.push({ what: 'proposal', key: 'drop', label: drop }, { what: 'keep', key: 'keep', label: k.keep });
    } else if (p?.do === 'keep') {
        out.push({ what: 'proposal', key: 'keep', label: k.keep }, { what: 'drop', key: 'drop', label: drop });
    } else if (p?.do === 'reword' || p?.do === 'merge') {
        out.push({ what: 'proposal', key: p.do, label: p.do === 'reword' ? k.reword : k.merge(p.into ?? '') },
            { what: 'keep', key: 'keep', label: k.keep }, { what: 'drop', key: 'drop', label: drop });
    } else {
        out.push({ what: 'keep', key: 'keep', label: k.keep }, { what: 'drop', key: 'drop', label: drop });
    }
    return out.map((a, i) => ({ ...a, cls: i === 0 ? 'is-outline' : 'is-link' }));
}

/**
 * "All as proposed" of the tasks shown: the tasks it sends (those with a proposal; a person's task is given up or
 * merged only one by one), what it does by kind ("2× drop · 1× keep") and how many it skips.
 */
export function phoneReviewAll(items: readonly ReviewItem[]): { tasks: string[]; parts: string; skip: number } {
    const k = strings.research.reconsider;
    const tasks: string[] = [];
    const words = new Map<string, number>();
    let skip = 0;
    for (const item of items) {
        const p = item.review.proposal;
        if (!p || (item.human && (p.do === 'drop' || p.do === 'merge'))) {
            skip++;
            continue;
        }
        tasks.push(item.task);
        const word = p.do === 'merge' ? k.kinds.merge(p.into ?? '') : k.kinds[p.do];
        words.set(word, (words.get(word) ?? 0) + 1);
    }
    return { tasks, parts: [...words].map(([w, n]) => `${n}× ${w}`).join(' · '), skip };
}

/** A family of a move said by its parents' names the glance carries ("Jan + Marie"), else its ID. */
export function phoneMoveFamily(parents: readonly string[], family: string, people: People): string {
    const names = parents.map(p => people[p]?.name ?? '');
    return names.length > 0 && names.every(Boolean) ? names.join(' + ') : family;
}

/** A move's names on a device: the child, the family it is in (or was in) and the other. */
export function phoneMoveNames(m: ChildMove, people: People): { child: string; from: string; to: string } {
    return {
        child: people[m.person]?.name ?? m.person,
        from: phoneMoveFamily(m.fromParents, m.from, people),
        to: phoneMoveFamily(m.toParents, m.to, people),
    };
}
