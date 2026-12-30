// What a person decides and what an agent did on their word (invented, as all of the demo): used by build-demo.ts.
//
// - A task of the person's own instruction (spec 173), done: the occupation of the mill's holders after the land
//   register, each fact with its source — the task shows the overview of what it changed.
// - A task to look at again (spec 194): a second record of Josef's occupation was to be found, and the instruction's
//   session proved the fact meanwhile — strom marks the task itself, nobody decides it.
// - A conflict of parents (spec 174): the person's copy from the app has Václav as a son of Matěj, the research as a
//   son of Jan and Anna after his baptism — both sides wait for the person.
//
// The conflict of two sources (spec 177: Josef's year of birth) and the two hypotheses to decide (spec 174) are made by
// build-demo.ts itself. Nothing here is decided for the person: no `hypothesis decide`, `conflict resolve`, `task
// review`, `task undo` or `task hand`.
import fs from "node:fs";
import path from "node:path";

export type DecideLang = "cs" | "en" | "de" | "pl";
type J = Record<string, any>;

export interface DecideText {
  /** The person's words of the task. */
  instruction: string;
  /** The occupation the land register gives the mill's holders. */
  miller: string;
  result: string; summary: string; next: string;
  /** The task a proven fact leaves without sense: `(id)` the fact's ID in its words. */
  again: { what: (event: string) => string; where: string; why: string; doneWhen: string };
}

export const DECIDE: Record<DecideLang, DecideText> = {
  cs: {
    instruction: "Doplnit povolání držitelů mlýna čp. 12 podle pozemkové knihy: Matěj, Jan a Josef Horákovi. Ke každému údaji připojit pramen.",
    miller: "mlynář",
    result: "Matěj a Jan zapsáni jako mlynáři, povolání Josefa má druhý pramen.",
    summary: "Povolání tří držitelů mlýna doplněno z pozemkové knihy, ke každému údaji folio.",
    next: "Zbývá povolání Václava, kniha ho u něj neuvádí.",
    again: { what: (e) => `Najít druhý doklad povolání Josefa Horáka (${e})`, where: "adresáře a živnostenské rejstříky okresu", why: "povolání zatím stojí jen na sčítání 1921", doneWhen: "druhý nezávislý záznam o povolání" },
  },
  en: {
    instruction: "Add the occupation of the holders of the mill no. 12 from the court rolls: Richard, John and Thomas Hartley. Attach the source to each fact.",
    miller: "miller",
    result: "Richard and John recorded as millers, Thomas's occupation has a second source.",
    summary: "The occupation of three holders of the mill added from the court rolls, each fact with its folio.",
    next: "William's occupation remains open, the rolls do not give it.",
    again: { what: (e) => `Find a second record of Thomas Hartley's occupation (${e})`, where: "trade directories of the district", why: "the occupation rests on the 1921 census alone", doneWhen: "a second independent record of the occupation" },
  },
  de: {
    instruction: "Den Beruf der Besitzer der Mühle Haus Nr. 12 nach dem Grundbuch ergänzen: Michael, Josef und Johann Weber. Jeder Angabe die Quelle beifügen.",
    miller: "Müller",
    result: "Michael und Josef als Müller eingetragen, der Beruf von Johann hat eine zweite Quelle.",
    summary: "Der Beruf von drei Besitzern der Mühle aus dem Grundbuch ergänzt, jede Angabe mit Folio.",
    next: "Offen bleibt der Beruf des vierten Besitzers, das Grundbuch nennt ihn nicht.",
    again: { what: (e) => `Zweiten Beleg für den Beruf von Johann Weber finden (${e})`, where: "Adressbücher und Gewerbeverzeichnisse des Bezirks", why: "der Beruf stützt sich bisher nur auf die Zählung 1921", doneWhen: "ein zweiter unabhängiger Eintrag zum Beruf" },
  },
  pl: {
    instruction: "Uzupełnić zawód właścicieli młyna nr 12 według księgi gruntowej: Maciej, Jan i Józef Jaworscy. Do każdego faktu dołączyć źródło.",
    miller: "młynarz",
    result: "Maciej i Jan zapisani jako młynarze, zawód Józefa ma drugie źródło.",
    summary: "Zawód trzech właścicieli młyna uzupełniony z księgi gruntowej, przy każdym fakcie karta.",
    next: "Pozostaje zawód czwartego właściciela, księga go nie podaje.",
    again: { what: (e) => `Znaleźć drugi zapis o zawodzie Józefa Jaworskiego (${e})`, where: "księgi adresowe i rejestry rzemiosła powiatu", why: "zawód opiera się na razie tylko na spisie z 1921 roku", doneWhen: "drugi niezależny zapis o zawodzie" },
  },
};

