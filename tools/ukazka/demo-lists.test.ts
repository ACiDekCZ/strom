// The sample's family photo and lists (demo-lists.ts): what the slideshow, the automatic lists and a gift have to show.
// Run: node --test tools/ukazka/demo-lists.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";
import type { PersonId, StromData } from "../../src/types.ts";
import { FAMILY, TEXT } from "./family-data.ts";
import { SAMPLE_AS_OF } from "./sample.ts";
import { addSampleLists, FAMILY_PHOTO, LIST_IDS, LISTS_TEXT, PHOTO_PEOPLE, photoFrames } from "./demo-lists.ts";

register();
const { migrateData } = (await import("../../src/data.ts")) as typeof import("../../src/data.ts");
const { lineageIndexOf } = (await import("../../src/person-lists.ts")) as typeof import("../../src/person-lists.ts");
const { sanitizePersonLists } = (await import("../../src/person-lists-data.ts")) as typeof import("../../src/person-lists-data.ts");
const { rodOf } = (await import("../../src/lineage.ts")) as typeof import("../../src/lineage.ts");
const { withRuleSet } = (await import("../../src/item-list-rules.ts")) as typeof import("../../src/item-list-rules.ts");
const { collectHouses, houseIdOf } = (await import("../../src/houses.ts")) as typeof import("../../src/houses.ts");
const { houseItem } = (await import("../../src/item-lists.ts")) as typeof import("../../src/item-lists.ts");
const { exportToGedcom } = (await import("../../src/ged-exporter.ts")) as typeof import("../../src/ged-exporter.ts");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LANGS = ["cs", "en", "de", "pl"] as const;

function familyOf(lang: string): StromData {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "demo-lists-"));
  try {
    const r = spawnSync(process.execPath, [path.join(HERE, "build-family.ts"), lang, dir], { encoding: "utf8", env: { ...process.env, SHOWCASE_SAMPLE: "1" } });
    assert.equal(r.status, 0, r.stderr);
    return migrateData(JSON.parse(fs.readFileSync(path.join(dir, "family-photos.json"), "utf8")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("the family photo: drawn at its size, each head inside it and of a person of the family", () => {
  const jpeg = fs.readFileSync(FAMILY_PHOTO.file);
  assert.deepEqual([...jpeg.subarray(0, 2)], [0xff, 0xd8]);
  const frames = photoFrames(Object.fromEntries(PHOTO_PEOPLE.map((k, i) => [k, `P${i + 1}`]))) as { id: string; x: number; y: number; w: number; h: number }[];
  assert.equal(frames.length, 5);
  assert.equal(new Set(frames.map((f) => f.id)).size, 5);
  for (const f of frames) assert.ok(f.x >= 0 && f.y >= 0 && f.w > 0 && f.h > 0 && f.x + f.w <= 1 && f.y + f.h <= 1, JSON.stringify(f));
  for (const key of PHOTO_PEOPLE) assert.ok(FAMILY[key], key);
  assert.throws(() => photoFrames({}), /no karel/);
});

for (const lang of LANGS) {
  test(`${lang}: two automatic lists with something in them, one list of houses for recipients with its note`, () => {
    const data = familyOf(lang);
    addSampleLists(data, lang, SAMPLE_AS_OF, { lineageIndexOf, rodOf, withRuleSet, collectHouses, houseIdOf, houseItem });
    const lists = sanitizePersonLists(data.personLists) ?? [];
    const by = Object.fromEntries(lists.map((l) => [l.id, l]));
    const [houses, media, gift] = [by[LIST_IDS.houses]!, by[LIST_IDS.media]!, by[LIST_IDS.gift]!];
    assert.equal(houses.custom?.auto, true);
    assert.ok(houses.houses!.length >= 2);
    assert.equal(media.custom?.auto, true);
    assert.ok(media.media!.some((f) => f.att === "att_familyphoto") && media.media!.length > 5);
    assert.equal(gift.custom, undefined);
    assert.equal(gift.houses!.length, 2);
    assert.ok(gift.houses!.every((h) => h.note));
    assert.equal(gift.alert?.gift, true);
    assert.equal(gift.alert?.note, LISTS_TEXT[lang].giftNote);
    // the photo is the five people's, and the file carries all of it
    assert.deepEqual(data.media!.att_familyphoto!.places.map((p) => ("personId" in p ? p.personId : "")), PHOTO_PEOPLE.map((k) => `fam_${k}` as PersonId));
    const { content } = exportToGedcom(data, undefined, { research: { id: "sample" }, appRecords: true });
    assert.equal(content.match(/^0 @L\d+@ _STROM_LIST$/gm)?.length, 3);
    assert.ok(content.includes(FAMILY_PHOTO.name));
    // a story said to be done; the drafts are the research's (build-demo.ts: Anna's, demo-houses.ts: the mill's)
    assert.equal(data.persons["fam_josef" as PersonId]!.story?.status, "final");
    for (const text of Object.values(LISTS_TEXT[lang])) assert.ok(text.trim());
    assert.ok(TEXT[lang].names.josef);
  });
}
