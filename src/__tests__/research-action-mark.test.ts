/**
 * The marks of the research's actions (Milan, 2 Nov 2026): nothing for what
 * stays in the app or goes through the bridge, the terminal mark for what
 * opens the research's terminal, AI and the terminal mark where an agent
 * works there. One map by the link's action; no ◆ and no ↗ on these actions.
 */

import { describe, it, expect, afterEach } from 'vitest';
import {
    RESEARCH_LINK_ACTIONS, RESEARCH_LINK_MARKS, RESEARCH_ACTION_MARKS, researchLinkMark, researchUrlMark, researchSchemeUrl,
    RESEARCH_BRIDGE_ACTIONS, RESEARCH_BRIDGE_MARKS, researchBridgeMark, setResearchDeviceState, researchDeviceAllows,
    researchDeviceMark, deviceAllows, deviceActionOfBridgeWrite, noteResearchDeviceRefused, researchDeviceLinkAllows,
    researchDeviceAgentLink, DEVICE_AGENT_START, DEVICE_AGENT_BRIDGE, houseImportLink, houseSearchLink, houseChatLink, noteResearchDeviceActions,
    findFeature,
} from '../research-link.js';
import { researchActionLabel, researchBridgeActionLabel, researchBridgeAgentLabel, researchLinkFlags } from '../ui/research-open-mark.js';
import { syncActionMark } from '../ui/research-sync-ui.js';
import { strings, setLanguage, type Language } from '../strings.js';
import { houseFeature } from '../house-bridge.js';

const TREE = '0b9e1c2a-4f3d-4c5e-8a7b-1d2e3f4a5b6c';

