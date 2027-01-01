/**
 * A house's portrait picker (spec 145 T14 §2, D5): the two groups, a picture
 * once by its hash, an overview and a web page never, the research's ones
 * counted while its bridge does not run, the Portrait tag, the take-over;
 * the picker's markup; and the house's entry after a pick, a new crop and
 * Remove (§5, D4). Invented data (Bělokamen čp. 16 "U Fíšků").
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { housePortraitCandidates, housePortraitShown, pictureHost, type HousePortraitCandidatesInput } from '../house-portrait-candidates.js';
import { housePortraitPickerHtml } from '../ui/portrait-picker-ui.js';
import { housePortraitAfterPick, housePortraitAfterRecrop, housePortraitAfterRemove } from '../ui/house-portrait-ui.js';
import { setLanguage, strings } from '../strings.js';
import type { HouseLookImage } from '../house-bridge.js';
import type { HouseUserData } from '../types.js';

const sha = (n: number) => n.toString(16).padStart(64, '0');
const COMMONS = 'https://commons.wikimedia.org/wiki/File:Belokamen_16.jpg';
const PAGE = 'https://www.belokamen-kronika.example/domy/16';

function input(over: Partial<HousePortraitCandidatesInput> = {}): HousePortraitCandidatesInput {
    return {
        offered: true, images: [], files: [], bridgeUp: true, canTake: false,
        formatDate: iso => iso.slice(0, 10), ...over,
    };
}

const taken: HouseLookImage = {
    file: 'I12', sha: sha(1), mime: 'image/jpeg', house: true, taken: true, url: COMMONS, credit: 'J. Fíšek', license: 'CC BY-SA 4.0',
};

beforeEach(() => setLanguage('en'));

describe('housePortraitCandidates', () => {
    it('offers the research’s stored picture, a loadable address and the house’s materials in two groups', () => {
        const c = housePortraitCandidates(input({
            images: [taken, { url: 'https://upload.wikimedia.org/x/Fisek.jpg', credit: 'Archiv', license: 'PD' }],
            files: [
                { id: 'I20', sha: sha(2), mime: 'image/jpeg', name: 'dvur.jpg', title: 'Dvůr čp. 16', at: '2027-02-12T10:00:00Z' },
                { id: 'I21', sha: sha(3), mime: 'image/png', name: 'plan.png', at: '2027-03-01T10:00:00Z' },
            ],
            titleOf: s => (s === sha(1) ? 'Čp. 16 od návsi, 1912' : undefined),
        }));
        expect(c.research.map(x => x.key)).toEqual([`r:${sha(1)}`, 'w:https://upload.wikimedia.org/x/Fisek.jpg']);
        expect(c.research[0]).toMatchObject({
            title: 'Čp. 16 od návsi, 1912', sub: 'J. Fíšek · CC BY-SA 4.0', bridge: true, image: null, sha: sha(1),
            from: { kind: 'research', file: 'I12', sha: sha(1) }, source: COMMONS, credit: 'J. Fíšek', license: 'CC BY-SA 4.0',
        });
        expect(c.research[1]).toMatchObject({ title: 'upload.wikimedia.org', sub: 'Archiv · PD', bridge: false, from: { kind: 'web', url: 'https://upload.wikimedia.org/x/Fisek.jpg' } });
        // Materials newest first, "attached {date}".
        expect(c.materials.map(x => x.title)).toEqual(['plan.png', 'Dvůr čp. 16']);
        expect(c.materials[1]).toMatchObject({ sub: strings.houses.portrait.attached('2027-02-12'), from: { kind: 'research', file: 'I20', sha: sha(2) } });
        expect(c.researchOnly).toBe(0);
        expect(c.take).toBe(false);
        expect(housePortraitShown(c)).toHaveLength(4);
    });

    it('never offers an overview of the town, a web page, a picture twice or a material that is no picture', () => {
        const c = housePortraitCandidates(input({
            images: [
                taken,
                { ...taken },
                { url: COMMONS, credit: 'again' },
                { url: 'https://upload.wikimedia.org/x/Town.jpg', house: false },
                { file: 'I13', sha: sha(5), house: false },
                { url: PAGE },
            ],
            files: [
                { id: 'I12', sha: sha(1), mime: 'image/jpeg', name: 'same.jpg' },
                { id: 'I30', sha: sha(6), mime: 'application/pdf', name: 'zapis.pdf' },
            ],
        }));
        expect(housePortraitShown(c).map(x => x.key)).toEqual([`r:${sha(1)}`]);
        // A page that cannot be loaded beside a loadable picture: no take-over.
        expect(c.take).toBe(false);
    });

    it('turns a Commons file page into its picture', () => {
        const c = housePortraitCandidates(input({ images: [{ url: COMMONS, house: true }] }));
        expect(c.research[0].image).toBe('https://commons.wikimedia.org/wiki/Special:FilePath/Belokamen_16.jpg?width=800');
        expect(c.research[0].title).toBe('commons.wikimedia.org');
    });

    it('counts the research’s files while its bridge does not run; web pictures stay', () => {
        const c = housePortraitCandidates(input({
            bridgeUp: false,
            images: [taken, { url: 'https://upload.wikimedia.org/x/Fisek.jpg' }],
            files: [{ id: 'I20', sha: sha(2), mime: 'image/jpeg', name: 'dvur.jpg' }],
        }));
        expect(c.researchOnly).toBe(2);
        expect(housePortraitShown(c).map(x => x.bridge)).toEqual([false]);
    });

    it('offers nothing without a research', () => {
        const c = housePortraitCandidates(input({ offered: false, images: [taken], canTake: true }));
        expect(c).toEqual({ research: [], materials: [], earlier: [], researchOnly: 0, take: false });
    });

    it('T38: the earlier portraits are a group of their own, each chosen again by its rev; one without a picture is none', () => {
        const source = { by: 'user' as const, from: { kind: 'web' as const, url: 'https://www.obrazky.example/a.jpg' }, region: { x: 0, y: 0, w: 1, h: 1 } };
        const portrait = { sha: sha(7), bytes: 9, width: 64, height: 48 };
        const c = housePortraitCandidates(input({
            bridgeUp: true,
            earlier: [
                { rev: 'e1', at: '2027-02-12T10:00:00Z', source: { ...source, credit: 'Žofie Příkladná' }, portrait },
                { rev: 'e2', at: null, source, portrait },
                { rev: 'e3', at: null, removed: true },
            ] as never,
        }));
        expect(c.earlier.map(x => [x.key, x.restore, x.title, x.sub])).toEqual([
            ['earlier:e1', 'e1', 'Žofie Příkladná', strings.houses.portrait.chosen('2027-02-12')],
            ['earlier:e2', 'e2', 'obrazky.example', ''],
        ]);
        expect(c.earlier.every(x => x.bridge && x.image)).toBe(true);
        expect(housePortraitShown(c)).toHaveLength(2);
    });

    it('D5: an address the app cannot load and nothing else of the look → the take-over, only when the research can', () => {
        const pageOnly = { images: [{ url: PAGE, house: true }] as HouseLookImage[] };
        expect(housePortraitCandidates(input({ ...pageOnly, canTake: true })).take).toBe(true);
        expect(housePortraitCandidates(input({ ...pageOnly, canTake: false })).take).toBe(false);
        // A material of the house does not stop it (the look itself has nothing to show).
        const withFile = housePortraitCandidates(input({ ...pageOnly, canTake: true, files: [{ id: 'I20', sha: sha(2), mime: 'image/jpeg', name: 'a.jpg' }] }));
        expect(withFile.take).toBe(true);
        expect(withFile.materials).toHaveLength(1);
    });

    it('tags the picture today’s portrait is cut from (by its hash, or its address)', () => {
        const region = { x: 0, y: 0, w: 1, h: 1 };
        const fromSha = housePortraitCandidates(input({
            images: [taken], source: { by: 'auto', from: { kind: 'research', file: 'I12', sha: sha(1) }, region },
        }));
        expect(fromSha.research[0].isSource).toBe(true);
        const url = 'https://upload.wikimedia.org/x/Fisek.jpg';
        const fromUrl = housePortraitCandidates(input({ images: [{ url }], source: { by: 'user', from: { kind: 'web', url }, region } }));
        expect(fromUrl.research[0].isSource).toBe(true);
        const own = housePortraitCandidates(input({ images: [taken], source: { by: 'user', from: { kind: 'own' }, region } }));
        expect(own.research[0].isSource).toBe(false);
    });

    it('names a host without www.', () => {
        expect(pictureHost(PAGE)).toBe('belokamen-kronika.example');
        expect(pictureHost('not a url')).toBe('not a url');
    });
});

describe('housePortraitPickerHtml', () => {
    const view = (model: ReturnType<typeof housePortraitCandidates>, sheet = false) =>
        housePortraitPickerHtml({ sheet, touch: false, model, busy: null, failed: null, badge: '' });

    it('draws the title, both groups and the file row (an empty group not)', () => {
        const model = housePortraitCandidates(input({
            images: [taken], files: [{ id: 'I20', sha: sha(2), mime: 'image/jpeg', name: 'dvur.jpg', at: '2027-02-12' }],
        }));
        const html = view(model);
        expect(html).toContain(`<span class="portrait-pick-title">${strings.houses.portrait.pickTitle}</span><span class="portrait-pick-count">2</span>`);
        expect(html.match(/portrait-pick-group/g)).toHaveLength(2);
        expect(html).toContain(strings.houses.portrait.groupResearch);
        expect(html).toContain(strings.houses.portrait.groupMaterials);
        expect(html).toContain('<span class="portrait-pick-others">J. Fíšek · CC BY-SA 4.0</span>');
        expect(html).toContain('data-pick-act="file"');
        expect(html).not.toContain('data-pick-act="take"');
        const onlyMaterials = view(housePortraitCandidates(input({ files: [{ id: 'I20', sha: sha(2), mime: 'image/jpeg', name: 'dvur.jpg' }] })));
        expect(onlyMaterials.match(/portrait-pick-group/g)).toHaveLength(1);
        expect(onlyMaterials).not.toContain(strings.houses.portrait.groupResearch);
    });

    it('says the research’s pictures wait for it, and offers the take-over (D5) with the AI mark alone', () => {
        const down = view(housePortraitCandidates(input({ bridgeUp: false, images: [taken] })));
        expect(down).toContain(strings.houses.portrait.researchDown(1));
        expect(down).not.toContain('portrait-pick-group');
        const d5 = view(housePortraitCandidates(input({ images: [{ url: PAGE }], canTake: true })), true);
        expect(d5).toContain(strings.houses.portrait.cannotLoad);
        expect(d5).toMatch(/<div class="portrait-pick-take"><button type="button" class="hp-mini" data-pick-act="take">.*research-ai-badge/);
        expect(d5).not.toContain('research-open-mark');
        expect(d5).toContain('bottom-sheet-section portrait-pick-section');
    });

    it('marks the Portrait tile and a tile that did not load', () => {
        const region = { x: 0, y: 0, w: 1, h: 1 };
        const model = housePortraitCandidates(input({ images: [taken], source: { by: 'user', from: { kind: 'research', file: 'I12', sha: sha(1) }, region } }));
        expect(view(model)).toContain('portrait-pick-tag');
        const failed = housePortraitPickerHtml({ sheet: false, touch: true, model, busy: null, failed: `r:${sha(1)}`, badge: '' });
        expect(failed).toContain('portrait-pick-img is-failed');
        expect(failed).toContain('data-pick-act="retry"');
        expect(failed).toContain(strings.portrait.fromDevice);
    });
});

describe('the house’s entry after a portrait (§5, D4)', () => {
    const crop = { region: { x: 0.1, y: 0.2, w: 0.5, h: 0.75 }, angle: 2 };
    const before: HouseUserData = { name: 'U Fíšků', portraitOff: true, photo: 'data:image/jpeg;base64,OLD' };

    it('a picture of the research: its source by the person, the own photo gone, "removed" forgotten, the name kept', () => {
        const next = housePortraitAfterPick(before, {
            portrait: 'data:image/jpeg;base64,NEW', crop,
            pick: { from: { kind: 'research', file: 'I12', sha: sha(1) }, credit: 'J. Fíšek', license: 'CC BY-SA 4.0', source: COMMONS },
        });
        expect(next).toEqual({
            name: 'U Fíšků', portrait: 'data:image/jpeg;base64,NEW',
            portraitSource: {
                by: 'user', from: { kind: 'research', file: 'I12', sha: sha(1) }, region: crop.region, angle: 2,
                credit: 'J. Fíšek', license: 'CC BY-SA 4.0', source: COMMONS,
            },
        });
    });

    it('a photo of one’s own keeps the photo; a web picture its address', () => {
        const own = housePortraitAfterPick(undefined, { portrait: 'data:p', crop, pick: { from: { kind: 'own' } }, photo: 'data:whole' });
        expect(own).toMatchObject({ portrait: 'data:p', photo: 'data:whole', portraitSource: { by: 'user', from: { kind: 'own' } } });
        const web = housePortraitAfterPick(undefined, { portrait: 'data:p', crop, pick: { from: { kind: 'web', url: COMMONS }, source: COMMONS }, photo: 'data:x' });
        expect(web.photo).toBeUndefined();
        expect(web.portraitSource).toMatchObject({ from: { kind: 'web', url: COMMONS }, source: COMMONS });
    });

    it('a new crop: the same picture and author, the person’s choice, the old angle not left behind', () => {
        const user: HouseUserData = {
            portrait: 'data:a', photo: 'data:whole',
            portraitSource: { by: 'auto', from: { kind: 'research', file: 'I12', sha: sha(1) }, region: crop.region, angle: 2, credit: 'J. Fíšek' },
        };
        const next = housePortraitAfterRecrop(user, 'data:b', { region: { x: 0, y: 0, w: 1, h: 1 } });
        expect(next).toEqual({
            portrait: 'data:b', photo: 'data:whole',
            portraitSource: { by: 'user', from: { kind: 'research', file: 'I12', sha: sha(1) }, region: { x: 0, y: 0, w: 1, h: 1 }, credit: 'J. Fíšek' },
        });
        // Within the finished square: the crop stays as it was.
        expect(housePortraitAfterRecrop(user, 'data:c', null).portraitSource).toMatchObject({ by: 'user', region: crop.region, angle: 2 });
    });

    it('Remove: "removed" only when the research keeps a picture; an empty entry goes away', () => {
        const user: HouseUserData = { name: 'U Fíšků', portrait: 'data:a', portraitSource: { by: 'user', from: { kind: 'own' }, region: crop.region }, photo: 'data:w' };
        expect(housePortraitAfterRemove(user, true)).toEqual({ name: 'U Fíšků', portraitOff: true });
        expect(housePortraitAfterRemove(user, false)).toEqual({ name: 'U Fíšků' });
        expect(housePortraitAfterRemove({ portrait: 'data:a', portraitOff: true }, false)).toBeUndefined();
        expect(housePortraitAfterRemove(undefined, true)).toEqual({ portraitOff: true });
    });
});
