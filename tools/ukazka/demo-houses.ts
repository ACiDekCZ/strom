// The houses of the demo research (Strom 3.33 / research 1.38, spec 030 and 145): the mill no. 12 of the home village
// with its history as the research found it — its numbers over time, holders and residents, a fire, its look with the
// check of it, the municipality's pictures and field names, what is not known and what was gone through — and the
// house no. 5 of the other village waiting in the queue. Everything is invented: the people off the tree, the texts,
// the pictures (gen-houses.mjs: drawn, served from stromapp.info/ukazka/domy/ once published), the map link
// (example.org); the house's point is the village's own point of the demo (family-data.ts), no building of a real place.
//
// The mill shows the house page of spec 145 T33–T35 too: each holder cites the land register and each resident the
// register of souls with its folio or page (the numbers beside a row), a lease within Jan's holding (no false gap after
// it), and those off the tree who may be of the family — the agent's two hypotheses on a record in any run; in a person's
// run also the maid strom finds by the family's surname, the check of them (more likely, less likely, refuted) and the
// refuted one rejected by the person, and the window the research went through ("Researched 1801–1950").
//
// build-demo.ts calls addHouses() once, after the places (the municipalities are place records then) and before the
// lines. What the research writes of the houses (strom house add …) needs nobody's consent: written as the agent
// (origin research) always. What makes the mill "researched" and puts no. 5 in the queue is the person's word —
// strom house request … --yes — and only a person's run asks it (consent: SHOWCASE_NO_ACCEPT=0); without it the
// mill keeps its items and shows as not researched, no. 5 has no task (ZAKLAD §6: an agent's run gives no consent).
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export type HousesLang = "cs" | "en" | "de" | "pl";

/** Where the drawn pictures are published (gen-houses.mjs → tools/ukazka/houses/<name>.jpg); the shots serve them from the folder. */
export const PICTURES_BASE = "https://stromapp.info/ukazka/domy/";
export const PICTURES_DIR = path.join(HERE, "houses");
export const pictureUrl = (name: "green" | "valley" | "mill") => `${PICTURES_BASE}${name}.jpg`;
/** The licence of the drawings (the demo's own work). */
export const PICTURES_LICENCE = "CC BY 4.0";

/** The two houses: the mill of the home village and the house of the other village. */
export const HOUSE_MILL = "12";
export const HOUSE_OTHER = "5";
/** The house of the bride's family in the home village (the family's addresses "no. 31"): placed beside the mill, so the
 * village has more than one house on the map (spec 145, the town's houses). */
export const HOUSE_31 = "31";

interface HousesText {
  /** The mill's name after its use. */
  name: string;
  /** The people off the tree: the holder before the family, a servant, a lodger. */
  holder0: string; servant: string; lodger: string;
  events: { built: string; renumber: string; fire: string; rebuilt: string };
  unknown: string; unknownLook: string;
  passed: { land: string; chronicle: string; checklist: string };
  look: string; lookCheck: string;
  memory: string;
  map: string;
  credit: string;
  /** The material's title of the mill's picture taken in (the research titles it by its host first). */
  pictureTitle: string;
  /** The mill's story as the agent wrote it (a draft): `first`, `last` the family's first and last holder of the mill. */
  story: { title: string; text: (first: string, last: string) => string };
  town: { summary: string; green: string; valley: string; fields: [string, string, string][] };
  /** The person's request answered (a person's run only): the research's sessions. */
  sessions: { townResult: string; townSummary: string; townNext: string; result: string; summary: string; next: string };
  /** The task of its look that follows the mill's research (its look check: picture): the picture gone through, its
   * check closed (none: no more automatically), so the mill is researched (a person's run only). */
  lookSession: { check: string; result: string; summary: string; next: string };
  /** The two sources of the mill's rows (spec 145 T33, the numbers beside a row): the land register's entry of the mill
   * (its holders, a folio each) and the parish's register of souls (its residents, a page each). */
  sources: { land: string; souls: string };
  /** A holder within another's years (the lease of the mill inside Jan's holding): no false "not known" after it. */
  lessee: string;
  /** Those of its history off the tree who may be of the family (spec 145 T34): the brother of Jan's wife, a lodger the
   * register of souls links to her (the agent's hypothesis, a record); a maid of the family's surname (strom's own find
   * after the mill's research); the holder before the family, a kinsman by a misread contract (refuted, then rejected). */
  kin: { name: string; text: string; up: string };
  maid: { name: string; down: string };
  holder0Kin: { text: string; refuted: string; decision: string };
  /** The check of the mill's family (a person's run only): its session. */
  checkSession: { result: string; summary: string; next: string };
}

