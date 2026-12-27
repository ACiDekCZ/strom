# E2E Coverage Matrix

End-to-end (Playwright) coverage of user-facing functionality, run against the
real single-file build (`strom.html`). Priority is on data paths where data loss
is possible (import/export/merge/encryption).

**Status legend:** `covered` = exercised end-to-end · `partial` = only part of the
flow is driven (reason given) · `n-a` = deliberately not covered (reason given).

This is a living document. **Every new feature must add its rows here** and keep
the table honest.

## Data paths (loss-sensitive)

| Area | Test file | Status | Notes |
|------|-----------|--------|-------|
| JSON export → re-import as new tree (round-trip) | `data-import-export.spec.ts` | covered | 3 persons + partnership survive |
| Import as new tree keeps existing tree intact | `data-import-export.spec.ts` | covered | second tree added, original untouched |
| GEDCOM export → re-import through the UI | `data-import-export.spec.ts` | covered | INDI/FAM, names + relations preserved |
| Focus/branch export | `data-import-export.spec.ts` | covered | only the focused component is written |
| Standalone-HTML app export → open in view mode | `export-app-viewmode.spec.ts` | covered | opened via `file://`; read-only (edit controls hidden) |
| Encrypted export → open, wrong vs right password | `export-app-viewmode.spec.ts` | covered | encrypted HTML-app open flow (supports retry) |
| Encrypted JSON import, wrong password → retry | `data-import-export.spec.ts` | covered | retry bug fixed in review; error shown, same prompt accepts the right password |
| Tree merge (two trees, shared person) | `merge.spec.ts` | covered | target-picker + import guide opens, compares (step 1) + shared pair counted + shown in step 2's list; scope d) drops New to 0 |
| Tree merge execute (two trees → filters → confirm → execute → new tree) | `merge-execute.spec.ts` | covered | step 2's filters (New/High/Conflicts/All), explicit confirm, step 5 writes a new tree "{target} + {source}" without a name prompt, switch offer; with scope b) the merged tree has the shared person once with both trees' facts + relations; both input trees unchanged, exactly one new tree |
| Tree merge conflict resolution (person + union) | `merge-execute.spec.ts` | covered | per-field answers kept on reopen; scope a) leaves the tree's values; the chosen value winning is `test.fixme` until step 4 (spec 134 part B) |
| Tree merge manual match | `merge-execute.spec.ts` | covered | "Match to existing" (the picker list stays shut until asked for — fixed: it opened over Cancel / Save), side-by-side preview (Escape closes it — fixed: the wizard swallowed the key); the source person's child ends up under the chosen person |
| Tree merge save for later / resume / discard | `merge-execute.spec.ts`, `merge-wizard.spec.ts` | covered | Save for later (button + close dialog) survives a reload; resume from the tree manager and from Pending merges keeps decisions; an auto-saved merge interrupted by a reload is offered at startup (fixed: nothing offered it); discard leaves both trees intact |
| Import guide step 1 (What to do) | `merge-wizard-step1.spec.ts` | covered | Target tiles (open tree preset, a locked tree said why and not choosable, arrow keys pass over it, the focus kept), modes by keyboard, New tree from a GEDCOM file named after it, an encrypted locked target unlocked from the step, Swap of two trees with the counts, Save as JSON writes nothing, an empty file offers only Close, the not-taken line with Show all above the guide and Save list .txt, scope a)–d) said on a person, on a 390 px phone c)/d) behind More options and nothing wider than the screen From Manage trees the direction is seen before comparing (which tree changes, which stays) and turned round by one press at 1440 and 390; what was decided one way is neither lost nor carried to the other; a locked tree cannot be the target of a swap (spec 204). |
| Import guide ways in and first moment | `merge-wizard-inputs.spec.ts` | covered | A dropped GEDCOM file (the overlay's line, step 1 named after the file), Import → GEDCOM, Merge into another tree from Manage trees with Swap, Merge this view into (its own tree not offered), each writing nothing; a research's own file still loads as the research; a locked tree and a tree followed live said why with Manage trees / End following; a file that is no GEDCOM said so; a file dropped over another dialog (toast, Open now); a reload in an unfinished guide offers it again with its step, and the line about its tree changed since |
| Import guide step 2 (Who is who) | `merge-wizard-step2.spec.ts` | covered | The comparison of a 10 000-person tree in parts: progress grows, the frames keep coming (perf-budget calibration), Stop back to step 1; Continue locked with "N pairs left to decide"; the rest Do not add with the counts adding up; a decision recalculating the undecided pairs (the sentence, Show only them); two candidates of the tree, the chosen one joined; Undo the joins of the selected; a 390 px phone and 844×390 sideways: the list as a sheet, the column seg, decisions 44 px and in view, nothing wider than the screen |
| Import guide step 3 (Whom to add) | `merge-wizard-step3.spec.ts` | covered | Unticking a person others link through asks first (their names, the sum stays whole, Undo); Leave out living, Ancestors of…, By hand, Select all; a reload keeps the people left out (13g); Tab and Space; 3 000 new people drawn virtually Every group with no link to the tree is a question above the footer, one after another, asked again by Change (Esc leaves the answer), and choosing only some people is behind "Choose only some…" (spec 204, `merge-wizard-groups.spec.ts`). |
| Import guide unlinked groups (§6) | `merge-wizard-groups.spec.ts` | covered | Groups decided one by one (add unlinked, connect to a person, own tree, do not add); an undecided group holds the guide with its reason |
| Import guide step 4 (What applies) | `merge-wizard-step4.spec.ts` | covered | Relation conflicts as questions with the names and the tree, one answer for all of a kind with an exception; the rules behind a link: the tiles with their counts, a kind's, a person's and a value's rule, protected details (dialog 7c); the plan follows |
| Import guide step 5 (What happens) and the write | `merge-wizard-step5.spec.ts` | covered | The whole list behind the summary: the plan by groups, unticking changes the counts and the button, Save the list…; the write into the open tree keeps its research link; 8d a failed backup writes nothing, Try again; 8c the tree changed elsewhere is recalculated; reload and Save for later (13g, 13j); Show all of 3 000 virtually |
| Import guide step 6 (What happened) | `merge-wizard-step6.spec.ts` | covered | After the write: when (with the year), the totals and the backup, Show in the tree, Save as a list of people, Check the tree, Undo the merge… only for a tree that was there; step 5's list read only with its search; the steps before closed; the list keeps the people added; Done closes with the toast (Undo takes the write back, What happened opens step 6 again) and no What next card; Show in the tree highlights the people added or opens a new tree; on a 390 px phone Done on screen, Show in the tree and Undo one under the other; the whole list behind its link |
| Import guide summary, its keys and edge states (spec 204) | `merge-wizard-summary.spec.ts` | covered | Step 5 in sentences: each opens to its people, Change leads to its step, the whole list and Esc back; Done with the same sentences; closed, saved for later and opened from Manage trees with every decision, also as an older version stored it; two pairs and the focus after each answer; nobody of the file in the tree; a view-only tree |
| Merge history and undoing a merge | `merge-history.spec.ts` | covered | Merge history… in Actions and in a tree's menu in Manage trees only for a tree with a merge (when, state, source, counts); Open the list read only after a reload and in a copy exported as JSON; Undo right after the write gives the tree as before, the toast's Redo the merge brings it back, the history says undone / stands; an edit since stays with Keep chosen (Undo of the segment counts it), the merge partly undone; a locked tree offers no undo; Undo the merge… from step 6 over the guide, the undo closes it; on a 390 px phone the undo fills the screen, groups closed, segment 44 px |
| The same file merged again (13c) | `merge-repeat.spec.ts` | covered | Step 1 says when the file (the same SHA-256) was merged, how many of its people are new and how many joined with that merge; the second write adds only the person left out the first time and duplicates nobody; with nobody new the comparison finds a copy and nothing is written |
| The research after a merge | `merge-research.spec.ts` | covered | Against a simulated bridge: a merge written into a tree linked to a research that sends by itself sends nothing (no POST /sync, also a minute later and after a reload); the tree switcher says not sent, also after a reload; Manage trees' Send… opens What will be sent, the send goes with the new person's import mark and the state goes; step 6's Send to the research… sends it, its undo then shows `strom sync undo I…` with the input the research names; a tree without a research: no step of the guide says research |
| Import guide on a phone (§14) | `merge-wizard-phone.spec.ts` | covered | 390 and 844×390: step 2's sheet tabs full height and Esc closing the sheet, step 3's filters folded, a new step starting at its top, step 5's Where to write first and the primary button on screen |
| Import guide edges and access (§13, §14) | `merge-wizard-a11y.spec.ts` | covered | Steps 1, 2 and 5 with every control named and one named dialog, the pairs a listbox of options with no control inside; the guide by keys (Tab header → steps → body → footer kept in the window, Enter, X, Space ticks a join of The same, a finished step a button, Esc asks and Esc goes on); under 1100 px only the current step's second line, titles carry the whole step; the primary on screen in steps 1, 2, 5 on a 390 px phone; an import that is a copy of its tree: one sentence, Show the comparison, only Close, nothing written |
| Person merge with partnerships on both sides | `merge-execute.spec.ts` | covered | preview (single + compare), field + partnership conflicts; "Merge" collapses the shared union (fixed: the answer was keyed by the kept union and looked up by the removed one, so it always kept both); "Keep both" |
| GEDCOM result "Merge with existing" | `import-extra.spec.ts` | covered | 1 pair to decide + 2 new in the guide, the write waits for the pair; written → new tree "{tree} + {file}", original unchanged |
| Exported HTML app / password-protected HTML app → "From HTML file" | `import-extra.spec.ts` | covered | real file picker; counts in the import dialog; wrong password → retry; local encryption stays off |
| Password-protected "Export all" JSON restore | `import-extra.spec.ts` | covered | decrypt → "2 trees" confirm → every tree restored |
| GEDCOM result "Save as JSON" | `import-extra.spec.ts` | covered | family-tree.json with persons/relations; no tree added |
| GEDCOM text encoding (ANSI / CP1250 / no CHAR) | `gedcom-encoding.spec.ts` | covered | Windows-1250 detected, sample names, another encoding re-reads the file, stored names right; UTF-8 file has no encoding row |
| Person merge (within a tree) | `merge.spec.ts` | covered | two persons → one, undo restores; relations unified |
| PNG poster export | `export-poster.spec.ts` | covered | PNG magic number + non-trivial size |
| SVG poster export | `export-poster.spec.ts` | covered | valid XML, contains a name |
| JSON export privacy (living persons) | `export-poster.spec.ts` | covered | `initials` mode hides full names |
| Persistence across reload | `person-crud.spec.ts` | covered | reload after a deterministic IndexedDB flush wait |
| Save to a file (File System Access) | `file-access.spec.ts` | partial | mocked handle: save writes tree JSON, indicator shows, Ctrl+S re-saves; unsupported context hides controls. Real picker/permission UI and cross-reload handle persistence can't be driven headlessly |
| Invalid JSON import | `data-import-export.spec.ts` | covered | the file's dialog of errors, existing data intact |
| Invalid/garbage GEDCOM import | `data-import-export.spec.ts` | covered | lenient parser → empty result dialog, app stays alive |
| Demo → export → import | `data-import-export.spec.ts` | covered | person count matches |
| Cancelled startup unlock | `data-safety.spec.ts` | covered | "Unlock" banner (`storage-notice`); an edit while locked is refused with a toast and never overwrites the encrypted tree; banner reopens the prompt |
| Local encryption across reload, wrong password then right one | `data-safety.spec.ts` | covered | 2 trees encrypted, IndexedDB holds ciphertext only; no card while locked; error shown, retry unlocks; both trees' persons identical to before |
| Password setup validation; turning local encryption OFF | `encryption-extra.spec.ts` | covered | too short / mismatch refused, Cancel leaves it off; off: wrong password refused, right one → trees + backups plaintext, reload asks nothing |
| Tree encrypted under another key (per-tree prompt) | `encryption-extra.spec.ts` | covered | another tab changes the password; the tree-key prompt refuses the session password, accepts the new one, the tree is re-keyed and saves |
| Edit during the startup load | `startup-race.spec.ts` | covered | slowed IndexedDB read; the toolbar takes no click until the tree is in (fixed: a person added in that window was overwritten by the load) |
| Two tabs on the same tree | `data-safety.spec.ts` | covered | save in tab B → tab A shows the other-tab notice; its Reload brings in B's change; B does not warn itself |
| "Export all" JSON → import | `data-safety.spec.ts` | covered | via `#file-input`; confirm "Import all trees" restores both trees with 2/3 persons |
| "Export all" HTML → import | `data-safety.spec.ts` | covered | via `#html-input`; same checks as JSON |
| Reopen exported HTML (`file://`) | `data-safety.spec.ts` | covered | 2nd/3rd open offers the stored tree (existing-export dialog); view stored / view embedded + Edit / update storage never duplicate it (K082: `file-no-bars.spec.ts` also with "Open in view mode" off) |
| Deleting a tree deletes its backups | `data-safety.spec.ts` | covered | manual backups for 2 trees; after deleting one, the IndexedDB `snapshots` store holds only the other tree's backup |

## Functional sweep

| Area | Test file | Status | Notes |
|------|-----------|--------|-------|
| Create first person | `smoke.spec.ts`, `cs.spec.ts` | covered | empty state → card |
| Edit every person field + reload | `person-crud.spec.ts` | covered | names, gender, dates, places, notes, deceased |
| Life events: add event + reload | `life-events.spec.ts` | covered | add via event editor, survives reload |
| Sources: cite a new source + reload | `sources.spec.ts` | covered | create+cite via picker, chip survives reload |
| Sources manager + citation count | `sources.spec.ts` | covered | add via manager, cite, count shown |
| Attachments: add image + reload + delete | `attachments.spec.ts` | covered | compressed in-browser, note persists, delete |
| Attachments: oversized PDF rejected | `attachments.spec.ts` | covered | >2 MB PDF warned, not attached |
| Source excerpts: chips (thumbnail / icon), viewer, zoom, uncite | `source-excerpts.spec.ts` | covered | page link before book link; `javascript:` never linked; missing parts not rendered |
| Source excerpts: paste, upload + crop, "keep the whole page" | `source-excerpts.spec.ts` | covered | JPEG ≤ 1200 px; page attachment + `fromAttachmentId`/`region`; re-crop opens on the page |
| Source excerpts: limit of two, reliability, unsaved changes, one undo step | `source-excerpts.spec.ts` | covered | third excerpt refused with a toast |
| Another entry from the same register; picker recents + transcript search; catalog from picker | `source-excerpts.spec.ts` | covered | cited in the chip's context, never from the catalog |
| Crop editor keyboard; phone layout (360 px, DE) | `source-excerpts.spec.ts` | covered | arrows / Alt+arrows / Enter; no horizontal overflow |
| Import without images: GEDCOM result, research update dialog | `source-excerpts.spec.ts` | covered | text of sources kept; the choice does not change the setting. JSON import checkbox only when the file's dialog of errors and warnings is shown anyway |
| Sources catalog in the tree actions menu | `menus.spec.ts` | covered | hidden in plain mode, shown with research fields or once a source exists |
| Person menu: first level (~10 rows), Add grid, Research › / More › flyouts, keyboard, read-only / locked | `card-menu.spec.ts` | covered | a submenu of one is its item on the first level; the Research row carries the conflict tag |
| Person bottom sheet: tiles, Add grid, second page with ‹ Back, 560 px at most, notice two lines | `card-menu.spec.ts` | covered | 360 × 640 with a notice: no scrolling; tablet 1366: centred |
| Actions menu by intent: content, outputs, Research, Tree:; one Export… with the whole tree / view switch | `menus.spec.ts`, `export-settings-structure.spec.ts` | covered | no Undo/Redo rows (toolbar); view + JSON = the shown people; the switch is remembered |
| Actions menu by frequency (menu 1020): Anniversaries · Sources · Export… · For the family › (Family book, Poster…, Slideshow) · Research · Tree: › · Settings last at every width (no toolbar ⚙); one flyout at a time (hover, click, → / ← / Esc back to its row); the storage row only when unsaved, Ctrl+S chip + `aria-keyshortcuts` | `menus.spec.ts`, `toolbar-responsive.spec.ts` | covered | book, poster, slideshow and Settings opened from their rows at 1440 and 1100 |
| Research menu (menu 1020): no heading, the compact state block on two lines, 44–58 px in cs / de / en (one button with a short label — "Send…" opens what will be sent, so no second link; "What will be sent…" a row of Other actions when Send sends at once; the sentence left out as the status `title`; a `role=group` named by its title, the Archive tag opening its second line; an older research as an amber block of its own: title + what waits for the update, "Update…"), no Send changes while following live (2d), Send ↗ and the agent kept for an older research (2g), at most six items, "Other actions ⌄" opened in place (mouse; Enter / → on its first item, ← / Enter back to the row; folded items out of the arrow order), a phone in error moved up, "Update the research X ↗" in Other actions (the button's dot only for a state that needs action), the footer (trial + "↗ continues in the research" only when an item continues there, the sentence as `title` / `aria-description`), "Settings in the research ↗" in Research for this tree; the More sheet's group (state · Waiting · Agent · Read · All research actions ›, its page with Other actions open) | `research-menu.spec.ts`, `research-actions.spec.ts`, `research-actions-2.spec.ts`, `research-auto-send.spec.ts`, `research-bridge-1-11.spec.ts`, `research-send-mode.spec.ts` | covered | tests reaching a now-and-then item open the menu with `openResearchMenu(page, { expandMore: true })` |
| Import… in the tree switcher (dropdown and phone sheet), not in Actions / More | `menus.spec.ts`, `mobile.spec.ts` | covered | opens the import dialog (JSON, GEDCOM) |
| "Tree: {name} ›" list (menu 1020 §3): 300px flyout built from JS, 34px rows, 30px sentence-case headers (Research, Tree settings; the sheet and the manager's ⋯ too), Default person and view with its value (First person when none is set, "· Last used view" when the tree opens in its last used view), Open at startup a switch, top clamped to the window, scrolls on a short window; groups overview · research · settings · Change structure… (one item opening its dialog, spec 139 §1; in the manager's ⋯ first with Export…) · visibility / lock / delete · Manage trees…; the same groups in the phone tree sheet and the tree manager's row ⋯ (Export… and Send changes only there, Manage trees… not); every action of §8 rows 12–29 and 32 runs from its new place; a locked tree keeps only what reads it, Unlock and Manage trees…; duplicate / delete from the flyout return to the tree, not to the manager | `menus.spec.ts`, `mobile.spec.ts`, `tree-manager-extra.spec.ts`, `tree-overview.spec.ts`, `split.spec.ts`, `split-families.spec.ts`, `merge.spec.ts`, `merge-execute.spec.ts`, `data-import-export.spec.ts` | covered | helpers `openTreeActions(page)`, `openStructureDialog(page, scope?)` and `runStructure(page, run, scope?)` |
| Change structure… dialog (spec 139 §2): the groups New tree · Split · Join, six options with their direction, a greyed option says why under it (not open, connected, no other tree), ↑ ↓ Home End skip greyed options, steps in the same dialog (Join › what to join, Add from a file) with the header's ‹ Change structure and Escape one screen back, Escape from the options back to Manage trees, Open the tree… for a tree that is not open; phone upright and sideways over the whole screen | `structure-dialog.spec.ts`, `menus.spec.ts`, `split.spec.ts`, `split-families.spec.ts`, `tree-manager-extra.spec.ts` | covered | today's operations run from the options (§3–§6 replace them with their own steps) |
| Where a tree opens (1101): a reload keeps the tree, the view (family, descendants, timeline, fan, map) and the person; a start, opening or switching a tree follows the tree's Default person and view dialog (Family view or Last used × First / Last focused / a person); a link to a person wins; fallbacks for a deleted person, an unknown stored view, a reload point whose person is gone | `resume-view.spec.ts`, `tree-manager-extra.spec.ts`, `fan.spec.ts`, `map.spec.ts` | covered | the last used view is kept per tree on the device, never in the tree's data |
| Link to a file… in the Export dialog (§8 row 30); no "Save to file" row in the tree list | `menus.spec.ts`, `export-settings-structure.spec.ts` | covered | |
| More sheet (menu 1020 §7): Undo \| Redo tiles (Ctrl+Z chips only with a mouse), content rows, For the family › as a second level with ‹ Back, View: Fan \| Map, Tree: ›, Settings \| About tiles, no Manage trees; 360 × 640 without scrolling, 640 × 360 in two columns | `mobile.spec.ts`, `menus.spec.ts` | covered | book, poster, slideshow, Settings and Import reachable on a phone |
| Slideshow by a scope or a list of people (spec 056): the dialog (scope, summary, automatic / on click, pace, what is told, the living, opening slide; remembered per tree), entries in Actions, a person's menu, a list and its ⋯; a list's own order without the proposed; an empty list greyed; the end stands with Again; the focus, the view and the window of lists as before | `slideshow-dialog.spec.ts`, `slideshow.spec.ts`, `slideshow-touch.spec.ts` | covered | houses and photos come with the next parts |
| The slideshow's screen (spec 056): the stop of a person (name, years, places, sentence or story, further photos, a portrait drawn large from its original), opening slide and end, controls and cursor that go after 3 s, pause, keys, Tab, drag and taps, the display kept on, reduced motion, 300 people; a long name, places and story fit from 360 × 640 to 3840 × 2160 | `slideshow-screen.spec.ts`, `slideshow-touch.spec.ts`, `slideshow.spec.ts` | covered | the wake lock is a stand-in; a real television and a presenter by hand |
| A photo in the slideshow (spec 056): title, date, people and house under it, the names at faces (the living and the dead under the three choices, a crowd row by row, all at once on click and in a pause), the zoom to faces, cards with the year, a photo that does not come and a PDF passed over and counted, a photo only the research has, reduced motion; fits from 390 × 844 to 3840 × 2160 | `slideshow-photos.spec.ts` | covered | started from the test; the dialog and the entries in the row below |
| Slideshow of files (spec 056, 191): from Materials (the files shown, a list chosen there, the files selected; a phone's header and bar) and from a list of files (button, ⋯); order by hand and by date; no image among them; a PDF, one gone and one that does not load are counted; files only the research has with its bridge, from the kept previews without it; focus, filter and selection stay; the button keeps the toolbar's first row | `slideshow-files.spec.ts` | covered | |
| Slideshow of houses (spec 056 §6, 191): a mixed list goes through whole (placed, only in its town, without a picture, nowhere, the living left out); the map flies and the text waits for it, a further step ends the flight; without the internet and without the consent the outlines, with reduced motion no flight; fits from 390 × 844 to 1920 × 1080; from the Houses window (what its search left), a list of houses (button, ⋯) and the selected rows of the Table | `slideshow-houses.spec.ts` |
| The details of a person's stop (spec 056 §5): the map of the birthplace from the app's own outlines, the picture of the register entry (never one that names the living), the time axis; only where there is something, offered so in the dialog; people, photos and houses one after another in one test; German, long names, every width, both themes; the screen reader's announcement, a person deleted during the show, the contrast of words over a white photo and a white map | `slideshow-extras.spec.ts`; unit: `slideshow-stop.test.ts`, `slideshow-stage.test.ts`, `slideshow-map.test.ts` |
| View mode (exported HTML): Actions = Anniversaries, Family book, Poster…, Slideshow, Tree overview, Settings, About; More the same without Undo / Redo; the banner above the bottom bar; Actions never opens empty | `export-app-viewmode.spec.ts` | covered | before, Actions opened empty in view mode |
| Parent relationship type (adoptive) | `parent-rel-type.spec.ts` | covered | select sets adoptive, child drop dashed, persists |
| Duplicate suggestion in new-person modal | `duplicate-suggest.spec.ts` | covered | hint appears, "Go to person" focuses existing |
| Duplicate "use existing" in add-relation | `duplicate-suggest.spec.ts` | covered | links existing person, no duplicate created |
| Duplicate suggestions settings toggle | `duplicate-suggest.spec.ts` | covered | disabling hides the hint |
| Search filter highlight (last name) | `search-filter.spec.ts` | covered | matches get search-hit, rest search-dim, clear resets |
| Search filter by birth-year range | `search-filter.spec.ts` | covered | only in-range persons highlighted |
| Mobile long-press → bottom sheet | `mobile.spec.ts` | covered | touch viewport; Edit opens person modal |
| Mobile pinch zoom | `mobile.spec.ts` | covered | two-finger pinch changes zoom level |
| Descendants view (toolbar + badge) | `descendants-view.spec.ts` | covered | ancestors hidden, badge, ✕ returns to family |
| Descendants via context menu | `descendants-view.spec.ts` | covered | "Show descendants" enters the mode |
| Timeline view (third mode) | `timeline.spec.ts` | covered | segment switches to life-bars on a year axis; back restores the tree |
| Family book (1031 §4, §6): options dialog (presets → Custom, four kinds + House later, parts with reasons, no lineage → Open book disabled, estimate, memory per tree incl. reload, entries from overview / person card / person), window (toolbar, side contents ≥ 1100 px, Contents below, #kap-N anchors, Save as HTML with Print only, Change options rewrites the same window, ✕), phone sub-sheets and ⋯ menu | `book.spec.ts` | covered | the dialog's other-families count matches the tree overview's; card settings untouched by the book's options |
| Flex date accepted/normalized/rejected | `edit-undo-lock.spec.ts` | covered | `about 1880` → `~1880`; nonsense rejected |
| Delete person (context menu) + undo / redo | `person-crud.spec.ts` | covered | confirm dialog, undo restores, Ctrl+Shift+Z deletes again |
| Delete person (Delete key) | `person-crud.spec.ts` | covered | deletes the focused person after confirm |
| Delete last person → empty state | `person-crud.spec.ts` | covered | empty state returns |
| Add partner / child / parent | `relations.spec.ts` | covered | cards render |
| Add sibling | `relations-extra.spec.ts` | covered | new sibling card renders |
| Family wizard (batch add + single undo) | `family-wizard.spec.ts` | covered | parents+partner+children in one form; one Ctrl+Z removes the whole family |
| Link existing person (no duplicate) | `relations-extra.spec.ts` | covered | relation modal "link existing" via person picker |
| Partnership status / note change + remove | `relations-extra.spec.ts` | covered | relationships panel; divorced + note persist; removal |
| Couple's events: none → nothing new; advanced mode → "+ couple event" last of the quiet links, editor in couple mode (subtitle with both names, only the couple's types in four groups, Banns first) | `couple-events.spec.ts` | covered | Anna Kubátová (no events), then with `toggleAdvancedFields(true)` |
| Couple's events list: date order, undated last, the quiet second line (house · witnesses · sources · note), "+ couple event" under it without the advanced mode; a second partner without events shows nothing | `couple-events.spec.ts` | covered | invented GEDCOM with MARB / RESI (range) / CENS / EVEN+TYPE |
| Couple event editor: details by type (age + address / address / cause + address), the status sentence for a divorce filed or an annulment, each partner's age with its check, a filled field kept on a type change, a new participant is a witness; custom needs its name, no date is fine; Delete in the footer after a question naming the event; the panel's Cancel discards, Save keeps | `couple-events.spec.ts` | covered | |
| Couple's events on the life timeline (other partner named, range as its span, undated left out, click opens the editor over the person dialog) | `couple-events.spec.ts` | covered | |
| Couple's events on a phone (one 44 px row naming the types, expanded in place, no horizontal overflow) and wider screens (no toggle) | `couple-events.spec.ts` | covered | 360×640, 768, 1440 (1440 inside the list test) |
| Couple event sources | `couple-event-sources.spec.ts` | covered | cite an existing / new source (title from the event) from the editor; chips; panel row count (fixed: stale after × then Cancel); both partners' Sources dialogs; register count; viewer; delete from the register or from "Manage sources" in the open editor clears it |
| Undo / redo (Ctrl+Z / Ctrl+Shift+Z) | `person-crud.spec.ts`, `undo-toast.spec.ts` | covered | delete → restore → delete again; toolbar pair disabled at start, follows the stack |
| Lock person (read-only edit form) | `edit-undo-lock.spec.ts` | covered | inputs read-only, Save hidden |
| Lock whole tree | `settings-lock.spec.ts` | covered | `body.tree-locked`, add blocked, unlock restores |
| Keyboard: Ctrl+F, +, 0, Esc | `interaction.spec.ts` | covered | search focus, zoom in, reset, close modal |
| Zoom controls + mouse wheel | `interaction.spec.ts` | covered | zoom level changes |
| Pan (drag canvas) | `interaction.spec.ts` | covered | transform changes |
| Overview minimap (show / navigate / settings toggle) | `minimap.spec.ts` | covered | appears when zoomed in past the viewport; click re-centers; setting hides it |
| Branch colours (toggle + legend + dark) | `branch-colors.spec.ts` | covered | settings toggle adds stripe classes + legend; dark-mode smoke; off removes both |
| Marriage-order pill (T13) | `marriage-order.spec.ts` | covered | man with three wives (data order 1908, undated, 1866): "1st ∞ 1866", "2nd ∞ 1908", "3rd ∞" at the corner toward him, none on him or a single marriage; wives on one side in marriage order; mouse bubble naming whose marriage it is, with year and place; whole at 60 %, hidden at 59 %; SVG export whole, pill as wide as on screen (±0.5 px); descendants view; phone 360 no overflow; dark surface; widow who married a widower: one pill per union, counted for the focus (N19); detailed card: pill clear of the name; N18 harness per density (compact, normal, detailed, custom) over a widow with in-laws, a three-wife chain and a widow-widower in the expanded, standard and descendants views: no pill over a tab, another card, the middle of the top edge or a line |
| Expanded mode (multi-marriage inline) | `interaction.spec.ts` | covered | both of Erik's wives laid out; refocus re-lays-out |
| Hidden-relatives "+N" badge / collapse (−) | — | n-a | focus depth auto-expands to the whole connected tree, so badges do not appear in normal-size trees; expansion is focus-driven, there is no separate collapse control |
| Runtime language switch (CS ↔ EN) | `settings-lock.spec.ts`, `cs.spec.ts` | covered | settings radios; about labels switch without reload |
| German UI smoke (no English leaks) | `de.spec.ts` | covered | locale de-DE → `<html lang="de">`; add/edit person, relationships panel, export + privacy step, context menu, anniversaries, tree manager, settings, tree overview (all sections expanded), kinship, book dialog scanned for common English words (text + placeholders) |
| Tree overview from the focus bar | `settings-lock.spec.ts` | covered | the person count opens the overview (title "Show tree overview"), the header shows the person count |
| Tree overview statistics (sample tree) | `stats.spec.ts` | covered | idle-computed summaries; Life and health (died before 5, adult lifespan, birth periods n ≥ 5); Family through time (splits, children per couple by relative generation, births by month, names); Highlights (records lead to the person) |
| Tree overview (spec 005) | `tree-overview.spec.ts` | covered | header numbers; Where to focus; Ancestors with grandparent lines; Data quality (consistency, completeness, missing evidence, structure, quick actions, Separate and back); Life / Family through time / Highlights below the thresholds; the person choice and its memory; remembered expansion; highlight and Back to overview; read-only tree that is not open; entry points (⋯ → Tree, tree manager and back); Czech and German texts; phone sheet and landscape; empty tree; K1.5 5 000-person opening under 1 s |
| Anniversaries panel + "on this day" | `anniversaries.spec.ts` | covered | today's birthday triggers the once-a-day card (gone after dismiss+reload); panel lists it |
| Audit log | `settings-lock.spec.ts` | covered | records a mutation when enabled |
| Search focuses a person | `helpers.ts` (`focusViaSearch`) | covered | asserted by the helper in every spec that uses it |
| Relationship (kinship) calculator | `search-kinship-archives.spec.ts` | covered | shows a kinship term |
| Archive search gating (Czech relevance) | `search-kinship-archives.spec.ts` | covered | Czech portals gated by place |
| Photo upload / remove | `photo.spec.ts` | covered | avatar shows / clears |
| Trees: create / switch | `tree.spec.ts` | covered | tree switcher |
| Trees: rename / delete | `tree.spec.ts` | covered | tree manager |
| Demo tree loads | `demo.spec.ts` | covered | focus + hint toast |
| Interactive tour (offer / steps / Escape / mobile) | `tour.spec.ts`, `tour-hidden.spec.ts` | covered | hidden in the app for now (no offer, no help link: `tour-hidden.spec.ts`); turned on in `tour.spec.ts`: offered once after demo; steps advance; Escape ends; second demo load doesn't re-offer; bubble fits mobile |
| Backups: create / restore / undo restore | `backups.spec.ts` | covered | manual snapshot survives a delete; restore is undoable |
| About dialog version | `about.spec.ts`, `cs.spec.ts` | covered | matches `package.json`; What's new links the changelog of the UI language (en in `about.spec.ts`, cs / de in `cs.spec.ts` / `de.spec.ts`, every language × branch in `about-changelog.test.ts`) |
| PWA offline indicator | `pwa.spec.ts` | covered | toolbar badge toggles with `context.setOffline` |
| PWA service-worker registration | — (`pwa.test.ts` unit) | partial | registration gate is unit-tested per AppMode; the SW is only served on the PWA host (`stromapp.info/run/`), which the localhost e2e server cannot emulate, so live register/offline-serve is not driven end-to-end |
| Search filter panel position + Escape close | `search-filter.spec.ts` | covered | regression: panel used to overflow above the viewport |
| Descendants view recenters after pan/zoom | `descendants-view.spec.ts` | covered | regression: empty canvas after mode switch |
| Collaboration round-trip (share → welcome → collab bar → reply merge offer) | `share.spec.ts` | covered | full two-context flow incl. in-app HTML import of the reply |
| Change packets (send only changes → merge) | `share-diff.spec.ts` | covered | two-context: recipient sends a small change packet, sender reconstructs against the baseline and the merge preview has the addition; orphan packet → clear message |
| Plain export shows no collaboration surfaces | `share.spec.ts` | covered | backwards compatibility |
| Archives + kinship dialogs: header X and Escape close | `search-kinship-archives.spec.ts` | covered | unified with the standard modal pattern (dialog stack) |
| Floating zoom buttons setting (on/off) | `settings-lock.spec.ts` | covered | settings toggle hides/restores `.zoom-controls` |
| Descendants view hides hidden-relative badges | `descendants-view.spec.ts` | covered | branch tabs / +N badges do nothing in the filtered chart |
| Long names shrink to fit the card | `person-crud.spec.ts` | covered | two font steps before the ellipsis |
| Mobile: single tap opens the bottom sheet | `mobile.spec.ts` | covered | first tap = person menu, no desktop context menu |
| Timeline: wheel scrolls natively (no canvas zoom) | `timeline.spec.ts` | covered | wheel over the timeline leaves ZoomPan scale unchanged |
| Timeline: unknown-death bar to last event + fade | — (`timeline.test.ts` unit) | partial | model extension unit-tested; the fade is SVG cosmetics |
| Extended tree validation (dates, citations, attachments) | `tree.spec.ts` + `validation-dates.test.ts` (unit) | covered | death<birth, orphan citation shown with detail line; 13 unit tests for all new checks |
| Tree manager: row ⋯ menu, Open button, active badge | `tree.spec.ts` | covered | menu opens, rename item works, Open switches tree and closes manager |
| Tree manager: search box for long lists | — | partial | rendering gated at ≥6 trees; filtering is a trivial name includes() |
| Fan chart view (sectors, refocus, gen selector, add-parent slot) | `fan.spec.ts` + `fan-chart.test.ts` (unit) | covered | 4th view mode; ahnentafel model unit-tested incl. empty-slot rule |
| Toolbar Add-family button (opt-in setting) | `family-wizard.spec.ts` | covered | hidden by default; setting reveals; opens wizard on focus |
| GEDCOM fidelity: divorce w/o date, dropped-tag summary, unknown sex, CONC wrap, multi-line event notes | — (`gedcom-roundtrip.test.ts` unit) | covered | 9 unit tests over the parser/exporter pair |
| GEDCOM media (OBJE) + standard repositories/citation PAGE | — (`gedcom-roundtrip.test.ts` unit) | covered | photo/attachment round-trip, external files counted |
| Merge safety: undecided weak match imports separately | — (`merge-scoring.test.ts` unit) | covered | executor gating + first scoring tests; in the guide a pair left to decide holds step 5 (`unknown-name-merge.spec.ts`, `import-extra.spec.ts`) |
| Merge smart: flex dates + transitive propagation | — (`merge-scoring.test.ts` unit) | covered | ~dates match exact dates; chains resolve through generations |
| CSV person-table export | `data-import-export.spec.ts` + `csv-export.test.ts` (unit) | covered | localized headers, escaping, BOM |
| Locale date form in edit inputs | — (`dates.test.ts` unit) | covered | round-trip guaranteed by tests; visual form is cosmetic |
| Relationships dialog staged as a whole (status + relation type + witness) | `editing-review.spec.ts` | covered | Cancel→Discard rolls back all three (data + reopened dialog, no undo entry); Save applies all, one Ctrl+Z reverts all |
| "Add child" to a single person = one undo step | `editing-review.spec.ts` | covered | child + "?" placeholder partner removed by one Ctrl+Z, card count back to 1 |
| Escape asks before discarding edits (person / event / source editor) | `editing-review.spec.ts` | covered | Stay keeps typed text, Discard closes without saving; event and source editors on EXISTING records |
| No third parent / no ancestry cycle | `editing-review.spec.ts` | covered | full-parent child: no "Add parent", link picker empty; own father not offered as child; data layer refuses |
| Emptied field stays empty (event place, source repository/URL) | `editing-review.spec.ts` | covered | clear → save → reopen empty, key gone from data |
| "Deceased" on create + no-op Save adds no undo step | `editing-review.spec.ts` | covered | card shows †; unchanged Save leaves the undo description and top step as is |
| Family wizard keeps the anchor's existing parent | `editing-review.spec.ts` | covered | mother row fixed/read-only; father fills the free slot; exactly 3 persons, 1 union (untouched surname-prefilled rows add nobody — bug fixed) |
| Keyboard only: first person + child from the empty state | `editing-review.spec.ts` | covered | Tab/Enter/arrows/typing only; card menu → Add child |

| Sources: delete (confirm counts places, cascade, Undo); cite on a person's event; suggested titles; × under the birth | `sources-extra.spec.ts` | covered | person, birth, event, partnership and couple event citations; "Manage sources" from the event editor / relationships panel opens on top (fixed: it opened beneath them) |
| Excerpts: cut from an attachment, re-crop, Replace, continuation, "Paste from clipboard", "Another entry from the same register" | `sources-extra.spec.ts` | covered | `fromAttachmentId`/`region` in data; clipboard via granted permissions; crop editor pointer, zoom, rotate, Tab trap |
| Source viewer; attachments (PDF blob, image overlay, unsupported type, fake PDF) | `sources-extra.spec.ts` | covered | `window.open` stubbed |
| Duplicate tree; ⋯ → Tree: Rename / Tree overview / Merge into (under Change structure) / Hide | `tree-manager-extra.spec.ts` | covered | the copy is independent after a reload; Cancel / blank / Escape create nothing |
| Tree's default (start) person; New tree → "From current view" | `tree-manager-extra.spec.ts` | covered | specific / last focused / first person → focus after reload; set for a non-active tree; exactly the on-screen persons |
| Map: toasts and offers above the status bar (1280 / 390) | `map.spec.ts` | covered | undo toast + "add family" offer end above `#map-status`; its Look up takes the click at once |
| Map: smooth zoom (+/−, wheel notch, touchpad, double click, pinch; the house page's map) | `map-zoom.spec.ts` | covered | glides between levels (old tiles scaled), rests on a whole level with that level's tiles and nothing left under them; reduced motion jumps |
| Tree switcher inside an "Export all" HTML file; validation links and Fix | `tree-manager-extra.spec.ts` | covered | `file://` view mode switches trees; Fix on a non-active tree switches to it and repairs it (fixed: it repaired the active tree) |
| Backups: download, auto-off "Keep backups" | `tree-manager-extra.spec.ts` | partial | trim / too-big notices not driven (need the storage budget to run out) |
| Child of a person with several partners; link an existing person as a child | `partner-choice.spec.ts` | covered | chosen partner = second parent in the right union; "New person (unknown)" → placeholder union; no duplicate, cycles excluded, Escape returns to the form |
| Change history (audit log) | `audit-log.spec.ts` | covered | Today / Yesterday / date headers (fixed clock); Export TXT content; Clear after confirmation, empty after reload |
| Share change packet with edits on both sides; reply as a new tree; reply file opened as the app | `share-packets.spec.ts` | covered | empty packet toast; preview names the changed fields; Accept keeps the owner's edits; re-open = already applied |

## Opening from outside (Strom Research)

| Area | Test file | Status | Notes |
|------|-----------|--------|-------|
| Drag & drop a Strom Research `.ged` → its tree; again → same tree updated, no duplicate | `research-open.spec.ts` | covered | `_STROM_TREE` link stored in tree metadata; summary toast; 1 tree after two drops |
| Drop overlay + non-GEDCOM file refused | `research-open.spec.ts` | covered | overlay on dragenter, toast on a `.json` drop |
| Plain GEDCOM dropped → normal import dialog | `research-open.spec.ts` | covered | `#gedcom-result-modal` |
| Edited in the app → ask; "Open as new copy" / "Update" | `research-open.spec.ts` | covered | copy takes the link, edited tree keeps its edit; Update replaces it, still one tree |
| `?import-url=` on 127.0.0.1 | `research-open.spec.ts` | covered | request answered by `page.route`; address cleaned |
| `?import-url=` fetch refused → manual import offered | `research-open.spec.ts` | covered | dialog with "Import file…" |
| `?import-url=` to another host ignored, no request | `research-open.spec.ts` | covered | `127.0.0.1.evil.com`; allow-list details in vitest `research-link.test.ts` |
| File handler (`launchQueue`) | `research-open.spec.ts` | partial | simulated `window.launchQueue` via `addInitScript`; the real OS "open with" / install prompt cannot be driven headlessly |
| `?live=` bridge: read-only tree, panel (working / changes / waiting), refresh + highlight on `change`, "following ended" | `research-open.spec.ts` | covered | status, tree.ged and the SSE stream answered by `page.route`; bridge text with markup shown as text |
| `?live=` stop following | `research-open.spec.ts` | covered | panel removed, read-only lifted |
| State of a research tree (Strom Research 1.12+, `accepts` / `inbox` / `sends`): block in ⋯ → Research, the ⋯ dot | `research-sync.spec.ts` | covered | unsent / sent and waiting / in sync / bridge down; nothing new for a tree without research or a research without `accepts`; state machine in vitest `research-sync-state.test.ts` |
| Send straight to the bridge (no dialog): `_STROM_APP_TREE` / `_STROM_SENT`; nothing to send; refused (dialog, Try again); bridge down → the old link | `research-sync.spec.ts` | covered | bridge answered by `page.route`; links recorded instead of handed to the system |
| Discarded in the research: own state, one notice (not after a reload), Send again | `research-sync.spec.ts` | covered | found in `/status.sends` by the `intake` of the `/sync` reply |
| Update over changes the research lacks: pill, "Send, then load" → written → loads by itself; bridge down → copy advised | `research-sync.spec.ts` | covered | the 2a / 2b dialogs (choice with a destructive answer set apart) |
| Research for this tree: lead / evidence, not retroactive, older sources → filtered catalog; from the tree manager | `research-sync.spec.ts` | covered | `_STROM_TRANSCRIPTS evidence` on the next send |
| "Transcription verified", the research's reading note, who read it | `research-sync.spec.ts` | covered | `_STROM_VERIFIED Y` in the send; `_STROM_READ` in vitest |
| Sending by itself (the default): two quiet minutes (an edit moves the time on), a switch of trees and leaving the page send at once; no toast | `research-auto-send.spec.ts` | covered | Playwright clock; bridge in `research-bridge.ts` |
| Sending by itself: the bridge not there (nothing fetched or opened, "not running" only after the quiet time, sent when it is back); refused (pill, one toast, paused until Send again); discarded (same state not sent again) | `research-auto-send.spec.ts` | covered | |
| The write at once: ✓ on the mark, the new version loaded quietly with the view kept, the note about a new conflict with the person; a 202 write ("writing" until the status says written); not sent + newer → sent at once; Load new version sends first | `research-auto-send.spec.ts` | covered | the conflict comes as `_STROM_CONFLICT` in the next `tree.ged` |
| The toolbar: the mark (only by itself, from 1180 px, with `accepts`; ring / spinner / ✓ / dot / grey dot; the tree switcher does not move), reduced motion; the first start's note once per install, a block at 1100 px; the Send button by hand (only unsent + bridge, text by width, the ⋯ dot below 1180 px, the toast after) | `research-auto-send.spec.ts` | covered | |
| The research as an archive: no agent actions (submenu, person menu), the Archive label, a mode switch said once, the offer to send by itself, the delete note after a write, how many changes wait | `research-auto-send.spec.ts` | covered | `accepts.mode` / `_STROM_MODE` (vitest) |
| Research for this tree: Sending changes (cards, the box by agent / review / archive, the status line, saved at once), phone-sized texts, none for an older research | `research-auto-send.spec.ts` | covered | |
| The research's word on a write's conflicts (`conflicts` in the `/sync` reply / `sends[]`) names the person; a written send taken back (`undone`): told once, not sent again by itself, the new version asks | `research-auto-send.spec.ts` | covered | vitest: `sends[]` conflicts and `undone` |
| An archive opened by `?live=` opens for editing (not followed); by hand, the bridge back is found within seconds and the Send button's place is kept | `research-auto-send.spec.ts` | covered | |
| No `launchQueue` / `EventSource`, phone viewport, bogus `?live=` / `?import-url=` | `research-open.spec.ts` | covered | no `pageerror`, toolbar visible, params removed; valid `?live=` without EventSource still opens the research (polling fallback) |
| Real browsers reaching a loopback bridge from https (PNA / mixed content) | — | n-a | depends on the browser's network policy; not reproducible in the headless suite |

## Strom Research in the app (3.0 promotion)

Suites that test something else start with the promotion "already seen":
`openApp()` seeds `whatsNew30Shown` / `researchNewDismissed` into the browser
settings (`seedResearchPromoSeen`); `research-promo.spec.ts` opts out with
`openApp(page, { researchPromo: true })`. The website is answered by
`context.route` — no request leaves the test. Gating + URL builder: vitest
`research-promo.test.ts`.

| Area | Test file | Status | Notes |
|------|-----------|--------|-------|
| Welcome-screen offer at 1440 / 400 / 700px, between "I have data elsewhere" and the demo link; opens the site in a new tab (EN bare, CS `?lang=cs`, DE `?lang=de`) | `research-promo.spec.ts` | covered | popup via `context.waitForEvent('page')`; new user gets `whatsNew30Shown` right away |
| "Runs on a computer" line at 400px and on touch, not on desktop | `research-promo.spec.ts` | covered | touch = `hasTouch` + `isMobile` at 820px |
| One-time 3.0 card on an existing tree: desktop card anchored under Actions (14px gap, 384px, arrow on the button centre, ≥16px from the edge); shown once (also when just ignored) | `research-promo.spec.ts` | covered | "Learn more" opens the site; reload shows nothing |
| "Not now" / "Learn more" / Esc / backdrop tap put the label out | `research-promo.spec.ts` | covered | desktop, phone sheet, 1024px tablet sheet |
| No dot on Actions or on the bottom-bar More tab for the promotion (a dot means "needs attention"); only the "New" label on the item | `research-promo.spec.ts` | covered | triggers keep their plain `aria-label` |
| Menu item (desktop menu and More sheet right above "Strom:") → explanation dialog; dialog puts "New" out and the item with it (Tree › keeps the way in); primary opens the site; Close / outside click close | `research-promo.spec.ts` | covered | ≤499px: stacked full-width buttons, primary on top, ≥48px |
| "New" out after 30 days; the first-level row of Actions / More goes with it (dismissing the label early keeps the row until then), the item lives on in "Tree: {name} › Research" (Ancestor research / Start research ↗ / Finish installing…) | `research-promo.spec.ts`, `research-install.spec.ts`, `research-actions.spec.ts`, `research-send.spec.ts`, `research-clean-profile.spec.ts` | covered | `researchNewFirstSeen` moved 31 days back; specs that seed the promo as seen reach the item through the tree list |
| Hidden: view mode (exported HTML with data), exported app from disk, locked data / password prompt, research tree (card + label, item stays), command-line open (card; "New" stays) | `research-promo.spec.ts` | covered | CLI open simulated with `?open=file` |
| Keyboard: ArrowUp / Tab reach the item, Enter opens the dialog, Esc closes card and dialog, focus back to the trigger / the tree | `research-promo.spec.ts` | covered | |
| Dark theme: card + dialog on dark tokens, screenshots to `screenshots/` | `research-promo.spec.ts` | covered | local-only folder |
| State only in browser settings — not in IndexedDB tree data, not in the JSON export | `research-promo.spec.ts` | covered | |
| 360 × 780 in German: offer, 3.0 sheet, More sheet and dialog without horizontal overflow | `research-promo.spec.ts` | covered | |
| Real `window.open` behaviour of Safari / installed PWA | — | n-a | headless Chromium only |
| A clean profile (no research ever on this computer): no request to 127.0.0.1 / localhost / [::1] other than the app, no `strom-research://` launch, no research mark / pill / dot / submenu / person "Research ›" / settings rows, nothing `strom-research*` stored — after edits, a tree switch, the page hidden and 5 minutes on the clock | `research-clean-profile.spec.ts` | covered | the explanation item is the only trace |
| Originals (step C base): a person's attachment on a research tree that takes originals goes as it was (`GET` then `PUT /media/<sha>`, person REFN, name; preview stays in the tree, `Attachment.original`); bridge down → queued in IndexedDB, sent at the next answer; already known → not sent; person without REFN waits; a crop goes with the source and its region on the stored file, only the allowed headers; a research without `accepts.media` and a tree without a research see nothing | `research-originals.spec.ts` | covered | fake bridge `mediaPuts` / `mediaAsks`; >64 MB worker hashing: vitest only |
| The storage pill on a research tree: out while the research holds the edits or they are fresh, on after 10 minutes unsent, out once sent; with `media.app` the tree's pictures count only until a write hands them over, a new one waits like any edit (spec 108) | `research-storage-pill.spec.ts` | covered | clock fast-forward |
| "What was written" with the tree's own files (spec 108 K2.6): a research with `media.app` names in its answer the portrait and the couple's photo it wrote ("photo", not "app only"), "+ N more" beyond `mediaCount`; without the gate the couple's photo stays "app only" | `research-written-media.spec.ts` | covered | German layout 1440/1024/390 light+dark checked by a local headless script |
| Pictures by reference (spec 133 phase 1): to a bridge with `sync.mediaRef` + `media.known` a new portrait crop goes with its data, the pictures the research holds as `_STROM_DATA <sha>`; a refusal `sync.media-ref-unknown` sends the same tree once more with every picture's data (one toast of the send, no loop); an unchanged send carries a material file's NOTE as it came, by reference and with its data, the research's 0 changes leave the note | `research-media-ref.spec.ts` | covered | bridge by page.route (`syncReplies` for the one refusal); export details in vitest `research-media-ref*.test.ts`, `research-material-note-roundtrip.test.ts` |
| More than one window on one research (same browser): undoing the quiet load takes the head back with the data, and the next send names that head; a window whose copy another window overwrote sends nothing (by hand: says why) until it reloads; a tree opened again takes the head stored with its data, not a newer one another window wrote to the index | `research-windows.spec.ts` | covered | second and third pages in one context share IndexedDB, BroadcastChannel and Web Locks |

## Security & privacy

| Area | Test file | Status | Notes |
|------|-----------|--------|-------|
| XSS via imported JSON (names, places, notes, quote-breaking person id, attribute-breaking wedding place) | `security-privacy.spec.ts` | covered | card + tooltip, person edit, relationships panel, anniversaries (birthday in 3 days; row click focuses the odd id), kinship, archives: literal text shown, no `window.__xss`, no JS dialog |
| XSS in the tree-merge compare preview of a foreign file | `security-privacy.spec.ts` | covered | same file imported twice, merge wizard match list + side-by-side compare overlay |
| XSS via GEDCOM import (markup in NAME/PLAC/NOTE, attribute-breaking MARR PLAC) | `security-privacy.spec.ts` | covered | import result dialog, card + tooltip, edit dialog, relationships panel |
| HTML export carries only the exported tree | `security-privacy.spec.ts` | covered | tree A on screen, tree B exported from the tree manager (anonymous + full): none of A's names in the file |
| HTML export: `</script>` / `$'` in a note | `security-privacy.spec.ts` | covered | exported file opened via `file://` loads B in view mode, no script runs, note round-trips byte-for-byte |
| GEDCOM export living privacy (initials, anonymous) | `security-privacy.spec.ts` (anonymous, through the export dialog) + `gedcom-living-privacy.test.ts` (unit, both modes) | covered | living person's name variant, note, birth place, wedding date/place, witness, couple note dropped (initials keeps the wedding year by design); deceased couple keeps all of it |
| CSV formula injection | `review-security.test.ts` (unit: `csvField`, `buildPersonsCsv`); the download path in `data-import-export.spec.ts` | covered | `=cmd…` name written as `'=cmd…`, no cell starts with `=cmd` |

## Responsive layout

| Area | Test file | Status | Notes |
|------|-----------|--------|-------|
| No horizontal document overflow (360/499/550/768/900/1024/1280/1440, light + dark) | `layout-overflow.spec.ts` | covered | demo tree; `scrollWidth <= clientWidth + 1` on html/body, also with each dialog open |
| Toolbar controls never overlap | `layout-overflow.spec.ts` | covered | visible buttons/inputs/selects of the bar pairwise non-intersecting at every width |
| Key dialogs fit the viewport, no inner horizontal scroll | `layout-overflow.spec.ts` | covered | person edit, relationships, export, tree manager, settings; relationships rows overflowed at 360px — fixed (rows wrap ≤499px) |

## Deliberately not covered (`n-a`)

| Area | Reason |
|------|--------|
| Print / poster print CSS | printing cannot be driven headlessly; SVG/PNG/PDF export paths cover the render |
| Card tooltips / badge tooltips | pure hover cosmetics, no data effect |
| Debug panels / `__*_DEBUG` flags | developer-only, not user-facing |