/** The lines of a record's part (`1 TAG …`) with everything under it, taken out of a GEDCOM record. */
function cut(record: string[], is: (line: string) => boolean): string[] {
  const from = record.findIndex(is);
  if (from < 0) throw new Error(`no such line in ${record[0]}`);
  let to = from + 1;
  while (to < record.length && Number(record[to]!.split(" ", 1)[0]) > 1) to++;
  return record.splice(from, to - from);
}

/** A tree's GEDCOM with a child moved from one family to another, as the app writes it (both ways: CHIL and FAMC). */
export function moveChild(ged: string, child: string, from: string, to: string): string {
  const records: string[][] = [];
  for (const line of ged.split("\n")) {
    if (/^0 /.test(line)) records.push([line]);
    else if (line && records.length) records.at(-1)!.push(line);
  }
  const record = (id: string) => records.find((r) => r[0]!.startsWith(`0 @${id}@ `)) ?? (() => { throw new Error(`no ${id} in the tree`); })();
  record(to).push(...cut(record(from), (l) => l === `1 CHIL @${child}@`).slice(0, 1));
  const person = record(child);
  cut(person, (l) => l === `1 FAMC @${from}@`);
  person.push(`1 FAMC @${to}@`);
  return records.map((r) => r.join("\n")).join("\n") + "\n";
}

/** The family a tree's GEDCOM gives a child of. */
export const familyOf = (ged: string, child: string): string | undefined =>
  ged.split(/\n(?=0 )/).find((r) => /^0 @F\d+@ FAM/.test(r) && r.includes(`\n1 CHIL @${child}@`))?.match(/^0 @(F\d+)@/)?.[1];

export interface DecideCtx {
  lang: DecideLang;
  strom: (...args: string[]) => J;
  /** The first ID of a kind in an answer. */
  id: (j: J, prefix: string) => string;
  at: (minutesAgo: number) => void;
  P: Record<string, string | undefined>;
  /** The research line the task to look at again belongs to. */
  research: string;
  /** The research's folder and the demo's HOME (the copy of the app lies in its Downloads). */
  cwd: string; home: string;
  /** Minutes before now the first command is dated. */
  from: number;
}

/** The instruction done, the task it leaves to look at again, the conflict of parents. */
export function addDecisions(c: DecideCtx): { instruction: string; again: string; conflict: string } {
  const T = DECIDE[c.lang], { strom, P } = c;
  let clock = c.from;
  const run = (...a: string[]) => { c.at(clock); clock -= 0.01; return strom(...a); };

  // the land register's entry of the mill (demo-houses.ts), and Josef's occupation from the census (build-demo.ts)
  const land = ((run("source", "list", "--limit", "500").sources ?? []) as J[]).find((s) => s.kind === "land")?.id as string | undefined;
  if (!land) throw new Error("demo-decide: no source of the land register");
  const josef = JSON.parse(fs.readFileSync(path.join(c.cwd, "data", "persons", `${P.josef}.json`), "utf8")) as { events: { id: string; kind: string }[] };
  const occupation = josef.events.find((e) => e.kind === "OCCU")?.id;
  if (!occupation) throw new Error("demo-decide: no occupation of Josef's");

  const again = c.id(run("task", "add", T.again.what(occupation), "--level", "verify", "--research", c.research, "--about", P.josef!,
    "--where", T.again.where, "--why", T.again.why, "--done-when", T.again.doneWhen), "T");
  const instruction = c.id(run("task", "add", T.instruction, "--instruction"), "T");
  run("session", "start", instruction);
  run("event", "add", P.matej!, "OCCU", "--value", T.miller, "--cite", land, "--locator", "fol. 3", "--information", "primary", "--status", "proven");
  run("event", "add", P.jan!, "OCCU", "--value", T.miller, "--cite", land, "--locator", "fol. 7", "--information", "primary", "--status", "proven");
  run("cite", occupation, land, "--locator", "fol. 18", "--information", "primary", "--status", "proven");
  run("task", "done", instruction, "--result", T.result);
  run("session", "close", "--summary", T.summary, "--next", T.next);

  // the person's copy of the tree, sent from the app with Václav under Matěj: the research cites his baptism, so both
  // stay to be decided
  run("export", "gedcom");
  const ged = fs.readFileSync(path.join(c.cwd, "output", "tree-strom.ged"), "utf8");
  const born = familyOf(ged, P.vaclav!), his = familyOf(ged, P.jan!);
  if (!born || !his) throw new Error("demo-decide: no families of Václav and Jan");
  const file = path.join(c.home, "Downloads", "tree-app.ged");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, moveChild(ged, P.vaclav!, born, his));
  const said = run("sync", file, "--apply");
  const conflict = ((said.conflicts ?? []) as J[]).find((x) => x.fact === "FAMC")?.id as string | undefined;
  if (!conflict) throw new Error(`demo-decide: no conflict of parents: ${JSON.stringify(said).slice(0, 600)}`);
  fs.rmSync(file);
  return { instruction, again, conflict };
}
