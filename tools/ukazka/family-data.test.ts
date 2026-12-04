// The family of the shots (family-data.ts): the addresses of its houses make the same houses in every language.
// Run: node --test tools/ukazka/family-data.test.ts   (with STROM_CLI, as for build-demo.ts: also by the research's own import)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { register } from "tsx/esm/api";
import { FAMILY, TEXT, UNIONS } from "./family-data.ts";
import { HOUSE_MILL } from "./demo-houses.ts";

// the app's own key of a house (src/places.ts imports with .js, so through tsx)
register();
const { houseKey, houseIsStreet } = (await import("../../src/places.ts")) as typeof import("../../src/places.ts");

// the research's import of a fact's address (strom sync of the app's GEDCOM): the house as it keeps it
const importTs = process.env.STROM_CLI ? path.join(path.dirname(process.env.STROM_CLI), "core", "import.ts") : "";
const researchHouseOf = fs.existsSync(importTs)
  ? ((await import(pathToFileURL(importTs).href)) as { houseOf: (address: string) => string }).houseOf
  : undefined;

const LANGS = ["cs", "en", "de", "pl"] as const;

/** The words the events name as their address (Ev.house). */
const addressWords = [...new Set(Object.values(FAMILY).flatMap((p) => (p.events ?? []).map((e) => e.house).filter((h): h is string => !!h)))];

test("the family's addresses are the two houses of the home village", () => {
  assert.deepEqual(addressWords.sort(), ["house12", "house31"]);
});

for (const lang of LANGS) {
  const w = TEXT[lang].words;
  const houses: [string, string][] = [[w.house12!, HOUSE_MILL], [w.house31!, "31"]];

  // a street ("Mill Lane") or a number with a marker the research's import does not take off ("dom nr 31") would be a
  // house of its own beside the mill the demo research writes as "12" (demo-houses.ts): the sample's Houses window
  // showed them (1127)
  test(`${lang}: the address of the mill is its number ${HOUSE_MILL} and of the bride's house no. 31, no street`, () => {
    for (const [word, number] of houses) {
      assert.equal(houseKey(word), number, word);
      assert.equal(houseIsStreet(word), false, word);
      // the forms the research's import reads as the number alone (src/core/import.ts houseOf)
      assert.match(word, /^(?:čp\. |Haus Nr\. |No\. )?\d+$/u, word);
    }
  });

  test(`${lang}: the research's import keeps the house as its number`, { skip: researchHouseOf ? false : "no STROM_CLI" }, () => {
    for (const [word, number] of houses) assert.equal(researchHouseOf!(word), number, word);
  });
}

// Search of the tree (Strom 3.36, spec 165): the same texts to find in every language, a story beside the demo's two
test("every language has the same notes and stories, each story with a title and paragraphs", () => {
  const keys = (lang: (typeof LANGS)[number]) => [Object.keys(TEXT[lang].notes).sort(), Object.keys(TEXT[lang].stories).sort()];
  for (const lang of LANGS) {
    assert.deepEqual(keys(lang), keys("cs"), lang);
    for (const [key, s] of Object.entries(TEXT[lang].stories)) {
      assert.ok(FAMILY[key], `${lang}: no person ${key}`);
      assert.ok(s.title && s.text.split("\n\n").length >= 2, `${lang}: ${key}`);
    }
    for (const key of Object.keys(TEXT[lang].notes)) assert.ok(FAMILY[key], `${lang}: no person ${key}`);
  }
});

// A person's marriages in their order set by hand (Strom 3.34, spec 152): only someone with more than one
test("the order of marriages set by hand belongs to a person married more than once", () => {
  const manual = Object.entries(FAMILY).filter(([, p]) => p.marriageOrderManual).map(([k]) => k);
  assert.ok(manual.length > 0);
  for (const key of manual) assert.ok(UNIONS.filter((u) => u.a === key || u.b === key).length >= 2, key);
});
