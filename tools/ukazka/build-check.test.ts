// The checks of the built sample (build-check.ts, app-version.ts). Run: node --test tools/ukazka/build-check.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PACKAGE_VERSION } from "./app-version.ts";
import { betaMarks, packageNames, saidSize, saidSizeOff } from "./build-check.ts";

/** A package with one file and a history in which `old` was the file's text before. */
function packOf(dir: string, text: string, old: string): string {
  const src = path.join(dir, "src");
  fs.mkdirSync(path.join(src, "inputs"), { recursive: true });
  const git = (...a: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", ...a], { cwd: src, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  git("init", "-q");
  for (const t of [old, text]) {
    fs.writeFileSync(path.join(src, "inputs", "family.ged"), t);
    git("add", "-A");
    git("commit", "-q", "-m", "x");
  }
  const zip = path.join(dir, "p.strom");
  assert.equal(spawnSync("zip", ["-q", "-r", zip, "."], { cwd: src }).status, 0);
  return zip;
}

test("a beta's number inside the package is found, in a file and in the history", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ukazka-check-"));
  try {
    const marks = betaMarks(["3.42.0", "1.47.0"]);
    fs.mkdirSync(path.join(dir, "a"));
    fs.mkdirSync(path.join(dir, "b"));
    assert.deepEqual(packageNames(packOf(path.join(dir, "a"), "2 VERS 3.42.0-beta.12\n", "0 HEAD\n"), marks), ["history of .: -beta.", "inputs/family.ged: -beta."].sort());
    assert.deepEqual(packageNames(packOf(path.join(dir, "b"), "2 VERS 3.42.0\n", "0 HEAD\n"), marks), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a sample of a beta may name it", () => {
  assert.deepEqual(betaMarks(["3.42.0", "1.47.0"]), ["-beta."]);
  assert.deepEqual(betaMarks(["3.43.0-beta.1", "1.47.0"]), []);
});

test("the size the app says is held to the built files", () => {
  assert.match(saidSizeOff(270_000, [1_859_081, 1_897_818]), /1897818/);
  assert.equal(saidSizeOff(1_900_000, [1_859_081, 1_897_818]), "");
  assert.equal(saidSizeOff(1_900_000, []), "");
  assert.ok(saidSize() > 1_000_000);
});

test("the app's modules write package.json's version, whatever the constant in src/version.ts", async () => {
  const { APP_VERSION } = await import("../../src/version.ts");
  assert.equal(APP_VERSION, PACKAGE_VERSION);
  // family-ged.ts takes it before anything of src/.
  const imports = [...fs.readFileSync(new URL("./family-ged.ts", import.meta.url), "utf8").matchAll(/^import .*?"(\.[^"]+)";$/gm)].map((m) => m[1]);
  assert.equal(imports[0], "./app-version.ts");
});
