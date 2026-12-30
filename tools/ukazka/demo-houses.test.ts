// The houses of the demo research (demo-houses.ts): what the generator asks the research to write, in each language.
// Run: node --test tools/ukazka/demo-houses.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { addHouses, HOUSE_31, HOUSE_MILL, PICTURES_BASE, PICTURES_DIR, millName, type HousesLang } from "./demo-houses.ts";

const LANGS: HousesLang[] = ["cs", "en", "de", "pl"];
/** The demo's municipality of the mill as run() passes it (d.place). */
const HOUSE_MILL_PLACE = (_lang: HousesLang) => "Village";

/** addHouses run against a research that only records: each command as the person or as the agent. */
function run(lang: HousesLang, consent: boolean, home: [number, number] = [49.5, -2.5255], o: { noLook?: boolean; pictures?: boolean } = {}) {
  const calls: { as: "person" | "agent"; args: string[] }[] = [];
  const times: number[] = [];
  const any = new Proxy({}, { get: (_t, k) => (typeof k === "string" ? `X_${k}` : undefined) }) as Record<string, string>;
  const names = new Proxy({}, { get: (_t, k) => (typeof k === "string" ? [`/${k}/`, `Name ${k}`] : undefined) }) as Record<string, [string, string]>;
  // strom --json answers with the data itself (no envelope), as build-demo's strom() hands it on
  // (house request: its task and its municipality's skeleton; task done of the mill: the task of its look that follows,
  // as research 1.38 makes it when the look check found a picture — spec 145 T1)
  // the mill's rows and hypotheses as strom numbers them; the maid of the family's surname found by strom itself once the
  // mill's history is done (spec 145 T34), the check of its family a task of its own (T0102)
  const rows: Record<string, string> = {};
  const fam: { item: string; hypothesis: string }[] = [];
  let n = 0;
  let done = false;
  const answer = (args: string[]) => {
    const [a, b, c] = args;
    if (a === "house" && b === "request") return { task: "T0100", house: "A0001", town: "T0099", asked: true };
    if (a === "task" && b === "done" && c === "T0100") {
      done = true;
      const maid = Object.entries(rows).find(([, name]) => name === MAID[lang])?.[0];
      if (maid) fam.push({ item: maid, hypothesis: `H09${String(++n).padStart(2, "0")}` });
      return o.noLook ? { task: { id: "T0100" } } : { task: { id: "T0100" }, look: "T0101" };
    }
    if (a === "house" && c === "look-picture") return { house: "A0001", input: "I0042" };
    if (a === "source" && b === "add") return { source: { id: `S09${String(++n).padStart(2, "0")}` } };
    if (a === "house" && b === "add" && (c === "holder" || c === "resident" || c === "event")) {
      const id = `${c[0]}${Object.keys(rows).filter((k) => k[0] === c[0]).length + 1}`;
      rows[id] = c === "event" ? "" : args[args.indexOf("--name") + 1]!;
      return { house: "A0001", item: id };
    }
    if (a === "house" && b === "family" && c === "add") {
      const h = { item: args[args.indexOf("--item") + 1]!, hypothesis: `H09${String(++n).padStart(2, "0")}` };
      fam.push(h);
      return { house: "A0001", hypothesis: { id: h.hypothesis } };
    }
    if (a === "house" && b === "show") {
      const out = (k: string) => Object.keys(rows).filter((id) => id[0] === k).map((id) => {
        const f = fam.find((x) => x.item === id);
        return { id, name: rows[id], ...(f ? { family: { hypothesis: f.hypothesis, check: done ? { task: "T0102", status: "queued" } : { status: "none" } } } : {}) };
      });
      return { house: { holders: out("h"), residents: out("r") } };
    }
    return {};
  };
  addHouses({
    lang, consent, home, from: 15.48,
    strom: (...args) => { calls.push({ as: "person", args }); return answer(args) as never; },
    agent: (...args) => { calls.push({ as: "agent", args }); return answer(args) as never; },
    at: (m) => { times.push(m); },
    P: any, n: names, d: { place: "Village", place2: "Other" },
    ...(o.pictures ? { pictures: { base: "http://127.0.0.1:1234/", agent: (...args: string[]) => { calls.push({ as: "agent", args: ["NET", ...args] }); return answer(args) as never; } } } : {}),
  });
  return { calls, times, rows, fam };
}