const TEXT: Record<HousesLang, HousesText> = {
  cs: {
    name: "Mlýn",
    holder0: "Ambrož Vochomůrka", servant: "Leokadie Šimšálková", lodger: "Bonifác Pazderník",
    events: {
      built: "Mlýn na potoce pod vsí postaven; rok uvádí jen pozdější obecní kronika.",
      renumber: "Při přečíslování obce dostal mlýn místo čp. 9 číslo 12.",
      fire: "Požár mlýna: vyhořela střecha a mlýnice, vodní kolo zůstalo.",
      rebuilt: "Mlýn obnoven, obytná část nově zděná.",
    },
    unknown: "Kdo držel mlýn mezi lety 1786 a 1801?",
    unknownLook: "Fotografie mlýna z doby před požárem 1868 se nenašla; mlýnici zná jen popis v kronice.",
    passed: {
      land: "Pozemková kniha Dolní Lhota 1850–1950, vložka čp. 12",
      chronicle: "Obecní kronika 1923–1950",
      checklist: "prošlo se: pozemková kniha, matriky farnosti, obecní kronika, pomístní jména, dnešní letecký snímek",
    },
    look: "Přízemní mlýn se štítem k návsi a mlýnicí s vodním kolem na straně k potoku; po požáru 1868 obytná část zděná, střecha z pálených tašek.",
    lookCheck: "Obrázek údolí pod vsí ukazuje u potoka budovu s vodním kolem – nejspíš čp. 12.",
    memory: "Babička vyprávěla, že kolo se točilo ještě po válce a že se tu mlelo i pro sousední Horní Lhotu.",
    map: "Dnešní letecký snímek",
    credit: "Strom, ukázková kresba",
    pictureTitle: "Kresba mlýna čp. 12",
    story: {
      title: "Mlýn u potoka",
      text: (first, last) => `Mlýn pod vsí prý stál už v roce 1786; ten rok ale uvádí jen pozdější obecní kronika. Při přečíslování v roce 1805 dostal místo čísla 9 číslo 12.\n\nV květnu 1868 mlýn vyhořel. Zmizela střecha i mlýnice, vodní kolo zůstalo a do roka stála nová, zděná obytná část.\n\nOd roku 1832 přecházel mlýn v jedné rodině z otce na syna: prvním držitelem byl ${first}, posledním zapsaným ${last}.`,
    },
    town: {
      summary: "Farnost Dolní Lhota, katastrální území Dolní Lhota; pozemkové knihy od roku 1850, obecní kronika od roku 1923.",
      green: "Náves od jihu s kaplí a rybníčkem",
      valley: "Údolí pod vsí s mlýnem u potoka (čp. 12)",
      fields: [["Za Vochomůrkou", "louka", HOUSE_MILL], ["Pazderníkův náhon", "náhon", ""], ["Kvasnicovo pole", "pole", ""]],
    },
    sessions: {
      townResult: "Kostra obce Dolní Lhota: farnost, pozemkové knihy, kronika, pomístní jména a obrázky obce.",
      townSummary: "Obec Dolní Lhota: farnost a katastr, pozemkové knihy od roku 1850, kronika od roku 1923, tři pomístní jména, dva obrázky obce.",
      townNext: "Dům čp. 12 podle pozemkové knihy.",
      result: "Dějiny mlýna čp. 12: držitelé 1801–1950, čísla domu, požár 1868, podoba a co zůstává otevřené.",
      summary: "Mlýn čp. 12 v Dolní Lhotě: pět držitelů od roku 1801, z toho čtyři Horákové, a nájemce 1875–1885; do roku 1805 čp. 9; požár 1868 a obnova 1869.",
      next: "Podoba mlýna: projít obrázek údolí pod vsí.",
    },
    lookSession: {
      check: "Obrázek údolí pod vsí ukazuje u potoka budovu s vodním kolem – mlýn čp. 12; fotografie z doby před požárem se nenašla.",
      result: "Podoba mlýna čp. 12: obrázek údolí ji potvrzuje; fotografie před požárem 1868 se nenašla.",
      summary: "Podoba mlýna čp. 12 ověřená obrázkem údolí; víc automaticky nejde.",
      next: "Domy v Horní Lhotě: čp. 5.",
    },
    sources: { land: "Pozemková kniha Dolní Lhota, vložka čp. 12", souls: "Soupis duší farnosti Dolní Lhota 1850–1900" },
    lessee: "Kvido Kvasnica",
    kin: {
      name: "Tomáš Dvořák",
      text: "Soupis duší 1870 ho u čp. 12 vede jako švagra hospodáře, bratra jeho ženy Anny.",
      up: "Soupis duší 1880 ho vede v Horní Lhotě s poznámkou „bratr mlynářky z čp. 12“.",
    },
    maid: { name: "Ludmila Horáková", down: "Farní matriky ji s rodinou mlynáře nespojují; služka přišla z Horní Lhoty, kde je to příjmení časté." },
    holder0Kin: {
      text: "Rejstřík kupních smluv nazývá kupce mlýna v roce 1832 příbuzným prodávajícího.",
      refuted: "Celé znění smlouvy z roku 1832 píše „soused“, ne „příbuzný“; rejstřík slovo přečetl špatně.",
      decision: "Smlouva píše soused, ne příbuzný.",
    },
    checkSession: {
      result: "Rodina mlýna čp. 12 mimo strom: tři možní příbuzní prověření v soupisu duší a v pozemkové knize.",
      summary: "Tomáš Dvořák je nejspíš bratr Anny Dvořákové (jistota vysoká); u Ludmily Horákové jistota snížena; Ambrož Vochomůrka příbuzný nebyl.",
      next: "Domy v Horní Lhotě: čp. 5.",
    },
  },
  en: {
    name: "The Mill",
    holder0: "Joseph Lane", servant: "Ellen Marsh", lodger: "Walter Bryant",
    events: {
      built: "The mill on the brook below the village built; the year is given only by a later parish history.",
      renumber: "When the houses were numbered anew, the mill became no. 12 instead of no. 9.",
      fire: "Fire at the mill: the roof and the milling floor burnt, the water wheel was left standing.",
      rebuilt: "The mill rebuilt, the dwelling part now of brick.",
    },
    unknown: "Who held the mill between 1786 and 1801?",
    unknownLook: "No photograph of the mill from before the fire of 1868 was found; the milling floor is known only from the parish history.",
    passed: {
      land: "Manorial court rolls of Thornbury 1850–1925, entries for no. 12",
      chronicle: "Parish magazine 1923–1950",
      checklist: "gone through: the court rolls, the parish registers, the parish magazine, the field names, today's aerial photograph",
    },
    look: "A low mill with its gable to the green and the milling floor with a water wheel on the brook side; after the fire of 1868 the dwelling of brick, the roof of clay tiles.",
    lookCheck: "The picture of the valley below the village shows a building with a water wheel by the brook — most likely no. 12.",
    memory: "Grandmother used to say the wheel still turned after the war and that the mill ground corn for Oakley too.",
    map: "Today's aerial photograph",
    credit: "Strom, sample drawing",
    pictureTitle: "Drawing of the mill no. 12",
    story: {
      title: "The mill on the brook",
      text: (first, last) => `The mill below the village is said to have stood by 1786, though only a later parish history gives the year. When the houses were numbered anew in 1805, it became no. 12 instead of no. 9.\n\nIn May 1868 the mill burnt. The roof and the milling floor were lost, the water wheel was left standing, and within a year there was a new dwelling part of brick.\n\nFrom 1832 the mill passed from father to son in one family: its first holder was ${first}, the last one on record ${last}.`,
    },
    town: {
      summary: "The parish of Thornbury; court rolls from 1850, a parish magazine from 1923.",
      green: "The green from the south, with the chapel and the pond",
      valley: "The valley below the village with the mill by the brook (no. 12)",
      fields: [["Mill Meadow", "meadow", HOUSE_MILL], ["The Leat", "millrace", ""], ["Long Furlong", "field", ""]],
    },
    sessions: {
      townResult: "The skeleton of Thornbury: the parish, the court rolls, the parish magazine, field names and pictures.",
      townSummary: "Thornbury: the parish, court rolls from 1850, the parish magazine from 1923, three field names, two pictures of the place.",
      townNext: "The house no. 12 from the court rolls.",
      result: "The history of the mill no. 12: holders 1801–1950, its numbers, the fire of 1868, its look and what stays open.",
      summary: "The mill no. 12 at Thornbury: five holders since 1801, four of them Hartleys, and a lessee 1875–1885; no. 9 until 1805; the fire of 1868 and the rebuilding in 1869.",
      next: "The look of the mill: the picture of the valley below the village.",
    },
    lookSession: {
      check: "The picture of the valley below the village shows a building with a water wheel by the brook — the mill no. 12; no photograph from before the fire was found.",
      result: "The look of the mill no. 12: the picture of the valley bears it out; no photograph from before the fire of 1868 was found.",
      summary: "The look of the mill no. 12 checked against the picture of the valley; nothing more to be had automatically.",
      next: "The houses of Oakley: no. 5.",
    },
    sources: { land: "Court rolls of Thornbury, entries for the mill no. 12", souls: "Thornbury parish visiting book 1850–1900" },
    lessee: "Arthur Pike",
    kin: {
      name: "Thomas Dawson",
      text: "The visiting book of 1870 lists him at no. 12 as the householder's brother-in-law, the brother of his wife Ann.",
      up: "The visiting book of 1880 lists him at Oakley with the note “brother of the miller's wife at no. 12”.",
    },
    maid: { name: "Mary Hartley", down: "The parish registers do not link her to the miller's family; the maid came from Oakley, where the surname is common." },
    holder0Kin: {
      text: "The index of the court rolls calls the mill's buyer a kinsman of the seller in 1832.",
      refuted: "The full entry of 1832 reads “neighbour”, not “kinsman”; the index misread the word.",
      decision: "The entry reads neighbour, not kinsman.",
    },
    checkSession: {
      result: "The family of the mill no. 12 off the tree: three possible relatives checked in the visiting book and the court rolls.",
      summary: "Thomas Dawson is most likely Ann Dawson's brother (certainty high); Mary Hartley less likely; Joseph Lane was no kinsman.",
      next: "The houses of Oakley: no. 5.",
    },
  },
  de: {
    name: "Mühle",
    holder0: "Jakob Haas", servant: "Kreszenz Maier", lodger: "Lorenz Fink",
    events: {
      built: "Die Mühle am Bach unterhalb des Dorfes erbaut; das Jahr nennt erst eine spätere Ortschronik.",
      renumber: "Bei der Neunummerierung des Ortes erhielt die Mühle statt Nr. 9 die Nr. 12.",
      fire: "Brand der Mühle: Dach und Mahlstube brannten aus, das Wasserrad blieb stehen.",
      rebuilt: "Die Mühle wiederaufgebaut, der Wohnteil nun gemauert.",
    },
    unknown: "Wer besaß die Mühle zwischen 1786 und 1801?",
    unknownLook: "Ein Foto der Mühle aus der Zeit vor dem Brand 1868 fand sich nicht; die Mahlstube kennt nur die Beschreibung der Chronik.",
    passed: {
      land: "Grundbuch Oberndorf 1850–1950, Blatt Haus Nr. 12",
      chronicle: "Ortschronik 1923–1950",
      checklist: "durchgesehen: Grundbuch, Kirchenbücher der Pfarrei, Ortschronik, Flurnamen, heutiges Luftbild",
    },
    look: "Eine eingeschossige Mühle mit dem Giebel zum Dorfplatz und der Mahlstube mit Wasserrad zur Bachseite; nach dem Brand 1868 der Wohnteil gemauert, das Dach mit Ziegeln gedeckt.",
    lookCheck: "Das Bild des Tals unterhalb des Dorfes zeigt am Bach ein Gebäude mit Wasserrad – wohl Nr. 12.",
    memory: "Die Großmutter erzählte, das Rad habe sich noch nach dem Krieg gedreht und man habe hier auch für Unterdorf gemahlen.",
    map: "Heutiges Luftbild",
    credit: "Strom, Beispielzeichnung",
    pictureTitle: "Zeichnung der Mühle Nr. 12",
    story: {
      title: "Die Mühle am Bach",
      text: (first, last) => `Die Mühle unterhalb des Dorfes soll schon 1786 gestanden haben; das Jahr nennt allerdings erst eine spätere Ortschronik. Bei der Neunummerierung 1805 erhielt sie statt der Nr. 9 die Nr. 12.\n\nIm Mai 1868 brannte die Mühle. Dach und Mahlstube gingen verloren, das Wasserrad blieb stehen, und binnen eines Jahres stand ein neuer, gemauerter Wohnteil.\n\nAb 1832 ging die Mühle in einer Familie vom Vater auf den Sohn über: Erster Besitzer war ${first}, letzter eingetragener ${last}.`,
    },
    town: {
      summary: "Pfarrei Oberndorf, Gemarkung Oberndorf; Grundbücher ab 1850, Ortschronik ab 1923.",
      green: "Der Dorfplatz von Süden mit Kapelle und Weiher",
      valley: "Das Tal unterhalb des Dorfes mit der Mühle am Bach (Nr. 12)",
      fields: [["Mühlwiese", "Wiese", HOUSE_MILL], ["Mühlgraben", "Mühlkanal", ""], ["Lange Äcker", "Feld", ""]],
    },
    sessions: {
      townResult: "Gerüst des Ortes Oberndorf: Pfarrei, Grundbücher, Chronik, Flurnamen und Bilder des Ortes.",
      townSummary: "Oberndorf: Pfarrei und Gemarkung, Grundbücher ab 1850, Chronik ab 1923, drei Flurnamen, zwei Bilder des Ortes.",
      townNext: "Das Haus Nr. 12 nach dem Grundbuch.",
      result: "Geschichte der Mühle Nr. 12: Besitzer 1801–1950, Hausnummern, Brand 1868, Aussehen und was offen bleibt.",
      summary: "Die Mühle Nr. 12 in Oberndorf: fünf Besitzer seit 1801, davon vier Weber, und ein Pächter 1875–1885; bis 1805 Nr. 9; Brand 1868 und Wiederaufbau 1869.",
      next: "Aussehen der Mühle: das Bild des Tals unterhalb des Dorfes durchgehen.",
    },
    lookSession: {
      check: "Das Bild des Tals unterhalb des Dorfes zeigt am Bach ein Gebäude mit Wasserrad – die Mühle Nr. 12; ein Foto aus der Zeit vor dem Brand fand sich nicht.",
      result: "Aussehen der Mühle Nr. 12: das Bild des Tals bestätigt es; ein Foto vor dem Brand 1868 fand sich nicht.",
      summary: "Aussehen der Mühle Nr. 12 am Bild des Tals geprüft; mehr geht nicht automatisch.",
      next: "Die Häuser in Unterdorf: Nr. 5.",
    },
    sources: { land: "Grundbuch Oberndorf, Blatt Haus Nr. 12", souls: "Seelenbuch der Pfarrei Oberndorf 1850–1900" },
    lessee: "Georg Lang",
    kin: {
      name: "Thomas Bauer",
      text: "Das Seelenbuch 1870 führt ihn bei Nr. 12 als Schwager des Hausherrn, Bruder seiner Frau Anna.",
      up: "Das Seelenbuch 1880 führt ihn in Unterdorf mit dem Vermerk „Bruder der Müllerin von Nr. 12“.",
    },
    maid: { name: "Maria Weber", down: "Die Kirchenbücher verbinden sie nicht mit der Familie des Müllers; die Magd kam aus Unterdorf, wo der Name häufig ist." },
    holder0Kin: {
      text: "Das Kaufregister von 1832 nennt den Käufer der Mühle einen Vetter des Vorbesitzers.",
      refuted: "Der volle Wortlaut des Vertrags von 1832 sagt „Nachbar“, nicht „Vetter“; das Kaufregister hat das Wort falsch gelesen.",
      decision: "Der Vertrag sagt Nachbar, nicht Vetter.",
    },
    checkSession: {
      result: "Die Familie der Mühle Nr. 12 außerhalb des Stammbaums: drei mögliche Verwandte im Seelenbuch und im Grundbuch geprüft.",
      summary: "Thomas Bauer ist wohl der Bruder von Anna Bauer (Sicherheit hoch); Maria Weber weniger wahrscheinlich; Jakob Haas war kein Verwandter.",
      next: "Die Häuser in Unterdorf: Nr. 5.",
    },
  },
  pl: {
    name: "Młyn",
    holder0: "Jakub Kubiakowski", servant: "Leokadia Sówczyńska", lodger: "Bonifacy Pazdernik",
    events: {
      built: "Młyn nad potokiem poniżej wsi zbudowany; rok podaje dopiero późniejsza kronika gminy.",
      renumber: "Przy przenumerowaniu wsi młyn otrzymał nr 12 zamiast nr 9.",
      fire: "Pożar młyna: spłonął dach i izba młyńska, koło wodne ocalało.",
      rebuilt: "Młyn odbudowany, część mieszkalna odtąd murowana.",
    },
    unknown: "Kto władał młynem w latach 1786–1801?",
    unknownLook: "Nie znaleziono fotografii młyna sprzed pożaru 1868; izbę młyńską zna tylko opis w kronice.",
    passed: {
      land: "Księga hipoteczna Wierzbno Dolne 1850–1950, karta domu nr 12",
      chronicle: "Kronika gminy 1923–1950",
      checklist: "przejrzano: księgę hipoteczną, księgi parafialne, kronikę gminy, nazwy terenowe, dzisiejsze zdjęcie lotnicze",
    },
    look: "Parterowy młyn szczytem do placu i izbą młyńską z kołem wodnym od strony potoku; po pożarze 1868 część mieszkalna murowana, dach kryty dachówką.",
    lookCheck: "Obraz doliny poniżej wsi pokazuje nad potokiem budynek z kołem wodnym – zapewne nr 12.",
    memory: "Babcia opowiadała, że koło kręciło się jeszcze po wojnie i że mielono tu także dla Wierzbna Górnego.",
    map: "Dzisiejsze zdjęcie lotnicze",
    credit: "Strom, rysunek przykładowy",
    pictureTitle: "Rysunek młyna nr 12",
    story: {
      title: "Młyn nad potokiem",
      text: (first, last) => `Młyn poniżej wsi miał stać już w 1786 roku, choć ten rok podaje dopiero późniejsza kronika gminy. Przy przenumerowaniu w 1805 roku otrzymał numer 12 zamiast 9.\n\nW maju 1868 roku młyn spłonął. Przepadły dach i izba młyńska, koło wodne ocalało, a w ciągu roku stanęła nowa, murowana część mieszkalna.\n\nOd 1832 roku młyn przechodził w jednej rodzinie z ojca na syna: pierwszym właścicielem był ${first}, a ostatnim zapisanym ${last}.`,
    },
    town: {
      summary: "Parafia Wierzbno Dolne, obręb Wierzbno Dolne; księgi hipoteczne od 1850 r., kronika gminy od 1923 r.",
      green: "Plac wiejski od południa z kapliczką i stawem",
      valley: "Dolina poniżej wsi z młynem nad potokiem (nr 12)",
      fields: [["Pod Młynem", "łąka", HOUSE_MILL], ["Młynówka", "kanał młyński", ""], ["Długie Zagony", "pole", ""]],
    },
    sessions: {
      townResult: "Szkielet wsi Wierzbno Dolne: parafia, księgi hipoteczne, kronika, nazwy terenowe i obrazy wsi.",
      townSummary: "Wierzbno Dolne: parafia i obręb, księgi hipoteczne od 1850 r., kronika od 1923 r., trzy nazwy terenowe, dwa obrazy wsi.",
      townNext: "Dom nr 12 według księgi hipotecznej.",
      result: "Dzieje młyna nr 12: właściciele 1801–1950, numery domu, pożar 1868, wygląd i to, co pozostaje otwarte.",
      summary: "Młyn nr 12 w Wierzbnie Dolnym: pięciu właścicieli od 1801 r., w tym czterech Jaworskich, i dzierżawca 1875–1885; do 1805 r. nr 9; pożar 1868 i odbudowa 1869.",
      next: "Wygląd młyna: przejrzeć obraz doliny poniżej wsi.",
    },
    lookSession: {
      check: "Obraz doliny poniżej wsi pokazuje nad potokiem budynek z kołem wodnym – młyn nr 12; fotografii sprzed pożaru nie znaleziono.",
      result: "Wygląd młyna nr 12: obraz doliny go potwierdza; fotografii sprzed pożaru 1868 nie znaleziono.",
      summary: "Wygląd młyna nr 12 sprawdzony z obrazem doliny; więcej automatycznie się nie da.",
      next: "Domy w Wierzbnie Górnym: nr 5.",
    },
    sources: { land: "Księga hipoteczna Wierzbno Dolne, karta domu nr 12", souls: "Liber status animarum parafii Wierzbno Dolne 1850–1900" },
    lessee: "Kazimierz Wrzos",
    kin: {
      name: "Tomasz Dudek",
      text: "Liber status animarum z 1870 r. wpisuje go pod nr 12 jako szwagra gospodarza, brata jego żony Anny.",
      up: "Liber status animarum z 1880 r. wpisuje go w Wierzbnie Górnym z uwagą „brat młynarki z nr 12”.",
    },
    maid: { name: "Ludmiła Jaworska", down: "Księgi parafialne nie łączą jej z rodziną młynarza; służąca przyszła z Wierzbna Górnego, gdzie to nazwisko jest częste." },
    holder0Kin: {
      text: "Rejestr umów kupna nazywa kupującego młyn w 1832 r. krewnym sprzedającego.",
      refuted: "Pełna treść umowy z 1832 r. mówi „sąsiad”, nie „krewny”; rejestr źle odczytał słowo.",
      decision: "Umowa mówi sąsiad, nie krewny.",
    },
    checkSession: {
      result: "Rodzina młyna nr 12 spoza drzewa: troje możliwych krewnych sprawdzonych w liber status animarum i księdze hipotecznej.",
      summary: "Tomasz Dudek to najpewniej brat Anny Dudek (pewność wysoka); Ludmiła Jaworska mniej prawdopodobna; Jakub Kubiakowski nie był krewnym.",
      next: "Domy w Wierzbnie Górnym: nr 5.",
    },
  },
};

