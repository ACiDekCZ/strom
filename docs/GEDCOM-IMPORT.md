# Writing GEDCOM that Strom reads whole

This is the contract for any program that produces GEDCOM for Strom: what the
importer understands, where each fact lands, and what it does with the rest.
It describes the importer as it actually behaves — every claim here is covered
by a test in `src/__tests__/gedcom-roundtrip.test.ts`,
`gedcom-contract.test.ts`, `gedcom-research-import.test.ts`,
`review-formats.test.ts` or `research-link.test.ts` (opening files from
outside: `e2e/research-open.spec.ts`).

The short version: emit **GEDCOM 5.5.1 in UTF-8**, put facts under their own
standard tags, and nothing will be lost. Strom keeps a fact even when it has no
field for it, but only if it arrives under a tag the importer knows.

## The file itself

```
0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
...
0 TRLR
```

- **UTF-8, declared.** `1 CHAR UTF-8` in the header. Accented names survive
  everywhere, including in exported file names.
- **Other encodings** are read too (`decodeGedcomBytes` in `src/ged-parser.ts`,
  tests in `src/__tests__/gedcom-encoding.test.ts`): a byte order mark wins;
  otherwise `CHAR` decides — `ANSEL`, `UNICODE`/`UTF-16`, `CP1250`/`WINDOWS-1250`,
  `CP1252`/`WINDOWS-1252`/`ISO-8859-1`, `ISO-8859-2`. `ANSI` means the Windows
  code page of the computer that wrote the file: valid UTF-8 stays UTF-8,
  otherwise the words of the file decide between Windows-1250 (Central Europe:
  č ř ě ł ż) and Windows-1252 (Western Europe). A file without `CHAR`, or with
  `CHAR UTF-8` that is not valid UTF-8, is guessed the same way. When the
  encoding was guessed or is a single-byte one and the file has non-ASCII
  text, the import summary shows a sample of names and a menu to read the
  file in another encoding.
  ANSEL reads the LDS extensions of the GEDCOM table too (0xBE empty box,
  0xBF black box, 0xCD midline e, 0xCE midline o) and MARC-21's eszett and
  euro sign (0xC7, 0xC8).
- **255 bytes per physical line**, counted in *bytes*, not characters. Czech or
  German text reaches that limit at roughly 130 characters. Split with `CONC`
  and `CONT` (below).
- **Cross-reference ids** (`@I1@`, `@F1@`, `@S1@`) may be any shape; Strom maps
  them to its own ids on import. A record without an id still imports — it is
  given an anonymous one — but then nothing can point at it.

### Files Strom wrote itself

The app's own export starts its header with

```
0 HEAD
1 SOUR STROM
2 VERS 3.10.0
2 NAME Strom Family Tree
```

`2 VERS` under `1 SOUR STROM` is the version of the app that wrote the file
(a semantic version, pre-releases included; older apps wrote a fixed `1.0`). It
decides one name rule:

- `1 NAME ? /Unknown/` with no `2 SURN` is a person of no name **and no
  surname** when the version is before 3.10.0-beta.7, or when the file names
  no app version (`2 VERS 1.0`, no `2 VERS`, or a value that is not a
  version): those apps wrote a nameless person that way.
- From 3.10.0-beta.7 on (the app writes such a person `? //`) it is the
  surname `Unknown` someone typed. Versions compare by semver precedence:
  3.10.0-beta.6 < 3.10.0-beta.7 < 3.10.0-beta.10 < 3.10.0-rc.1 < 3.10.0.
- `1 NAME ? //` is no surname in every version.
- A Strom Research file (`1 SOUR STROM_RESEARCH`, its own version under it)
  keeps the old rule; a file of any other program reads `Unknown` as a surname.
- With `2 SURN Unknown` under the line the surname is `Unknown` in every file
  and version. The app's export and Strom Research both write a
  person `?` with the surname `Unknown` that way, `2 GIVN ?` included, so a
  reader of any version keeps the surname.

Strom Research reads the app's files by the same rule.

### CONC and CONT are not interchangeable

- `CONC` continues the same line. The two pieces are joined with **nothing**
  between them.
- `CONT` starts a **new line** in the text.

Split mid-word rather than next to a space. A value that begins or ends with a
space is a value some readers will trim, silently gluing two words together.

```
1 NOTE Ženich veden jako 'honestus adolescens' — svobodný mláde
2 CONC nec, ve třiceti letech.
2 CONT Oba poddaní panství Novohradského.
```

Continuations are read under `NOTE` (a participant's `NOTE` under `ASSO` /
`_WITN` too), `TEXT`, `TITL` and the other text
structures, and also under the values that can run long: `NAME`, `PLAC`,
`PAGE`, `WWW`, `_WITN`, `REFN`, `TYPE`, `SOUR` (inline) and `_QUESTION`.
Strom's own export splits exactly those, so no physical line it writes is
longer than 255 bytes.

### Shared notes

A note record — `0 @N1@ NOTE text` with its `CONT` / `CONC` lines (GEDCOM 7:
`SNOTE`) — is read, and a pointer to it (`1 NOTE @N1@`, `2 NOTE @N1@`) reads as
its text wherever a `NOTE` may stand: on a person, a family, an event, under
`BIRT` / `DEAT` / `MARR`, on a source. A pointer to a note the file never
defines is read as an empty note. The record itself is never reported as an
unsupported tag.

## People

```
0 @I1@ INDI
1 NAME František /Krevčík/
1 SEX M
1 BIRT
2 DATE 5 MAY 1863
2 PLAC Lučice
```

| Tag | Where it lands |
|---|---|
| `NAME` | Given name and surname; the surname goes between slashes. A person with neither (`1 NAME //`, or `?`) is an unknown stand-in; a surname alone (`1 NAME /Nováková/`) is a real person. Strom writes its stand-in as `1 NAME //` and a person it knows without a name as `1 NAME ? //` (`? /Unknown/` before 3.10.0-beta.7, read back as no surname from such a file — see "Files Strom wrote itself"): in its own file the latter stays a person |
| `NAME` (repeated) | Further spellings of the same person, kept as name variants |
| `NAME` > `TYPE` | Keeps the birth surname as the person's surname: a `married` name listed first swaps places with the `birth` (or `maiden`) one. The **last** `married` name in file order gives the **married surname** (a field of its own) and is not kept as a name variant; earlier `married` names stay name variants. A `married` name listed first with no `birth` name beside it stays the surname (the birth one is not known) and the married surname stays empty. Other types are not stored |
| `_MARNM` (level 1, or level 2 under a `NAME`) | The married surname as Legacy, PAF and some exports write it, when no `NAME` with `TYPE married` gives one; of several, the last one in the file. A value with slashes reads the surname between them |
| `NAME` > `SOUR` | The record the name comes from — cites the person, with `PAGE` and `QUAY` |
| `NAME` > `GIVN`, `SURN` | Win over the `NAME` line, which is only how a program wrote them. Without them the surname is the last pair of slashes. A line without slashes, with `GIVN` and no `SURN` (`Petr Novotný` + `GIVN Petr`), keeps the rest of the line after the given name as the surname |
| `NAME` > `NPFX`, `NSFX` | The titles before and after the name (`Ing.`, `MUDr.` / `ml.`, `Ph.D.`), kept in fields of their own and shown with the name (Settings → "Show titles"). Written in the `NAME` line too, they are taken off its start and end, so a title never doubles. A `NAME` line without these tags is never searched for titles. A list of titles with GEDCOM's commas (`Prof., Dr.`) reads with spaces (`Prof. Dr.`); a file written by Strom keeps a title as it was typed |
| `SEX` | `M` / `F`; `U`, any other value or no `SEX` at all is an **unknown sex** — never guessed from the family role (`HUSB` / `WIFE` only says which side of the couple the person stands on). Strom writes an unknown sex back as `1 SEX U` |
| `BIRT`, `DEAT` | The dedicated date and place fields, not events. `1 DEAT Y` with no date marks the person as dead, and Strom exports it that way |
| `_QUESTION` | Strom's own tag: the open question about the person ("does anyone know when she was born?"), with `CONT` / `CONC` |
| `REFN` | Reference number — your own id in an archive or another program. A `2 TYPE` under it is kept (not shown) and written back on export, so the program that issued the number can recognise its own person |
| `FAMS`, `FAMC` | Links to families as spouse / as child |

