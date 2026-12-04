// The history of the demo's places (demo-history.ts), as the shots and the sample write it.
// Run: node --test tools/ukazka/demo-history.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { PLACES, addHistory, cachePage, history, historyCommands, localSource, type Lang } from "./demo-history.ts";
import { TEXT } from "./family-data.ts";

const LANGS: Lang[] = ["cs", "en", "de", "pl"];

for (const lang of LANGS) {
  const h = history(lang);
  const regions = new Set(h.regions.map((g) => g.id));

  test(`${lang}: the places of the history are the demo's two villages`, () => {
    assert.deepEqual(PLACES[lang], [TEXT[lang].places.home.name, TEXT[lang].places.mill.name]);
  });

  test(`${lang}: every region mapped and every event's region is one of its regions, with its names`, () => {
    for (const m of h.map) assert.ok(regions.has(m.split(":")[0]!), m);
    for (const e of h.events) assert.ok(regions.has(e.region), e.region);
    for (const g of h.regions) for (const l of ["cs", "en", "de"] as const) assert.ok(g.name[l], `${g.id} ${l}`);
  });

  test(`${lang}: the commands write regions, places, events, the local finding, then finish every region`, () => {
    const cmds = historyCommands(lang, "S0001");
    const kinds = cmds.map((c) => c[1]);
    assert.deepEqual([...new Set(kinds)], ["region", "map", "add", "local", "done"]);
    assert.equal(kinds.filter((k) => k === "add").length, h.events.length);
    assert.equal(kinds.filter((k) => k === "map").length, PLACES[lang].length);
    // a quote stands on the event's page (strom checks it against the page it read)
    for (const e of h.events) for (const q of e.quotes) assert.ok(`${e.title}. ${e.quotes.join(". ")}.`.includes(q));
    // without the source of the finding, no finding
    assert.equal(historyCommands(lang, undefined).filter((c) => c[1] === "local").length, 0);
    // Polish: its own text of the finding (strom has no --text-pl)
    const local = cmds.find((c) => c[1] === "local")!;
    assert.equal(local.includes("--text"), lang === "pl");
  });
}

test("the local finding stands in the baptism register of its year", () => {
  const list = { sources: [{ id: "S1", title: "Baptism 1931", kind: "baptism" }, { id: "S2", title: "Marriage 1898", kind: "marriage" }, { id: "S3", title: "Baptism 1898", kind: "baptism" }] };
  assert.equal(localSource("en", list), "S3");
  assert.equal(localSource("en", list.sources), "S3");
  assert.equal(localSource("en", { sources: [] }), undefined);
});

test("a cached page holds its moment and its words (strom's page cache)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "demo-history-"));
  try {
    const at = new Date("2026-11-30T10:00:00Z");
    cachePage(dir, "https://x.example/a", "A", "en", "A. one quote.", at);
    const [file] = fs.readdirSync(path.join(dir, "history", "pages"));
    const [head, body] = zlib.gunzipSync(fs.readFileSync(path.join(dir, "history", "pages", file!))).toString("utf8").split("\n");
    const meta = JSON.parse(head!) as { url: string; at: string };
    assert.equal(meta.url, "https://x.example/a");
    assert.equal(meta.at, at.toISOString());
    assert.equal(body, "A. one quote.");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the sample's history: switched on by the person first, its commands in time order between from and to", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "demo-history-"));
  try {
    const log: string[] = [];
    const times: number[] = [];
    const n = addHistory({
      lang: "cs",
      strom: (...a) => {
        log.push(a.join(" "));
        if (a[0] === "source") return { sources: [{ id: "S7", title: "Křest 1898", kind: "baptism" }] };
        if (a[0] === "config") return { value: dir };
        return {};
      },
      personSets: (key) => log.push(`person ${key}`),
      at: (m) => times.push(m),
      moment: (m) => new Date(Date.UTC(2026, 10, 30) - m * 60_000),
      from: 80, to: 57,
    });
    assert.deepEqual(log.slice(1, 3), ["person experiments.history", "person experiments.placeHistory"]);
    assert.ok(log.some((l) => l.startsWith("history local --source S7")));
    assert.equal(log.filter((l) => l.startsWith("history ")).length, n);
    assert.ok(times.every((t, i) => t <= 80 && t > 57 && (i === 0 || t < times[i - 1]!)), times.join(" "));
    assert.equal(fs.readdirSync(path.join(dir, "history", "pages")).length, history("cs").events.length);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