type J = Record<string, unknown>;
/** A holder or resident of a house as strom house show gives it, with the hypothesis of its family beside it. */
interface FamilyRow { id: string; family?: { hypothesis?: string; check?: { task?: string } } }
/** The first ID of a kind (S, H…) in a command's JSON answer. */
function idIn(j: J, prefix: string): string {
  const seen = JSON.stringify(j).match(new RegExp(`"id":"(${prefix}\\d{4,})"`));
  if (!seen) throw new Error(`no ${prefix}… in ${JSON.stringify(j).slice(0, 300)}`);
  return seen[1]!;
}
export interface HousesCtx {
  lang: HousesLang;
  /** strom in the demo research (build-demo.ts), its JSON answer (the data itself, no envelope): as the person (no agent's mark). */
  strom: (...args: string[]) => J;
  /** strom as the agent runs it (STROM_IN_AGENT): what the research writes of a house is the research's (origin research). */
  agent: (...args: string[]) => J;
  /** The research's clock: the next command's commit `minutes` before now. */
  at: (minutesAgo: number) => void;
  /** The demo's people by their keys (build-demo.ts P). */
  P: Record<string, string>;
  /** The demo's names (demo-data.ts people: [GEDCOM name, plain name]). */
  n: Record<string, [string, string]>;
  /** The demo's villages (demo-data.ts): the home village, the other one. */
  d: { place: string; place2: string };
  /** The village's point (family-data.ts places.home): the house's point too. */
  home: [number, number];
  /** The person's consent given (a person's run, SHOWCASE_NO_ACCEPT=0): the mill asked for and researched, no. 5 queued. */
  consent: boolean;
  /** Minutes before now the first command is dated (the commands follow a few seconds apart). */
  from: number;
  /**
   * The drawn pictures served on this computer (`base`: a loopback http server of PICTURES_DIR, ending in "/") and strom
   * as the agent allowed to fetch from it (STROM_TEST_HOSTS=1): the mill's picture is taken into the research's
   * materials (spec 145 T14), so the app cuts the house's portrait from it. Absent: the picture stays a link.
   */
  pictures?: { base: string; agent: (...args: string[]) => J };
}