/** The maid of the family's surname in each language (strom's own find in a person's run). */
const MAID: Record<HousesLang, string> = { cs: "Ludmila Horáková", en: "Mary Hartley", de: "Maria Weber", pl: "Ludmiła Jaworska" };

for (const lang of LANGS) {
  test(`${lang}: without consent nothing is asked in the person's name (ZAKLAD §6)`, () => {
    const { calls } = run(lang, false);
    // only reading as the person (house list), nothing written in their name
    assert.deepEqual(calls.filter((c) => c.as === "person" && !["list", "show"].includes(c.args[1]!)), []);
    assert.ok(!calls.some((c) => c.args.includes("--yes") || c.args.includes("request")));
    // the mill's history is still written, as the research's
    assert.ok(calls.some((c) => c.args.slice(0, 3).join(" ") === "house add holder"));
  });

  test(`${lang}: with consent the mill is asked for once and its two tasks are done in sessions`, () => {
    const { calls } = run(lang, true);
    const req = calls.filter((c) => c.args[0] === "house" && c.args[1] === "request");
    assert.deepEqual(req.map((c) => [c.as, c.args.at(-2), c.args.at(-1)]), [["person", HOUSE_MILL, "--yes"], ["person", "5", "--yes"]]);
    const done = calls.filter((c) => c.args[0] === "task" && c.args[1] === "done").map((c) => c.args[2]);
    assert.deepEqual(done, ["T0099", "T0100", "T0101", "T0102"]);
    assert.equal(calls.filter((c) => c.args[0] === "session" && c.args[1] === "start").length, 4);
  });

  test(`${lang}: with consent the mill's look task is done too, its check closed in its own session — else the mill stays queued`, () => {
    const { calls } = run(lang, true);
    const at = (pred: (c: { as: string; args: string[] }) => boolean) => calls.findIndex(pred);
    const start = at((c) => c.args.join(" ") === "session start T0101");
    const check = calls.findLastIndex((c) => c.args.slice(0, 3).join(" ") === "house add look-check");
    const done = at((c) => c.args.join(" ").startsWith("task done T0101 "));
    const close = calls.findLastIndex((c) => c.args[0] === "session" && c.args[1] === "close");
    assert.ok(start > at((c) => c.args.join(" ").startsWith("task done T0100 ")), "the look's session after the mill's task");
    assert.ok(start < check && check < done && done < close, `${start} < ${check} < ${done} < ${close}`);
    assert.deepEqual(calls[check]!.args.slice(3, 7), [HOUSE_MILL_PLACE(lang), HOUSE_MILL, "--next", "none"]);
    assert.equal(calls[check]!.as, "agent");
    // no request of the other house before the mill is done: its tasks would come first in the queue
    assert.ok(at((c) => c.args[1] === "request" && c.args.includes("5")) > close);
  });

  test(`${lang}: without a look task (look of the houses off) nothing more is done`, () => {
    const { calls } = run(lang, true, undefined, { noLook: true });
    assert.deepEqual(calls.filter((c) => c.args[0] === "task" && c.args[1] === "done").map((c) => c.args[2]), ["T0099", "T0100", "T0102"]);
  });

  test(`${lang}: a negative coordinate is the option's value, not an option`, () => {
    const { calls } = run(lang, false);
    const loc = calls.find((c) => c.args.slice(0, 3).join(" ") === "house add location" && c.args[4] === HOUSE_MILL)!;
    assert.ok(loc.args.includes("--lon=-2.5255") && loc.args.includes("--lat=49.5"), loc.args.join(" "));
    assert.ok(!loc.args.some((a) => /^-\d/.test(a)), loc.args.join(" "));
  });

  test(`${lang}: the village has two houses on the map: the mill and no. 31 beside it`, () => {
    const { calls } = run(lang, false);
    const locs = calls.filter((c) => c.args.slice(0, 3).join(" ") === "house add location");
    assert.deepEqual(locs.map((c) => [c.as, c.args[3], c.args[4]]).sort(), [["agent", "Village", HOUSE_MILL], ["agent", "Village", HOUSE_31]]);
    const at31 = locs.find((c) => c.args[4] === HOUSE_31)!;
    assert.ok(!at31.args.includes("--lat=49.5") && !at31.args.some((a) => /^-\d/.test(a)), at31.args.join(" "));
    assert.ok(calls.some((c) => c.args.join(" ").startsWith("event add X_marie RESI") && c.args.includes(HOUSE_31)));
  });

  test(`${lang}: the mill's picture is taken in from this computer only with its server, as the agent, and titled`, () => {
    assert.ok(!run(lang, false).calls.some((c) => c.args.includes("look-picture")));
    const { calls } = run(lang, false, undefined, { pictures: true });
    const take = calls.findIndex((c) => c.args[0] === "NET");
    assert.ok(take >= 0);
    const a = calls[take]!.args;
    assert.deepEqual(a.slice(1, 6), ["house", "add", "look-picture", "Village", HOUSE_MILL]);
    assert.equal(a[a.indexOf("--file") + 1], "http://127.0.0.1:1234/mill.jpg");
    assert.ok(a[a.indexOf("--url") + 1]!.startsWith(PICTURES_BASE) && a.includes("--license") && a.includes("--credit"), a.join(" "));
    // after its look (its pictures go with the look), the material titled by the agent
    assert.ok(calls.findIndex((c) => c.args.slice(0, 3).join(" ") === "house add look") < take);
    assert.deepEqual(calls[take + 1]!.args.slice(0, 4), ["input", "edit", "I0042", "--title"]);
    assert.equal(calls[take + 1]!.as, "agent");
  });

  test(`${lang}: each holder cites the land register, each resident the register of souls, with its place in it (spec 145 T33)`, () => {
    const { calls } = run(lang, false);
    const sources = calls.filter((c) => c.args[0] === "source" && c.args[1] === "add");
    assert.deepEqual(sources.map((c) => [c.as, c.args[c.args.indexOf("--kind") + 1]]), [["agent", "land"], ["agent", "church"]]);
    const [land, souls] = ["S0901", "S0902"];
    const rowsOf = (kind: string) => calls.filter((c) => c.args.slice(0, 3).join(" ") === `house add ${kind}`);
    assert.equal(rowsOf("holder").length, 6);
    assert.equal(rowsOf("resident").length, 5);
    for (const c of rowsOf("holder")) assert.ok(c.args[c.args.indexOf("--source") + 1] === land && /^fol\. \d+$/u.test(c.args[c.args.indexOf("--locator") + 1]!), c.args.join(" "));
    for (const c of rowsOf("resident")) assert.ok(c.args[c.args.indexOf("--source") + 1] === souls && /^pag\. \d+$/u.test(c.args[c.args.indexOf("--locator") + 1]!), c.args.join(" "));
  });

  test(`${lang}: a holder within another's years: the lease inside Jan's holding, no year outside it`, () => {
    const { calls } = run(lang, false);
    const years = (c: { args: string[] }) => [Number(c.args[c.args.indexOf("--since") + 1]), Number(c.args[c.args.indexOf("--until") + 1])];
    const holders = calls.filter((c) => c.args.slice(0, 3).join(" ") === "house add holder");
    // research 1.49 (spec 210): a holder of the last hundred years only with their death, else strom refuses the row
    for (const c of holders.filter((x) => Number(x.args[x.args.indexOf("--until") + 1]) >= 1926)) assert.match(c.args[c.args.indexOf("--died") + 1] ?? "", /^19\d\d$/u, c.args.join(" "));
    const jan = holders.find((c) => c.args.includes("X_jan"))!;
    const lease = holders.filter((c) => !c.args.includes("--person") && c !== holders[0]);
    assert.equal(lease.length, 1);
    const [a, b] = years(jan);
    const [x, y] = years(lease[0]!);
    assert.ok(a < x && y < b, `${x}–${y} within ${a}–${b}`);
  });

  test(`${lang}: the agent writes two hypotheses of the mill's family off the tree, each on a record, in any run (spec 145 T34)`, () => {
    for (const consent of [false, true]) {
      const { calls, rows } = run(lang, consent);
      const adds = calls.filter((c) => c.args.slice(0, 3).join(" ") === "house family add");
      assert.equal(adds.length, 2);
      for (const c of adds) {
        assert.equal(c.as, "agent");
        assert.deepEqual(c.args.slice(3, 5), ["Village", HOUSE_MILL]);
        assert.ok(c.args.includes("--text") && c.args.includes("--source") && c.args.includes("--locator"), c.args.join(" "));
        const it = c.args[c.args.indexOf("--item") + 1]!;
        assert.ok(rows[it], it);
        // written after its row
        assert.ok(calls.findIndex((x) => x.args.slice(0, 3).join(" ") === "house add holder" || x.args.slice(0, 3).join(" ") === "house add resident") < calls.indexOf(c));
      }
      assert.deepEqual(adds.map((c) => [c.args[c.args.indexOf("--to") + 1], c.args[c.args.indexOf("--relation") + 1]]), [["X_annaD", "sibling"], ["X_matej", "relative"]]);
      // the maid of the family's surname: no hypothesis of the agent's (strom finds her)
      assert.ok(!adds.some((c) => rows[c.args[c.args.indexOf("--item") + 1]!] === MAID[lang]));
    }
  });

  test(`${lang}: the check of the mill's family in a session (a person's run): up, refuted, down; the refuted one rejected by the person`, () => {
    const none = run(lang, false).calls;
    assert.ok(!none.some((c) => c.args.join(" ").startsWith("house family result") || c.args[0] === "hypothesis"));
    const { calls, fam, rows } = run(lang, true);
    const results = calls.filter((c) => c.args.slice(0, 3).join(" ") === "house family result");
    const outcome = (c: { args: string[] }) => c.args[c.args.indexOf("--outcome") + 1];
    const byName = Object.fromEntries(results.map((c) => [rows[fam.find((f) => f.hypothesis === c.args[3])!.item], outcome(c)]));
    assert.equal(results.length, 3);
    assert.ok(results.every((c) => c.as === "agent"));
    assert.equal(byName[MAID[lang]], "down");
    assert.deepEqual(Object.values(byName).sort(), ["down", "refuted", "up"]);
    const start = calls.findIndex((c) => c.args.join(" ") === "session start T0102");
    const doneAt = calls.findIndex((c) => c.args.join(" ").startsWith("task done T0102 "));
    assert.ok(start >= 0 && results.every((c) => start < calls.indexOf(c) && calls.indexOf(c) < doneAt));
    const decide = calls.findIndex((c) => c.args[0] === "hypothesis" && c.args[1] === "decide");
    const refuted = results.find((c) => outcome(c) === "refuted")!;
    assert.deepEqual([calls[decide]!.as, ...calls[decide]!.args.slice(2)], ["person", refuted.args[3], "--proposed"]);
    assert.ok(decide > doneAt);
    // all before no. 5 is asked for
    assert.ok(calls.findIndex((c) => c.args[1] === "request" && c.args.includes("5")) > decide);
  });

  test(`${lang}: the mill has its story, the agent's draft on its facts`, () => {
    const { calls } = run(lang, false);
    const stories = calls.filter((c) => c.args.slice(0, 2).join(" ") === "story set");
    assert.equal(stories.length, 1);
    const { as, args } = stories[0]!;
    assert.equal(as, "agent");
    assert.ok(args.includes("--title") && args.includes("--text") && !args.includes("--final"));
    assert.ok(args.filter((a) => a === "--fact").length >= 3);
  });

  test(`${lang}: every text is written, the pictures exist, one field name is the mill's`, () => {
    const { calls, times } = run(lang, true);
    for (const c of calls) for (const a of c.args) assert.ok(a !== "" && !a.includes("undefined"), `${c.args.join(" ")}`);
    const pics = calls.flatMap((c) => c.args.filter((a) => a.startsWith(PICTURES_BASE)));
    assert.ok(pics.length >= 2);
    for (const url of pics) assert.ok(fs.existsSync(path.join(PICTURES_DIR, path.basename(url))), url);
    const fields = calls.filter((c) => c.args.slice(0, 3).join(" ") === "house add field-name");
    assert.equal(fields.length, 3);
    assert.equal(fields.filter((c) => c.args.includes("--house") && c.args.at(-1) === HOUSE_MILL).length, 1);
    assert.ok(millName(lang).length > 0);
    // the research's clock only goes on: each command after the one before
    for (let i = 1; i < times.length; i++) assert.ok(times[i]! < times[i - 1]!, `command ${i}`);
  });
}