A person with a title is exported with the whole name in the `NAME` line, so a
program that reads no sub-tags still shows it, and its parts spelled out below;
every other name stays one plain line:

```
1 NAME Ing. Jan /Novák/ ml.
2 NPFX Ing.
2 GIVN Jan
2 SURN Novák
2 NSFX ml.
```

A name variant that only repeats the given name with the married surname
(`1 NAME Marie Nováková` beside the married surname Nováková — what an older
Strom or Strom Research wrote) is dropped on import, so it never doubles. The
married surname is exported as a second `NAME` right after the primary one,
with the person's given name, and the other spellings follow as before; a
send to a research carries it the same way:

```
1 NAME Marie /Dvořáková/
1 NAME Marie /Nováková/
2 TYPE married
1 NAME Mařenka Dvořáková
```

A married name with given names of its own (`1 NAME Jana Kateřina
/Nováková/` with `2 TYPE married` beside `1 NAME Jana /Dvořáková/`) keeps
them: the name shows them whenever it shows the married surname, and every
export writes that `NAME` as it came, with its `TYPE married` and Strom's
`_STROM_PRIMARY` mark. Editing the person's given name in the app drops
them (the married name then takes the edited one). The titles of a married
`NAME` (`NPFX`, `NSFX`) are not kept, nor `NICK` and `NOTE` under any `NAME`.

Search finds the person under the married surname too (and under its other
forms); the name shown is still the birth surname.

A second `BIRT` or `DEAT` block does not overwrite the first: it is kept as a
labelled event, because two contradictory birth records are a research finding,
not a mistake to resolve on import.

### Dates

`5 MAY 1863`, `MAY 1863`, `1863` and `ABT 1863` all import. Strom keeps the
precision it was given — a year stays a year, and an approximation stays
marked as one rather than being rounded into a false certainty.

A date phrase keeps what can be read and the words themselves:
`INT 1900 (per census)` is stored as about 1900, `(about Easter 1900)` as no
date, and in both cases the fact's note gains the line "Date as written: …".
A date with a day or month that is not a GEDCOM one (`3 XYZ 1900`) keeps only
its year — never an invented January — and gets the same line. Use the
English month abbreviations (`JAN` … `DEC`).

Words another program wrote instead of the GEDCOM keywords are understood in
Czech, Slovak, Polish, German, Russian and Ukrainian, compared without case and
diacritics: `Po 1919` is after 1919 (`AFT`), `před 1900` before (`BEF`),
`kolem r. 1850` / `cca 1850` / `um 1850` about (`ABT`), `mezi 1850 a 1855` /
`zwischen … und …` a range (`BET … AND …`), `od 1850 do 1855` / `von … bis …` a
period (`FROM … TO …`), `ab 1850` after. Words that say nothing about the date
are skipped (`po roce 1919`, `im Jahr 1850`, `1870 г.`). A valid date must
follow the word — `po válce` ("after the war") stays text. Such a date keeps
its meaning, so it gets no "Date as written" line; it is written back with the
GEDCOM keyword. A year after a word Strom does not know (`Nejspíš 1919`) is
taken as an estimate (about 1919) and keeps the "Date as written" line.

A date GEDCOM allows but the date field cannot hold — a dual year
(`1815/1816`), a day without a year (`10 JAN`), another calendar — keeps what
can be read and the line in the fact's note. "Back to {program}" writes the
date as the file wrote it under its own event while that line is unchanged,
also when it is the event's only date (a birth, death, wedding or divorce
with nothing else does not vanish).

A file exported from Strom says every recorded death as other programs expect
it. A person with a burial or a cremation and nothing about the death itself
gets `1 DEAT Y`; a death date that is only words gets `1 DEAT Y` and the words
as a date phrase. The mark under it lets Strom read both back as they were
(no death added, the words again the date):

```
1 DEAT Y
2 _STROM_DEATH BURIAL
```

```
1 DEAT Y
2 _STROM_DEATH TEXT
2 DATE (after the war)
```

Any other date that is only words (a birth, a wedding, a divorce, an event of a
person or of a couple) goes the same way under its own fact:

```
1 BIRT
2 _STROM_DATE TEXT
2 DATE (after the war)
```

A person taken for dead only by age gets no `DEAT`. What goes to a research
(and a file that names its research in the header) has none of these: the
research reads every `DEAT` and `DATE` as a fact of the person.

### What hangs under BIRT, DEAT and MARR

These blocks carry the register entry itself, and all of it is read:

```
1 BIRT
2 DATE 5 MAY 1863
2 PLAC Lučice
2 SOUR @S4@
3 PAGE sign. 1702, kniha narozených, s. 15, snímek 11
2 NOTE Otec veden jako chalupník.
2 _WITN Marie Dvořáková, kmotra
2 RELI Římskokatolické
```

- `SOUR` (with `PAGE`, `QUAY`) — cites the birth itself (the death under
  `DEAT`), kept apart from citations of the person as a whole: it is what
  makes the birth count as documented. Written back under `BIRT` / `DEAT`.
- `NOTE` — kept on the person, labelled with the fact it sat under.
- `ASSO` / `_WITN` — the people the entry names. Godparents recorded under
  `BIRT` move to the christening when the file has one; otherwise Strom makes a
  "Birth record" event to hang them on, so they never float free of their date.
- `RELI` — the denomination written at that act. Kept as a labelled note, *not*
  as a conversion: it says what the person was, not that they changed.

### Age, cause, address and calendar

Detail the register gives about a fact beyond its date and place is read under
`BIRT`, `DEAT`, `MARR`, `DIV` and every event above, into fields of that fact:

```
1 DEAT
2 DATE @#DJULIAN@ 12 MAR 1875
2 PLAC Vavřinec
2 ADDR čp. 13
2 AGE 61y
2 CAUS tuberkulóza
```

