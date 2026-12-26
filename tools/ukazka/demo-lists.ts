// What the sample has for the slideshow (Strom 3.42, spec 056 U16), the automatic lists (spec 202) and the lists for the
// recipients of a gift (spec 203), beside what build-family.ts and demo-houses.ts give: a family photo with its people
// (FAMILY_PHOTO, drawn by gen-portraits.mjs --group), one automatic list of houses, one of materials, and a fixed list
// of houses for recipients with its note. Everything is invented.
//
// family-ged.ts adds them (addSampleLists) to the family it writes for the research: the lists go in the app's own
// records of the GEDCOM. The frames on the photo are in no GEDCOM: build-demo.ts writes them into the research
// (photoFrames), as the app does when the person draws them.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Attachment, PersonId, PersonList, StromData } from "../../src/types.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export type ListsLang = "cs" | "en" | "de" | "pl";

/** The family photo: its size, its date and where each head is (pixels; the drawing and the frames go by it). */
export const FAMILY_PHOTO = {
  file: path.join(HERE, "photos", "family.jpg"),
  /** The name it has in the tree and in the research. */
  name: "family-1953.jpg",
  /** Anna is 22, her brother 25, her sister 18, their parents 55 and 50. */
  date: "1953",
  width: 1200,
  height: 440,
  heads: {
    karel: { x: 170, y: 50, w: 150, h: 190 },
    anna: { x: 525, y: 40, w: 150, h: 190 },
    vera: { x: 880, y: 60, w: 150, h: 190 },
    josef: { x: 345, y: 170, w: 160, h: 203 },
    marie: { x: 700, y: 178, w: 160, h: 203 },
  } as Record<string, { x: number; y: number; w: number; h: number }>,
};

/** The lists' ids: the same in every build (and in every language: each sample is a tree of its own). */
export const LIST_IDS = { houses: "list-sample-houses", media: "list-sample-media", gift: "list-sample-gift" } as const;

interface ListsText {
  photo: string;
  houses: string;
  media: string;
  gift: string;
  giftNote: string;
  mill: string;
  bride: string;
}
export const LISTS_TEXT: Record<ListsLang, ListsText> = {
  cs: {
    photo: "Rodina u mlýna, 1953",
    houses: "Domy rodu",
    media: "Fotografie a matriky rodu",
    gift: "Domy, které stojí za vidění",
    giftNote: "Dvě místa v jedné vsi, kde rodinný příběh začal.",
    mill: "Mlýn, který v rodině přecházel z otce na syna.",
    bride: "Dům, odkud přišla nevěsta v roce 1924.",
  },
  en: {
    photo: "The family by the mill, 1953",
    houses: "Houses of the family line",
    media: "Photos and records of the family line",
    gift: "Houses worth seeing",
    giftNote: "Two places in one village where the family story began.",
    mill: "The mill that passed from father to son.",
    bride: "The house the bride came from in 1924.",
  },
  de: {
    photo: "Die Familie an der Mühle, 1953",
    houses: "Häuser der Familienlinie",
    media: "Fotos und Kirchenbücher der Familienlinie",
    gift: "Sehenswerte Häuser",
    giftNote: "Zwei Orte in einem Dorf, an denen die Familiengeschichte begann.",
    mill: "Die Mühle, die vom Vater auf den Sohn überging.",
    bride: "Das Haus, aus dem 1924 die Braut kam.",
  },
  pl: {
    photo: "Rodzina przy młynie, 1953",
    houses: "Domy rodu",
    media: "Fotografie i metryki rodu",
    gift: "Domy warte zobaczenia",
    giftNote: "Dwa miejsca w jednej wsi, gdzie zaczęła się historia rodziny.",
    mill: "Młyn, który przechodził z ojca na syna.",
    bride: "Dom, z którego w 1924 roku przyszła panna młoda.",
  },
};

/** What of the app the lists need (src/ is imported through tsx, so the caller hands it on). */
export interface ListsApp {
  lineageIndexOf: typeof import("../../src/person-lists.ts").lineageIndexOf;
  rodOf: typeof import("../../src/lineage.ts").rodOf;
  withRuleSet: typeof import("../../src/item-list-rules.ts").withRuleSet;
  collectHouses: typeof import("../../src/houses.ts").collectHouses;
  houseIdOf: typeof import("../../src/houses.ts").houseIdOf;
  houseItem: typeof import("../../src/item-lists.ts").houseItem;
}