/** The houses of the demo research: the facts with their numbers, the mill's history, no. 5 asked for (with consent). */
export function addHouses(c: HousesCtx): { mill: string; other: string } {
  const T = TEXT[c.lang];
  let clock = c.from;
  const tick = () => { c.at(clock); clock -= 0.004; };
  const person = (...a: string[]) => { tick(); return c.strom(...a); };
  const agent = (...a: string[]) => { tick(); return c.agent(...a); };
  const mill = [c.d.place, HOUSE_MILL];
  const other = [c.d.place2, HOUSE_OTHER];
  const item = (kind: string, ...a: string[]) => agent("house", "add", kind, ...mill, ...a);
  const town = (kind: string, ...a: string[]) => agent("house", "add", kind, "--town", c.d.place, ...a);
  const name = (k: string) => c.n[k]![1];

  // the facts with the house's number, as the registers and the census give them (leads): four generations in the
  // mill (with the births at no. 12 of build-demo where the records give a number), two in the house of the other
  // village — over the threshold of the app's Houses (2 generations or 30 years)
  const resi = (who: string, year: string, where: string[]) =>
    agent("event", "add", c.P[who]!, "RESI", "--date", year, "--place", where[0]!, "--house", where[1]!, "--status", "lead");
  resi("jan", "1870", mill);
  resi("vaclav", "1900", mill);
  resi("josef", "1925", mill);
  resi("antonin", "1921", other);
  resi("petr", "1935", other);
  // the bride's family's house beside the mill (the family's addresses "no. 31")
  resi("marie", "1924", [c.d.place, HOUSE_31]);
  agent("house", "add", "location", c.d.place, HOUSE_31, `--lat=${(c.home[0] + 0.0011).toFixed(6)}`, `--lon=${(c.home[1] - 0.0016).toFixed(6)}`,
    "--how", "description", "--certainty", "guess");

  // the person's word: look for the mill's history (its municipality's skeleton first) — only a person's run
  const asked = c.consent ? person("house", "request", ...mill, "--yes") as { task?: string; town?: string } : {};
  const session = (task: string | undefined, work: () => void, result: string, summary: string, next: string): { look?: string } | undefined => {
    if (!task) {
      work();
      return undefined;
    }
    person("session", "start", task);
    work();
    const done = person("task", "done", task, "--result", result) as { look?: string };
    person("session", "close", "--summary", summary, "--next", next);
    return done;
  };

  // the municipality's skeleton: what its houses' research stands on
  session(asked.town, () => {
    town("summary", "--text", T.town.summary);
    town("picture", "--url", pictureUrl("green"), "--license", PICTURES_LICENCE, "--credit", T.credit, "--shows", T.town.green);
    town("picture", "--url", pictureUrl("valley"), "--license", PICTURES_LICENCE, "--credit", T.credit, "--shows", T.town.valley);
    for (const [fname, kind, house] of T.town.fields) town("field-name", "--name", fname, "--kind", kind, ...(house ? ["--house", house] : []));
  }, T.sessions.townResult, T.sessions.townSummary, T.sessions.townNext);

  // the mill
  const holder0 = T.holder0;
  // the mill's rows (h…/r…) and hypotheses (H…) the check of its family speaks of
  const rows: { holder0?: string; kin?: string; maid?: string } = {};
  const hypo: { kin?: string; holder0?: string } = {};
  const src: { land?: string; souls?: string } = {};
  const millDone = session(asked.task, () => {
    const row = (j: J) => { const x = j.item; if (typeof x !== "string") throw new Error(`no item in ${JSON.stringify(j).slice(0, 200)}`); return x; };
    item("name", "--name", T.name);
    item("number", "--number", "9", "--until", "1805", "--certainty", "high");
    item("number", "--number", HOUSE_MILL, "--since", "1805", "--certainty", "high");
    // what the mill's story below rests on
    const told: string[] = [];
    told.push(row(item("event", "--kind", "built", "--date", "1786", "--text", T.events.built, "--certainty", "guess")));
    told.push(row(item("event", "--kind", "renumber", "--date", "1805", "--text", T.events.renumber, "--certainty", "high")));
    told.push(row(item("event", "--kind", "fire", "--date", "1868-05", "--text", T.events.fire, "--certainty", "high")));
    told.push(row(item("event", "--kind", "rebuilt", "--date", "1869", "--text", T.events.rebuilt, "--certainty", "medium")));
    // the sources of its rows (spec 145 T33): the land register's entry of the mill for its holders, the parish's
    // register of souls for its residents — the app numbers them in the house's list of sources, each row its number
    const land = src.land = idIn(agent("source", "add", T.sources.land, "--kind", "land", "--information", "primary", "--url", `https://example.org/land/${c.lang}/12`), "S");
    const souls = src.souls = idIn(agent("source", "add", T.sources.souls, "--kind", "church", "--information", "secondary"), "S");
    const fol = (n: number) => ["--source", land, "--locator", `fol. ${n}`];
    const pag = (n: number) => ["--source", souls, "--locator", `pag. ${n}`];
    rows.holder0 = row(item("holder", "--name", holder0, "--since", "1801", "--until", "1832", "--how", "purchase", "--certainty", "medium", ...fol(3)));
    told.push(row(item("holder", "--name", name("matej"), "--person", c.P.matej!, "--since", "1832", "--until", "1863", "--how", "purchase", "--certainty", "high", ...fol(3))));
    item("holder", "--name", name("jan"), "--person", c.P.jan!, "--since", "1863", "--until", "1894", "--how", "inheritance", "--certainty", "high", ...fol(7));
    // the lease within Jan's holding: the app counts a gap from the latest end so far, no "not known 1885–1894"
    item("holder", "--name", T.lessee, "--since", "1875", "--until", "1885", "--how", "other", "--certainty", "medium", ...fol(9));
    // a holder of the last hundred years only with their death by the source (research 1.49, spec 210: who may be living is
    // never written of a house by an agent): Václav died in 1931, Josef in 1967 (family-data.ts)
    item("holder", "--name", name("vaclav"), "--person", c.P.vaclav!, "--since", "1894", "--until", "1932", "--how", "inheritance", "--certainty", "high", "--died", "1931", ...fol(12));
    const last = item("holder", "--name", name("josef"), "--person", c.P.josef!, "--since", "1932", "--until", "1950", "--how", "inheritance", "--certainty", "medium", "--died", "1967", ...fol(18));
    told.push(row(last));
    item("resident", "--name", name("jan"), "--person", c.P.jan!, "--role", "retired", "--since", "1894", "--until", "1902", ...pag(96));
    rows.kin = row(item("resident", "--name", T.kin.name, "--role", "lodger", "--since", "1866", "--until", "1871", ...pag(41)));
    item("resident", "--name", T.servant, "--role", "servant", "--since", "1880", "--until", "1880", ...pag(77));
    // of the family's surname: strom finds her itself once the mill's history is done (a person's run)
    rows.maid = row(item("resident", "--name", T.maid.name, "--role", "servant", "--since", "1884", "--until", "1886", ...pag(83)));
    item("resident", "--name", T.lodger, "--role", "lodger", "--since", "1900", "--until", "1904", ...pag(98));
    // the agent's own (spec 145 T34): a record links someone off the tree to a person of the tree — a hypothesis the
    // person decides, never a new person of the tree
    hypo.kin = idIn(agent("house", "family", "add", ...mill, "--item", rows.kin, "--to", c.P.annaD!, "--relation", "sibling", "--certainty", "medium",
      "--text", T.kin.text, ...pag(41)), "H");
    hypo.holder0 = idIn(agent("house", "family", "add", ...mill, "--item", rows.holder0, "--to", c.P.matej!, "--relation", "relative", "--certainty", "guess",
      "--text", T.holder0Kin.text, ...fol(3)), "H");
    item("location", `--lat=${c.home[0]}`, `--lon=${c.home[1]}`, "--how", "description", "--certainty", "guess");
    item("map", "--kind", "ortho", "--url", `https://example.org/maps/${c.lang}/mill`, "--manual", "--label", T.map);
    item("look", "--text", T.look, "--certainty", "medium", "--image", pictureUrl("mill"), "--license", PICTURES_LICENCE, "--credit", T.credit);
    item("look-check", "--next", "picture", "--text", T.lookCheck);
    // the mill's picture taken into the materials (its page the published drawing, its file from this computer), the
    // material titled by what it shows: the house's portrait is cut from it (spec 145 T14)
    if (c.pictures) {
      tick();
      const took = c.pictures.agent("house", "add", "look-picture", ...mill, "--url", pictureUrl("mill"), "--file", `${c.pictures.base}mill.jpg`,
        "--credit", T.credit, "--license", PICTURES_LICENCE) as { input?: string };
      if (took.input) agent("input", "edit", took.input, "--title", T.pictureTitle);
    }
    item("unknown", "--text", T.unknown);
    item("unknown", "--look", "--text", T.unknownLook);
    item("passed", "--what", T.passed.land, "--found", "yes", "--url", `https://example.org/land/${c.lang}/12`);
    item("passed", "--what", T.passed.chronicle, "--found", "no");
    item("passed", "--checklist", "--what", T.passed.checklist);
    item("material", "--memory", T.memory);
    // the mill's story (the slideshow of houses tells it, spec 056 U16): the agent's draft, nobody approved it
    if (typeof last.house !== "string") throw new Error(`no house in ${JSON.stringify(last).slice(0, 200)}`);
    agent("story", "set", last.house, "--title", T.story.title, "--text", T.story.text(name("matej"), name("josef")), ...told.flatMap((x) => ["--fact", x]));
  }, T.sessions.result, T.sessions.summary, T.sessions.next);

  // its look check found a picture to go through: the research closes the mill with a task of its look (research
  // 1.38, spec 145 T1); while that one is open the mill is queued, not researched — so it is done too, the check closed
  const look = millDone?.look;
  if (look) session(look, () => item("look-check", "--next", "none", "--text", T.lookSession.check), T.lookSession.result, T.lookSession.summary, T.lookSession.next);

  // the mill's history done, strom found the maid of the family's surname itself and raised the check of the mill's
  // family (spec 145 T34): the agent reads the records of each in its session — the brother-in-law more likely, the
  // maid less, the holder before the family refuted — and the person rejects the refuted one, as strom proposes
  if (c.consent) {
    const shown = (c.strom("house", "show", ...mill).house ?? {}) as { holders?: FamilyRow[]; residents?: FamilyRow[] };
    const fam = [...(shown.holders ?? []), ...(shown.residents ?? [])].filter((x) => x.family?.hypothesis);
    const check = fam.find((x) => x.family!.check?.task)?.family!.check!.task;
    if (check) {
      session(check, () => {
        for (const x of fam.filter((f) => f.family!.check?.task === check)) {
          const said = x.id === rows.kin ? ["--outcome", "up", "--certainty", "high", "--text", T.kin.up, "--source", src.souls!, "--locator", "pag. 77"]
            : x.id === rows.holder0 ? ["--outcome", "refuted", "--certainty", "guess", "--text", T.holder0Kin.refuted, "--source", src.land!, "--locator", "fol. 3"]
            : ["--outcome", "down", "--certainty", "guess", "--text", T.maid.down];
          agent("house", "family", "result", x.family!.hypothesis!, ...said);
        }
      }, T.checkSession.result, T.checkSession.summary, T.checkSession.next);
      if (hypo.holder0) person("hypothesis", "decide", hypo.holder0, "--proposed");
    }
  }

  // the house of the other village: asked for too, its task in the queue in its place (not first)
  if (c.consent) {
    const o = person("house", "request", ...other, "--yes") as { task?: string; town?: string };
    for (const t of [o.town, o.task]) if (t) person("task", "order", t, "--default");
  }
  const list = (c.strom("house", "list").houses ?? []) as { id?: string; house: string; place: { name: string } }[];
  const idOf = (place: string, no: string) => list.find((h) => h.place.name === place && h.house === no)?.id ?? `${place}|${no}`;
  return { mill: idOf(c.d.place, HOUSE_MILL), other: idOf(c.d.place2, HOUSE_OTHER) };
}

/** The mill's name in a language (the shots find its row by it). */
export const millName = (lang: HousesLang): string => TEXT[lang].name;
