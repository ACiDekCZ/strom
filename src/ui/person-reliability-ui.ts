/**
 * The reliability marks of the person card and of the relationships panel
 * (spec 066 §2): the person-origin row under the person's header, the pills
 * at the name, sex and occupation fields and at the events, and the marks
 * of the parent and partner links. Where the steps come from: the research's
 * tree with `origin` in its bridge's features, otherwise the app's own
 * import record (src/reliability.ts). Settings → "Reliability on the person
 * card" off: no marks there at all.
 */

import { DataManager } from '../data.js';
import { SettingsManager } from '../settings.js';
import { Partnership, Person, PersonId } from '../types.js';
import { importRecordOf } from '../import-origin.js';
import {
    FactMark, OutputMarkOptions, PersonOriginSummary, ReliabilityOptions, outputFactMark, personOriginSummary, reliabilityStep,
    reliabilityOptionsOf,
} from '../reliability.js';
import { treeHasAnySource } from '../evidence-level.js';
import {
    factMarkHtml, originRowPillHtml, personMarksLayout, reliabilityHtml, reliabilityTitle,
    ReliabilityHtmlOptions,
} from './fact-status.js';
import { installStatusTips } from './status-tip.js';
import { uiModule } from './module.js';
import { TreeRenderer } from '../renderer.js';
import { HELP_TOPICS } from '../help/topics.js';
import { openHelp } from './help-ui.js';
import { keepPinnedStatusTip, verifyLocalEvidence } from './verify-ui.js';

/** What the person card shows of the marks, computed once per drawing. */
export interface PersonReliabilityView {
    summary: PersonOriginSummary;
    /** Pills at the facts (false: the one pill of the origin row stands for them all, or the setting is off). */
    atFacts: boolean;
    opts: OutputMarkOptions;
    /** Whose facts (the pills' status tips list the fact's sources). */
    personId: PersonId;
}

/**
 * The facts' marks show in the app (the person card, its window, the person page's and the family pages'
 * windows): the open file carries its facts' reliability (spec 167 §4), or Settings › the person card's marks.
 */
export function reliabilityMarksOn(): boolean {
    return !!DataManager.fileReliability()?.on || SettingsManager.isReliabilityCardEnabled();
}