describe('the map of research actions to their marks', () => {
    it('gives every action of the scheme one of the three groups', () => {
        for (const a of RESEARCH_LINK_ACTIONS) expect(RESEARCH_ACTION_MARKS).toContain(RESEARCH_LINK_MARKS[a]);
        expect(Object.keys(RESEARCH_LINK_MARKS).sort()).toEqual([...RESEARCH_LINK_ACTIONS].sort());
    });

    it('sorts the actions by what their link does in the research', () => {
        // Without a terminal: the system's viewer, the app's window.
        for (const a of ['excerpt', 'media', 'app', 'live'] as const) expect(researchLinkMark(a)).toBe('none');
        // A book's folder opened in the system's file manager (spec 105): no terminal, no agent.
        expect(researchLinkMark('book')).toBe('none');
        // The terminal asks or writes tasks: nothing paid on the click (a kind of history added, its alignment,
        // a review, a new direction or its restart).
        // A hypothesis decided or its decision changed there, who decides them confirmed there (spec 060).
        for (const a of ['open', 'history-kinds', 'history-align', 'review', 'research', 'direction', 'task', 'conflict', 'experiment',
            'hypothesis', 'hypotheses', 'runs'] as const) {
            expect(researchLinkMark(a)).toBe('terminal');
        }
        // An agent at work: a conversation, a place's history, the places' identification or the queue's work started there.
        for (const a of ['chat', 'history', 'places', 'work'] as const) expect(researchLinkMark(a)).toBe('agent');
    });

    it('refines a task, a conflict and an experiment by what is asked of it', () => {
        expect(researchLinkMark('task', { taskDo: 'chat' })).toBe('agent');
        expect(researchLinkMark('task', { taskDo: 'park' })).toBe('terminal');
        expect(researchLinkMark('conflict', { conflictDo: 'agent' })).toBe('agent');
        expect(researchLinkMark('conflict', { conflictDo: 'decide' })).toBe('terminal');
        // Correcting the person's fact by the decision in the research's terminal (spec 196 K1.2 §5): the terminal mark.
        expect(researchLinkMark('conflict', { conflictDo: 'apply' })).toBe('terminal');
        expect(researchLinkMark('experiment', { experimentDo: 'on' })).toBe('terminal');
        expect(researchLinkMark('experiment', { experimentDo: 'off' })).toBe('none');
        // A fix whose agent reads again (paid) starts its work on a yes; a fix without it and any undo only ask.
        expect(researchLinkMark('fixes')).toBe('terminal');
        expect(researchLinkMark('fixes', { fixPaid: true })).toBe('agent');
        expect(researchLinkMark('fixes', { fixPaid: true, fixDo: 'undo' })).toBe('terminal');
    });

    it('marks a house\'s history (spec 030 §2.10): asked for is the agent\'s, taking one\'s own research over only the terminal', () => {
        expect(researchLinkMark('house')).toBe('agent');
        expect(researchLinkMark('house', { houseDo: 'search' })).toBe('agent');
        expect(researchLinkMark('house', { houseDo: 'import' })).toBe('terminal');
        const link = houseImportLink(TREE)!;
        expect(link).toBe(`strom-research://house?tree=${TREE}&do=import`);
        expect(researchUrlMark(link)).toBe('terminal');
        expect(researchLinkFlags(link)).toEqual({ research: true, ai: false });
        expect(houseImportLink(TREE, 'strom-research-beta')).toBe(`strom-research-beta://house?tree=${TREE}&do=import`);
        expect(houseImportLink('not a tree')).toBeNull();
        expect(researchSchemeUrl('house', { tree: TREE })).toBeNull();
        // Part 2 (§4.5): a house asked for — the terminal says the estimate, the agent works on a yes.
        const search = houseSearchLink(TREE, 'belokamen|16', ['belokamen|4'])!;
        expect(search).toBe(`strom-research://house?tree=${TREE}&house=belokamen%7C16&do=search&with=belokamen%7C4`);
        expect(researchUrlMark(search)).toBe('agent');
        expect(researchLinkFlags(search)).toEqual({ research: true, ai: true });
        expect(researchSchemeUrl('house', { tree: TREE, houseDo: 'search' })).toBeNull();
        expect(researchSchemeUrl('house', { tree: TREE, houseDo: 'import', house: 'belokamen|16' })).toBeNull();
    });

    it('marks talking a house over with the agent (spec 145 T2): AI + terminal, one house, no with', () => {
        expect(researchLinkMark('house', { houseDo: 'chat' })).toBe('agent');
        const chat = houseChatLink(TREE, 'belokamen|16')!;
        expect(chat).toBe(`strom-research://house?tree=${TREE}&house=belokamen%7C16&do=chat`);
        expect(researchUrlMark(chat)).toBe('agent');
        expect(researchLinkFlags(chat)).toEqual({ research: true, ai: true });
        expect(houseChatLink(TREE, 'belokamen|16', 'strom-research-beta')).toBe(`strom-research-beta://house?tree=${TREE}&house=belokamen%7C16&do=chat`);
        // Always one house: a chat with `with` is refused, as is one without a house.
        expect(researchSchemeUrl('house', { tree: TREE, house: 'belokamen|16', houseDo: 'chat', houseWith: ['belokamen|4'] })).toBeNull();
        expect(researchSchemeUrl('house', { tree: TREE, houseDo: 'chat' })).toBeNull();
        expect(houseChatLink(TREE, 'belokamen')).toBeNull();
        expect(houseChatLink('not a tree', 'belokamen|16')).toBeNull();
    });

    it('marks the state block\'s actions by the link they launch', () => {
        expect(syncActionMark('openResearch')).toBe('terminal');
        expect(syncActionMark('sealTakeOver')).toBe('terminal');
        expect(syncActionMark('decideInResearch')).toBe('terminal');
        expect(syncActionMark('loadVersion')).toBe('none');
        // "Start the research" by its link now: the research's terminal, or only the app followed live.
        expect(syncActionMark('startResearch', researchSchemeUrl('open', { tree: TREE }))).toBe('terminal');
        expect(syncActionMark('startResearch', researchSchemeUrl('live', { tree: TREE }))).toBe('none');
    });

    it('reads the mark of a ready link from its action and do=', () => {
        const url = (action: Parameters<typeof researchSchemeUrl>[0], p: Omit<Parameters<typeof researchSchemeUrl>[1], 'tree'>, scheme?: string) =>
            researchSchemeUrl(action, { tree: TREE, ...p }, scheme)!;
        expect(researchUrlMark(url('places', { placesDo: 'run' }))).toBe('agent');
        expect(researchUrlMark(url('history-kinds', { kinds: 'all', kindsScope: 'tree' }))).toBe('terminal');
        expect(researchUrlMark(url('history-align', {}))).toBe('terminal');
        expect(researchUrlMark(url('experiment', { experiment: 'regions', experimentDo: 'off' }))).toBe('none');
        expect(researchUrlMark(url('task', { task: 'T0001', taskDo: 'chat' }))).toBe('agent');
        expect(researchUrlMark(url('conflict', { conflict: 'X0007', conflictDo: 'agent' }, 'strom-research-beta'))).toBe('agent');
        // Work on the queue (spec 052 §5): automatically or a number of tasks, both the agent's.
        expect(researchUrlMark(url('work', { workDo: 'loop' }))).toBe('agent');
        expect(researchUrlMark(url('work', { workDo: 'tasks', n: 7 }))).toBe('agent');
        // "Process now" after a try of the verification (spec 065 K7.2): the agent's work on exactly those tasks.
        expect(researchUrlMark(url('work', { workDo: 'tasks', workTasks: ['T0412', 'T0413'] }))).toBe('agent');
        expect(researchLinkFlags(url('work', { workDo: 'tasks', workTasks: ['T0412'] }))).toEqual({ research: true, ai: true });
        expect(researchUrlMark(url('book', { book: 'B0003', bookDo: 'folder' }))).toBe('none');
        expect(url('book', { book: 'B0003', bookDo: 'folder' })).toBe(`strom-research://book?tree=${TREE}&id=B0003&do=folder`);
        expect(researchLinkFlags(url('book', { book: 'B0003', bookDo: 'folder' }))).toEqual({ research: false, ai: false });
        expect(researchUrlMark('https://example.org/places')).toBeNull();
        expect(researchUrlMark('strom-research://unknown?tree=x')).toBeNull();
        expect(researchLinkFlags(url('places', { placesDo: 'run' }))).toEqual({ research: true, ai: true });
        expect(researchLinkFlags(url('experiment', { experiment: 'history', experimentDo: 'off' }))).toEqual({ research: false, ai: false });
        // A link the app does not know: the research opens, its terminal shows.
        expect(researchLinkFlags('strom-research://later?tree=x')).toEqual({ research: true, ai: false });
    });

    it('draws a label by its group: plain, the terminal mark, or AI and the terminal mark', () => {
        const none = researchActionLabel('Run now', 'none');
        expect(none).toBe('Run now');
        const terminal = researchActionLabel('Continue in the research', 'terminal');
        expect(terminal).toContain('research-open-mark');
        expect(terminal).not.toContain('research-ai-badge');
        const agent = researchActionLabel('Run now ↗', 'agent');
        expect(agent).toContain('research-open-mark');
        expect(agent).toContain('research-ai-badge');
        expect(agent).not.toContain('↗');
    });

    it('draws an agent\'s work asked through the bridge with the AI badge alone, no terminal mark (spec 058)', () => {
        const label = researchBridgeAgentLabel('In the research');
        expect(label).toContain('research-ai-badge');
        expect(label).not.toContain('research-open-mark');
        // The badge stays with the last word; the hidden words name it.
        expect(label).toContain('<span class="research-open-nowrap">research<span class="research-open-sr">, AI</span>');
    });

    it('gives every action asked through the bridge its group: verifying is the AI badge alone, the rest nothing (spec 065)', () => {
        expect(Object.keys(RESEARCH_BRIDGE_MARKS).sort()).toEqual([...RESEARCH_BRIDGE_ACTIONS].sort());
        expect(RESEARCH_BRIDGE_MARKS.verify).toBe('bridgeAgent');
        expect(RESEARCH_BRIDGE_MARKS['verify-bulk']).toBe('bridgeAgent');
        expect(RESEARCH_BRIDGE_MARKS['fact-confirm']).toBe('none');
        expect(RESEARCH_BRIDGE_MARKS['verify-stop']).toBe('none');
        // Splitting the older locations (spec 075 §5): the research's code, no agent, no terminal.
        expect(RESEARCH_BRIDGE_MARKS['sources-split']).toBe('none');
        // Sort with the agent (spec 102 §13): an agent through the bridge, the AI badge alone.
        expect(RESEARCH_BRIDGE_MARKS['material-sort']).toBe('bridgeAgent');
        // Stop one run and the most runs at once (spec 126 U10): through the bridge, no terminal, no new agent: nothing.
        expect(RESEARCH_BRIDGE_MARKS['run-stop']).toBe('none');
        expect(RESEARCH_BRIDGE_MARKS['run-limit']).toBe('none');
        // Deciding in the app and "Pair and send" (spec 174 U4 §7, D2): sealed through the bridge, the code in the research's window.
        for (const a of ['conflict-decide', 'hypothesis-decide', 'decide-bulk', 'here-pair'] as const) expect(RESEARCH_BRIDGE_MARKS[a]).toBe('none');
        expect(researchBridgeActionLabel(strings.conflict.pairSend, 'here-pair')).toBe(strings.conflict.pairSend);
        // Correcting the person's fact after a decided conflict (spec 196 K1.2): through the bridge, nothing.
        expect(RESEARCH_BRIDGE_MARKS['conflict-apply']).toBe('none');
        expect(researchBridgeActionLabel(strings.materials.agentSort.sort, 'run-stop')).not.toContain('research-ai-badge');
        const sort = researchBridgeActionLabel(strings.materials.agentSort.sort, 'material-sort');
        expect(sort).toContain('research-ai-badge');
        expect(sort).not.toContain('research-open-mark');
        expect(researchBridgeActionLabel(strings.sources.split.go(3), 'sources-split')).toBe(strings.sources.split.go(3));
        const verify = researchBridgeActionLabel(strings.verify.start, 'verify');
        expect(verify).toContain('research-ai-badge');
        expect(verify).not.toContain('research-open-mark');
        const bulk = researchBridgeActionLabel(strings.verify.tryN(5), 'verify-bulk');
        expect(bulk).toContain('research-ai-badge');
        expect(bulk).not.toContain('research-open-mark');
        expect(researchBridgeActionLabel(strings.verify.scan, 'fact-confirm')).toBe(strings.verify.scan);
        expect(researchBridgeActionLabel(strings.verify.stop, 'verify-stop')).toBe(strings.verify.stop);
        // The story of a house (spec 145 T4): the agent writes it, its task on top of the queue, through the bridge.
        expect(RESEARCH_BRIDGE_MARKS['house-story']).toBe('bridgeAgent');
        const story = researchBridgeActionLabel(strings.houses.writeStory, 'house-story');
        expect(story).toContain('research-ai-badge');
        expect(story).not.toContain('research-open-mark');
        // Taking over a house's picture (spec 145 T14 §9): the agent's task through the bridge, the AI badge alone.
        expect(RESEARCH_BRIDGE_MARKS['house-picture']).toBe('bridgeAgent');
        const take = researchBridgeActionLabel(strings.houses.portrait.take, 'house-picture');
        expect(take).toContain('research-ai-badge');
        expect(take).not.toContain('research-open-mark');
        // A town's houses at once (spec 145 T18): their location, their histories, their stories – the agent's tasks
        // through the bridge, the AI badge alone (one house's history with the setting off stays the terminal's).
        for (const [label, action] of [[strings.houses.many.locate, 'house-locate'], [strings.houses.many.request, 'house-request-many'],
            [strings.houses.many.story, 'house-story'],
            // With their counts in a town's ⋯ and over the view's houses in the bar's ⋯ (spec 145 T31 §2.2): the same groups.
            [strings.houses.many.locateN(3), 'house-locate'], [strings.houses.many.unresearchedN(3), 'house-request-many'],
            [strings.houses.many.storyN(3), 'house-story'], [strings.houses.portrait.findTownN(3), 'house-picture'],
            [strings.houses.many.shown.locate, 'house-locate'], [strings.houses.many.unresearched, 'house-request-many'],
            [strings.houses.many.shown.story, 'house-story'], [strings.houses.many.shown.find, 'house-picture'],
            // The dialog's confirm button (spec 145 T31 §2.3).
            [strings.houses.many.go('request'), 'house-request-many'],
            // One house's research over the bridge (the setting on) and "Research now" (spec 145 T31 §3.1, §3.6).
            [strings.houses.req.research, 'house-request'], [strings.houses.req.again, 'house-request'], [strings.houses.req.next, 'house-next']] as const) {
            expect(RESEARCH_BRIDGE_MARKS[action]).toBe('bridgeAgent');
            const html = researchBridgeActionLabel(label, action);
            expect(html).toContain('research-ai-badge');
            expect(html).not.toContain('research-open-mark');
        }
        // spec 145 T34, T35: a house's family checked, found with its checks, its research one holder further – the agent's
        // tasks through the bridge, the AI badge alone; found without checks, a hypothesis rejected, a row linked: nothing.
        for (const a of ['house-family-check', 'house-family-find', 'house-extend', 'house-reread', 'house-regions'] as const) expect(RESEARCH_BRIDGE_MARKS[a], a).toBe('bridgeAgent');
        for (const a of ['house-family-find-plain', 'house-family-reject', 'house-resident-link', 'house-reread-settle', 'house-sources', 'house-portrait'] as const) expect(RESEARCH_BRIDGE_MARKS[a], a).toBe('none');
        // Find people and houses on a photo (spec 188 §5): the agent's task through the bridge, the AI badge alone;
        // writing the photo's frames is the research's code: nothing.
        expect(RESEARCH_BRIDGE_MARKS['photo-regions-find']).toBe('bridgeAgent');
        expect(RESEARCH_BRIDGE_MARKS['photo-regions']).toBe('none');
        for (const label of [strings.materials.regions.findAct, strings.materials.regions.findAgain]) {
            const html = researchBridgeActionLabel(label, 'photo-regions-find');
            expect(html).toContain('research-ai-badge');
            expect(html).not.toContain('research-open-mark');
        }
        // The tree check's AI part (spec 091 §3, §6): its run is the agent's through the bridge, the AI badge alone;
        // stopping it and deciding a finding are the research's code: nothing.
        expect(RESEARCH_BRIDGE_MARKS['health-run']).toBe('bridgeAgent');
        const run = researchBridgeActionLabel(strings.health.startCheck, 'health-run');
        expect(run).toContain('research-ai-badge');
        expect(run).not.toContain('research-open-mark');
        expect(RESEARCH_BRIDGE_MARKS['health-stop']).toBe('none');
        expect(RESEARCH_BRIDGE_MARKS['audit-decide']).toBe('none');
        expect(researchBridgeActionLabel(strings.health.runStop, 'health-stop')).toBe(strings.health.runStop);
        expect(researchBridgeActionLabel(strings.health.fAccept, 'audit-decide')).toBe(strings.health.fAccept);
        // Places queued for the research to look up or check (DEV mista-dohledani §4): the AI badge alone; out of the queue: nothing.
        expect(RESEARCH_BRIDGE_MARKS['places-queue']).toBe('bridgeAgent');
        expect(RESEARCH_BRIDGE_MARKS['places-check']).toBe('bridgeAgent');
        expect(RESEARCH_BRIDGE_MARKS['places-unqueue']).toBe('none');
        const look = researchBridgeActionLabel(strings.places.onMap.lookResearchShort, 'places-queue');
        expect(look).toContain('research-ai-badge');
        expect(look).not.toContain('research-open-mark');
        // Frames on a photo (spec 188): a person's writes carry nothing; finding people and houses on one photo or on
        // many is the AI badge alone (no terminal).
        expect(RESEARCH_BRIDGE_MARKS['photo-regions']).toBe('none');
        expect(RESEARCH_BRIDGE_MARKS['photo-regions-find']).toBe('bridgeAgent');
        expect(RESEARCH_BRIDGE_MARKS['photo-regions-find-many']).toBe('bridgeAgent');
        expect(researchBridgeActionLabel('Mark', 'photo-regions')).toBe('Mark');
        for (const a of ['photo-regions-find', 'photo-regions-find-many'] as const) {
            const find = researchBridgeActionLabel('Find people and houses', a);
            expect(find).toContain('research-ai-badge');
            expect(find).not.toContain('research-open-mark');
        }
    });

    it('marks the search of the tree\'s ways into the research (spec 165 §7): a record shown and its files searched open its terminal', () => {
        const show = researchSchemeUrl('open', { tree: TREE, show: 'i0031' });
        expect(show).toBe(`strom-research://open?tree=${TREE}&show=I0031`);
        const grep = researchSchemeUrl('open', { tree: TREE, grep: '  mlynář "Hrotek" & syn ' });
        expect(grep).toBe(`strom-research://open?tree=${TREE}&grep=${encodeURIComponent('mlynář "Hrotek" & syn')}`);
        for (const url of [show!, grep!]) {
            expect(researchUrlMark(url)).toBe('terminal');
            expect(researchLinkFlags(url)).toEqual({ research: true, ai: false });
        }
        // A query the research refuses, an id it cannot read, or both at once: no link.
        expect(researchSchemeUrl('open', { tree: TREE, grep: 'x'.repeat(201) })).toBeNull();
        expect(researchSchemeUrl('open', { tree: TREE, grep: 'a\u0007b' })).toBeNull();
        expect(researchSchemeUrl('open', { tree: TREE, grep: '   ' })).toBeNull();
        expect(researchSchemeUrl('open', { tree: TREE, show: 'T08 15' })).toBeNull();
        expect(researchSchemeUrl('open', { tree: TREE, show: 'T0815', grep: 'mlynář' })).toBeNull();
        // The plain link stays as it was.
        expect(researchSchemeUrl('open', { tree: TREE })).toBe(`strom-research://open?tree=${TREE}`);
    });
});

