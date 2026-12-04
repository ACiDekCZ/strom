/**
 * A result of the search of the tree opened where it was found (spec 165 §5):
 * a person focused as the search always did (or edited, "Edit ›"), a story
 * in its dialog, a note in the editor of its owner, a source in its editor
 * (its viewer in a copy to read only), a material in the viewer, a research
 * item in "What the research knows", a place in Places, a line or a list in
 * its own window. The list closes; the query stays, so another result can be
 * opened.
 */

import { DataManager } from '../data.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import type { PartnershipId, PersonId } from '../types.js';
import type { FtHit } from '../fulltext/fulltext-search.js';
import { uiModule } from './module.js';
import { openImageViewer } from './image-viewer.js';

export const fulltextRevealMethods = uiModule({
    /** Focus a person as the toolbar's search does: the Table's row, the Map's places, the tree's card. */
    revealFtPerson(personId: PersonId): void {
        if (TreeRenderer.getViewMode() === 'table') this.revealTablePerson(personId);
        else if (TreeRenderer.getViewMode() === 'map') {
            void TreeRenderer.setFocus(personId).then(() => this.revealMapPerson(personId));
        } else {
            void TreeRenderer.setFocus(personId);
            ZoomPan.centerOnPerson(personId);
            ZoomPan.highlightPerson(personId);
        }
    },

    /** A person's details: the editor where the tree can change, the person's page in a copy to read only. */
    openFtPersonDetails(personId: PersonId): void {
        if (DataManager.isReadOnly()) this.showPersonPage(personId);
        else this.showEditPersonModal(personId);
    },

    /** Open a result of the search of the tree where it was found (spec 165 §5). */
    openFtHit(hit: FtHit, how: { edit?: boolean } = {}): void {
        const data = DataManager.getData();
        const editable = !DataManager.isReadOnly();
        switch (hit.type) {
            case 'person': {
                const id = hit.id as PersonId;
                if (!data.persons[id]) return;
                if (how.edit) this.openFtPersonDetails(id);
                else this.revealFtPerson(id);
                return;
            }
            case 'house':
                this.openHouse(hit.id);
                return;
            case 'story': {
                // A couple's story is in the dialog of each partner's story.
                const owner = hit.kind === 'couple' ? hit.owner : hit.ref as PersonId | undefined;
                if (owner && data.persons[owner]) this.openPersonStory(owner);
                return;
            }
            case 'note': {
                if (hit.kind === 'coupleEvent' && hit.ref && editable) {
                    const coupleId = hit.id.slice(0, hit.id.length - hit.ref.length - 1) as PartnershipId;
                    if (data.partnerships[coupleId]) { this.showEditCoupleEventModal(coupleId, hit.ref); return; }
                }
                if ((hit.kind === 'personStory' || hit.kind === 'coupleStory') && hit.owner && data.persons[hit.owner]) {
                    this.openPersonStory(hit.owner);
                    return;
                }
                if (hit.kind === 'event' && hit.ref && hit.owner && editable) {
                    this.openEventEditorFor(hit.owner, hit.ref);
                    return;
                }
                if (hit.kind === 'coupleNote' && hit.owner && editable) {
                    this.showRelationshipsPanel(hit.owner);
                    return;
                }
                if (hit.owner && data.persons[hit.owner]) this.openFtPersonDetails(hit.owner);
                return;
            }
            case 'couple': {
                if (!hit.owner || !data.persons[hit.owner]) return;
                if (editable) this.showRelationshipsPanel(hit.owner);
                else this.showPersonPage(hit.owner);
                return;
            }
            case 'source': {
                if (!data.sources?.[hit.id]) return;
                if (editable && !this.sourcesReadOnly()) this.showEditSourceModal(hit.id);
                else this.showSourceViewer(hit.id, null, { readOnly: true });
                return;
            }
            case 'media': {
                const m = data.media?.[hit.id];
                if (!m) return;
                if (m.dataUrl && (m.mimeType ?? '').startsWith('image/')) { openImageViewer(m.dataUrl); return; }
                if (hit.owner && data.persons[hit.owner]) this.openFtPersonDetails(hit.owner);
                return;
            }
            case 'research': {
                if (!hit.owner || !data.persons[hit.owner]) return;
                if (hit.kind === 'hypo' && hit.ref) this.showPersonResearchDialog(hit.owner, { hypo: { id: hit.ref } });
                else if (hit.kind === 'conflict' && hit.ref) this.showPersonResearchDialog(hit.owner, { conflict: hit.ref });
                else this.showPersonResearchDialog(hit.owner);
                return;
            }
            case 'place':
                this.showPlacesManager(hit.id);
                return;
            case 'list':
                if (hit.kind === 'line' && hit.ref) this.openResearchDirection(hit.ref);
                else this.openPersonListsOverlay();
                return;
            default:
                return;
        }
    },
});