export const personReliabilityMethods = uiModule({
    /**
     * The status tip of every reliability pill and card mark (status-tip.ts):
     * installed at start, told where the tree's data is and what its links open.
     */
    installStatusTipHost(): void {
        const ui = this;
        installStatusTips({
            data: () => DataManager.getData(),
            options: () => ui.reliabilityOptionsNow(),
            cardStatus: (id) => TreeRenderer.cardSignalsFor(id as PersonId)?.status ?? null,
            story: (id) => {
                const sig = TreeRenderer.cardSignalsFor(id as PersonId);
                return sig?.showStory ? sig.story : null;
            },
            personSourceCount: (id) => ui.personSourceCount(id as PersonId),
            openSource: (id, ctx) => { if (id) ui.showSourceViewer(id, ctx); },
            openPersonSources: (id, focus) => {
                if (ui.dialogStack.length === 0) ui.clearDialogStack();
                ui.pushDialog('person-sources-modal');
                ui.showPersonSourcesDialog(id as PersonId, focus);
            },
            openStory: (id) => ui.openPersonStory(id as PersonId),
            openHelp: (trigger) => { void openHelp(HELP_TOPICS.reliability, trigger ?? undefined); },
            treeKnowsOrigin: () => TreeRenderer.treeKnowsOriginNow(),
        });
        this.installVerifyUi();
    },

    /**
     * Where the steps come from now: the active research tree and whether its data carry the research's
     * origin — its bridge names `origin`, or the tree stored from such a research has it. The marks never
     * wait for the bridge (the same before it answers and without it); what needs it (Revert, verify)
     * asks the bridge itself.
     */
    reliabilityOptionsNow(): ReliabilityOptions {
        // A file that carries its facts' reliability (spec 167 §4): its author's kind of tree, no bridge.
        const file = DataManager.fileReliability();
        if (file) return DataManager.derived('reliability-options', `file|${file.researchTree}`, data => reliabilityOptionsOf(data, false, file.researchTree));
        const live = this.researchShowsOriginNow();
        const researchTree = !!this.activeResearchId();
        // The tree's origin words read every person: once per state of the tree (spec 160 U2).
        const opts = DataManager.derived('reliability-options', `${live}|${researchTree}`, data => reliabilityOptionsOf(data, live, researchTree));
        // A confirmation the research's bridge took shows at once (spec 065, src/ui/verify-ui.ts).
        return { ...opts, evidence: verifyLocalEvidence };
    },

    /**
     * The marks' options of the active tree for every place that draws a fact's mark (spec 167 §1):
     * reliabilityOptionsNow and whether the tree has any source (a tree without the origin marks
     * a fact by its citations then); in an open file, the living it protects (DataManager.fileShielded).
     */
    outputMarkOptionsNow(): OutputMarkOptions {
        // An open file's protected living carry no mark anywhere (spec 167 §4): the person card, the pages, the book.
        const shielded = DataManager.fileShielded();
        return {
            ...this.reliabilityOptionsNow(), treeHasSources: DataManager.derived('tree-has-sources', '', treeHasAnySource),
            ...(shielded ? { shielded } : {}),
        };
    },

    /** The person card's marks (null: the setting is off). */
    personReliabilityView(person: Person): PersonReliabilityView | null {
        if (!reliabilityMarksOn()) return null;
        const opts = this.outputMarkOptionsNow();
        const summary = personOriginSummary(DataManager.getData(), person, opts);
        return { summary, atFacts: personMarksLayout(summary).atFacts, opts, personId: person.id };
    },

    /** One fact's pill on the person card ('' where none stands). */
    personFactMarkHtml(view: PersonReliabilityView | null, fact: string, extra: ReliabilityHtmlOptions = {}): string {
        if (!view || !view.atFacts) return '';
        const r = view.summary.facts.find(f => f.fact === fact);
        return r ? factMarkHtml(r, { research: view.opts.originFeature, fact, personId: view.personId, ...extra }) : '';
    },

    /**
     * The person card's origin row and the pills at its fields (name, sex,
     * occupation); the events list draws its own. Null: none (a new person).
     */
    renderPersonReliability(personId: PersonId | null): void {
        this.installStatusTipHost();
        const modal = document.getElementById('person-modal');
        modal?.querySelectorAll('.form-group > label > .fact-status').forEach(n => n.remove());
        const row = document.getElementById('pm-origin');
        const person = personId ? DataManager.getPerson(personId) : null;
        const view = person ? this.personReliabilityView(person) : null;
        if (row) {
            const layout = view ? personMarksLayout(view.summary) : { row: null };
            row.hidden = !layout.row;
            row.innerHTML = '';
            if (layout.row && view) {
                const text = document.createElement('span');
                text.className = 'person-origin-text';
                text.textContent = layout.row.text;
                row.appendChild(text);
                if (layout.row.step) row.insertAdjacentHTML('beforeend', originRowPillHtml(view.summary, layout.row.step, { research: view.opts.originFeature, personId: view.personId }));
            }
        }
        // "Originally from the family tree" under the name and the sex (not marks: whatever the setting says).
        this.renderPersonFactOrigins(personId);
        // "Verify facts (N)" above the events, as the card mark's tip offers it (whatever the marks setting says).
        this.renderPersonVerifyRow(person ? personId : null);
        if (!person || !view) return;
        const put = (label: Element | null | undefined, html: string): void => {
            if (!label || !html) return;
            const tmp = document.createElement('template');
            tmp.innerHTML = html.trim();
            const pill = tmp.content.firstElementChild;
            if (pill) label.insertBefore(pill, label.querySelector('.pm-conflict-tag'));
        };
        // The name after marriage: the research's status of it, quiet (no tip, no action) and in no mark
        // of the card, whether or not the facts have pills (066 K6.3).
        if (person.marriedNameStatus && person.marriedSurname?.trim()) {
            const step = reliabilityStep({ status: person.marriedNameStatus });
            put(document.querySelector('#person-modal label[for="input-married-surname"]'),
                reliabilityHtml(step, step ? reliabilityTitle(step) : '', { inert: true, fact: 'name:married' }));
        }
        if (!view.atFacts) return;
        // The name: at the given name and the surname, each while it is the part from the family tree.
        const name = view.summary.facts.find(f => f.fact === 'name');
        if (name) {
            const parts = name.step === 'import' && name.fromParts.length > 0 ? name.fromParts : null;
            const html = this.personFactMarkHtml(view, 'name');
            if (!parts || parts.includes('GIVN')) put(document.querySelector('#person-modal label[for="input-firstname"]'), html);
            if (!parts || parts.includes('SURN')) put(document.getElementById('lastname-label'), html);
        }
        put(document.getElementById('gender-segment')?.closest('.form-group')?.querySelector(':scope > label'),
            this.personFactMarkHtml(view, 'sex'));
        const occupation = this.latestQuickEvent(person, 'occupation', 'note');
        if (occupation) put(document.querySelector('#person-modal label[for="input-occupation"]'), this.personFactMarkHtml(view, `event:${occupation.id}`));
    },

    /** The open person card marked again (a setting changed, a research version loaded); a pinned status tip stays. */
    refreshPersonReliability(): void {
        const modal = document.getElementById('person-modal');
        if (!modal?.classList.contains('active') || !this.currentId) return;
        const id = this.currentId;
        keepPinnedStatusTip(() => {
            this.renderPersonReliability(id);
            this.renderEventsList();
        });
    },

    /**
     * The mark of a parent link or a partner link in the relationships panel:
     * from the app's own import record (the link came from a loaded family
     * tree), whatever the research says of the facts.
     */
    relationLinkMarkHtml(importId: string | undefined): string {
        if (!importId || !reliabilityMarksOn()) return '';
        const record = importRecordOf(DataManager.getData(), importId);
        const step = record ? reliabilityStep({ valueFromImport: true }) : null;
        if (!step || !record) return '';
        this.installStatusTipHost();
        return reliabilityHtml(step, reliabilityTitle({ ...step, importRecord: record }));
    },

    /** A couple's fact (wedding, divorce, a couple's event) as a pill ('' for none). */
    partnershipFactMarkHtml(ps: Partnership, fact: string, extra: ReliabilityHtmlOptions = {}): string {
        if (!reliabilityMarksOn()) return '';
        const opts = this.outputMarkOptionsNow();
        const r: FactMark | null = outputFactMark(DataManager.getData(), ps, fact, opts);
        if (!r) return '';
        if (!extra.inert) this.installStatusTipHost();
        return factMarkHtml(r, { research: opts.originFeature, fact, partnershipId: ps.id, ...extra });
    },
});
