// The history of the demo's places (research `strom history`): regions with their names, the demo's two places mapped
// to them with the years (a state twice, apart), the events of each region and one local finding read in a register of
// the demo. The events are generally known facts of the time; the places, the pages they stand on (*.example) and the
// people are invented. Used by the shots (docs/predlohy/showcase-vyzkum/_skripty/lib-history.ts, in a copy of the demo
// research) and by the sample (build-demo.ts, SHOWCASE_SAMPLE=1): the history is switched on only by the person, in
// their own terminal (strom config set experiments.history on), so only a person's build writes it
// (SHOWCASE_NO_ACCEPT=0); an agent's build leaves the sample without it.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

export type Lang = "cs" | "en" | "de" | "pl";
/** A text in the research's languages (cs, en, de: strom history takes these three); pl only in the app's payload (historyPayload). */
export type T3 = { cs: string; en: string; de: string; pl?: string };
export interface Region { id: string; name: T3 }
export interface Event {
    region: string; from: number; to?: number;
    kind: 'war' | 'epidemic' | 'census' | 'state' | 'emigration' | 'law' | 'economy' | 'disaster' | 'other';
    text: T3; tip?: T3;
    /** The invented page it stands on: its address, title, publisher and the quotes (its words). */
    url: string; title: string; publisher: string; quotes: string[];
}
export interface History {
    regions: Region[];
    /** The regions every place of the demo's facts belonged to (`id` or `id:from-to`), in this order. */
    map: string[];
    events: Event[];
    /** One finding read in a register of the demo (its source by its title's year): Z pramenů výzkumu. */
    local: { year: number; kind: Event['kind']; text: T3 };
}

/** The demo's places: every fact stands at one of them (demo-data.ts place, place2). */
export const PLACES: Record<Lang, string[]> = { cs: ['Dolní Lhota', 'Horní Lhota'], en: ['Thornbury', 'Oakley'], de: ['Oberndorf', 'Unterdorf'], pl: ['Wierzbno Dolne', 'Wierzbno Górne'] };

