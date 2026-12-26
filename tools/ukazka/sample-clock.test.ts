// The order of time in the sample research (sample-clock.ts). Run: node --test tools/ukazka/sample-clock.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { SAMPLE_TAIL, SampleClock, checkThenPack, gedAtMoment, recentAtMoment, suggestAtMoment } from "./sample-clock.ts";

const NOW = Date.parse("2026-11-01T09:00:00.000Z");

/** The generator's way: at(minutes) sets the clock, each command moves it 1.5 minutes on (build-demo.ts). */
function replay(clock: SampleClock, plan: (number | "cmd")[], runMs = 800): number[] {
  let minutes = 0;
  const moments: number[] = [];
  for (const step of plan) {
    if (step !== "cmd") {
      minutes = step;
      continue;
    }
    const at = clock.next(minutes);
    moments.push(at);
    clock.ran(at, runMs);
    minutes = Math.max(minutes - 1.5, 0);
  }
  return moments;
}

test("R1: `task sent` at(34) after a session of ten commands from at(38) comes after the session, not before it", () => {
  const clock = new SampleClock(NOW);
  const moments = replay(clock, [38, ...Array<"cmd">(10).fill("cmd"), 34, "cmd", 30, "cmd", "cmd"]);
  for (let i = 1; i < moments.length; i++) assert.ok(moments[i]! > moments[i - 1]! + 800, `command ${i} at ${new Date(moments[i]!).toISOString()}`);
  // the session's last command ran at 24.5 minutes before now; `task sent` after its end, not at 34 minutes before
  assert.equal(moments[10], NOW - 24.5 * 60_000 + 800 + 1000);
  assert.equal(clock.moved, 3);
});

test("a command is never dated before the end of a slow one before it (3 s apart, one ran 5 s)", () => {
  const clock = new SampleClock(NOW);
  const a = clock.next(15.4);
  clock.ran(a, 5000);
  const b = clock.next(15.35);
  assert.equal(b, a + 6000);
});

test("moments in order stay as the generator set them", () => {
  const clock = new SampleClock(NOW);
  const moments = replay(clock, [120, "cmd", "cmd", 60, "cmd", 14, "cmd", 6, "cmd", 2, "cmd"]);
  assert.deepEqual(moments.map((m) => (NOW - m) / 60_000), [120, 118.5, 60, 14, 6, 2]);
  assert.equal(clock.moved, 0);
});

/** The sample's end as build-demo.ts runs it: the last session closed at 4.5 minutes, then the tail, each command slow. */
function tail(minutes: { inbox: number; sync: number; frames: number; export: number }): SampleClock {
  const clock = new SampleClock(NOW);
  const run = (m: number, ms: number) => {
    const at = clock.next(m);
    clock.ran(at, ms);
  };
  run(4.5, 2_000); // session close
  run(minutes.inbox, 90_000); // media add --inbox: its images, on a busy computer (1129: about 90 s)
  run(minutes.inbox - 1.5, 3_000); // person list
  run(minutes.sync, 30_000); // sync of the family (349 changes)
  run(minutes.frames, 3_000); // input regions: the people on the family photo
  run(minutes.export, 3_000); // export gedcom: writes its own time into the file (_STROM_ASOF)
  return clock;
}

test("1129: the sample's tail ends before its moment even when its commands are slow; an export at the moment does not", () => {
  assert.equal(tail(SAMPLE_TAIL).overrun(), 0);
  // the old tail (media add at 2, sync at 1.2, the export at the moment itself): the file's time after the moment
  assert.ok(tail({ inbox: 2, sync: 1.2, frames: 0.6, export: 0 }).overrun() > 0);
  // and even quick commands overran with an export at the moment: it ends a moment after it
  const quick = new SampleClock(NOW);
  quick.ran(quick.next(0), 2_000);
  assert.equal(quick.overrun(), 2_000);
});

test("the build packs only a research strom checks: check first, its error stops the pack", () => {
  const calls: string[] = [];
  checkThenPack((...a) => calls.push(a.join(" ")), "out.zip");
  assert.deepEqual(calls, ["check", "pack --out out.zip"]);

  const refused: string[] = [];
  const strom = (...a: string[]) => {
    refused.push(a[0]!);
    if (a[0] === "check") throw new Error("strom check → 1: record was edited outside strom");
  };
  assert.throws(() => checkThenPack(strom, "out.zip"), /edited outside strom/);
  assert.deepEqual(refused, ["check"]);
});

test("1203: the bridge's day summary 0.575 s after the moment is the moment's own and the day before it", () => {
  const asOf = "2026-11-01T09:00:00.000Z";
  const late = { hours: 24, since: "2026-10-31T09:00:00.575Z", at: "2026-11-01T09:00:00.575Z", commits: 204, persons: { added: 48 } };
  assert.deepEqual(recentAtMoment(late, asOf), { ...late, since: "2026-10-31T09:00:00.000Z", at: asOf });
  // at or before the moment, or no summary: unchanged
  const onTime = { ...late, at: asOf, since: "2026-10-31T09:00:00.000Z" };
  assert.equal(recentAtMoment(onTime, asOf), onTime);
  assert.equal(recentAtMoment(null, asOf), null);
  // a summary of another span keeps it
  assert.equal(recentAtMoment({ hours: 6, at: "2026-11-01T09:00:01.000Z" }, asOf).since, "2026-11-01T03:00:00.000Z");
});

test("1213: the suggestions of new lines 0.737 s after the moment are the moment's, the rest of them as it was", () => {
  const asOf = "2026-11-01T09:00:00.000Z";
  const late = { at: "2026-11-01T09:00:00.737Z", head: "44e45a4c", rev: "f002593aa711", items: [{ id: "S-B-P0023" }] };
  assert.deepEqual(suggestAtMoment(late, asOf), { ...late, at: asOf });
  const onTime = { ...late, at: "2026-11-01T08:59:59.000Z" };
  assert.equal(suggestAtMoment(onTime, asOf), onTime);
  assert.equal(suggestAtMoment(null, asOf), null);
});

test("gedAtMoment: the export's time a few seconds after the moment is the moment; on time or far later it stays", () => {
  const asOf = "2026-11-01T09:00:00.000Z";
  const ged = (t: string) => `0 HEAD\n1 SOUR STROM_RESEARCH\n1 _STROM_TREE 943fce29\n1 _STROM_ASOF ${t}\n1 GEDC\n0 TRLR\n`;
  assert.equal(gedAtMoment(ged("2026-11-01T09:00:01Z"), asOf), ged("2026-11-01T09:00:00Z"));
  assert.equal(gedAtMoment(ged("2026-11-01T09:00:00Z"), asOf), ged("2026-11-01T09:00:00Z"));
  assert.equal(gedAtMoment(ged("2026-11-01T08:59:58Z"), asOf), ged("2026-11-01T08:59:58Z"));
  assert.equal(gedAtMoment(ged("2026-11-01T09:05:00Z"), asOf), ged("2026-11-01T09:05:00Z"));
  // only the header's line, not a note that quotes one
  const quoted = `${ged("2026-11-01T09:00:01Z")}2 NOTE 1 _STROM_ASOF 2026-11-01T09:00:01Z\n`;
  assert.match(gedAtMoment(quoted, asOf), /_STROM_ASOF 2026-11-01T09:00:00Z\n1 GEDC[\s\S]*NOTE 1 _STROM_ASOF 2026-11-01T09:00:01Z/);
});
