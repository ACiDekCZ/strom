/**
 * "Tasks for an agent" (1219): what Awaiting action holds, as one plain text (Markdown) an AI agent with computer
 * use reads at a glance — every item in the order the app shows it, and under it what is to be done and what the
 * app knows for it (where, the website, the book and its images, the folder, the options of a decision, how it is
 * answered and marked done). A decision only a person makes says so. Pure: the items come checked from the
 * research's status (research-link.ts); names, directions and hypotheses through `ctx`. The words are the app's
 * language (strings.live.agentTasks and the labels the app's own buttons carry).
 */

import type { LiveBooks, LiveWaiting, WaitingGroupKind } from './research-link.js';
import { researchTaskRef } from './research-link.js';
import {
    deliverSentence, deliverWebUrl, imageRanges, imagesState, isSortedOrder, orderWaiting, sortWaiting, waitingDeliver, waitingForImages,
    waitingPhase, waitingPhases, waitingSection, type WaitingGroupOpts, type WaitingOrder,
} from './research-waiting.js';
import { bookTitle } from './research-books.js';
import { candidateLetter } from './waiting-places.js';
import type { ResearchHypothesis } from './types.js';
import { getStringsForLang, type Language } from './strings.js';

/** What the text is made with: the language, the order the app draws, and what the app knows beside the items. */
export interface AgentTextContext {
    lang: Language;
    /** The research's name ('' = not said). */
    research?: string;
    /** When the text is made (its "As of"). */
    now: number;
    /**
     * The order Awaiting action is drawn in (stored on this device) and its groups; `grouped`: the research sends
     * sections and phases (`waiting.groups`), else the rows in its order (or sorted) as the app draws them.
     */
    order?: WaitingOrder;
    groups?: boolean;
    groupOpts?: WaitingGroupOpts;
    grouped?: boolean;
    /** The research's books (`/status.books`): a book's title, archive and website. */
    books?: LiveBooks | null;
    /** A person's name by their REFN (null: not in the tree). Never their dates. */
    personName?: (refn: string) => string | null;
    /** A direction's name by its id ('' = none shown). */
    directionName?: (id: string) => string;
    /** Where the item's task stands beside the directions, as its row says it (spec 050; '' = the direction's name only). */
    lineText?: (w: LiveWaiting) => string;
    /** The research's hypotheses (from its tree) by id. */
    hypotheses?: ReadonlyMap<string, ResearchHypothesis>;
    /** The item's heading as its row says it, where it is not `what` (a story, a branch, a file set aside…). */
    title?: (w: LiveWaiting) => string | null;
}

/**
 * Kinds an agent leaves to a person: consent to an archive's terms (`permission`), a site only a person may look
 * at (`check`; the research takes its answer from a person only), the person's own research taken over
 * (`takeover`), where the app's people came from (`import`), what the person deleted in the app (`deleted`), whom the person's file does not have (`missing`), the person's own edit against the research's
 * (`conflict`), an approved story's new text (`story`, `houseStory`). A task asking to take back facts
 * (`takeBack`) as well.
 */
const PERSON_DECIDES: ReadonlySet<string> = new Set(['permission', 'check', 'takeover', 'import', 'deleted', 'missing', 'conflict', 'story', 'houseStory', 'same', 'result-left']);

export function decidedByPerson(w: LiveWaiting): boolean {
    return (!!w.kind && PERSON_DECIDES.has(w.kind)) || !!w.takeBack;
}

/** An `on` that only says "the user" (no text of its own). */
function onSaysNothing(on: string | undefined): boolean {
    return !on || /^\s*user\s*$/i.test(on);
}

/** The items as the app lists them: to do, then awaiting a reply, each in the order and groups drawn. */
export function agentTaskOrder<T extends LiveWaiting>(items: readonly T[], ctx: Pick<AgentTextContext, 'order' | 'groups' | 'groupOpts' | 'grouped'>):
    { todo: T[]; sent: T[] } {
    const order = ctx.order ?? 'recommended';
    if (!ctx.grouped) {
        // An older research: no phases, sections or places; its order, or sorted as chosen.
        const rows = isSortedOrder(order) ? sortWaiting(items, order) : orderWaiting(items);
        return { todo: rows.filter(w => waitingPhase(w) === 'todo'), sent: rows.filter(w => waitingPhase(w) === 'sent') };
    }
    const phases = waitingPhases(items, 'all', order, ctx.groups ?? true, ctx.groupOpts ?? {});
    return { todo: phases.todo.flatMap(g => g.items), sent: phases.sent.flatMap(g => g.items) };
}

/** A day as the research's ISO time says it (YYYY-MM-DD), '' when not readable. */
function isoDay(at: string | undefined): string {
    if (!at) return '';
    const ts = Date.parse(at);
    return Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : '';
}

/** One line of text: newlines of the research's text kept apart from the list's lines. */
function oneLine(text: string): string {
    return text.replace(/\s*\n\s*/g, ' / ').trim();
}

