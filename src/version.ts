/**
 * Strom - versions: the data format version and the app version.
 */

/**
 * Current StromData format version.
 * v2 (2026-07): added optional Person.events (life events).
 * v3 (2026-07): added the per-tree source catalog (StromData.sources) and
 * citation ids (Person.sourceIds, LifeEvent.sourceIds).
 * v4 (2026-07): added Person.attachments (inline documents).
 * v5 (2026-07): added Person.parentRelTypes (adoptive/step/foster links).
 * v6 (2026-08): added Partnership.participants (wedding witnesses) and
 *   Person.story / Partnership.story (narratives, GEDCOM _STORY).
 * v7 (2026-09): register entries on sources — Source.transcript / recordDate /
 *   excerpts / refn; Attachment.note / sourceId. An older app keeps them when
 *   it only reads, but its source editor would rebuild a source without them.
 * v8 (2026-09): Person.birthSourceIds / deathSourceIds — the birth and death
 *   fields cited on their own (GEDCOM BIRT.SOUR / DEAT.SOUR used to land in
 *   Person.sourceIds, so a name citation looked like a documented birth).
 * v9 (2026-10): register details — Person.birthAddress / deathCause /
 *   deathAge / deathAddress; LifeEvent.cause / age / address;
 *   Partnership.address / ages / endPlace (the divorce place); the waiting
 *   new version of an approved story (Story.draft).
 * v10 (2026-10): the couple's own events — Partnership.events (banns, a
 *   marriage contract, a census of the household…), which used to be folded
 *   into the couple's note as text lines.
 * v11 (2026-10): Source.transcriptVerified (the user read the transcript
 *   from the record — the research's first reading) and Source.readBy (who
 *   read the entry, from the research); the research's certainty of a fact
 *   (FactStatus: Person.birthStatus / deathStatus, LifeEvent.status); the
 *   original behind an image (Attachment.original, Attachment.originalOnly —
 *   kept as an original only, no picture in the tree — SourceExcerpt.originalSha
 *   and .orient).
 * All additive/backward-compatible for reading; the bump makes an older app
 * warn ("newer version") before it silently drops the new fields on re-save.
 * 3.8.x (v10) keeps the v11 fields on a round trip: an attachment kept as an
 * original only carries a page icon as its data (ORIGINAL_ONLY_DATA_URL), which
 * 3.8.x keeps (it drops an attachment without image or PDF data);
 * transcriptVerified stays on a transcript edited in 3.8.x.
 * Person.titleBefore / titleAfter (3.10) came without a bump: an older app
 * carries persons whole (migrateData) and edits them in place (updatePerson),
 * so it keeps the titles on a re-save; it only shows the name without them.
 * Person.marriedSurname (3.13) likewise came without a bump: an older app keeps
 * it on a re-save and reads the married name as another spelling meanwhile.
 * Person.primaryName (3.18) came without a bump too: an older app keeps it on a
 * re-save (persons carried whole) and shows the married surname meanwhile; its
 * GEDCOM import skips `_STROM_PRIMARY` under a NAME silently and its export
 * does not write it (the research takes the missing mark as no change).
 * Person.dismissedMarriedSuggestion (3.13, app-local) the same way.
 * Person.marriedFirstName (3.26) came without a bump too: an older app keeps
 * it on a re-save and shows the married name with the person's own given
 * name meanwhile; its GEDCOM export writes that name so.
 * Source.imageDerived (3.31) came without a bump too: an older app keeps
 * sources whole, so the mark stays on a re-save; it only composes the PAGE as
 * it did before (cutting another image number the location names).
 * Source.reading / readingEntry / readingSha (3.14) came without a bump too: an
 * older app loads sources whole (migrateData) and edits them in place
 * (updateSource), so it keeps the reading's marks on a re-save. Its merge keeps
 * them on a source it adds but not when it folds a duplicate into the tree's
 * own entry, and its GEDCOM export does not write them: the research then takes
 * that entry as a source of the app's, not as the reading's entry (harmless).
 * handedFrom of a fact's origin, a source and a search (3.42, spec 201 U9) came without a bump too: optional,
 * from the research's own file with every version; an older app keeps it or drops it, and the next load brings it.
 * An older app that keeps it has no knowledge of it: its outputs protect as they did (src/handed-from.ts here).
 * v12 (2026-10): Gender 'unknown' (GEDCOM SEX U, or no SEX): a sex the records
 *   do not give, no longer guessed from the family role (or female). Older
 *   data keeps its male/female; a missing or invalid gender reads as unknown
 *   (migrateData). An older app (v11) warns before it shows 'unknown' as male.
 * v13 (2026-10, spec 021): StromData.qualityDismissed (findings of the tree
 *   check marked "not an error" / "two different people") and
 *   StromData.surnameRejections (spelling groups the research suggested and
 *   the user rejected). Both tree-level lists, additive; an older app (v12)
 *   would drop them on a re-save (migrateData builds field by field), so the
 *   bump makes it warn first.
 *   Also v13 (before it reached production): a period date ('1871/1882',
 *   '1871/', '/1882' — GEDCOM FROM/TO, before read as the range '..' or as
 *   '>'/'<') and Person/Partnership.gedcomDates (the file's own form of a
 *   date, see there). A v12 app reads neither: it shows the period as
 *   written and drops it from its GEDCOM export — hence under the same warning.
 * v14 (2026-10, package 1031): StromData.lineageOverrides (a lineage's
 *   founder moved down, a line split off by hand). A tree-level field; an
 *   older app (v13) would drop it on a re-save (migrateData builds field by
 *   field), so the bump makes it warn first.
 * v15 (2026-11, spec 066): StromData.imports (the GEDCOM files loaded into
 *   the tree) and the origin of facts and links from them
 *   (Person/Partnership.importedValues, importId, Person.importedParents,
 *   Source.importId), plus the research's origin of facts (researchOrigins,
 *   ResearchConflict.kind), and the records' ids in the loaded files
 *   (Person/Partnership.originalIds: xref, _UID, RIN, EXID…) and another
 *   program's own level-1 tags kept for "Back to {prog}"
 *   (Person/Partnership/Source.gedcomExtra; the source's came after
 *   3.26.0-beta.2 without a bump: a v15 app keeps sources whole) and a
 *   picture's date (Attachment.date, Person.photoDate, kept whole the same
 *   way). Additive;
 *   existing trees get no origin and no ids (nothing is guessed). An older
 *   app (v14) would drop imports on a re-save.
 * v16 (2026-11, spec 065): Person/Partnership.confirmed (facts confirmed by
 *   hand from a scan, each with its day and the value it was confirmed with)
 *   and Person/Partnership.researchVerify (the research's re-verification of
 *   facts: confirmed, waiting, last checked). Additive; existing trees get
 *   neither. An older app (v15) keeps persons whole but would show a
 *   confirmed fact as unconfirmed and drop the mark from its GEDCOM export,
 *   so the bump makes it warn first. The value the research's confirmation
 *   holds for (ResearchFactVerify.value) came within v16 without a bump: an
 *   entry without it is filled when the tree is read, from the research's
 *   kept copy of the tree, else from the current value.
 * v17 (2026-11, spec 073): StromData.tableViews (saved views of the Table
 *   view). Additive; existing trees get none. An older app (v16) ignores the
 *   field and would drop it on a re-save, so the bump makes it warn first.
 * v18 (2026-11, spec 075): Source.callNumber, Source.folio, Source.image
 *   (where the entry stands, field by field); Source.reference is then the
 *   rest of the location. Additive: an existing source keeps its whole
 *   location in reference, nothing is split by itself. An older app (v17)
 *   keeps sources whole but would write neither the folio nor the image to
 *   its GEDCOM export (only the reference), so the bump makes it warn first.
 * v19 (2026-11, spec 077): the reliability of a single citation
 *   (Person/Partnership/LifeEvent/CoupleEvent.citationQuay) where it differs
 *   from its source's; Source.quality is the source's default. A page cited
 *   with another QUAY is no longer a source of its own: the sources an import
 *   of 3.26 made only for that are joined back into their entry when the
 *   tree is read (src/citation-quality.ts, a backup first). An older app
 *   (v18) would show and export the source's QUAY at every citation, so the
 *   bump makes it warn first.
 * v20 (2026-11, spec 085): one event of several persons (a census household,
 *   a residence, a move): a copy at each person with a common
 *   LifeEvent.shareId (+ the copy's own shareRole), written to every copy at
 *   once (src/shared-events.ts); a person's own record of a part at
 *   another's event (LifeEvent.roleAt, types 'godparent' / 'weddingWitness');
 *   EventParticipant.linkRejected. Nothing is joined by itself: copies that
 *   are the same stay separate events; invalid shares and roles are cleaned
 *   when the tree is read, a backup is taken first. An older app (v19) would
 *   edit one copy alone and the copies would go apart, so the bump makes it
 *   open the tree read-only.
 * v22 (2026-11, spec 084): StromData.personLists (named lists of people,
 *   fixed or automatic by a rule) and StromData.personListsDropped (the
 *   ready-made "Added in the last 30 days" deleted), Person.addedAt (when a
 *   person came into the tree), TableView.scope and TableView.group.
 *   Additive: nothing is computed for older trees (people without addedAt
 *   are "earlier"; the ready-made list exists without being stored, see
 *   src/person-lists.ts). An older app (v21) would drop the lists on a
 *   re-save, so the bump makes it warn first.
 * v21 (2026-11, spec 095): the main citation of a fact
 *   (Person/Partnership/LifeEvent/CoupleEvent.citationMain), chosen by hand,
 *   and the events a source records (Source.events, GEDCOM EVENTS_RECORDED
 *   `1 DATA / 2 EVEN`), by which the citations of a fact are ordered when
 *   shown and exported (src/citation-order.ts; the stored lists are never
 *   reordered). Additive: nothing is changed when a tree is read. An older
 *   app (v20) would show the automatic first citation and drop the choice on
 *   a re-save, so the bump makes it warn first.
 * v23 (2026-11, spec 107): Person.photoSource (the original a portrait was
 *   cut from — an image attachment of the person or a union's photo — with the
 *   crop, JSON only) and Partnership.photo / photoOriginalName / photoDate
 *   (the couple's photo, GEDCOM `FAM > OBJE`). Additive: a tree of v22 reads
 *   unchanged, nothing is made. An older app (v22) would drop the couple's
 *   photo and the portraits' originals on a re-save, so the bump makes it
 *   warn first.
 * v24 (2026-11, spec 102): the tree's files are records of their own
 *   (StromData.media, one record per file) with the places where each is in
 *   the tree (a person, a fact or event, a couple, a source), a title, a
 *   kind and who gave them; Person.attachments and Attachment.sourceId go:
 *   a tree of v23 is moved over when read (each attachment a record at its
 *   person and its source; the same file at several people one record).
 *   An older app (v23) would find no attachments and drop them on a
 *   re-save, so the bump makes it warn first. A portrait stayed on its
 *   person alone (Person.photo) and was in no record until v25.
 * v25 (2026-11): every portrait is in a record of the tree's files: a tree
 *   of v24 and older gives each person's portrait the person's place in the
 *   record of that picture (one there already, else a new record of kind
 *   photo with the portrait's name and date; the same portrait at several
 *   people one record), once when read (src/media.ts givePortraitsRecords).
 *   A portrait of a research tree's person with its REFN is the archive's
 *   file and is left alone; a couple's photo has no record. A GEDCOM export
 *   writes such a record at its person once, as the portrait. The version
 *   marks a tree moved over, so a record taken out later is not made again;
 *   an older app (v24) warns first, as for every bump.
 * v26 (2026-11, spec 134): a person's contact (Person.emails). A GEDCOM RESI
 *   that carries only a contact (`2 EMAIL`, MyHeritage) is the person's
 *   e-mail, not a residence, and `1 EMAIL` under the person is too; a tree
 *   of v25 and older has its e-mails moved over at every load (the lines an
 *   import wrote of them into a residence's or the person's note; a residence
 *   left with nothing goes, src/person-contact.ts moveContactsIntoPeople).
 *   An older app (v25) would drop the contact on a re-save, so the bump makes
 *   it warn first. Also the history of merges into the tree
 *   (StromData.merges, spec 134 §0.3): what each merge brought and what was
 *   undone of it, for the Merge history and the undo. Additive: a tree of
 *   v25 has none (absent = none), nothing is made when it is read.
 *   Custom list rules and a list's origin (PersonList.custom / .origin,
 *   spec 136) and the time of a person's last change (Person.changedAt) are
 *   additive fields of v26 too, out in the same release: a list with a
 *   custom rule is stored with `dynamic: false` and its last worked-out
 *   people in `personIds`, so an older app keeps showing it as a fixed list
 *   with that set (the app refreshes the set at every save while the rule
 *   keeps the list up to date). A custom rule the app cannot read whole (a
 *   later rule version or condition) is kept as it came in
 *   `PersonList.customUnknown` while the list stays fixed, and read back as
 *   `custom` by an app that can read it: a later rule version needs no bump
 *   of its own. Only the betas 3.32.0-beta.1 to beta.3 read
 *   v26 without knowing them and drop them on a re-save. Were they released
 *   later than v26, they would need a bump of their own.
 * - v27: what a person said about the houses of the tree (spec 030 K1.1,
 *   StromData.houses, by HouseId `<placeKey of the town>|<houseKey of the
 *   house>`: a house's name, houses joined as one under another number or
 *   told apart, a point placed by hand, events revealed for outputs). The
 *   houses themselves are worked out from the facts and never stored.
 *   Additive and optional: absent = nothing said, an older app keeps the
 *   tree and drops the field on a re-save (no backup needed, the generic
 *   pre-migration backup applies). A location hidden from outputs by hand
 *   (HouseUserData.hideLocation, spec 145 T3) is an additive field of v27,
 *   out in the same release (3.33.0): only the betas 3.33.0-beta.2 to
 *   beta.4 read v27 without knowing it and drop it on a re-save (the book
 *   and the HTML then show the location again where the rule of the last
 *   ~100 years allows it). Were they released later than v27, it would
 *   need a bump of its own.
 * - v28: the order of a person's marriages set by hand (spec 152,
 *   Person.marriageOrderManual: the person's `partnerships` list holds the
 *   order). Additive: absent = by dates, nothing is rewritten when a tree of
 *   v27 is read. An older app ignores the mark and keeps the list as it is,
 *   so it shows the marriages by dates (the list's order only breaks ties).
 * - v29: a big tree stored in parts (spec 160 U3a, src/tree-parts.ts): above
 *   20 000 people or 40 MB of JSON the tree is no longer one record but a
 *   head, a body and parts of about 2000 people (back to one record under
 *   15 000 people and 30 MB). The data themselves do not change. The bump
 *   makes an older app treat such a tree as a newer one's: it finds no
 *   record of the tree (only the head, body and parts it does not know), so
 *   it neither shows nor writes it, and its image cleanup keeps the tree's
 *   images (the head names them as a tree record with images does). A tree
 *   first stored in parts is backed up as it was ("Before the data update").
 *   The way back to an older app: the tree is made smaller than the limit
 *   here (or exported); every tree under it is one record as before.
 *   Also in v29 (not released before it, spec 168 U3): StromData.personListsDeleted
 *   and tableViewsDeleted, the lists and saved views deleted here, remembered
 *   (id + time) until the research gives the deletion back (src/ged-lists.ts).
 *   Additive: an older app drops the marks and deletes nothing.
 * - v30: the kind of a person's other forms of the name (spec 178 K11,
 *   Person.nameFormKinds: a nickname, the name after the farm, a Latin form,
 *   keyed by the form). The forms stay in Person.nameVariants as before.
 *   Additive: a tree of v29 reads unchanged, its forms are other spellings
 *   (what they meant), nothing is rewritten. An older app keeps the forms and
 *   drops their kinds on a re-save, so the bump makes it warn first.
 * - v31: a house's portrait in StromData.houses (spec 145 T14,
 *   HouseUserData.portrait, portraitSource, photo, portraitOff): a square cut
 *   from the house's picture in the research, from the web or from a photo of
 *   one's own (kept made smaller, so its crop can be changed), pooled like a
 *   person's portrait. Additive: a tree of v30 reads unchanged. An older app
 *   would drop the fields on its next save (a photo of one's own would be
 *   lost), so the bump makes it warn first and open such a tree read-only.
 *   Within v31 (spec 145 T15, same release 3.39.0, no bump): portraitSource
 *   .private (a picture whose licence is not known, for private use only:
 *   shown in the app and one's own outputs, sent out only as a link) and
 *   .view = 'map' (a view from the map, not a photo). The first beta of v31
 *   drops them on a re-save; no release of the app ever did.
 * - v32: the highlight of a list of people (spec 189, PersonList.alert: on,
 *   symbol, a note of the list, where it shows, for recipients) and the notes
 *   on a fixed list's people (PersonList.personNotes, pairs of person and
 *   note). Additive: a tree of v31 reads unchanged. From v32 a list keeps any
 *   field it does not know (a newer app's) and writes it back; an older app
 *   (3.37–3.39) drops the highlight on a change of the list (accepted, D1),
 *   so the bump makes it warn first.
 *   Within v32 (spec 192, same release 3.39.0, no bump): Person.primaryName
 *   'both', both surnames as one official name. The betas of 3.39.0 up to
 *   beta.14 drop the value on load (no choice: the married surname shows);
 *   no release of the app ever did.
 *   Within v32 (spec 145 T28, same release 3.39.0, no bump):
 *   HouseUserData.topView / topViewSource, portraitSource.view 'street' and
 *   .taken. The betas of 3.39.0 up to beta.16 drop them on a re-save; no
 *   release of the app ever did.
 * - v33: the exhumation as a kind of a life event (spec 196 K5.1,
 *   LifeEventType 'exhumation') and the rows of the research's holders and
 *   residents taken into the tree (spec 145 T34 §3, HouseUserData.links).
 *   Additive: a tree of v32 reads unchanged, nothing is rewritten. 3.39.0
 *   (data v32) cannot open the page nor the edit dialog of a person with an
 *   exhumation (an unknown kind of an event ends in an error) and drops the
 *   links on its next save, so the bump makes it warn first and open such a
 *   tree read-only. The betas of 3.40.0 up to beta.8 wrote both under v32.
 *   In GEDCOM the event is `1 EVEN` + `2 TYPE Exhumation` (any UI language),
 *   which an older app and the research read as a custom event.
 * - v34: lists of houses and of files among the lists (spec 191,
 *   PersonList.kind 'houses' | 'media' with houses / media; no kind = a list of
 *   people, as every list before). Additive: a tree of v33 reads unchanged,
 *   nothing is rewritten and no kind is written into a list of people. An
 *   older app shows such a list as an empty fixed list of people, and
 *   3.37.0–3.38.0 drop its items on a change of it, so the bump makes it warn
 *   first and open such a tree read-only. In GEDCOM (`_STROM_LIST`) the
 *   record is the same; what an older app dropped comes back at the merge
 *   (src/ged-lists.ts mergeListsIn).
 *   Within v34 (spec 207, same release 3.42.0, no bump):
 *   lineageOverrides.names, names given to lineages by hand. Nothing is
 *   rewritten; an app of v33 opens the tree read-only, so it drops none.
 *   lineNamesKnown: the tree has the word on them (absent = it does not).
 */
export const STROM_DATA_VERSION = 34;

/**
 * Current app version, shown in the About dialog and stamped into exports.
 * Injected from package.json at build time (see scripts/bundle.js); the literal
 * fallback is used only for dev builds and tests where no define is set and
 * should be kept in sync with package.json.
 */
declare const __APP_VERSION__: string | undefined;
export const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '3.42.0-beta.10';

/** Version numbers compared part by part; "-beta.N" and the like are left out. */
export function versionOlder(have: string, need: string): boolean {
    const parts = (v: string): number[] => v.replace(/^v/i, '').split('-')[0].split('.').map(n => parseInt(n, 10) || 0);
    const a = parts(have);
    const b = parts(need);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const x = a[i] ?? 0;
        const y = b[i] ?? 0;
        if (x !== y) return x < y;
    }
    return false;
}
