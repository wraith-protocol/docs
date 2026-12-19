import { expect, test } from "@playwright/test";
import { assertPreviewManifest, loadManifest, validatePreviewManifest } from "./preview.js";
import type { PreviewManifest } from "./preview.js";

function cloneManifest(manifest: PreviewManifest): PreviewManifest {
  return JSON.parse(JSON.stringify(manifest)) as PreviewManifest;
}

test.describe("preview manifest validation", () => {
  const realManifest = loadManifest();

  test("shipped preview manifest passes validation", () => {
    expect(validatePreviewManifest(realManifest)).toEqual([]);
    expect(() => assertPreviewManifest(realManifest)).not.toThrow();
  });

  test("fails naming family and expected path when a generated route is deleted from routes", () => {
    const mutated = cloneManifest(realManifest);
    const target = mutated.generatedFamilies[0];
    delete mutated.routes[target.route];

    const failures = validatePreviewManifest(mutated);
    expect(failures.length).toBeGreaterThan(0);
    expect(
      failures.some((msg) => msg.includes(target.family) && msg.includes(target.route)),
      `Expected failure to name family "${target.family}" and path "${target.route}", got:\n${failures.join("\n")}`,
    ).toBe(true);
    expect(() => assertPreviewManifest(mutated)).toThrow(
      new RegExp(`${target.family}.*${target.route.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
    );
  });

  test("fails naming family and expected path when a generated route is unlisted from docs.json", () => {
    const mutated = cloneManifest(realManifest);
    const target = mutated.generatedFamilies[0];
    mutated.routes[target.route].unlisted = true;

    const failures = validatePreviewManifest(mutated);
    expect(
      failures.some((msg) => msg.includes(target.family) && msg.includes(target.route)),
    ).toBe(true);
  });

  test("fails when a generated route is duplicated across generatedFamilies", () => {
    const mutated = cloneManifest(realManifest);
    const first = mutated.generatedFamilies[0];
    mutated.generatedFamilies.push({
      ...first,
      family: `${first.family}-duplicate`,
    });

    const failures = validatePreviewManifest(mutated);
    expect(
      failures.some(
        (msg) =>
          msg.toLowerCase().includes("duplicate") &&
          msg.includes(`${first.family}-duplicate`) &&
          msg.includes(first.route),
      ),
    ).toBe(true);
  });

  test("fails when a representative route is missing or unlisted", () => {
    const mutated = cloneManifest(realManifest);
    const rep = mutated.representatives[0];
    delete mutated.routes[rep.route];

    const failures = validatePreviewManifest(mutated);
    expect(
      failures.some((msg) => msg.includes(rep.group) && msg.includes(rep.route)),
    ).toBe(true);
  });

  test("fails when a route is duplicated in docs.json tabs navigation", () => {
    const mutated = cloneManifest(realManifest);
    const firstGroup = mutated.tabs[0].groups[0];
    const firstPage = firstGroup.pages[0];
    firstGroup.pages.push({ ...firstPage });

    const failures = validatePreviewManifest(mutated);
    expect(
      failures.some((msg) => msg.toLowerCase().includes("duplicate") && msg.includes(firstPage.route)),
    ).toBe(true);
  });
});