/**
 * The text for an agent: a heading, what it lists, then each item under its number. `shown`: only the items the
 * app's filter or search shows (their ids; to do and awaiting a reply alike, in the same order); null: all, to do
 * first, then awaiting a reply. The counts are always of all of them.
 */
export function waitingAgentText(items: readonly LiveWaiting[], ctx: AgentTextContext, shown: ReadonlySet<string> | null = null): string {
    const S = getStringsForLang(ctx.lang);
    const A = S.live.agentTasks;
    const { todo, sent } = agentTaskOrder(items, ctx);
    const out: string[] = [`# ${A.title}`, ''];
    if (ctx.research) out.push(A.research(ctx.research));
    out.push(A.asOf(new Date(ctx.now).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'));
    out.push(A.counts(todo.length, sent.length));
    const listedTodo = shown ? todo.filter(w => shown.has(w.id)) : todo;
    const listedSent = shown ? sent.filter(w => shown.has(w.id)) : sent;
    out.push(shown ? A.listedFiltered(listedTodo.length + listedSent.length, todo.length + sent.length) : A.listedAll);
    out.push('', A.intro, '');
    if (listedTodo.length === 0 && listedSent.length === 0) {
        out.push(A.none, '');
        return out.join('\n');
    }
    let n = 0;
    const phase = (title: string, list: readonly LiveWaiting[]): void => {
        if (list.length === 0) return;
        out.push(`## ${title} · ${list.length}`, '');
        for (const w of list) out.push(...agentTaskBlock(w, ++n, ctx), '');
    };
    phase(S.live.waitingPhaseTodo, listedTodo);
    phase(S.live.waitingPhaseSent, listedSent);
    return out.join('\n');
}

/** One item: its heading (number, id, text), then its lines. */
export function agentTaskBlock(w: LiveWaiting, n: number, ctx: AgentTextContext): string[] {
    const S = getStringsForLang(ctx.lang);
    const A = S.live.agentTasks;
    const L = S.live;
    const lines: string[] = [];
    const line = (label: string, value: string | null | undefined): void => {
        const v = value ? oneLine(value) : '';
        if (v) lines.push(`- ${label}: ${v}`);
    };
    const title = oneLine(ctx.title?.(w) ?? w.what) || w.what;
    lines.push(`### ${n}. ${w.id} · ${title}`);
    const section = waitingSection(w);
    const group = w.group && w.kind !== 'place' && w.kind !== 'handed' ? `${w.group.name} (${L.waitingGroupKinds[w.group.kind as WaitingGroupKind] ?? w.group.kind})` : '';
    line(A.kind, [w.kind === 'handed' ? L.waitingHandedKind : L.waitingKinds[section], group].filter(Boolean).join(' · '));
    if (!onSaysNothing(w.on) && w.kind !== 'place' && w.kind !== 'handed') line(A.onLabel, w.on);
    line(A.to, w.to);
    // The people it is about: their REFN and name (never their dates).
    const ids = [...new Set([...(w.person ? [w.person] : []), ...(w.personIds ?? [])])];
    const who = ids.map(id => {
        const name = ctx.personName?.(id) ?? null;
        return name ? `${id} ${name}` : id;
    });
    line(who.length > 1 ? A.people : A.person, who.join(', '));
    const lineText = ctx.lineText?.(w) ?? '';
    if (lineText) line(A.direction, lineText);
    else if (w.research) line(A.direction, ctx.directionName?.(w.research) ?? '');
    // The book and its images, where they go and from which website.
    const bookId = w.book && w.kind !== 'place' ? w.book : w.inbox?.recordset;
    const book = bookId ? ctx.books?.list.find(b => b.id === bookId) ?? null : null;
    const web = w.url ?? (book ? deliverWebUrl(w, book) : null) ?? w.group?.url ?? null;
    line(A.website, web);
    const bookName = book ? bookTitle(book) : w.inbox?.book;
    if (bookName || bookId) {
        const archive = book?.archive?.name;
        line(A.book, [bookName, bookId && bookId !== bookName ? `(${bookId})` : '', archive ? `· ${archive}` : ''].filter(Boolean).join(' '));
    }
    const img = imagesState(w);
    if (img) {
        const parts = [
            img.images ? A.imagesAsked(img.images) : img.wanted ? A.imagesAsked(imageRanges(img.wanted)) : '',
            img.want !== undefined ? A.imagesSaved(img.have, img.want) : '',
            img.missing && img.missing.length > 0 ? A.imagesMissing(imageRanges(img.missing)) : '',
        ].filter(Boolean);
        line(A.images, parts.join(' · '));
    }
    // A task by hand (`waiting.detail`): where to look, in its order, and when it is done.
    if (w.where?.length) line(A.where, w.where.length === 1 ? w.where[0] : w.where.map((p, i) => `${i + 1}) ${p}`).join('; '));
    line(A.doneWhen, w.doneWhen);
    if (w.inbox) line(A.folder, w.inbox.dir || w.inbox.folder);
    if (waitingForImages(w)) line(A.deliver, deliverSentence(waitingDeliver(w, ctx.books ?? null), L.waitingTask));
    if (w.kind === 'handed') line(L.waitingHandedKind, [w.handed?.to, w.handed?.since].filter(Boolean).join(' · '));
    else if (waitingPhase(w) === 'sent') line(A.sentOn, w.sentDay ?? isoDay(w.sentAt ?? w.at));
    else line(A.since, isoDay(w.at));

    // Handed over (spec 201): with someone else, nothing to answer.
    if (w.kind === 'handed') return lines;

    // What is decided and how it is answered.
    const human = decidedByPerson(w);
    if (w.kind === 'place') placeLines(w, line, ctx);
    else if (w.kind === 'hypothesis') {
        const h = ctx.hypotheses?.get(w.id);
        const versions = (h?.variants ?? []).map(v => `${v.id}: ${v.title ?? ''}`.trim());
        if (versions.length > 0) line(A.options, versions.join(' | '));
        const proposal = h?.proposal?.variant !== undefined ? h.proposal.variant : w.proposal === 'none' ? null : w.proposal;
        if (proposal !== undefined) {
            const said = h?.proposal?.text?.trim();
            line(A.proposal, [proposal ? S.research.hypoProposal(proposal) : S.research.hypoProposalNone, said].filter(Boolean).join(' · '));
        }
        if (!human) line(A.answer, `${A.inAppItem}: ${A.quote(S.research.hypoPick)}`);
    } else if (w.kind === 'check') {
        line(A.options, [L.waitingTask.checkWorks, L.waitingTask.checkView, L.waitingTask.checkNo].join(' | '));
    } else if (w.takeBack) {
        line(A.takeBack, w.takeBack.ids.join(', '));
        line(A.options, `${w.takeBack.yes} | ${w.takeBack.no}`);
    }
    if (human) {
        lines.push(`- ${A.human}`);
        return lines;
    }
    if (w.kind === 'place' || w.kind === 'hypothesis') return lines;
    const task = researchTaskRef(w.id);
    if (!task || section === 'decide') {
        line(A.answer, A.inAppItem);
        return lines;
    }
    if (waitingPhase(w) === 'sent') {
        line(A.done, A.replyAnswer(L.waitingTask.answer));
    } else if (waitingForImages(w)) {
        line(A.done, A.doneImages(L.waitingTask.haveImages));
    } else if (w.kind === 'letter' || w.kind === 'family' || w.kind === 'other') {
        // A request that goes out (the research's SENDABLE kinds): marked sent, then answered when the reply comes.
        line(A.done, `${A.doneSend(L.waitingWrite.sent)}, ${A.orTerminal(`strom task sent ${task}`)}`);
        line(A.answer, A.replyAnswer(L.waitingTask.answer));
    } else {
        line(A.answer, A.inApp(L.waitingTask.answer));
    }
    return lines;
}

/** A place question: the facts' place as written, whom and when, the candidates or the change, and its answers. */
function placeLines(w: LiveWaiting, line: (label: string, value: string | null | undefined) => void, ctx: AgentTextContext): void {
    const S = getStringsForLang(ctx.lang);
    const A = S.live.agentTasks;
    const P = S.places.waiting;
    if (w.question) line(A.question, P.kind[w.question]);
    if (w.forms && w.forms.length > 0) line(A.facts, w.forms.map(f => A.quote(f)).join(', '));
    if (w.persons && w.persons > 0) {
        const y = w.years ? (w.years[0] === w.years[1] ? String(w.years[0]) : `${w.years[0]}–${w.years[1]}`) : '';
        line(A.about, P.sub(w.persons, y));
    }
    if (w.current) {
        line(A.current, [w.current.label, `${w.current.lat}, ${w.current.lon}`].filter(Boolean).join(' · '));
    }
    const opts: string[] = [];
    for (const c of w.candidates ?? []) {
        const where = [c.name, c.district, c.country].filter(Boolean).join(', ');
        const extra = [c.why, c.source ? [c.source.title, c.source.url].filter(Boolean).join(' ') : ''].filter(Boolean).join(' · ');
        opts.push(`${candidateLetter(c.id)}: ${where} (${c.lat}, ${c.lon})${extra ? ` — ${extra}` : ''}`);
    }
    for (const o of opts) line(A.option, o);
    if (w.question === 'form' && w.change) {
        line(A.change, P.formExplain(P.formPlace(w.change.from.place, w.change.from.house), P.formPlace(w.change.to.place, w.change.to.house), w.change.facts));
    }
    const answers = w.question === 'form' ? [P.yes, P.no]
        : w.question === 'conflict' ? [...(w.candidates ?? []).map(c => P.fixTo(c.name)), P.keep]
            : [...(w.candidates ?? []).map(c => P.isThisLabel(candidateLetter(c.id), c.name)), P.none, P.dunno];
    line(A.answer, `${A.inAppItem}: ${answers.map(a => A.quote(a)).join(' | ')}`);
}
