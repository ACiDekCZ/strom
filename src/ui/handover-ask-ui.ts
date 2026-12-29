/**
 * What a result of a task handed over left to a person (spec 201 §7), as items
 * of Awaiting action: a possible same person — added as a new one with a
 * question, joined only on a person's word — and a result not decided whole.
 * The question is a hypothesis of the research, so it is decided as one,
 * sealed (postDecide): yes is its version that joins these two, no is that
 * none holds.
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import type { LiveWaiting } from '../research-link.js';
import { samePersonVariant, type HandoverAsk, type HandoverPerson } from '../task-handover.js';
import type { DecideResult } from '../research-decide.js';
import { dropResearchWaitingItem } from '../research-device.js';
import { researchHypotheses } from '../view-links.js';
import { inDeviceMode } from './device-mode-ui.js';
import { handoverOffered } from '../task-handover-view.js';
import { lostOutcome } from '../handover-lost.js';
import { LOST_ASK_MS, whereOf } from './handover-give-ui.js';
import { el, liveSession, researchSession, type LiveSession } from './research-ui.js';
import { hypothesisPersonIds } from './hypothesis-waiting-ui.js';
import { handoverAskLine, nameOf } from './handover-ask-words.js';
import { spinEl } from './busy.js';
import { uiModule } from './module.js';
import { itemKey } from './waiting-images-ui.js';
import { writeRefusedText } from './house-write-said.js';
import { overviewChanged } from '../windows/overview-window.js';

type SameAsk = Extract<HandoverAsk, { kind: 'same' }>;

const L = (): typeof strings.live.handover => strings.live.handover;

/** The questions being decided now (item ids). */
const deciding = new Set<string>();
/** Decisions sent for each question: a look at how one without an answer ended goes on only for the last. */
const tried = new Map<string, number>();
/** Settled here (itemKey): hidden until a status of the research leaves them out (one read before still has them). */
const answered = new Set<string>();

