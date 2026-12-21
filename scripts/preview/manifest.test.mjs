/**
 * manifest.test.mjs
 *
 * Unit tests for the preview manifest route validator in manifest.mjs.
 * These cover the fail-open path where a generated route deleted from
 * docs.json was previously skipped by the preview tests instead of
 * failing the required preview job.
 *
 * Run:
 *   node --test scripts/preview/manifest.test.mjs
 * or via the package.json script:
 *   pnpm run test:preview-manifest
 */
import test from "node:test";
import assert from "node:assert/strict";
import { assertManifestRoutes, collectManifestRouteIssues, navigationRoutes } from "./manifest.mjs";

function baseManifest() {
  return {
    routes: {
      introduction: { title: "Introduction", tab: "Documentation", group: "Overview", unlisted: false, anchors: [], generated: [], href: "/introduction" },
      "contracts/stellar": { title: "Stellar", tab: "Documentation", group: "Contracts", unlisted: false, anchors: [], generated: ["stellar-reference"], href: "/contracts/stellar" },
      "reference/contract-registry": { title: "Contract registry", tab: "Documentation", group: "Reference", unlisted: false, anchors: [], generated: [], href: "/reference/contract-registry" },
    },
    tabs: [
      {
        tab: "Documentation",
        firstRoute: "introduction",
        groups: [
          { group: "Overview", pages: [{ route: "introduction", title: "Introduction" }] },
          { group: "Contracts", pages: [{ route: "contracts/stellar", title: "Stellar" }] },
          { group: "Reference", pages: [{ route: "reference/contract-registry", title: "Contract registry" }] },
        ],
      },
    ],
    representatives: [
      { tab: "Documentation", group: "Overview", route: "introduction" },
      { tab: "Documentation", group: "Contracts", route: "contracts/stellar" },
      { tab: "Documentation", group: "Reference", route: "reference/contract-registry" },
    ],
    generatedFamilies: [
      { family: "stellar-contract-reference", route: "contracts/stellar", marker: "stellar-reference", expectText: "Generated contract reference", description: "test family" },
      { family: "contract-registry", route: "reference/contract-registry", expectText: "Stellar Testnet", description: "test family" },
    ],
  };
}

function removeFromNavigation(manifest, route) {
  for (const tab of manifest.tabs) {
    for (const group of tab.groups) group.pages = group.pages.filter((page) => page.route !== route);
  }
}

test("accepts a manifest where every generated and representative route is listed once", () => {
  const manifest = baseManifest();
  assert.deepEqual(collectManifestRouteIssues(manifest), []);
  assert.equal(assertManifestRoutes(manifest), manifest);
  assert.deepEqual(navigationRoutes(manifest), ["introduction", "contracts/stellar", "reference/contract-registry"]);
});

test("missing generated route in docs.json navigation fails naming the family and expected path", () => {
  const manifest = baseManifest();
  // Deleting the route from docs.json leaves the page on disk, so the
  // preview build renders it only as an unlisted page.
  removeFromNavigation(manifest, "contracts/stellar");
  manifest.routes["contracts/stellar"].unlisted = true;
  manifest.representatives = manifest.representatives.filter((rep) => rep.route !== "contracts/stellar");

  const issues = collectManifestRouteIssues(manifest);
  assert.ok(
    issues.some((issue) => issue.includes('Generated family "stellar-contract-reference" route "contracts/stellar" is missing from docs.json navigation (expected path "/contracts/stellar")')),
    issues.join("\n"),
  );
  assert.throws(() => assertManifestRoutes(manifest), /stellar-contract-reference.*contracts\/stellar/);
});

test("generated route missing from manifest routes fails naming the family and expected path", () => {
  const manifest = baseManifest();
  removeFromNavigation(manifest, "contracts/stellar");
  delete manifest.routes["contracts/stellar"];
  manifest.representatives = manifest.representatives.filter((rep) => rep.route !== "contracts/stellar");

  assert.throws(
    () => assertManifestRoutes(manifest),
    /Generated family "stellar-contract-reference" route "contracts\/stellar" is missing from the preview manifest routes \(expected path "\/contracts\/stellar"\)/,
  );
});

test("duplicate generated route in navigation fails naming the family and expected path", () => {
  const manifest = baseManifest();
  manifest.tabs[0].groups[1].pages.push({ route: "contracts/stellar", title: "Stellar" });

  const issues = collectManifestRouteIssues(manifest);
  assert.ok(
    issues.some((issue) => issue.includes('Generated family "stellar-contract-reference" route "contracts/stellar" appears 2 times in docs.json navigation (expected path "/contracts/stellar" exactly once)')),
    issues.join("\n"),
  );
  assert.throws(() => assertManifestRoutes(manifest), /exactly once/);
});

test("duplicate generated family definition fails", () => {
  const manifest = baseManifest();
  manifest.generatedFamilies.push({ ...manifest.generatedFamilies[0] });

  assert.throws(() => assertManifestRoutes(manifest), /Generated family "stellar-contract-reference" is defined 2 times/);
});

test("two generated families sharing one route fail", () => {
  const manifest = baseManifest();
  manifest.generatedFamilies.push({ family: "alias", route: "contracts/stellar", expectText: "x", description: "test" });

  assert.throws(() => assertManifestRoutes(manifest), /Generated family route "contracts\/stellar" is assigned to 2 generated families/);
});

test("generated family without a route fails naming the family", () => {
  const manifest = baseManifest();
  manifest.generatedFamilies.push({ family: "routeless", expectText: "x", description: "test" });

  assert.throws(() => assertManifestRoutes(manifest), /Generated family "routeless" has no route/);
});

test("unlisted generated route fails even when a navigation entry exists", () => {
  const manifest = baseManifest();
  manifest.routes["contracts/stellar"].unlisted = true;

  assert.throws(
    () => assertManifestRoutes(manifest),
    /Generated family "stellar-contract-reference" route "contracts\/stellar" is marked unlisted/,
  );
});

test("missing representative route fails naming the route, group, and tab", () => {
  const manifest = baseManifest();
  removeFromNavigation(manifest, "introduction");

  const issues = collectManifestRouteIssues(manifest);
  assert.ok(
    issues.some((issue) => issue.includes('Representative route "introduction" for group "Overview" in tab "Documentation" is missing from docs.json navigation (expected path "/introduction")')),
    issues.join("\n"),
  );
});

test("duplicate representative fails", () => {
  const manifest = baseManifest();
  manifest.representatives.push({ ...manifest.representatives[0] });

  assert.throws(() => assertManifestRoutes(manifest), /Representative route "introduction" appears 2 times/);
});

test("empty generated family and representative lists fail instead of silently registering no tests", () => {
  const manifest = baseManifest();
  manifest.generatedFamilies = [];
  manifest.representatives = [];

  const issues = collectManifestRouteIssues(manifest);
  assert.ok(issues.some((issue) => issue.includes("no generated families")), issues.join("\n"));
  assert.ok(issues.some((issue) => issue.includes("no representative routes")), issues.join("\n"));
});