export function history(lang: Lang): History {
    if (lang === 'cs') return {
        regions: [
            { id: 'cz-morava', name: { cs: 'Morava', en: 'Moravia', de: 'Mähren' } },
            { id: 'cz-cs', name: { cs: 'Československo', en: 'Czechoslovakia', de: 'Tschechoslowakei' } },
            { id: 'cz-protektorat', name: { cs: 'Protektorát Čechy a Morava', en: 'Protectorate of Bohemia and Moravia', de: 'Protektorat Böhmen und Mähren' } },
        ],
        map: ['cz-morava', 'cz-cs:1918-1938', 'cz-protektorat:1939-1945', 'cz-cs:1945-1992'],
        events: [
            { region: 'cz-morava', from: 1866, kind: 'epidemic',
                text: { cs: 'Epidemie cholery na Moravě.', en: 'A cholera epidemic in Moravia.', de: 'Choleraepidemie in Mähren.' },
                url: 'https://dejiny-moravy.example/cholera', title: 'Cholera na Moravě', publisher: 'Dějiny Moravy',
                quotes: ['V roce 1866 se Moravou šířila epidemie cholery'] },
            { region: 'cz-morava', from: 1914, to: 1918, kind: 'war',
                text: { cs: 'Velká válka; muži z obcí narukovali do rakousko-uherské armády.', en: 'The Great War; men of the villages were called up into the Austro-Hungarian army.', de: 'Der Große Krieg; Männer aus den Dörfern wurden zur österreichisch-ungarischen Armee eingezogen.' },
                tip: { cs: 'Kmenové listy vojáků bývají ve vojenském archivu.', en: 'Soldiers\' service records are often kept in the military archive.', de: 'Grundbuchblätter der Soldaten liegen oft im Militärarchiv.' },
                url: 'https://dejiny-moravy.example/velka-valka', title: 'Velká válka na Moravě', publisher: 'Dějiny Moravy',
                quotes: ['Válka začala v létě 1914', 'skončila na podzim 1918'] },
            { region: 'cz-morava', from: 1997, kind: 'disaster',
                text: { cs: 'Velká povodeň na Moravě.', en: 'The great flood in Moravia.', de: 'Das große Hochwasser in Mähren.' },
                url: 'https://dejiny-moravy.example/povoden', title: 'Povodeň 1997', publisher: 'Dějiny Moravy',
                quotes: ['V červenci 1997 zasáhla Moravu velká povodeň'] },
            { region: 'cz-cs', from: 1918, kind: 'state',
                text: { cs: 'Vznik samostatného Československa.', en: 'Independent Czechoslovakia was founded.', de: 'Gründung der selbständigen Tschechoslowakei.' },
                url: 'https://cesky-stat.example/1918', title: 'Vznik Československa', publisher: 'Český stát v datech',
                quotes: ['28. října 1918 vznikl samostatný československý stát'] },
            { region: 'cz-cs', from: 1921, kind: 'census',
                text: { cs: 'První československé sčítání lidu.', en: 'The first Czechoslovak census.', de: 'Die erste tschechoslowakische Volkszählung.' },
                tip: { cs: 'Sčítací archy bývají v okresních archivech.', en: 'Census sheets are often kept in the district archives.', de: 'Zählbögen liegen oft in den Kreisarchiven.' },
                url: 'https://cesky-stat.example/scitani', title: 'Sčítání lidu', publisher: 'Český stát v datech',
                quotes: ['První sčítání lidu v Československu proběhlo v roce 1921'] },
            { region: 'cz-cs', from: 1953, kind: 'economy',
                text: { cs: 'Měnová reforma; úspory ztratily většinu hodnoty.', en: 'A currency reform; savings lost most of their value.', de: 'Eine Währungsreform; Ersparnisse verloren den größten Teil ihres Werts.' },
                url: 'https://cesky-stat.example/1953', title: 'Měnová reforma', publisher: 'Český stát v datech',
                quotes: ['Měnová reforma v roce 1953 znehodnotila úspory obyvatel'] },
            { region: 'cz-cs', from: 1968, kind: 'state',
                text: { cs: 'Vpád vojsk Varšavské smlouvy; mnozí odešli do emigrace.', en: 'The Warsaw Pact invasion; many left the country.', de: 'Einmarsch der Truppen des Warschauer Pakts; viele gingen ins Exil.' },
                url: 'https://cesky-stat.example/1968', title: 'Srpen 1968', publisher: 'Český stát v datech',
                quotes: ['V srpnu 1968 obsadila Československo vojska Varšavské smlouvy'] },
            { region: 'cz-protektorat', from: 1939, to: 1945, kind: 'war',
                text: { cs: 'Okupace a druhá světová válka.', en: 'The occupation and the Second World War.', de: 'Die Besetzung und der Zweite Weltkrieg.' },
                url: 'https://cesky-stat.example/protektorat', title: 'Protektorát', publisher: 'Český stát v datech',
                quotes: ['V březnu 1939 obsadila německá armáda Čechy a Moravu', 'Válka skončila v květnu 1945'] },
        ],
        local: { year: 1898, kind: 'disaster', text: {
            cs: 'Farář poznamenal do matriky, že v létě 1898 velká voda strhla most přes potok.',
            en: 'The priest noted in the register that in the summer of 1898 high water swept away the bridge over the brook.',
            de: 'Der Pfarrer vermerkte in der Matrikel, dass im Sommer 1898 das Hochwasser die Brücke über den Bach mitriss.' } },
    };
    if (lang === 'en') return {
        regions: [
            { id: 'gb-england', name: { cs: 'Anglie', en: 'England', de: 'England' } },
            { id: 'gb-uk', name: { cs: 'Spojené království', en: 'United Kingdom', de: 'Vereinigtes Königreich' } },
        ],
        map: ['gb-england', 'gb-uk'],
        events: [
            { region: 'gb-england', from: 1866, kind: 'epidemic',
                text: { cs: 'Epidemie cholery v Anglii.', en: 'A cholera epidemic in England.', de: 'Choleraepidemie in England.' },
                url: 'https://english-past.example/cholera', title: 'Cholera in England', publisher: 'English Past',
                quotes: ['In 1866 cholera broke out again in many English towns'] },
            { region: 'gb-england', from: 1921, kind: 'census',
                text: { cs: 'Sčítání lidu v Anglii a Walesu.', en: 'The census of England and Wales.', de: 'Die Volkszählung in England und Wales.' },
                tip: { cs: 'Sčítací archy jsou v národním archivu.', en: 'The census returns are kept in the national archives.', de: 'Die Zählbögen liegen im Nationalarchiv.' },
                url: 'https://english-past.example/census', title: 'The census', publisher: 'English Past',
                quotes: ['The census of 1921 was taken in June'] },
            { region: 'gb-uk', from: 1914, to: 1918, kind: 'war',
                text: { cs: 'Velká válka; muži z farnosti narukovali do armády.', en: 'The Great War; men of the parish joined the army.', de: 'Der Große Krieg; Männer aus der Gemeinde gingen zur Armee.' },
                tip: { cs: 'Služební záznamy vojáků bývají v národním archivu.', en: 'Soldiers\' service records are often in the national archives.', de: 'Dienstakten der Soldaten liegen oft im Nationalarchiv.' },
                url: 'https://british-history.example/great-war', title: 'The Great War', publisher: 'British History in Dates',
                quotes: ['The war began in August 1914', 'ended in November 1918'] },
            { region: 'gb-uk', from: 1918, to: 1919, kind: 'epidemic',
                text: { cs: 'Pandemie chřipky.', en: 'The influenza pandemic.', de: 'Die Grippepandemie.' },
                url: 'https://british-history.example/influenza', title: 'Influenza', publisher: 'British History in Dates',
                quotes: ['The influenza of 1918 came in three waves', 'the last in early 1919'] },
            { region: 'gb-uk', from: 1939, to: 1945, kind: 'war',
                text: { cs: 'Druhá světová válka.', en: 'The Second World War.', de: 'Der Zweite Weltkrieg.' },
                url: 'https://british-history.example/second-war', title: 'The Second World War', publisher: 'British History in Dates',
                quotes: ['Britain declared war in September 1939', 'The war in Europe ended in May 1945'] },
            { region: 'gb-uk', from: 1971, kind: 'economy',
                text: { cs: 'Přechod na desítkovou měnu.', en: 'Decimal currency was introduced.', de: 'Die Dezimalwährung wurde eingeführt.' },
                url: 'https://british-history.example/decimal', title: 'Decimal Day', publisher: 'British History in Dates',
                quotes: ['In February 1971 Britain changed to decimal currency'] },
        ],
        local: { year: 1898, kind: 'disaster', text: {
            cs: 'Farář poznamenal do matriky, že v létě 1898 velká voda strhla lávku přes potok.',
            en: 'The vicar noted in the register that in the summer of 1898 a flood carried away the footbridge over the brook.',
            de: 'Der Vikar vermerkte im Kirchenbuch, dass im Sommer 1898 das Hochwasser den Steg über den Bach mitriss.' } },
    };
    if (lang === 'pl') return {
        regions: [
            { id: 'pl-galicja', name: { cs: 'Halič', en: 'Galicia', de: 'Galizien', pl: 'Galicja' } },
            { id: 'pl-polska', name: { cs: 'Polsko', en: 'Poland', de: 'Polen', pl: 'Polska' } },
            { id: 'pl-gg', name: { cs: 'Generální gouvernement', en: 'General Government', de: 'Generalgouvernement', pl: 'Generalne Gubernatorstwo' } },
        ],
        map: ['pl-galicja', 'pl-polska:1918-1939', 'pl-gg:1939-1945', 'pl-polska:1945-'],
        events: [
            { region: 'pl-galicja', from: 1880, to: 1914, kind: 'emigration',
                text: { cs: 'Velké vystěhovalectví z Haliče do Ameriky.', en: 'Mass emigration from Galicia to America.', de: 'Massenauswanderung aus Galizien nach Amerika.', pl: 'Masowa emigracja z Galicji za chlebem do Ameryki.' },
                tip: { cs: 'Vystěhovalce zachycují lodní seznamy přístavů.', en: 'The ports\' ship lists record the emigrants.', de: 'Die Schiffslisten der Häfen verzeichnen die Auswanderer.', pl: 'Emigrantów odnotowują listy pasażerów portów.' },
                url: 'https://dzieje-galicji.example/emigracja', title: 'Emigracja za chlebem', publisher: 'Dzieje Galicji',
                quotes: ['W latach 1880–1914 z Galicji wyjechały za ocean setki tysięcy ludzi'] },
            { region: 'pl-galicja', from: 1914, to: 1918, kind: 'war',
                text: { cs: 'Velká válka; muži z vesnic narukovali do rakousko-uherské armády.', en: 'The Great War; men of the villages were called up into the Austro-Hungarian army.', de: 'Der Große Krieg; Männer aus den Dörfern wurden zur österreichisch-ungarischen Armee eingezogen.', pl: 'Wielka Wojna; mężczyźni ze wsi zostali powołani do armii austro-węgierskiej.' },
                tip: { cs: 'Kmenové listy vojáků bývají ve vojenském archivu.', en: 'Soldiers\' service records are often kept in the military archive.', de: 'Grundbuchblätter der Soldaten liegen oft im Militärarchiv.', pl: 'Karty ewidencyjne żołnierzy bywają w archiwum wojskowym.' },
                url: 'https://dzieje-galicji.example/wielka-wojna', title: 'Wielka Wojna w Galicji', publisher: 'Dzieje Galicji',
                quotes: ['Wojna wybuchła latem 1914 roku', 'zakończyła się jesienią 1918 roku'] },
            { region: 'pl-galicja', from: 2010, kind: 'disaster',
                text: { cs: 'Velká povodeň v Malopolsku.', en: 'The great flood in Lesser Poland.', de: 'Das große Hochwasser in Kleinpolen.', pl: 'Wielka powódź w Małopolsce.' },
                url: 'https://dzieje-galicji.example/powodz', title: 'Powódź 2010', publisher: 'Dzieje Galicji',
                quotes: ['W maju 2010 roku Małopolskę nawiedziła wielka powódź'] },
            { region: 'pl-polska', from: 1918, kind: 'state',
                text: { cs: 'Polsko získalo nezávislost.', en: 'Poland regained its independence.', de: 'Polen erlangte seine Unabhängigkeit wieder.', pl: 'Polska odzyskała niepodległość.' },
                url: 'https://polska-w-datach.example/1918', title: 'Odzyskanie niepodległości', publisher: 'Polska w datach',
                quotes: ['11 listopada 1918 roku Polska odzyskała niepodległość'] },
            { region: 'pl-polska', from: 1921, kind: 'census',
                text: { cs: 'První polské sčítání lidu.', en: 'The first Polish census.', de: 'Die erste polnische Volkszählung.', pl: 'Pierwszy powszechny spis ludności w Polsce.' },
                tip: { cs: 'Sčítací archy bývají ve státních archivech.', en: 'Census sheets are often kept in the state archives.', de: 'Zählbögen liegen oft in den Staatsarchiven.', pl: 'Arkusze spisowe bywają w archiwach państwowych.' },
                url: 'https://polska-w-datach.example/spis-1921', title: 'Spis ludności 1921', publisher: 'Polska w datach',
                quotes: ['Pierwszy powszechny spis ludności przeprowadzono 30 września 1921 roku'] },
            { region: 'pl-polska', from: 1950, kind: 'economy',
                text: { cs: 'Měnová reforma; úspory ztratily většinu hodnoty.', en: 'A currency reform; savings lost most of their value.', de: 'Eine Währungsreform; Ersparnisse verloren den größten Teil ihres Werts.', pl: 'Reforma walutowa; oszczędności straciły większość wartości.' },
                url: 'https://polska-w-datach.example/1950', title: 'Reforma walutowa', publisher: 'Polska w datach',
                quotes: ['Reforma walutowa z października 1950 roku pozbawiła ludzi większości oszczędności'] },
            { region: 'pl-polska', from: 1968, kind: 'state',
                text: { cs: 'Březnové události 1968; mnozí odešli do emigrace.', en: 'The events of March 1968; many left the country.', de: 'Die Märzereignisse 1968; viele gingen ins Exil.', pl: 'Wydarzenia marcowe 1968 roku; wiele osób wyjechało z kraju.' },
                url: 'https://polska-w-datach.example/1968', title: 'Marzec 1968', publisher: 'Polska w datach',
                quotes: ['Po wydarzeniach marca 1968 roku wiele osób opuściło Polskę'] },
            { region: 'pl-gg', from: 1939, to: 1945, kind: 'war',
                text: { cs: 'Německá okupace a druhá světová válka.', en: 'The German occupation and the Second World War.', de: 'Die deutsche Besatzung und der Zweite Weltkrieg.', pl: 'Okupacja niemiecka i druga wojna światowa.' },
                url: 'https://polska-w-datach.example/okupacja', title: 'Okupacja', publisher: 'Polska w datach',
                quotes: ['We wrześniu 1939 roku Niemcy napadły na Polskę', 'Wojna w Europie zakończyła się w maju 1945 roku'] },
        ],
        local: { year: 1898, kind: 'disaster', text: {
            cs: 'Farář poznamenal do matriky, že v létě 1898 velká voda strhla most přes potok.',
            en: 'The priest noted in the register that in the summer of 1898 high water swept away the bridge over the brook.',
            de: 'Der Pfarrer vermerkte in der Matrikel, dass im Sommer 1898 das Hochwasser die Brücke über den Bach mitriss.',
            pl: 'Proboszcz zanotował w księdze metrykalnej, że latem 1898 roku wielka woda zerwała most na potoku.' } },
    };
    return {
        regions: [
            { id: 'de-wuerttemberg', name: { cs: 'Württembersko', en: 'Württemberg', de: 'Württemberg' } },
            { id: 'de-reich', name: { cs: 'Německá říše', en: 'German Reich', de: 'Deutsches Reich' } },
            { id: 'de-brd', name: { cs: 'Spolková republika Německo', en: 'Federal Republic of Germany', de: 'Bundesrepublik Deutschland' } },
        ],
        map: ['de-wuerttemberg', 'de-reich:1871-1945', 'de-brd:1949-'],
        events: [
            { region: 'de-wuerttemberg', from: 1880, to: 1890, kind: 'emigration',
                text: { cs: 'Mnoho lidí z Württemberska se vystěhovalo do Ameriky.', en: 'Many people of Württemberg emigrated to America.', de: 'Viele Württemberger wanderten nach Amerika aus.' },
                tip: { cs: 'Vystěhovalce zachycují pasové a lodní seznamy.', en: 'Passport registers and ship lists record the emigrants.', de: 'Pass- und Schiffslisten verzeichnen die Auswanderer.' },
                url: 'https://wuerttemberg-chronik.example/auswanderung', title: 'Auswanderung', publisher: 'Württemberg-Chronik',
                quotes: ['In den Jahren 1880 bis 1890 wanderten viele Württemberger nach Amerika aus'] },
            { region: 'de-wuerttemberg', from: 1948, kind: 'economy',
                text: { cs: 'Měnová reforma v západních zónách.', en: 'The currency reform in the western zones.', de: 'Die Währungsreform in den Westzonen.' },
                url: 'https://wuerttemberg-chronik.example/waehrungsreform', title: 'Währungsreform', publisher: 'Württemberg-Chronik',
                quotes: ['Im Juni 1948 trat in den Westzonen die Währungsreform in Kraft'] },
            { region: 'de-reich', from: 1871, kind: 'state',
                text: { cs: 'Vznik Německé říše.', en: 'The German Reich was founded.', de: 'Gründung des Deutschen Reiches.' },
                url: 'https://deutsche-geschichte.example/1871', title: 'Reichsgründung', publisher: 'Deutsche Geschichte in Daten',
                quotes: ['Im Januar 1871 wurde das Deutsche Reich gegründet'] },
            { region: 'de-reich', from: 1914, to: 1918, kind: 'war',
                text: { cs: 'První světová válka; muži z obcí narukovali.', en: 'The First World War; men of the villages were called up.', de: 'Der Erste Weltkrieg; Männer aus den Dörfern wurden eingezogen.' },
                tip: { cs: 'Kriegsstammrollen bývají ve státním archivu.', en: 'Army muster rolls are often in the state archives.', de: 'Kriegsstammrollen liegen oft im Staatsarchiv.' },
                url: 'https://deutsche-geschichte.example/erster-weltkrieg', title: 'Erster Weltkrieg', publisher: 'Deutsche Geschichte in Daten',
                quotes: ['Der Krieg begann im August 1914', 'endete im November 1918'] },
            { region: 'de-reich', from: 1939, to: 1945, kind: 'war',
                text: { cs: 'Druhá světová válka.', en: 'The Second World War.', de: 'Der Zweite Weltkrieg.' },
                url: 'https://deutsche-geschichte.example/zweiter-weltkrieg', title: 'Zweiter Weltkrieg', publisher: 'Deutsche Geschichte in Daten',
                quotes: ['Der Krieg begann im September 1939', 'endete in Europa im Mai 1945'] },
            { region: 'de-brd', from: 1949, kind: 'state',
                text: { cs: 'Vznik Spolkové republiky Německo.', en: 'The Federal Republic of Germany was founded.', de: 'Gründung der Bundesrepublik Deutschland.' },
                url: 'https://deutsche-geschichte.example/1949', title: 'Gründung der Bundesrepublik', publisher: 'Deutsche Geschichte in Daten',
                quotes: ['Im Mai 1949 wurde die Bundesrepublik Deutschland gegründet'] },
            { region: 'de-brd', from: 1990, kind: 'state',
                text: { cs: 'Sjednocení Německa.', en: 'The reunification of Germany.', de: 'Die Deutsche Einheit.' },
                url: 'https://deutsche-geschichte.example/1990', title: 'Deutsche Einheit', publisher: 'Deutsche Geschichte in Daten',
                quotes: ['Im Oktober 1990 wurde Deutschland wiedervereinigt'] },
        ],
        local: { year: 1898, kind: 'disaster', text: {
            cs: 'Farář poznamenal do matriky, že v létě 1898 velká voda strhla lávku přes potok.',
            en: 'The priest noted in the register that in the summer of 1898 a flood carried away the footbridge over the brook.',
            de: 'Der Pfarrer vermerkte im Kirchenbuch, dass im Sommer 1898 das Hochwasser den Steg über den Bach mitriss.' } },
    };
}