describe('on a device of the home network (spec 094 §6)', () => {
    afterEach(() => setResearchDeviceState(null));
    const device = (actions: string[] = []) => setResearchDeviceState({ origin: 'http://192.168.1.20:47800', trees: [TREE], computer: 'Pracovna', actions });

    it('draws what it does through the bridge with no mark, and nothing that opens a terminal or starts an agent', () => {
        device(['conflict.decide', 'hypothesis.decide', 'sync.undo']);
        for (const a of RESEARCH_LINK_ACTIONS) {
            expect(researchLinkMark(a)).toBe('none');
            expect(researchDeviceMark(a)).toBe(researchDeviceAllows(a) ? 'none' : 'hidden');
        }
        for (const a of RESEARCH_BRIDGE_ACTIONS) expect(researchBridgeMark(a)).toBe('none');
        expect(researchUrlMark(researchSchemeUrl('chat', { tree: TREE })!)).toBe('none');
        expect(researchLinkFlags(researchSchemeUrl('open', { tree: TREE })!)).toEqual({ research: false, ai: false });
        expect(researchBridgeActionLabel(strings.verify.start, 'verify')).toBe(strings.verify.start);
        // The search of the tree never asks the research on a device (the gateway refuses /find: spec 165 §7).
        expect(findFeature(['find'])).toBe(false);
    });

    it('allows only the actions of the table: the tree\'s own through the bridge, decisions the gateway announced', () => {
        device([]);
        for (const a of ['send', 'excerpt', 'media', 'app', 'live', 'book', 'direction', 'fact-confirm', 'verify-stop',
            'sources-split', 'run-stop', 'waiting-answer'] as const) expect(researchDeviceAllows(a)).toBe(true);
        for (const a of ['open', 'chat', 'work', 'places', 'history', 'story', 'review', 'sessions', 'experiment', 'setup',
            'update', 'fixes', 'doctor', 'seal', 'archive', 'finish', 'task', 'new', 'research', 'sync-undo', 'verify',
            'verify-bulk', 'material-sort', 'run-limit', 'read-document', 'read-again', 'media-send', 'devices', 'research-tools', 'tree-settings',
            'load-version', 'direction-new', 'direction-work', 'conflict-agent', 'house-story', 'house-picture', 'house-locate',
            'house-request-many', 'house-regions', 'house-sources', 'health-run', 'health-stop', 'audit-decide'] as const) expect(researchDeviceAllows(a)).toBe(false);
        // A decision only once the gateway announces it in status.device.actions.
        for (const a of ['conflict', 'hypothesis', 'hypotheses', 'sync-undo-this'] as const) expect(researchDeviceAllows(a)).toBe(false);
        expect(deviceAllows('conflict', ['conflict.decide'])).toBe(true);
        expect(deviceAllows('hypothesis', ['hypothesis.decide'])).toBe(true);
        expect(deviceAllows('sync-undo-this', ['sync.undo'])).toBe(true);
        expect(deviceAllows('sync-undo', ['sync.undo'])).toBe(false);
    });

    it('hides an action the gateway refused as the computer\'s only (403 device.computer-only), until the mode is left', () => {
        expect(deviceActionOfBridgeWrite('POST', 'runs/stop')).toBe('run-stop');
        expect(deviceActionOfBridgeWrite('POST', 'waiting/T0001')).toBe('waiting-answer');
        expect(deviceActionOfBridgeWrite('PUT', 'media/ab12', true)).toBe('waiting-file');
        expect(deviceActionOfBridgeWrite('PUT', 'media/ab12')).toBe('media-send');
        expect(deviceActionOfBridgeWrite('POST', 'media/known')).toBe('media');
        expect(deviceActionOfBridgeWrite('POST', 'directions/G0001/state')).toBe('direction');
        // The gateway's own decisions (spec 094 §2.7).
        expect(deviceActionOfBridgeWrite('POST', 'device/conflict/X0003')).toBe('conflict');
        expect(deviceActionOfBridgeWrite('POST', 'device/hypothesis/H0002')).toBe('hypothesis');
        expect(deviceActionOfBridgeWrite('POST', 'device/sync/I0007/undo')).toBe('sync-undo-this');
        expect(deviceActionOfBridgeWrite('GET', 'waiting/T0001/fix')).toBeNull();
        expect(deviceActionOfBridgeWrite('POST', 'status')).toBeNull();
        device();
        expect(researchDeviceAllows('run-stop')).toBe(true);
        noteResearchDeviceRefused('run-stop');
        expect(researchDeviceAllows('run-stop')).toBe(false);
        expect(researchDeviceAllows('waiting-answer')).toBe(true);
        setResearchDeviceState(null);
        expect(researchDeviceAllows('run-stop')).toBe(true);
        device();
        expect(researchDeviceAllows('run-stop')).toBe(true);
        // Outside the device mode nothing is noted.
        setResearchDeviceState(null);
        noteResearchDeviceRefused('waiting-answer');
        expect(researchDeviceAllows('waiting-answer')).toBe(true);
    });

    it('a refusal names the one write it was, by what the write asked (spec 157 K2.3)', () => {
        const w = (path: string, body?: unknown, method = 'POST', task = false) => deviceActionOfBridgeWrite(method, path, task, body);
        // What waits: a taken file and a fixed finding are not the answering of the whole list.
        expect(w('waiting/W-1', '{"do":"import"}')).toBe('waiting-import');
        expect(w('waiting/W-1', { do: 'own' })).toBe('waiting-import');
        expect(w('waiting/W-1', '{"do":"fix"}')).toBe('waiting-fix');
        expect(w('waiting/W-1', '{"do":"unfix"}')).toBe('waiting-fix');
        expect(w('waiting/T0001', '{"do":"answer","text":"x"}')).toBe('waiting-answer');
        expect(w('waiting/T0001', 'not json')).toBe('waiting-answer');
        // A run stopped after its task, or ended now.
        expect(w('runs/stop', '{"run":"run-1"}')).toBe('run-stop');
        expect(w('runs/stop', '{"run":"run-1","finish":true}')).toBe('run-finish');
        // The queue: a task parked, dropped, woken; its place changed is no action of its own.
        for (const d of ['park', 'drop', 'wake']) expect(w('queue/T0007', JSON.stringify({ do: d }))).toBe('queue-state');
        expect(w('queue/T0007', '{"do":"next"}')).toBeNull();
        // The houses, each write its own; the history by itself a setting.
        expect(w('houses', '{"on":true}')).toBe('houses-auto');
        expect(w('houses/request', '{"house":"h"}')).toBe('house-request');
        expect(w('houses/confirm', '{"house":"h","what":"renumber"}')).toBe('house-confirm');
        expect(w('houses/material', '{"house":"h"}')).toBe('house-material');
        expect(w('houses/story', '{"house":"h"}')).toBe('house-story');
        expect(w('houses/picture', '{"house":"h"}')).toBe('house-picture');
        expect(w('houses/locate', '{"houses":["h"],"preview":true}')).toBe('house-locate');
        expect(w('houses/request', '{"houses":["h"],"top":true}')).toBe('house-request');
        // The rest the app converted to a general error before.
        expect(w('books/aside', '{"do":"take"}')).toBe('book-aside');
        expect(w('offline', '{}')).toBe('offline-tree');
        expect(w('offline/P0001', '{"mode":"line"}')).toBe('branch-mode');
        expect(w('history/place', '{"place":"L0001"}')).toBe('history-place');
        expect(w('history/kinds', '{}')).toBe('history-kinds');
        expect(w('experiments', '{"history":false}')).toBe('experiment');
        expect(w('houses', undefined, 'GET')).toBeNull();
        // One refusal hides that one: answering what waits stays.
        device(['agent.start']);
        noteResearchDeviceRefused('waiting-import');
        expect(researchDeviceAllows('waiting-import')).toBe(false);
        expect(researchDeviceAllows('waiting-answer')).toBe(true);
        noteResearchDeviceRefused('house-request');
        expect(researchDeviceAllows('house-request')).toBe(false);
        expect(researchDeviceAllows('run-stop')).toBe(true);
    });

    it('draws the houses on a device only when the research says the gateway carries them (device.houses, spec 157 K1.1–K1.3)', () => {
        device(['agent.start']);
        for (const a of ['houses-read', 'house-request', 'house-confirm', 'house-material', 'house-story', 'house-picture', 'house'] as const) {
            expect(researchDeviceAllows(a)).toBe(false);
        }
        expect(researchDeviceLinkAllows('house', { houseDo: 'search' })).toBe(false);
        // The features of a status (`/status.features`) beside the device's actions.
        noteResearchDeviceActions(['agent.start'], 0, ['house', 'device.houses']);
        for (const a of ['houses-read', 'house-request', 'house-confirm', 'house-material', 'house-story', 'house-picture'] as const) {
            expect(researchDeviceAllows(a)).toBe(true);
        }
        // The agent's: searching a house's history and talking it over; taking one's own over from files never.
        expect(researchDeviceLinkAllows('house', { houseDo: 'search' })).toBe(true);
        expect(researchDeviceLinkAllows('house', { houseDo: 'chat' })).toBe(true);
        expect(researchDeviceLinkAllows('house', { houseDo: 'import' })).toBe(false);
        expect(researchDeviceAgentLink(`strom-research://house?tree=${TREE}&do=search&house=h1`)).toBe(true);
        expect(researchDeviceAgentLink(`strom-research://house?tree=${TREE}&do=import&house=h1`)).toBe(false);
        // The history of the houses by itself is a setting: never on a device.
        expect(researchDeviceAllows('houses-auto')).toBe(false);
        // Without agent.start the houses' own writes stay, the agent's links go.
        noteResearchDeviceActions([], 0, ['device.houses']);
        expect(researchDeviceAllows('house-request')).toBe(true);
        expect(researchDeviceLinkAllows('house', { houseDo: 'search' })).toBe(false);
        // A status without features keeps those read before.
        noteResearchDeviceActions(['agent.start'], 0);
        expect(researchDeviceAllows('house-confirm')).toBe(true);
        expect(deviceAllows('house-story', [], ['device.houses'])).toBe(true);
        expect(deviceAllows('house-story', [])).toBe(false);
        expect(deviceAllows('house-picture', [], ['device.houses'])).toBe(true);
        expect(deviceAllows('house-picture', [])).toBe(false);
    });

    it('a house\'s part the research can do is drawn on a device only where the gateway carries it (houseFeature, spec 157 K2.2)', () => {
        const all = ['house', 'house.request', 'house.confirm', 'house.material', 'house.story', 'house.auto', 'house.import', 'house.chat'] as const;
        // On the computer the research's features alone.
        for (const f of all) expect(houseFeature([...all], f)).toBe(true);
        device([DEVICE_AGENT_START]);
        for (const f of all) expect(houseFeature([...all], f), f).toBe(false);
        noteResearchDeviceActions([DEVICE_AGENT_START], 0, [...all, 'device.houses']);
        for (const f of ['house', 'house.request', 'house.confirm', 'house.material', 'house.story', 'house.chat'] as const) {
            expect(houseFeature([...all], f), f).toBe(true);
        }
        // The setting and one's own research taken over stay the computer's; the research's word still counts.
        expect(houseFeature([...all], 'house.auto')).toBe(false);
        expect(houseFeature([...all], 'house.import')).toBe(false);
        expect(houseFeature(['house'], 'house.request')).toBe(false);
    });

    it('spec 145 T34, T35: a house\'s family and its window through the gateway as houses/request; the agent\'s marks only with agent.bridge', () => {
        const all = ['house', 'house.window', 'house.extend', 'house.family', 'house.familyCheck', 'house.familyFind', 'house.residentLink', 'house.residentSame', 'house.reread', 'house.portrait'] as const;
        const w = (path: string, body: unknown) => deviceActionOfBridgeWrite('POST', path, false, body);
        expect(w('houses/family', '{"house":"h","hypothesis":"H1","check":true}')).toBe('house-family-check');
        expect(w('houses/family', '{"houses":["h"],"find":true}')).toBe('house-family-find');
        expect(w('houses/family', '{"house":"h","find":true,"check":false}')).toBe('house-family-find-plain');
        expect(w('houses/extend', '{"house":"h","dir":"past"}')).toBe('house-extend');
        // spec 208 K2: a contradiction read again (its estimate too) and settled by the person, or that taken back.
        expect(w('houses/reread', '{"house":"h","unknown":"u1","from":1790,"to":1810}')).toBe('house-reread');
        expect(w('houses/regions', '{"regions":["cz-bohemia"]}')).toBe('house-regions');
        expect(w('houses/sources', '{"region":"cz-bohemia","op":"add"}')).toBe('house-sources');
        expect(w('houses/reread', '{"house":"h","unknown":"u1","settled":true}')).toBe('house-reread-settle');
        expect(w('houses/reread', '{"house":"h","unknown":"u1","settled":false}')).toBe('house-reread-settle');
        expect(w('houses/resident', '{"house":"h","row":"r1","person":"P1"}')).toBe('house-resident-link');
        // spec 145 T36: a row that is a person, and its link undone: the same action, no agent.
        expect(w('houses/resident', '{"house":"h","row":"r1","person":"P1","same":true}')).toBe('house-resident-link');
        expect(w('houses/resident', '{"house":"h","row":"r1","unlink":true}')).toBe('house-resident-link');
        // spec 145 T38: a picture chosen by hand, for the person's other devices.
        expect(w('houses/portrait', '{"house":"h","remove":true}')).toBe('house-portrait');
        device([DEVICE_AGENT_START]);
        for (const f of all) expect(houseFeature([...all], f), f).toBe(false);
        noteResearchDeviceActions([], 0, [...all, 'device.houses']);
        for (const f of all) expect(houseFeature([...all], f), f).toBe(true);
        // Without agent.bridge the agent's ones carry no mark (the page leaves them out); the rest carry none anyway.
        for (const a of ['house-family-check', 'house-family-find', 'house-extend', 'house-family-find-plain', 'house-family-reject', 'house-resident-link'] as const) {
            expect(researchBridgeMark(a), a).toBe('none');
        }
        noteResearchDeviceActions([DEVICE_AGENT_BRIDGE], 0, [...all, 'device.houses']);
        for (const a of ['house-family-check', 'house-family-find', 'house-extend'] as const) expect(researchBridgeMark(a), a).toBe('bridgeAgent');
        // A hypothesis of a house rejected is a hypothesis decided: only where the gateway decides them.
        expect(deviceAllows('house-family-reject', [], ['device.houses'])).toBe(false);
        expect(deviceAllows('house-family-reject', ['hypothesis.decide'])).toBe(true);
    });

    it('with agent.start draws the agent\'s work with the same mark as the computer, and nothing else of the terminal (K3.15)', () => {
        device([DEVICE_AGENT_START]);
        for (const a of RESEARCH_LINK_ACTIONS) expect(researchLinkMark(a)).toBe(RESEARCH_LINK_MARKS[a] === 'agent' ? 'agent' : 'none');
        // Refined by what is asked: a conversation about a task or a conflict, a paid fix (not its undo).
        expect(researchLinkMark('task', { taskDo: 'chat' })).toBe('agent');
        expect(researchLinkMark('task', { taskDo: 'park' })).toBe('none');
        expect(researchLinkMark('conflict', { conflictDo: 'agent' })).toBe('agent');
        expect(researchLinkMark('conflict', { conflictDo: 'decide' })).toBe('none');
        expect(researchLinkMark('fixes', { fixPaid: true })).toBe('agent');
        expect(researchLinkMark('fixes', { fixPaid: true, fixDo: 'undo' })).toBe('none');
        expect(researchLinkMark('fixes')).toBe('none');
        // Drawn: the agent's links; hidden: the same actions where they only ask in the terminal.
        for (const a of ['work', 'chat', 'places', 'history'] as const) {
            expect(researchDeviceAllows(a)).toBe(true);
            expect(researchDeviceMark(a)).toBe('agent');
        }
        expect(researchDeviceMark('task', { taskDo: 'chat' })).toBe('agent');
        expect(researchDeviceMark('task')).toBe('hidden');
        expect(researchDeviceMark('conflict', { conflictDo: 'agent' })).toBe('agent');
        expect(researchDeviceMark('conflict')).toBe('hidden');
        expect(researchDeviceMark('fixes', { fixPaid: true })).toBe('agent');
        expect(researchDeviceMark('fixes')).toBe('hidden');
        expect(researchDeviceLinkAllows('fixes', { fixPaid: true, fixDo: 'undo' })).toBe(false);
        for (const a of ['direction-work', 'conflict-agent', 'task', 'fixes'] as const) expect(researchDeviceAllows(a)).toBe(true);
        // Still the computer's only: a person's terminal, settings, approvals.
        for (const a of ['open', 'review', 'setup', 'seal', 'experiment', 'story', 'direction-new', 'run-limit', 'tree-settings'] as const) {
            expect(researchDeviceAllows(a)).toBe(false);
        }
        // The bridge's agent needs agent.bridge: without it no mark and not drawn.
        for (const a of ['verify', 'verify-bulk', 'material-sort', 'read-document'] as const) expect(researchDeviceAllows(a)).toBe(false);
        for (const a of RESEARCH_BRIDGE_ACTIONS) expect(researchBridgeMark(a)).toBe('none');
        // A ready link: its flags as on the computer for the agent's work, none for the rest.
        expect(researchLinkFlags(researchSchemeUrl('chat', { tree: TREE })!)).toEqual({ research: true, ai: true });
        expect(researchLinkFlags(researchSchemeUrl('open', { tree: TREE })!)).toEqual({ research: false, ai: false });
        expect(researchLinkFlags('strom-research://later?tree=x')).toEqual({ research: false, ai: false });
        expect(researchActionLabel(strings.live.queueWork, researchLinkMark('work'))).toContain('research-ai-badge');
    });

    it('with agent.bridge draws the bridge\'s agent with the AI badge alone (K3.15)', () => {
        device([DEVICE_AGENT_BRIDGE]);
        for (const a of RESEARCH_BRIDGE_ACTIONS) expect(researchBridgeMark(a)).toBe(RESEARCH_BRIDGE_MARKS[a]);
        for (const a of ['verify', 'verify-bulk', 'material-sort', 'read-again'] as const) expect(researchDeviceAllows(a)).toBe(true);
        // Reading a document sends its pages as files (spec 157 K3.8): only with a gateway that says it takes them.
        expect(researchDeviceAllows('read-document')).toBe(false);
        device([DEVICE_AGENT_BRIDGE, DEVICE_AGENT_START]);
        expect(researchDeviceAllows('read-document')).toBe(false);
        device([DEVICE_AGENT_BRIDGE, 'media.read']);
        expect(researchDeviceAllows('read-document')).toBe(true);
        device([DEVICE_AGENT_BRIDGE]);
        const sort = researchBridgeActionLabel(strings.materials.agentSort.sort, 'material-sort');
        expect(sort).toContain('research-ai-badge');
        expect(sort).not.toContain('research-open-mark');
        // agent.bridge alone starts no terminal.
        for (const a of ['work', 'chat', 'places', 'history', 'fixes', 'task'] as const) expect(researchDeviceAllows(a)).toBe(false);
        expect(researchLinkMark('work')).toBe('none');
        // A refusal of the bridge's agent hides it (403 device.computer-only of its write).
        expect(deviceActionOfBridgeWrite('POST', 'verify')).toBe('verify');
        expect(deviceActionOfBridgeWrite('POST', 'verify/bulk')).toBe('verify-bulk');
        expect(deviceActionOfBridgeWrite('POST', 'material/sort')).toBe('material-sort');
        expect(deviceActionOfBridgeWrite('POST', 'read')).toBe('read-document');
        expect(deviceActionOfBridgeWrite('POST', 'read/D0004/again')).toBe('read-again');
        expect(deviceActionOfBridgeWrite('POST', 'sources/read')).toBe('read-again');
        expect(deviceActionOfBridgeWrite('POST', 'sources/S0002/read/D0004/task')).toBe('read-again');
        noteResearchDeviceRefused('verify');
        expect(researchDeviceAllows('verify')).toBe(false);
        expect(researchDeviceAllows('verify-bulk')).toBe(true);
    });

    it('sends a ready link through the gateway only for the agent\'s work with agent.start (K3.15)', () => {
        const url = (action: Parameters<typeof researchSchemeUrl>[0], p: Omit<Parameters<typeof researchSchemeUrl>[1], 'tree'> = {}) =>
            researchSchemeUrl(action, { tree: TREE, ...p })!;
        // Outside the device mode: the computer opens its links itself.
        expect(researchDeviceAgentLink(url('work', { workDo: 'loop' }))).toBe(false);
        device([]);
        expect(researchDeviceAgentLink(url('work', { workDo: 'loop' }))).toBe(false);
        device([DEVICE_AGENT_START]);
        expect(researchDeviceAgentLink(url('work', { workDo: 'loop' }))).toBe(true);
        expect(researchDeviceAgentLink(url('work', { workDo: 'tasks', n: 5 }))).toBe(true);
        expect(researchDeviceAgentLink(url('chat', { research: 'G0001' }))).toBe(true);
        expect(researchDeviceAgentLink(url('task', { task: 'T0001', taskDo: 'chat' }))).toBe(true);
        expect(researchDeviceAgentLink(url('conflict', { conflict: 'X0007', conflictDo: 'agent' }))).toBe(true);
        expect(researchDeviceAgentLink(url('places', { placesDo: 'run' }))).toBe(true);
        expect(researchDeviceAgentLink(`strom-research-beta://work?tree=${TREE}&do=loop`)).toBe(true);
        // A fix: only a paid one, said by the app (the link does not say it).
        expect(researchDeviceAgentLink(url('fixes', { fix: 'dates' }))).toBe(false);
        expect(researchDeviceAgentLink(url('fixes', { fix: 'dates' }), { fixPaid: true })).toBe(true);
        expect(researchDeviceAgentLink(url('fixes', { fix: 'dates', fixDo: 'undo' }), { fixPaid: true })).toBe(false);
        // Not the agent's: a person's terminal, a task only asked, an unknown action, another scheme.
        expect(researchDeviceAgentLink(url('open'))).toBe(false);
        expect(researchDeviceAgentLink(url('task', { task: 'T0001', taskDo: 'park' }))).toBe(false);
        expect(researchDeviceAgentLink('strom-research://later?tree=x')).toBe(false);
        expect(researchDeviceAgentLink('https://example.org/work?do=loop')).toBe(false);
        // Refused by the gateway as the computer's only: not any more on this page.
        noteResearchDeviceRefused('work');
        expect(researchDeviceAgentLink(url('work', { workDo: 'loop' }))).toBe(false);
        expect(researchDeviceMark('work')).toBe('hidden');
    });

    it('outside the device mode the search of the tree asks the research that says find', () => {
        expect(findFeature(['find', 'house'])).toBe(true);
        expect(findFeature(['house'])).toBe(false);
        expect(findFeature(null)).toBe(false);
    });

    it('outside the device mode changes nothing: every action allowed, every mark its own', () => {
        for (const a of RESEARCH_LINK_ACTIONS) {
            expect(researchDeviceAllows(a)).toBe(true);
            expect(researchDeviceMark(a)).toBe(RESEARCH_LINK_MARKS[a]);
        }
        for (const a of RESEARCH_BRIDGE_ACTIONS) expect(researchBridgeMark(a)).toBe(RESEARCH_BRIDGE_MARKS[a]);
        expect(researchLinkFlags(researchSchemeUrl('chat', { tree: TREE })!)).toEqual({ research: true, ai: true });
        expect(researchLinkFlags('strom-research://later?tree=x')).toEqual({ research: true, ai: false });
        expect(researchDeviceLinkAllows('task', { taskDo: 'park' })).toBe(true);
        expect(researchDeviceMark('fixes')).toBe('terminal');
    });
});