/** The people of the family photo, by their key in FAMILY (family-data.ts). */
export const PHOTO_PEOPLE = Object.keys(FAMILY_PHOTO.heads);
const pid = (key: string) => `fam_${key}` as PersonId;

/** The family with its photo and its three lists; `at`: when they were made (ISO), `lang`: their texts. */
export function addSampleLists(data: StromData, lang: ListsLang, at: string, app: ListsApp): void {
  const T = LISTS_TEXT[lang];
  const jpeg = fs.readFileSync(FAMILY_PHOTO.file);
  const photo: Attachment = {
    id: "att_familyphoto",
    name: FAMILY_PHOTO.name,
    mimeType: "image/jpeg",
    dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
    sizeBytes: jpeg.length,
    title: T.photo,
    kind: "photo",
    date: FAMILY_PHOTO.date,
    places: PHOTO_PEOPLE.map((key) => ({ personId: pid(key) })),
  };
  data.media = { ...data.media, [photo.id]: photo };

  const index = app.lineageIndexOf(data);
  const rodId = app.rodOf(index, pid("josef"));
  const rod = rodId ? index.rods.get(rodId) : undefined;
  if (!rodId || !rod) throw new Error("demo-lists: no family line of josef");
  const line = { by: "rod", rodIds: [rodId], rodName: rod.surname } as const;
  const base = { dynamic: false, personIds: [], updated: at };
  const auto = (list: object, cond: object) =>
    app.withRuleSet(index, list as never, { v: 1, root: { t: "group", op: "all", items: [cond] }, auto: true } as never) as PersonList;
  const houses = auto({ ...base, id: LIST_IDS.houses, name: T.houses, kind: "houses", sort: "place", houses: [] }, { t: "cond", c: "hPeople", p: { ...line } });
  const media = auto({ ...base, id: LIST_IDS.media, name: T.media, kind: "media", sort: "date", media: [] }, { t: "cond", c: "mPeople", p: { ...line } });
  // its content till the app reads the research's files itself: the tree's own files of the line's people
  const ofLine = new Set<string>(rod.memberIds);
  media.media = Object.values(data.media)
    .filter((f) => f.places.some((x) => "personId" in x && ofLine.has(x.personId)))
    .map((f) => ({ att: f.id, name: f.title ?? f.name }));

  // the two houses of the home village, as the app names them: the mill and the bride's
  const home = data.persons[pid("josef")]!.birthPlace;
  const all = app.collectHouses(data);
  const house = (number: string, note: string) => {
    const h = all.find((x) => x.id === app.houseIdOf(home!, number));
    if (!h) throw new Error(`demo-lists: no house ${number} in ${home}`);
    return { ...app.houseItem(h), note };
  };
  const gift = {
    ...base,
    id: LIST_IDS.gift,
    name: T.gift,
    kind: "houses",
    sort: "manual",
    houses: [house("12", T.mill), house("31", T.bride)],
    alert: { on: true, symbol: { t: "emoji", v: "🏠" }, preset: "house", note: T.giftNote, where: { card: false, table: false }, gift: true },
  } as unknown as PersonList;
  data.personLists = [...(data.personLists ?? []), houses, media, gift];
}

/** The frames of the family photo as `strom input regions … --set` takes them: each head with the research's person. */
export function photoFrames(P: Record<string, string | undefined>): object[] {
  const f = (n: number) => Math.round(n * 10000) / 10000;
  return PHOTO_PEOPLE.map((key) => {
    const { x, y, w, h } = FAMILY_PHOTO.heads[key]!;
    if (!P[key]) throw new Error(`demo-lists: no ${key} in the research`);
    return {
      id: `r${key}1953`, kind: "person", part: "head", personId: P[key],
      x: f(x / FAMILY_PHOTO.width), y: f(y / FAMILY_PHOTO.height), w: f(w / FAMILY_PHOTO.width), h: f(h / FAMILY_PHOTO.height),
    };
  });
}