- `AGE` — the age as recorded: `61y`, `27y 3m`, `3m 12d`, `<1y`, `INFANT`,
  `STILLBORN`, `CHILD`, and a bare number as years. It is stored in words of the
  UI language ("61 let") and the app compares it with the age the dates give.
  Written back the standard way when it can be read (`54 let` → `54y`,
  `kojenec` → `INFANT`), as written otherwise. More than 999 days or weeks
  (`1y 30m 1100d`, what GEDCOM 7's `100w 400d` becomes) is still an age and
  goes back as `AGE 1y 30m 1100d`.
- `CAUS` — the cause, as written (on any event; the app offers it for a death).
- `ADDR` — the house or address **on the `ADDR` line itself**, with `CONT`
  lines. `ADR1`, `CITY` and the other address parts are not read: `CITY`
  repeats the place, and some programs fill `ADR1` with noise. Keep only the
  municipality in `PLAC` — `2 PLAC Vavřinec` with `2 ADDR čp. 13`, never
  `2 PLAC Vavřinec 13` — or every house becomes a place and a pin of its own.
- `2 HUSB` / `2 WIFE` with a `3 AGE` under `MARR` — each partner's age at the
  wedding; `ADDR` under `MARR` — the house of the wedding (usually the bride's).
- `PLAC` under `DIV` — the place of the divorce; a `NOTE` under `DIV` (with
  `CONT`) becomes a "Divorce: …" line of the family's note and goes back under
  the `DIV` in "Back to {program}".
- A date in another calendar (`@#DJULIAN@`, `@#DHEBREW@`, `@#DFRENCH R@`) keeps
  its numbers as the date and adds a line saying which calendar they are in.
  Convert to Gregorian yourself if you want the date field to be exact.

A detail the model has no field for — the cause of a birth, the age at a
divorce, a second marriage of the same couple giving its own house — becomes
one labelled line in the note of that fact, so nothing is lost. An `AGE` under
`BIRT` in a file Strom wrote (the research's or the app's own) is the
exception: it is kept without being shown and written back as `2 AGE` under
`BIRT`, so a note made of it never comes back to the research as something
new. On export the
fields come back as the same tags (`AGE`, `CAUS`, `ADDR`, `HUSB`/`WIFE` >
`AGE`, `DIV` > `PLAC`), never as a `NOTE`.

### Participants' roles

`RELA` under `ASSO` / `_WITN` names the role. Godparent, witness and officiant
are recognised in English, Czech, German, Polish, French and Spanish ("Kmotr",
"Taufpate", "świadek", "témoin", "farář", "Pfarrer" …), compared without accents
or case. Any other role — `Informant`, `Midwife`, "porodní bába" — is kept as
the role *other* with the file's own word at the start of the participant's
note, and exported as `RELA Present` with that note.

The participant's `NOTE` may continue on `CONC` / `CONT` lines. A `SOUR` under
a participant is not read: the app keeps citations of the fact, not of one
person at it, so cite the event itself. It is listed among the skipped tags.

## Events

Emit each fact under its own standard tag. All of these are read, with their
`DATE`, `PLAC`, `SOUR`, `NOTE` and participants:

`BAPM` `CONF` `FCOM` `BARM` `BASM` `ORDN` `EDUC` `OCCU` `RESI` `EMIG` `IMMI`
`NATU` `RELI` `TITL` `NATI` `ADOP` `WILL` `PROB` `BURI` `CREM` `CENS` `EVEN`

Aliases fold in without a type of their own: `CHR` and `CHRA` are a christening,
`GRAD` is where schooling ended.

A `2 TYPE` under `CENS` (`2 TYPE Census of Bohemia`) names the kind of census.
It becomes the first line of the event's note and goes back as `2 TYPE` while
the note still begins with it — for a person's census and a couple's alike.

Military service has no GEDCOM 5.5.1 tag. Strom writes it as
`1 EVEN` / `2 TYPE Military service` (the label in the app's language) and
reads back that label in English, Czech or German, as well as the `_MILT`,
`_MILI` and `MILI` tags other programs use.

### Facts whose value rides on the tag line

`OCCU`, `RELI`, `TITL` and `NATI` carry the fact **as the tag's own value**:

```
1 OCCU mistr obuvnický
1 RELI Evangelík augsburského vyznání
1 TITL MUDr.
```

Write the fact alone — "blacksmith", not "worked in Kladno as a blacksmith".
Strom shows this value wherever the event appears, and exports it back on the
tag line. A subordinate `NOTE` instead would import as an event with no subject.

A `2 NOTE` written *underneath* one of these is read, but the model has a single
field here, so the value and the remark are joined. Strom splits them apart
again on export — the fact on the tag line, the remark back under `2 NOTE` —
which means the file survives a round-trip unchanged. A remark that belongs to
the person rather than to the fact still reads better as a `1 NOTE` on the
person.

### Anything else

`1 EVEN` with a `2 TYPE` label becomes a custom event keeping that label. A
value on the `EVEN` line itself (`1 EVEN Velký požár`) is the fact's content,
not its label, and is kept in the event's note:

```
1 EVEN
2 TYPE Požár stavení
2 DATE NOV 1905
2 PLAC Lučice 46
```

## Families

```
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I3@
1 MARR
2 DATE 4 FEB 1781
2 PLAC Martinice
2 SOUR @S58@
3 PAGE sign. 1702, kniha oddaných, s. 15
2 _WITN Wenceslaus Saukal z Podměstí
2 NOTE Ženich veden jako 'honestus adolescens'.
```

- `MARR` / `DIV` in file order. A couple who divorced and married again is
  recorded as `MARR` / `DIV` / `MARR` in one family, and Strom reads the
  outcome from the order and the dates rather than assuming a `DIV` is final.
- `_WITN` and `ASSO` under `MARR` become the wedding's witnesses — first-class
  people in Strom, not a line inside a note.
- A child is linked by `CHIL` in the family **or** by `FAMC` on the child —
  either one is enough. The same `CHIL` twice counts once, and a second `FAM`
  of the same two people is read as the same union (children, citations,
  witnesses and missing dates join the first).
- A couple divorced in one family record and married again in another (one
  record per wedding, as some programs write it) reads as married, the divorce
  and the new wedding said in the note as for `MARR` / `DIV` / `MARR` in one
  family. The second record is kept with its weddings, divorces, ids and
  `_UPD`, so "Back to {program}" writes it again with its own date beside the
  first, both partners keeping both `FAMS`; the import summary counts such
  joined records. Its children, note, citations and other events go to the
  one union and come back in that second record: its `CHIL` (the child's
  `FAMC` naming it), its notes, its citations and witnesses under its
  wedding and its events, not under the first record; a child or a witness
  both records name goes back to both. A wedding date, place, address or age
  (or the wedding itself) the first record lacked shows on the couple from
  the second, and the first record goes back with only its own while the
  value is unchanged.
- `HUSB` / `WIFE`: Strom writes the man as `HUSB` and the woman as `WIFE`; a
  person of unknown sex takes the role the other partner leaves free, and two
  of one sex (or two unknown) keep the order of the couple. In the tree a
  couple of two persons of unknown sex stands in the file's order, the `HUSB`
  on the left.
- Two `WIFE` or two `HUSB` in one family (a couple of one sex, as some
  programs write it) are both partners, in the file's order, with the
  family's children; the sex comes from each person's `SEX`, never from the
  role. A third partner line is left out (counted as a dropped tag).
- A family with one parent gets a "?" stand-in for the other (of the opposite
  sex; of unknown sex for a parent of unknown sex), and keeps its
  witnesses, story and everything else. A family of one spouse and no
  children of its own is kept as well when it says something (a marriage, an
  event, a note) or is a record of the file (ids, `_UID`, the research's
  `_STROM_IMPORT`): it shows as a marriage to an unknown spouse, and its record
  goes back out with its xref and ids. One that is only the second family of
  a child hanging elsewhere is kept for that child (see the child of two
  families under "Back to {program}"), in Strom's own files too (the
  research's family of one parent marked `_STROM_NO_COUPLE`, an adoptive
  father beside the birth parents): the child keeps both `FAMC` with its
  `PEDI`, and no note is made of it. A family naming two or more children
  but no parent at all gets two stand-ins, so the children stay siblings; a
  lone child without parents is left as it is.
- `PEDI` under a child's `FAMC` marks an adopted, step or foster link.
- `_FREL` / `_MREL` under `CHIL` (`Natural`, `Adopted`, `Step`, `Foster`; also
  `Birth`, `Biological`) give the child's tie to the father and to the mother
  separately, and win over `PEDI`, which speaks for both at once. A stepfather
  with the child's own mother needs these. Strom writes them back whenever the
  two ties differ, and whenever either is `Step` (which `PEDI` cannot say).
- `_STAT` names the relationship status: `Married`, `Divorced`, `Separated`,
  or `Partners` (also read: `Unmarried`, `Never married`, `Cohabiting`). It wins
  over what `MARR` / `DIV` imply. Strom writes it for partners and separated
  couples; the start and end of their relationship still ride on `MARR` /
  `DIV`, the only place other programs look for them.
- `SOUR` on the family (with `PAGE`, `QUAY`) cites the couple — a family known
  only from a grandchild's baptism is cited this way.

### The couple's other events

Everything recorded about the couple besides the wedding and the divorce is an
event of the couple, with the same parts as a person's event:

```
1 MARB
2 DATE 22 JAN 1888
2 PLAC Dolní Lhota
2 ADDR čp. 7
2 HUSB
3 AGE 24y
2 WIFE
3 AGE 19y
2 _WITN Josef Kříž
3 RELA Witness
2 SOUR @S12@
3 PAGE fol. 3
2 NOTE Ohlášky třikrát.
1 EVEN
2 TYPE Křest dítěte manželů
2 SOUR @S13@
3 PAGE rubrika matky
```

| Tag | Event |
|---|---|
| `ENGA` | engagement |
| `MARB` | banns |
| `MARL` | marriage licence |
| `MARC` | marriage contract |
| `MARS` | marriage settlement |
| `RESI` | the couple's residence |
| `CENS` | a census of the household (its `TYPE` kept as for a person's census) |
| `DIVF` | divorce filed |
| `ANUL` | annulment (the couple's status is not changed by it) |
| `EVEN` + `TYPE` | anything else, `TYPE` as its name |

Under each: `DATE`, `PLAC`, `ADDR`, `CAUS`, each partner's age as
`HUSB` / `WIFE` > `AGE`, `NOTE`, witnesses as `_WITN` / `ASSO` (with `RELA`),
citations as `SOUR` (with `PAGE`, `QUAY`). Strom writes them back the same way,
never as lines of the couple's note. `NCHI` on the family is the only couple
fact still kept as a note line.

## Sources

A source in Strom is best **one register entry** — a baptism, a marriage
record — rather than a whole book: the page, the wording and the image crop
all belong to that entry, and every fact it proves cites it.

```
0 @S4@ SOUR
1 TITL Křest: Jan Novák, Lučice 1865
1 REFN S0042
1 REPO SOA Zámrsk
1 PAGE sign. 1702, fol. 45, č. 12
1 TEXT Jan, syn Josefa Nováka,
2 CONT sedláka č. 12
1 WWW https://archive.example/book/1702
1 OBJE
2 FORM jpg
2 TITL left page
2 _STROM_KIND excerpt
2 _URL https://archive.example/book/1702/image/57
2 FILE data:image/jpeg;base64,/9j/4AAQ…
```

- `TEXT` (with `CONT` / `CONC`) is the entry's **transcript**, kept verbatim.
- `REFN` is the record's id in the program that wrote the file. Strom keeps it
  and uses it to recognise the same entry again: merging two trees treats two
  sources with the same `REFN` as one, and re-opening an updated research keeps
  the source's identity.
- `OBJE` with a `FILE` that is a `data:image/jpeg|png|webp|gif;base64,` URL is
  an **excerpt** — a crop of the entry from its scan. `2 TITL` is its caption,
  `2 _URL` the page in the archive's image viewer. `2 _STROM_KIND excerpt` marks
  it but is not required: every image on a source record is read as its
  excerpt. A path, a URL or any other payload in `FILE` is skipped and reported
  (`OBJE`). `FORM` and a `_REGION` line are not read.
- `2 _STROM_SHA <sha256>` under an excerpt's `OBJE` — the original scan the
  crop was cut from (64 hex characters; Strom Research holds the file). With
  `2 _STROM_REGION x,y,w,h` (fractions 0–1 of the original's **stored**
  pixels, EXIF orientation not applied) it says where on the original the crop
  lies. On import an excerpt whose hash matches a document of a person (below)
  is linked to that page again, its region turned back into the page as shown.
- `1 _STROM_VERIFIED Y` — the user read the transcript from the record
  ("Transcription verified"). Strom Research takes it as the first reading of
  the entry. Written only when the source has a `TEXT`.
- `1 _STROM_READ user|research|both` (from Strom Research) — who read the
  entry: the user, the research, or both. Shown in the source viewer only; any
  other value is ignored. Strom does not write it back.

A source given inline, as text instead of a pointer (`1 SOUR Vzpomínky
babičky`, `2 SOUR Farní kniha`), becomes a source record of its own with that
text as its title, cited where it stood; the same text twice is one source.
`ABBR` is the title of a record that has no `TITL`. `1 DATA` / `2 EVEN CHR,
BURI` on a source record (GEDCOM 5.5.1 EVENTS_RECORDED) says which events the
record records: Strom keeps the tags and writes them back on every export; a
citation of such a record at a fact of its own event (a baptism entry at a
birth) comes first among the fact's citations. Another line under that `DATA`
(the period `3 DATE`, `2 AGNC`) has no field and is reported once as `DATA`.
Any other line directly on a source record is reported as unsupported.

Cite them from the fact they prove — `2 SOUR @S4@` with `3 PAGE` for the exact
place in the book, `3 QUAY 0..3` for how good the reading is, and
`3 DATA` / `4 DATE` for the day the entry was written (a baptism is recorded
after the birth). A citation on the entry is worth more than a source listed
once on the person.

A fact's citations are written in one order, the one Strom Research uses: the
main citation the user chose, the primary record of the event (a record of
that event, `QUAY 3`, written within 12 months of the fact), the other
`QUAY 3` citations, the rest by `QUAY`, then by the source's number. A tree of
a research that orders its citations itself keeps the research's order. The
main citation carries `3 _STROM_MAIN Y` under its `2 SOUR` (only at a fact with
two citations or more, never in "Back to {program}"); Strom reads it from any
file. Under a `1 SOUR` of a person or a family it is not read (that is no
fact's citation).

The rest of the source record's lines reach the source's note: every `NOTE`
(separated by a blank line), the publication `PUBL` with its `CONT` / `CONC`
lines, the author `AUTH`, and the call number `CALN` under `REPO` — each
labelled ("Author: …", "Call number: …").

Two limits of the model to plan around:

- **`PAGE`, `QUAY` and the entry date belong to the source, not to each
  citation.** A source in Strom is one entry: one source record cited at
  different pages (or with different `QUAY` or `DATA` / `DATE`) becomes one
  source per page, each with the record's title, author and other lines. A
  citation without a `PAGE` is a source of its own with no page (a `1 PAGE`
  on the record itself is its page), never the page of another citation.
  "Back to {program}" writes such a set as the one record again, with its
  xref, `AUTH` and own tags once, and each citation's `PAGE`, `QUAY` and
  `DATA` / `DATE` under the citation; the same holds after a merge and after a
  round trip through the research. The file for Strom Research does the same
  for the pages of a research's record (a numbered record, `REFN S…`): each is
  a citation of that record with its own `PAGE`, never a record of its own.
  Other exports write a record per source.
  So the import's "Sources" tile counts the entries (two records cited at 81
  pages: 81), while the "Back to {program}" summary counts the records that
  file writes ("2 sources, 81 citations").
- **The words of the entry go on the source, as `1 TEXT`.** `DATA` / `TEXT`
  under a citation is not read: other programs put machine-made summaries of
  matched records there, which would flood the notes. In a file imported from
  another program it is kept as written (with its `CONC` / `CONT`), and so is
  the citation's `EVEN` with its `ROLE`: "Back to {program}" writes them under
  that citation again, with or without a `PAGE`; other exports leave them out.
  The same page cited with another such text is a source entry of its own. The
  summary after the import says how many such transcripts the file has.
- **A note and a picture under a citation of another program's file belong to
  that entry.** `3 NOTE` (in place or a link to a note record) goes to the end of
  the source's note, word for word, after a blank line when the record has a
  note too. `3 OBJE` with a path is offered with the other files to attach, and
  the file becomes the source's document; a picture inside the file is that at
  once. The same record cited with another note, transcript or picture is a
  source entry of its own; the same citation at more facts is one entry. An
  entry with such a note or picture and no `QUAY` gets the lowest reliability
  (0): it is another family tree's word, not checked. "Back to {program}" writes
  the citation's lines as they were (paths included, no `QUAY` the file did not
  have); a note changed in the app is written on the source record instead.
  Under a place or a note, where Strom reads no citation, such notes and
  pictures are only counted in the summary. A Strom Research file has its
  notes and pictures on the source record; these lines are not read there.

Strom writes all of the above back on export: `TEXT`, `REFN`, the excerpts as
`OBJE` (unless the export leaves attachments out) and `DATA` / `DATE` on every
citation of a source with an entry date. A couple's citations are the
marriage record's: they go under `1 MARR` as `2 SOUR` (on the family itself,
`1 SOUR`, only for a couple without a marriage); both are read back the same.

## Narratives (`_STORY`)

The account written *about* a person or a couple, as opposed to the facts it
was assembled from. Strom stores it, shows it in a field sized for prose, and
sets it in the family book after the facts.

```
1 _STORY
2 TYPE vypraveni
2 TITL Nemanželský syn z čp. 22
2 STAT hotovo
2 TEXT František se narodil 5. května 1863 v Lučici jako nemanžel
3 CONC ský syn Anny Krevčíkové.
3 CONT
3 CONT Otec není v matrice uveden.
2 DATA BIRT 5 MAY 1863 [M-04]
2 NOTE Odvozeno z matriky, není to pramen.
```

- `TEXT` is the prose. `CONC` joins, `CONT` breaks a line — a blank line
  between paragraphs is an empty `CONT`.
- `DATA` carries one fact the text leans on, **on the tag's own line**, as many
  times as needed; `NOTE` is the author's caveat. Both are kept and shown
  read-only, and neither is printed in the book. `2 DATA` with a `3 TEXT`
  beneath it is read too, for files written the other way round, but Strom's
  own export uses the shape above.
- `STAT` is `navrh` or `hotovo`. Strom carries it through untouched but does
  not act on it — the book prints no draft badge.
- Text wrapped in double asterisks is set in bold in the book.

## Media

`OBJE` with a `FILE` that is a data URL is taken into the tree: as the portrait
when marked `2 _STROM_KIND photo`, otherwise as an attached document. Only
`data:image/jpeg|png|webp|gif;base64,` is accepted for a portrait, and those
plus `data:application/pdf;base64,` for a document; any other embedded type is
skipped and reported (`OBJE` in the summary). A `FILE` that is a path or a URL
is offered for matching against files the user picks: single files, or a whole
folder with its subfolders. A file is matched by its name (letter case and the
form of accented letters do not matter); of several files with that name the one
whose folders agree with the path the furthest from its end is taken. Nothing is
guessed: when several files fit equally, or one file fits several different paths
equally, none is attached and the names are listed. The path is only
compared and shown, never opened.

Two sub-lines of a document's `OBJE` are read as well: `2 NOTE` (with `CONT` /
`CONC`) becomes the document's note, and `2 _SOUR @Sx@` links the document to
that source record (5.5.1 has no `SOUR` under a multimedia link; a plain
`2 SOUR @Sx@` is accepted too). Strom writes both on export.

A document added to a tree tied to Strom Research keeps the identity of the
file the user picked, before the app shrank it: `2 _STROM_SHA <sha256>` (the
original's SHA-256, 64 hex characters) and, for a photo taken turned,
`2 _STROM_ORIENT 2–8` (its EXIF orientation). The original itself goes to the
research (`PUT /media/<sha256>` on its bridge), never into the file. A
malformed hash or orientation is ignored.

A `_DATE` line directly under an `OBJE` (the person's link or a multimedia
record, as MyHeritage writes it) is the picture's date. It stays with the
portrait or document the `OBJE` becomes (one line, at most 100 characters),
is not shown, and only the export "Back to {program}" writes it again, as
`2 _DATE` under that picture's `OBJE`. A new portrait drops the old one's date.

A person's `1 OBJE` written in place whose `FILE` is a path or an address (no
picture in the file) is kept as written, its `_DATE` and other lines included,
while its file is not taken in: "Back to {program}" writes that block back on
the person. Once the user picks the file for it, the picture is the tree's and
the kept block goes. A person's or a family's link to a multimedia record
(`1 OBJE @O1@`) whose file is not in the file is kept the same way: the
record's lines go under the link as a picture written in place (one level
deeper), the link's own lines after them, and "Back to {program}" writes that
block on the person or the family (the record itself is not written).