/** A page strom would have read: in its cache (the shared folder's history/pages), its words the quotes; read at `at`. */
export function cachePage(shared: string, url: string, title: string, lang: Lang, text: string, at: Date): void {
  const dir = path.join(shared, "history", "pages");
  fs.mkdirSync(dir, { recursive: true });
  const sha = crypto.createHash("sha256").update(text).digest("hex");
  const meta = { url, at: at.toISOString(), status: 200, type: "text/html", lang, title, sha };
  const file = path.join(dir, `${crypto.createHash("sha256").update(url).digest("hex")}.txt.gz`);
  fs.writeFileSync(file, zlib.gzipSync(Buffer.from(`${JSON.stringify(meta)}\n${text}`, "utf8")));
}

/** The strom commands of the history as an agent writes it (after the person switched it on): regions, places, events, the local finding, done. */
export function historyCommands(lang: Lang, sourceId: string | undefined): string[][] {
  const h = history(lang);
  const cmds: string[][] = [];
  for (const g of h.regions) cmds.push(["history", "region", g.id, "--name-cs", g.name.cs, "--name-en", g.name.en, "--name-de", g.name.de]);
  for (const place of PLACES[lang]) cmds.push(["history", "map", place, ...h.map.flatMap((m) => ["--region", m])]);
  for (const e of h.events) {
    cmds.push(["history", "add", "--region", e.region, "--from", String(e.from), ...(e.to ? ["--to", String(e.to)] : []), "--kind", e.kind,
      "--text-cs", e.text.cs, "--text-en", e.text.en, "--text-de", e.text.de,
      ...(e.tip ? ["--tip-cs", e.tip.cs, "--tip-en", e.tip.en, "--tip-de", e.tip.de] : []),
      "--url", e.url, ...e.quotes.flatMap((q) => ["--quote", q]), "--title", e.title, "--publisher", e.publisher]);
  }
  // the local finding: in the baptism register of the year (the demo's Josef, 1898)
  if (sourceId) cmds.push(["history", "local", "--source", sourceId, "--from", String(h.local.year), "--kind", h.local.kind,
    "--text-cs", h.local.text.cs, "--text-en", h.local.text.en, "--text-de", h.local.text.de,
    // a Polish research writes its own language with --text (strom has no --text-pl)
    ...(lang === "pl" && h.local.text.pl ? ["--text", h.local.text.pl] : [])]);
  for (const g of h.regions) cmds.push(["history", "done", g.id]);
  return cmds;
}

