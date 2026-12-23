import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { assertPreviewManifest, validatePreviewManifest } from "./manifest.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");

function sampleManifest() {
  return {
    routes: {
      introduction: { title: "Intro", tab: "Docs", group: "Start", unlisted: false, anchors: [], generated: [], href: "/introduction" },
      "reference/stellar-contracts": {
        title: "Stellar Contracts",
        tab: "Reference",
        group: "Contracts",
        unlisted: false,
        anchors: [],
        generated: ["stellar-contracts"],
        href: "/reference/stellar-contracts",
      },
    },
    tabs: [
      { tab: "Docs", firstRoute: "introduction", groups: [{ group: "Start", pages: [{ route: "introduction", title: "Intro" }] }] },
      {
        tab: "Reference",
        firstRoute: "reference/stellar-contracts",
        groups: [{ group: "Contracts", pages: [{ route: "reference/stellar-contracts", title: "Stellar Contracts" }] }],
      },
    ],
    representatives: [
      { tab: "Docs", group: "Start", route: "introduction" },
      { tab: "Reference", group: "Contracts", route: "reference/stellar-contracts" },
    ],
    generatedFamilies: [
      {
        family: "stellar-reference",
        route: "reference/stellar-contracts",
        marker: "stellar-contracts",
        expectText: "Stellar",
        description: "Stellar contract reference",
      },
    ],
  };
}

test("valid manifest passes without failures", () => {
  const manifest = sampleManifest();
  assert.deepEqual(validatePreviewManifest(manifest), []);
  assert.doesNotThrow(() => assertPreviewManifest(manifest));
});

test("missing generated route fails naming family and expected path", () => {
  const manifest = sampleManifest();
  delete manifest.routes["reference/stellar-contracts"];
  const failures = validatePreviewManifest(manifest);
  assert.ok(
    failures.some((msg) => msg.includes("stellar-reference") && msg.includes("reference/stellar-contracts")),
    `Unexpected failures: ${failures.join("; ")}`,
  );
  assert.throws(() => assertPreviewManifest(manifest), /stellar-reference.*reference\/stellar-contracts/);
});

test("unlisted generated route (deleted from docs.json) fails naming family and expected path", () => {
  const manifest = sampleManifest();
  manifest.routes["reference/stellar-contracts"].unlisted = true;
  const failures = validatePreviewManifest(manifest);
  assert.ok(
    failures.some((msg) => msg.includes("stellar-reference") && msg.includes("reference/stellar-contracts")),
  );
});

test("duplicate generated route fails naming duplicate family and path", () => {
  const manifest = sampleManifest();
  manifest.generatedFamilies.push({
    family: "stellar-reference-clone",
    route: "reference/stellar-contracts",
    expectText: "Stellar",
    description: "Duplicate",
  });
  const failures = validatePreviewManifest(manifest);
  assert.ok(
    failures.some(
      (msg) =>
        msg.toLowerCase().includes("duplicate") &&
        msg.includes("stellar-reference-clone") &&
        msg.includes("reference/stellar-contracts"),
    ),
  );
});

test("duplicate navigation route in docs.json tabs fails", () => {
  const manifest = sampleManifest();
  manifest.tabs[1].groups[0].pages.push({ route: "reference/stellar-contracts", title: "Dup" });
  const failures = validatePreviewManifest(manifest);
  assert.ok(
    failures.some((msg) => msg.toLowerCase().includes("duplicate") && msg.includes("reference/stellar-contracts")),
  );
});

test("navigation.spec.ts does not silently skip any route with test.skip", () => {
  const specSource = fs.readFileSync(path.join(repoRoot, "scripts", "preview", "tests", "navigation.spec.ts"), "utf8");
  assert.equal(specSource.includes("test.skip("), false, "navigation.spec.ts must not call test.skip()");
});