Strom's export embeds photos and documents this way unless the export dialog's
content options leave them out — other programs cannot read data URLs, so a
file meant for them is best exported without.

## Places

Write the place as the record writes it. Strom groups spellings that differ
only by case, accents or punctuation, and it can carry coordinates:

```
2 PLAC Landsberg an der Warthe
3 MAP
4 LATI N52.733
4 LONG E15.233
```

## What Strom does with the rest

Facts with no field of their own are **not dropped**. They join the person's or
the couple's note as a labelled line — "Number of children: 4".

**Which record a tag hangs on decides whether it is read at all.** Each of
these is understood in one place only:

| Under | Tags |
|---|---|
| `INDI` | `BLES` `RETI` `CAST` `DSCR` `IDNO` `NCHI` `NMR` `PROP` `SSN` `FACT` `ALIA` `EMAIL` |
| `FAM` | `NCHI` |

The couple's events (above) are read only **inside the family** too: write the
banns as `MARB` under the `FAM` — on a person the tag is not recognised and the
fact is lost. The same holds for the events above — `MARR`
and `DIV` are read on a `FAM`, `OCCU`, `RESI` and `RELI` on an `INDI`. If you
are marrying someone whose spouse is not in the data, do not give them a
`MARR`; write an `EVEN` with a `TYPE` instead.