/** The demo's baptism source of the local finding's year (strom source list --json), if it has one. */
export function localSource(lang: Lang, list: unknown): string | undefined {
  const all = (Array.isArray(list) ? list : (list as { sources?: unknown[]; data?: { sources?: unknown[] } })?.sources ?? (list as { data?: { sources?: unknown[] } })?.data?.sources ?? []) as { id: string; title: string; kind?: string }[];
  const year = String(history(lang).local.year);
  return all.find((s) => s.kind === "baptism" && s.title.includes(year))?.id;
}

/**
 * The history of the demo's places in a research (the sample, a person's build): the person switches it on for the
 * tree in their own terminal (`personSets`: strom asks, the answer `y`, the pace as it suggests), then the agent writes
 * the regions, the places, the events (their pages put into strom's page cache first, read at their command's moment)
 * and the local finding. Its commands spread evenly between `from` and `to` minutes before the sample's moment (`at`).
 */
export function addHistory(o: {
  lang: Lang;
  strom: (...a: string[]) => Record<string, unknown>;
  personSets: (key: string) => void;
  at: (minutesAgo: number) => void;
  /** The moment `minutesAgo` minutes before the sample's moment. */
  moment: (minutesAgo: number) => Date;
  from: number;
  to: number;
}): number {
  const h = history(o.lang);
  const src = localSource(o.lang, o.strom("source", "list"));
  const cmds = historyCommands(o.lang, src);
  const steps = cmds.length + 3;
  let k = 0;
  const next = () => { const m = o.from - ((o.from - o.to) * k++) / steps; o.at(m); return m; };
  next(); o.personSets("experiments.history");
  next(); o.personSets("experiments.placeHistory");
  next();
  const shared = String(o.strom("config", "get", "shared").value ?? "");
  if (!shared) throw new Error("strom config get shared: no shared folder");
  const pages = new Map(h.events.map((e) => [e.url, e]));
  for (const c of cmds) {
    const m = next();
    const url = c[0] === "add" || c[1] === "add" ? c[c.indexOf("--url") + 1] : undefined;
    const e = url ? pages.get(url) : undefined;
    if (e) cachePage(shared, e.url, e.title, o.lang, `${e.title}. ${e.quotes.join(". ")}.`, o.moment(m));
    o.strom(...c);
  }
  return cmds.length;
}