describe('texts of the research actions', () => {
    afterEach(() => setLanguage('en'));

    /** Every text leaf of a section, functions called with plausible arguments. */
    function leaves(node: unknown, path: string, out: { path: string; text: string }[]): void {
        if (typeof node === 'string') out.push({ path, text: node });
        else if (typeof node === 'function') {
            for (const args of [[3], ['Horní Lhota'], [3, 3], ['Horní Lhota', 3]]) {
                try {
                    const v = (node as (...a: unknown[]) => unknown)(...args);
                    if (typeof v === 'string') out.push({ path, text: v });
                } catch { /* another signature */ }
            }
        } else if (node && typeof node === 'object') {
            for (const [k, v] of Object.entries(node)) leaves(v, `${path}.${k}`, out);
        }
    }

    it('carry no ↗ at their end and no ◆ at their start, in any language', () => {
        const sections = ['research', 'places', 'history', 'live', 'sync', 'read', 'verify'] as const;
        // The web in a new window keeps its ↗ (an archive's site, the research's changes on the web, the browser extension's page).
        const web = /\.(waitingOpenWeb|openWeb|archiveWeb|researchFullChangelog|fullChangelog|web|openPdf|extLink)$/;
        for (const lang of ['en', 'cs', 'de'] as Language[]) {
            setLanguage(lang);
            const all: { path: string; text: string }[] = [];
            for (const s of sections) leaves((strings as unknown as Record<string, unknown>)[s], s, all);
            expect(all.length).toBeGreaterThan(500);
            const marked = all.filter(l => (/↗\s*$/.test(l.text) && !web.test(l.path)) || /^\s*◆/.test(l.text));
            expect(marked.map(l => `${lang} ${l.path}: ${l.text}`)).toEqual([]);
            expect(strings.places.research.runNow).not.toMatch(/↗|◆/);
        }
    });
});