Discarded outright is the bookkeeping of the program that wrote the file:
`ANCI` `DESI` `RFN` `AFN` `RESN` are reported in the import summary, while the
platform sync ids (`RIN`, `_UID`, `CHAN`, `_UPD` and their kind) are skipped
without a word — they say nothing about a person and would only be noise.
(The ids are kept as the record's ids in that file, and `_UPD`, the change
stamp of a person, family or source record, is kept for the export "Back to
{program}" like the tags below — never named in the summary.)

**Any other record or fact is reported as an unsupported tag** — anything at
level 0 or level 1 that this contract does not name. If your file lists tags
there, they reached Strom and were not understood.

**Another program's own tags are kept, not counted.** When a file from another
program is imported as such (its program is recorded on the tree), a level-1
`_XXX` tag on a person, a family or a source record that Strom does not read is
kept as written, with every line under it, and the import summary lists it as
kept for the export "Back to {program}". That export writes it back at the end
of the same record; Strom's own export, the research's and the way back to any
other program leave it out. A repository record (`REPO`, kept only as the
source's repository name), a note record (`NOTE`, whose text goes into the
place that points to it) and a multimedia record (`OBJE`, which becomes the
person's portrait or document) are not kept as records, so their own level-1
`_XXX` tags have nowhere to stay and are counted as unsupported (except the
picture's `_DATE`, see Media).

**"Back to {program}" gives back what the file had.** Besides those tags and
the record ids, the export to the program the tree came from keeps:

- a person the file names only as a spouse, without a name (`1 NAME //`,
  `1 SEX U`, only `FAMS` — MyHeritage writes them): Strom shows a `?`, the
  export writes the record with its xref and ids, so both partners of the
  family stay (in every export; with the living hidden, without its ids);
- a family without `MARR`: Strom reads the couple as married, but no export
  adds a `MARR` the file did not have, unless the wedding gets a date, a
  place, witnesses or a status in the app, or the couple's status is changed;
- `EMAIL` under a fact (`1 RESI` / `2 EMAIL`): shown as a line of the fact's
  note, written back as `2 EMAIL` while that line is there (other exports
  keep the note line); an `EMAIL` written right under the person (`1 EMAIL`,
  not GEDCOM 5.5.1) becomes a labelled line of the person's note
  ("E-mail: …"), as a fact of the table above;
- a structure that became lines of the record's note — a fact of the table
  above (`1 NCHI 3` → "Number of children: 3"), a source's `PUBL` (with its
  `CONT` / `CONC`), and the `NOTE`, `RELI`, `CAUS`, `AGE`, `ADDR` or
  `HUSB` / `WIFE` lines under `BIRT`, `DEAT` or `MARR` that found no
  field (a `1 BIRT` holding only a `2 NOTE`, a wedding's `2 NOTE`): written
  back as the file had it, under the fact Strom writes or as the whole
  structure, while the note still has those lines unchanged (a line edited in
  the app stays in the note); other exports keep the note lines;
- `GIVN` / `SURN` under the name and under the married name (`TYPE
  married`), made from the name as it is now;
- a source record's own ids (`RIN`, `_UID`, an `EXID` with its `TYPE`…),
  back in that record; a source record cited nowhere keeps its xref too;
- a `TYPE` under a wedding, a birth, a death or a divorce (`2 TYPE civil`),
  read nowhere, back under that fact as written;
- a child recorded in two families: Strom hangs it from one (a birth family
  first) and notes the other ("Also recorded as child of …"); every export
  writes that second `FAMC` (with its `PEDI`) and the family's `CHIL` instead
  of the note line, while the line is there and the family exists — a second
  family of one parent too;
- a source record cited at several pages: one record with its xref and
  `AUTH`, a citation per page (see Sources);
- a person's picture linked by a path or an address and not taken in (see
  Media).

Merging the same file into the tree again fills what the earlier import did
not keep: the e-mail lines of a fact and a couple without `MARR` in the file
(only for the same family record of the same program). People without a name
pair with each other by the id they have in the file, people known by the
surname alone (`1 NAME /Novák/`) by that id and the surname, and the `?` a
family of one named parent stands in for the other parent with the `?` of the
same family record. A family of one spouse or a second family of one parent
the tree does not have yet comes in with its `?` and its ids, and the child's
second family link comes along. A source entry read by an older build (one
`QUAY` for every page of a source record) takes each page's own `QUAY`, and a
page cited twice with another `QUAY` or `DATA` / `DATE` keeps each citation
on its own entry. So "Back to {program}" after such a merge gives the records
a fresh import gives. Finding the pairs takes seconds on a file of a few
thousand people (one matching pass works out the tree's surname rules once and
remembers the names and surname pairs it has compared); the pairs are the
ones the earlier, slower search found.

The "Back to" file read into Strom again keeps the other program's tags of
each record that carries `1 _STROM_IMPORT Ix`, for that import, so the next
"Back to" writes them again — the person's picture links by path or address
(`1 OBJE` with its `FILE`, `_FILESIZE`, `_PHOTO_RIN`, `_DATE`…) included, never
a picture of Strom's own (a data URL, `_STROM_*` lines). The second "Back to"
is the first again, but the export date in the header.

**Lines *below* a fact are not counted.** A subordinate tag this contract does
not name — say `3 ROLE` under a citation, or `2 PHON` under `RESI` — is skipped
without being reported, because other programs write dozens of them per person
and counting them would drown the summary. So an empty summary does not prove
that every line was read: check the subordinate tags you write against the
sections above.

## Strom Research files and opening them from outside the app

*Supported from app version 3.0.0.*

### The header that identifies a research

```
0 HEAD
1 SOUR STROM_RESEARCH
2 VERS 1.4.0
2 NAME Strom Research
1 DATE 23 SEP 2026
1 _STROM_TREE 3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77
1 CHAR UTF-8
1 NOTE Fíškovi
2 CONT …
```

- `1 SOUR STROM_RESEARCH` marks the file as written by Strom Research.
- `1 _STROM_TREE <uuid>` is the research tree's identifier — the `id` from its
  `strom.json`, a UUID in the canonical 8-4-4-4-12 hexadecimal form (case does
  not matter; Strom stores it in lower case). It is read **only together with**
  `1 SOUR STROM_RESEARCH`, and a value that is not a UUID is ignored.
- The **first line of the header `1 NOTE`** is the tree's name ("Fíškovi");
  `CONC` continues it, `CONT` lines after it are not part of the name.
- `1 DATE` is shown as the "as of" date after opening.
- Person `REFN` values (`P0001` …) are what keeps a person the same person
  across updates, and what the live bridge's change lines refer to. Keep them
  stable and unique.

The header is read before the records; the records themselves go through the
normal importer described above, so everything else in this contract applies
unchanged.

A research that works without an agent (an archive of the user's data) also
says so in its header: `1 _STROM_MODE archive`. Missing means a research with
an agent. A running bridge's status (`accepts.mode`) says it more freshly and
wins; the header is what the app keeps for when the bridge is not running.

### What the app writes back to a research

A faithful export of a tree tied to a research, and every send to it, names
the research in the header:

```
1 _STROM_TREE 3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77
1 _STROM_HEAD 3f2a9c1e5b7d
1 _STROM_APP_TREE tree_1727872325000_ab12c
1 _STROM_TRANSCRIPTS evidence
1 _STROM_SENT v2-1k3f-9x2a-4m7q
```

- `_STROM_HEAD` — the research version the tree came from (the base it is
  compared with).
- `_STROM_APP_TREE` — the tree's id in the app: the research keeps one waiting
  send per app tree, so two copies of one research do not replace each other.
- `_STROM_TRANSCRIPTS evidence` — the user's transcripts count as the first
  reading of their entries (Research for this tree). Missing means `lead`: the
  research checks them by its own reading. The switch does not reach back;
  older sources are raised one by one with `_STROM_VERIFIED`.
- `_STROM_SENT` — the fingerprint of the tree as sent, only on a send straight
  to the bridge: the research's status (`inbox`, `sends`) names it back, so the
  app knows its send is waiting, written or discarded.
- `_STROM_SEX_U Y` — in the header of every GEDCOM the app writes (any export,
  a send, the hand-over of a tree with no research yet), not only a tied one:
  `SEX U` stands exactly where the sex is unknown in the
  app; an `M` or `F` the research has as `U` is the user's. Strom Research
  1.12.1 and 1.13.0-beta.2 read the app's `SEX U` so only with this mark; it
  can go once the research tells by the header's `2 VERS` or data version 12. Since data version
  12 (3.10) the app keeps an unknown sex as such and never guesses one; an
  older app (3.9) wrote `U` only where the research's unknown stayed unchanged
  and guessed the sex elsewhere.

A research that does not say `person.marriedSurname` in its features stores
the married name as one more spelling and gives it back as a bare `NAME`; when
its version comes back, each person keeps the married surname of the previous
state (matched by `REFN`) and the bare spelling that repeats it goes. A
research with the feature decides the married surname, a removed one included,
except one it still holds only as that bare spelling.

### What happens to an opened research

1. **First time** (no tree in this app holds that `_STROM_TREE`): a new tree
   named after the header `NOTE` is created, linked to the identifier, and the
   app switches to it — not to the tree used last.
2. **Again, same identifier:** that tree is **updated**; no duplicate is
   created. People keep their app ids (matched by `REFN`), so the focus and the
   last-viewed person survive.
3. **Again, but the user changed that tree in the app since:** the app asks
   *Update* (the changes in the app are replaced; a backup is taken first) or
   *Open as new copy* (a new tree, which then carries the link; the changed
   tree is left exactly as it is).
4. **A Strom Research file without `_STROM_TREE`** always opens as a new tree.
   The app never overwrites a tree because its name matches.
5. **Any other GEDCOM** opens the normal import dialog (new tree / merge).
6. The user's other trees are never touched. A short summary follows:
   "Opened the research Fíškovi from Strom Research — 42 people,
   15 families (as of 23 Sep 2026)".

### Ways to open a file

| | How | Where it works |
|---|---|---|
| A | **File handler.** The installed app (Chrome / Edge PWA) is registered for `.ged`; opening a file with it (`open -a <Strom app> tree-strom.ged`, double-click, "Open with") hands it over through `launchQueue`. If the app window is already open it is focused and switches to the file's tree. | From 3.0.0. Chromium browsers, installed app only. Not Safari, not Firefox. |
| B | **Address on this computer.** `https://stromapp.info/run/?import-url=<url>` where `<url>` is `http://127.0.0.1:<port>/…` or `http://localhost:<port>/…` (URL-encoded). The app fetches it once and imports it as above. | From 3.0.0. Anything that is not `http` on exactly `127.0.0.1` or `localhost` (no user name, no other host) is ignored with a message. |
| C | **Drag and drop.** A `.ged` dropped anywhere onto the app window. | Any desktop browser. |

For B, the local server must answer the app's origin with CORS —
`Access-Control-Allow-Origin: https://stromapp.info` — and answer a preflight
carrying `Access-Control-Request-Private-Network: true` with
`Access-Control-Allow-Private-Network: true`. Chrome may also ask the user once
whether stromapp.info may reach devices on this computer. When the browser
refuses the request anyway, the app says so and offers the manual import, so
keep showing the file's location as a fallback (C, or Import → GEDCOM).

Parameters are removed from the address after they are read.

### D. Following a running research (`?live=`)

`https://stromapp.info/run/?live=<bridge>` with `<bridge>` =
`http://127.0.0.1:<port>/<token>` (URL-encoded; the same loopback rule as B).
Supported from app version 3.0.0. The app uses these read-only endpoints:

| Endpoint | What the app reads |
|---|---|
| `<bridge>/status` | JSON. `tree.id` (the research UUID — required), `tree.name`, `head`, `working` [{`who`, `since`, `task`?}], `waiting` [{`id`, `what`, `on`}]. Other fields are ignored. |
| `<bridge>/tree.ged` | The research as GEDCOM, same format as a file. If its header carries a `_STROM_TREE` different from `status.tree.id`, following stops. |
| `<bridge>/events` | Server-Sent Events: `hello` (data = status), `change` ({`head`, `what`: [lines], `at`}), `working` (the `working` list). |

- On start the app reads `status`, then `tree.ged`, and opens the research like
  a file (first time / update / ask when changed in the app), then switches to
  it.
- While following, **that tree is read-only in the app**; every `change` (and
  every `hello` or status whose `head` differs from the last one) re-reads
  `tree.ged` and updates only that tree, without asking. A `change` whose
  `head` equals the current one is ignored, so replaying the last change on
  reconnect is harmless.
- People whose `REFN` appears in a `change` line (tokens like `P0101`) are
  highlighted, and the lines are listed ("Latest changes"). `working` and
  `waiting` are shown in a small "Research now" panel.
- The Research overview's "Last 24 h" counts the `+P…` / `+S…` lines of the
  research's history (`<bridge>/log`, at most 500 commits). When `features`
  lists `status.recent`, it shows the bridge's own count instead
  (`status.recent`: `hours`, `since`, `from`, `head`, `at`, `commits`,
  `persons` / `sources` {`added`, `ids` (≤ 50)}), plus the additions of the
  commits after `recent.head`; an invalid or missing `recent` falls back to
  the history.
- "This month" shows `spend.amount` and the session count. When `features`
  lists `spend.readers`, the amount includes the scan readers and a second
  line names their part (`spend.readers`, shown only when above zero and not
  more than `amount`); an older bridge shows the amount alone.
- When the event stream drops, the app asks `status`; if the bridge answers it
  reconnects, if it does not (twice in a row) it shows "Following ended",
  keeps the last state and makes the tree editable again. Without
  `EventSource` the app polls `status` instead.
- All text from the bridge is shown as plain text; long values and lists are
  cut.

### E. Deciding a conflict from the app (`conflict.decide`)

A conflict the research made from an edit in the app can be decided in the
app by a side: keep the value from the app (`take user`) or take the
research's (`take research`). The research marks such a conflict in its file
(and in `held` conflicts of a version not loaded, read the same way):

```
1 _STROM_CONFLICT X0007
2 TYPE BIRT
2 STAT open
2 _STROM_TAKE Y
2 VAL 3 FEB 1865
3 SOUR @S0001@
3 _STROM_SIDE research
2 VAL 1865
3 _STROM_SIDE user
```

- `2 _STROM_TAKE Y` — the conflict can be decided by a side.
- `3 _STROM_SIDE user|research` under each `VAL` — whose value it is. The
  order of the values is no contract; without both sides no choice is offered.
- A side's value may be empty — a value deleted in the app (a title, a place,
  a date), or one the research does not have: a bare `2 VAL` with no text,
  still followed by its `3 _STROM_SIDE`. It is kept as an empty value with
  its side (in `held` conflicts as `"value": ""` with its `side`) and the
  conflict stays decidable; the card, the panel and the sheet show a muted
  "(empty)". An empty `VAL` without a side is ignored, as any empty value; a
  conflict whose values are all empty is not read at all. *Keep* leaves the
  field empty here, *Take* brings the research's value with its version;
  "Send first" compares the field with the last send as stored, so a field
  empty here and empty when sent has not moved.
- A part of a documented fact deleted in the app (its date, place or value),
  the fact itself kept: the research's side is the whole fact in words, the
  app's side what is left of it (`2 VAL Lipnice` against
  `2 VAL 23. 10. 1865, Lipnice`; an occupation `1865` against
  `weaver, 1865`); empty only when nothing of the fact is left. The same for
  a couple's fact (the wedding's date, shown at both partners). The app reads
  such a conflict as one of the whole fact (its values mix a date with
  words): the edit form's tag marks the part deleted (the date unless the
  app's side still says one), *Take* brings the deleted part back with the
  research's version — quietly when nothing else changes, the part filling an
  empty field being the decided value — and the app's value now reads as the
  whole fact.