export const handoverAskMethods = uiModule({
    /** What waits without the questions settled here that the research still lists. */
    withoutHandoverAnswers(s: LiveSession, items: LiveWaiting[]): LiveWaiting[] {
        const there = new Set(items.map(w => itemKey(s, w.id)));
        for (const key of [...answered]) if (key.startsWith(itemKey(s, '')) && !there.has(key)) answered.delete(key);
        return answered.size ? items.filter(w => !w.handoverAsk || !answered.has(itemKey(s, w.id))) : items;
    },

    /** Its detail in the overview: both people with yes and no, or the way to what is left of the result. */
    handoverAskDetail(s: LiveSession, w: LiveWaiting, show: (refn: string) => (() => void) | null): HTMLElement | null {
        const a = w.handoverAsk;
        if (!a) return null;
        const t = L();
        const box = el('div', 'handover-detail');
        const offered = handoverOffered(s, inDeviceMode());
        // Whether two people are one is decided on the computer with the research (its answers to a device do not have it).
        const here = offered && !inDeviceMode();
        const row = el('div', 'research-overview__waiting-actions handover-actions');
        const act = (text: string, what: string, run: () => void): HTMLButtonElement => {
            const b = row.appendChild(el('button', 'live-waiting-answer', text));
            b.type = 'button';
            b.dataset.handover = what;
            b.dataset.focusKey = `handover:${what}:${w.id}`;
            b.onclick = run;
            return b;
        };
        if (a.kind === 'result-left') {
            if (!a.file) box.appendChild(el('p', 'handover-quiet', t.leftNeedFile));
            if (offered) act(a.file ? t.decide : t.leftPickFile, 'left', () => this.handoverLeftOpen(w.id));
        } else {
            const pair = box.appendChild(el('ul', 'handover-ask-pair'));
            for (const [p, said] of [[a.other, t.sameTree], [a.person, t.sameNew]] as const) {
                const li = pair.appendChild(el('li'));
                li.appendChild(el('span', 'handover-quiet', said));
                const go = p.id ? show(p.id) : null;
                const name = li.appendChild(go ? el('button', 'live-person-link', nameOf(p)) : el('span', '', nameOf(p)));
                if (go) {
                    (name as HTMLButtonElement).type = 'button';
                    name.onclick = go;
                }
                const life = [p.born ? `* ${p.born}` : '', p.died ? `† ${p.died}` : ''].filter(Boolean).join('  ');
                if (life) li.appendChild(el('span', 'handover-quiet', life));
            }
            if (here) {
                const busy = deciding.has(w.id);
                for (const [text, take] of [[t.sameYes, 'same'], [t.sameNo, 'other']] as const) {
                    const b = act(text, take, () => void this.handoverSameDecide(w.id, take));
                    if (busy) {
                        b.setAttribute('aria-disabled', 'true');
                        if (take === 'same') b.prepend(spinEl(14), ' ');
                    }
                }
            }
        }
        if (row.childElementCount) box.appendChild(row);
        if (here && a.kind === 'same') box.appendChild(el('p', 'handover-quiet', t.sameAskSays));
        return box;
    },

    /** What is left of a result: its overview with only that; the research without the file asks for it. */
    handoverLeftOpen(id: string): void {
        const s = researchSession();
        const a = s?.waiting.find(w => w.id === id)?.handoverAsk;
        if (!s || s.ended || a?.kind !== 'result-left') return;
        if (a.file) this.showHandoverAccept({ where: whereOf(s), sha: a.file, name: '', rest: true });
        else this.showHandoverPick(L().leftNeedFile, whereOf(s));
    },

    /** Yes joins the two through the research, no closes the question; sealed, paired first when it is not. */
    async handoverSameDecide(id: string, take: 'same' | 'other'): Promise<void> {
        const s = researchSession();
        const a = s?.waiting.find(w => w.id === id)?.handoverAsk;
        if (!s || s.ended || a?.kind !== 'same' || deciding.has(id)) return;
        const t = L();
        const say = (text: string): void => { this.showToast(text, 8000, { kind: 'handover-ask', notice: true, alert: true }); };
        // Which version joins them is only what the tree says of the hypothesis: never guessed.
        const variant = take === 'same' ? samePersonVariant(researchHypotheses(DataManager.getData()).get(a.hypothesis), a) : null;
        if (take === 'same' && !variant) {
            this.showToast(t.sameNeedLoad, 8000, { kind: 'handover-ask', alert: true, action: { label: strings.research.loadNewVersion, run: () => void this.researchLoadNewer() } });
            return;
        }
        deciding.add(id);
        this.handoverAsksDrawn(s);
        const where = whereOf(s);
        // Settled: gone from the list and its counts before the version is asked about — that question may wait for its answer.
        const settled = (): void => {
            this.handoverAskSettled(s, id);
            this.researchStatusAfterWrite(s);
            this.handoverAsksDrawn(s);
        };
        let result: DecideResult | null = null;
        try {
            if (await this.handoverTarget(where)) {
                result = await this.postDecide('hypothesis', a.hypothesis, variant ? { variant, was: 'open' } : { abandon: true, was: 'open' });
            }
        } finally {
            deciding.delete(id);
        }
        if (!result || (!result.ok && result.code === 'unpaired')) say(t.errPair);
        else if (result.ok) {
            settled();
            this.showToast(take === 'same' ? t.sameJoined(nameOf(a.person)) : t.sameApart(nameOf(a.person)), 6000, { kind: 'handover-ask', notice: true });
            await this.handoverSameLoad(a, result.head);
        } else if (result.code === 'hypothesis.decided') {
            settled();
            say(t.askGone);
            await this.handoverSameLoad(a, '');
        } else if (result.code === 'network') {
            say(t.moveUnsure);
            void this.handoverSameFindOut(s, id, a);
        } else say(writeRefusedText(result, held => this.researchWriteHeldText(held, false).toast));
        this.researchStatusAfterWrite(s);
        this.handoverAsksDrawn(s);
    },

    /** No answer to a decision: the research says once it is back whether the question still stands. */
    async handoverSameFindOut(s: LiveSession, id: string, a: SameAsk): Promise<void> {
        const mine = (tried.get(id) ?? 0) + 1;
        tried.set(id, mine);
        const said = await lostOutcome({
            on: () => tried.get(id) === mine && !deciding.has(id), watched: () => s.waiting.some(w => w.id === id),
            read: () => this.askResearchBridge(s.researchId, LOST_ASK_MS), landed: now => !now.waiting.some(w => w.id === id),
        });
        if (!said) return;
        if (said === 'none') {
            this.showToast(L().moveBack, 8000, { kind: 'handover-ask', alert: true });
            return;
        }
        this.handoverAskSettled(s, id);
        this.handoverAsksDrawn(s);
        this.showToast(L().askDone, 6000, { kind: 'handover-ask', notice: true });
        await this.handoverSameLoad(a, '');
    },

    /** The research's tree after it: with a person of the hypothesis here, as after any decision of one. */
    async handoverSameLoad(a: SameAsk, head: string): Promise<void> {
        const person = hypothesisPersonIds(a.hypothesis, a.person.id ?? undefined)[0];
        try {
            if (person) await this.researchHypothesisDecidedLoad(person, a.hypothesis);
            else await this.researchLoadNewer();
        } finally {
            if (head) this.researchDecideLoadEnd(head);
        }
    },

    /** Decided: the item goes at once, not only with the next status. */
    handoverAskSettled(s: LiveSession, id: string): void {
        answered.add(itemKey(s, id));
        dropResearchWaitingItem(s.researchId, id);
        for (const x of new Set([s, liveSession(), researchSession()])) {
            if (!x || x.researchId !== s.researchId) continue;
            x.waiting = x.waiting.filter(w => w.id !== id);
            if (x.waitingView.detail === id) x.waitingView.detail = null;
        }
    },

    handoverAsksDrawn(s: LiveSession): void {
        if (liveSession() === s) this.renderLivePanel();
        if (this.isResearchOverviewOpen()) this.renderResearchOverview();
        // The overview in its own window hears it also when none is drawn here.
        overviewChanged();
    },
});
