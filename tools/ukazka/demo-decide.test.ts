// What waits for a person in the demo research (demo-decide.ts): what the generator asks the research to write.
// Run: node --test tools/ukazka/demo-decide.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { addDecisions, DECIDE, familyOf, moveChild, type DecideLang } from "./demo-decide.ts";

const GED = ["0 HEAD", "1 _STROM_HEAD abc", "0 @P1@ INDI", "1 NAME Jan", "1 FAMC @F2@", "1 FAMS @F1@", "0 @P3@ INDI", "1 NAME Vaclav", "1 FAMC @F1@", "2 PEDI birth", "1 NOTE kept",
  "0 @F1@ FAM", "1 HUSB @P1@", "1 CHIL @P3@", "1 MARR", "0 @F2@ FAM", "1 HUSB @P2@", "1 CHIL @P1@", "0 TRLR", ""].join("\n");

test("moveChild takes the child from one family to the other, both ways, and keeps the rest", () => {
  const moved = moveChild(GED, "P3", "F1", "F2");
  assert.equal(familyOf(GED, "P3"), "F1");
  assert.equal(familyOf(moved, "P3"), "F2");
  assert.equal(familyOf(moved, "P1"), "F2", "the other child stays");
  assert.ok(!moved.includes("PEDI") && !moved.includes("1 FAMC @F1@"), "the old link is gone with what is under it");
  assert.match(moved, /1 NOTE kept\n1 FAMC @F2@\n/);
  assert.match(moved, /1 _STROM_HEAD abc/);
  assert.ok(moved.endsWith("0 TRLR\n"));
  assert.throws(() => moveChild(GED, "P3", "F2", "F1"));
});

for (const lang of Object.keys(DECIDE) as DecideLang[]) {
  test(`${lang}: an instruction done with its sources, a task its proven fact leaves behind, a conflict of parents`, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "demo-decide-"));
    try {
      fs.mkdirSync(path.join(dir, "data", "persons"), { recursive: true });
      fs.mkdirSync(path.join(dir, "output"));
      fs.writeFileSync(path.join(dir, "data", "persons", "P9.json"), JSON.stringify({ events: [{ id: "E0010", kind: "OCCU" }] }));
      const calls: string[][] = [];
      const times: number[] = [];
      let n = 40, sent = "";
      const strom = (...a: string[]) => {
        calls.push(a);
        if (a[0] === "source") return { sources: [{ id: "S0009", kind: "land" }] };
        if (a[0] === "task" && a[1] === "add") return { id: `T00${++n}` };
        if (a[0] === "export") fs.writeFileSync(path.join(dir, "output", "tree-strom.ged"), GED);
        if (a[0] === "sync") { sent = fs.readFileSync(a[1]!, "utf8"); return { conflicts: [{ id: "X0002", fact: "FAMC" }] }; }
        return {};
      };
      const made = addDecisions({
        lang, strom, id: (j) => j.id as string, at: (m) => times.push(m), P: { josef: "P9", matej: "P2", jan: "P1", vaclav: "P3" },
        research: "G0001", cwd: dir, home: path.join(dir, "home"), from: 14.6,
      });
      assert.deepEqual(made, { again: "T0041", instruction: "T0042", conflict: "X0002" });
      assert.ok(DECIDE[lang].instruction.length <= 2000);
      const said = calls.map((c) => c.join(" "));
      assert.ok(said.some((c) => c === `task add ${DECIDE[lang].instruction} --instruction`), "the person's words alone");
      assert.ok(calls.some((c) => c[1] === "add" && c[2]!.includes("E0010")), "the task names the fact proven later");
      const facts = calls.filter((c) => c[0] === "cite" || c[0] === "event");
      assert.equal(facts.length, 3);
      for (const f of facts) assert.ok(f.includes("S0009") && /^fol\. \d+$/u.test(f[f.indexOf("--locator") + 1]!), f.join(" "));
      assert.equal(familyOf(sent, "P3"), "F2", "the copy from the app has the child under the other parents");
      assert.ok(!said.some((c) => /^(hypothesis decide|conflict resolve|task (review|undo|hand))/u.test(c)), "nothing decided for the person");
      assert.ok(times.every((t, i) => i === 0 || t < times[i - 1]!), "in time order");
      assert.ok(times.at(-1)! > 14, "before the agent at work now");
      assert.deepEqual(fs.readdirSync(path.join(dir, "home", "Downloads")), [], "the copy does not stay");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}