- "Send first" for an event's conflict (a person's or a couple's) looks at
  the whole fact: any of its date, place or value moved since the last send
  asks to send first, whatever part the conflict's words are about (a deleted
  date typed again counts as much as the part it names). `NAME`, `NPFX`,
  `NSFX` and `SEX` compare their own field.
- `3 _STROM_RAW M|F|U` under the values of a `SEX` conflict — the machine
  value, so the app never parses the research's words.
- The app offers the choice only for an **open** conflict with exactly these
  two values, at a person of the research (`REFN`), about an event's value (a
  person's or a couple's), `NAME`, `NPFX`, `NSFX` or `SEX` — never `FAMC`.
  Anything else (a conflict of the sources, a side missing) shows as before
  and is decided in the research. None of these tags is written to a GEDCOM
  export.

**How it is decided here.** Through the bridge when its `/status` lists
`conflict.decide` in `features`; else by a link
`strom-research://conflict?tree=<uuid>&id=X0007&do=decide&take=user|research`
when the research announces `conflict` links and the device is a computer;
else not on this device (a phone, a tablet, a browser away from the research):
the two sides show without choices and "Decided on the computer with the
research." An archive decides the same way, only "Leave it to the agent" is
never offered.

**The route.** `POST <bridge>/conflict/<X…>` with a text/plain JSON body
`{"do":"decide","take":"user"|"research"}` (an optional `note`, at most 200
characters, is not sent yet). One request per conflict at a time (a second
click while it runs asks nothing), taken under the same per-tree lock as a
send, 30 s at most. The answers:

| Status | `code` | The app |
|---|---|---|
| 200 | — | `{decided, take, head, written, person \| family}`; decided |
| 404 | `conflict.none` | the research has no such conflict: the card goes |
| 409 | `conflict.decided` | decided meanwhile elsewhere; `resolution` (and `take`) is that decision |
| 409, 503 | any other | busy (a send is being written): "Try again" |
| 423 | — | the tree is locked by another session: "Try again" |
| none | — | no answer: "Try again" |
| 422 | `conflict.no-edit` | not decidable by a side: its own state, no "Try again" |

An answer naming another id, or any other status (an older bridge without the
route, a 500), is shown like no answer too; the bridge's own sentence is never
shown.

**After the answer.** A conflict decided (here, elsewhere, or gone) stops
counting at once: the card's ≠, a couple's conflict at both partners, the edit
form's tag, the Research menu's "conflicts to decide"; conflicts held from a
version not loaded are read again.

- *Kept* (the app's value): nothing changes here. When the tree is what the
  research had and its new version overwrites nothing, that version is taken
  in quietly; otherwise it waits like any newer version.
- *Taken* (the research's value): the value comes only by loading the
  research's version. Quietly, with a backup first ("Restore the state before
  loading"), when it changes nothing but the decided values; otherwise the
  Load dialog says the decision first, its row tagged "decided". "Later"
  leaves the card waiting with its own "Load". The sentence under the choice
  says beforehand how many more changes the research's version brings.
- *Decided elsewhere* for the research's value loads like *Taken*; for the
  app's value nothing loads. Both say "Already decided in the research: …".
- *Busy, locked, no answer*: the card (or the panel) shows the error with
  "Try again" for the same side; with neither in sight a notice "The conflict
  could not be decided" offers "Show".
- *Not decidable from the app* (422 `conflict.no-edit`): asking again never
  helps, so the card, the panel and the phone's sheet say "The research cannot
  decide this conflict from the app." without "Try again", both choices off,
  and offer "Decide in the research ↗" (the `conflict` link with `do=decide`
  and no side) when the research's links are available here; without them
  the sentence alone. With neither in sight the notice says the same sentence
  with "Show".

A decided card folds into the decided row after 6 s or when the dialog
closes. A decision is no change of the tree: Undo never reverts it.

**Where it is offered.** The card in "What the research knows" (both sides
with their sources, each choice with the sentence saying what follows); the
panel by the edit form's field ("conflict ›", a popover with its arrow at the
tag, a bottom sheet on a phone); the Research menu's "Show" when a send left
exactly one such conflict; the research overview's row and the card's ≠, both
opening the dialog at the card, lit up for 1.5 s. Two rules hold the choices
back: a value edited here after the last send must be sent first ("Send"
beside the notice — compared with the tree as the research last had it, never
with the conflict's words), and an edit form with unsaved changes is saved
first. The specs: e2e/research-conflict-*.spec.ts (`-modes` runs every way of
deciding across the card, the panel and the sheet; `-reach` the languages,
both themes, the keyboard and a screen reader's order).

## Checking your output

1. Import the file and read the summary. Unsupported tags mean a record or fact
   was written that this contract does not cover (lines below a fact are not
   counted — see above).
2. Export from Strom and import that again. The tree must be identical: what
   survives a round-trip is what Strom really holds.
3. Check the longest physical line is at most 255 **bytes**, and that no value
   begins or ends with a space.
