import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  annotateRoute,
  expectHealthy,
  loadManifest,
  observe,
  openPreview,
} from "./preview.js";
import { assertManifestRoutes, collectManifestRouteIssues, navigationRoutes } from "../manifest.mjs";

const manifest = loadManifest();

function expectManifestRoutesForFamily(family: (typeof manifest.generatedFamilies)[number]) {
  const route = manifest.routes[family.route];
  expect(
    route,
    `Generated family "${family.family}" route "${family.route}" is missing from the preview manifest (expected path "/${family.route}" in docs.json navigation).`,
  ).toBeDefined();
  expect(
    route!.unlisted,
    `Generated family "${family.family}" route "${family.route}" is unlisted (expected path "/${family.route}" in docs.json navigation).`,
  ).not.toBe(true);
  expect(
    navigationRoutes(manifest).filter((entry) => entry === family.route).length,
    `Generated family "${family.family}" route "${family.route}" must appear exactly once in docs.json navigation (expected path "/${family.route}").`,
  ).toBe(1);
}

test.describe("preview manifest routes", () => {
  type ManifestClone = typeof manifest;

  function cloneManifest(): ManifestClone {
    return JSON.parse(JSON.stringify(manifest)) as ManifestClone;
  }

  function removeFromNavigation(clone: ManifestClone, route: string) {
    for (const tab of clone.tabs) {
      for (const group of tab.groups) group.pages = group.pages.filter((page) => page.route !== route);
    }
  }

  test("every generated family and representative route is in docs.json navigation", () => {
    expect(collectManifestRouteIssues(manifest)).toEqual([]);
    expect(() => assertManifestRoutes(manifest)).not.toThrow();
  });

  test("a missing generated route fails and names the family and expected path", () => {
    const family = manifest.generatedFamilies[0];
    const clone = cloneManifest();
    // Simulate deleting the route from docs.json while the page file stays
    // on disk: the build still renders it, but only as an unlisted page.
    removeFromNavigation(clone, family.route);
    if (clone.routes[family.route]) clone.routes[family.route].unlisted = true;

    expect(collectManifestRouteIssues(clone).join("\n")).toContain(
      `Generated family "${family.family}" route "${family.route}" is missing from docs.json navigation (expected path "/${family.route}")`,
    );
    expect(() => assertManifestRoutes(clone)).toThrow(
      new RegExp(`Generated family "${family.family}" route "${family.route}"`),
    );
  });

  test("a generated route missing from the manifest routes fails and names the family", () => {
    const family = manifest.generatedFamilies[0];
    const clone = cloneManifest();
    removeFromNavigation(clone, family.route);
    delete clone.routes[family.route];
    clone.representatives = clone.representatives.filter((rep) => rep.route !== family.route);

    expect(() => assertManifestRoutes(clone)).toThrow(
      new RegExp(`Generated family "${family.family}" route "${family.route}" is missing from the preview manifest routes`),
    );
  });

  test("a duplicate generated route fails and names the family and expected path", () => {
    const family = manifest.generatedFamilies[0];
    const clone = cloneManifest();
    for (const tab of clone.tabs) {
      for (const group of tab.groups) {
        const page = group.pages.find((entry) => entry.route === family.route);
        if (page) group.pages.push({ ...page });
      }
    }

    expect(collectManifestRouteIssues(clone).join("\n")).toContain(
      `Generated family "${family.family}" route "${family.route}" appears 2 times in docs.json navigation (expected path "/${family.route}" exactly once)`,
    );
    expect(() => assertManifestRoutes(clone)).toThrow(/exactly once/);
  });

  test("a duplicate generated family definition fails", () => {
    const family = manifest.generatedFamilies[0];
    const clone = cloneManifest();
    clone.generatedFamilies.push({ ...family });

    expect(() => assertManifestRoutes(clone)).toThrow(new RegExp(`Generated family "${family.family}" is defined 2 times`));
  });

  test("a missing representative route fails and is never silently skipped", () => {
    const generatedRoutes = new Set(manifest.generatedFamilies.map((family) => family.route));
    const representative =
      manifest.representatives.find((rep) => !generatedRoutes.has(rep.route)) ?? manifest.representatives[0];
    const clone = cloneManifest();
    removeFromNavigation(clone, representative.route);

    expect(collectManifestRouteIssues(clone).join("\n")).toContain(
      `Representative route "${representative.route}" for group "${representative.group}" in tab "${representative.tab}" is missing from docs.json navigation (expected path "/${representative.route}")`,
    );
  });

  test("an empty generated family list fails instead of registering no tests", () => {
    const clone = cloneManifest();
    clone.generatedFamilies = [];

    expect(() => assertManifestRoutes(clone)).toThrow(/no generated families/);
  });
});

test.describe("docs preview navigation and render", () => {
  for (const representative of manifest.representatives) {
    test(`[${representative.group}] ${representative.route} renders with navigation`, async ({ page }) => {
      // Fail before navigation, never skip: a representative route that is
      // missing or unlisted in docs.json navigation must fail this test.
      const representativeEntry = manifest.routes[representative.route];
      expect(
        representativeEntry,
        `Representative route "${representative.route}" for group "${representative.group}" in tab "${representative.tab}" is missing from the preview manifest (expected path "/${representative.route}").`,
      ).toBeDefined();
      expect(
        representativeEntry!.unlisted,
        `Representative route "${representative.route}" for group "${representative.group}" in tab "${representative.tab}" is unlisted (expected path "/${representative.route}" in docs.json navigation).`,
      ).not.toBe(true);
      expect(
        navigationRoutes(manifest).filter((route) => route === representative.route).length,
        `Representative route "${representative.route}" for group "${representative.group}" in tab "${representative.tab}" must appear exactly once in docs.json navigation (expected path "/${representative.route}").`,
      ).toBe(1);
      annotateRoute(representative.route, representative.group, representative.tab, test.info());
      const observation = observe(page);
      const response = await openPreview(page, representative.route);
      expect(response?.status(), `Expected 200 for /${representative.route}`).toBe(200);

      await expect(page.locator("#preview-main h1")).toBeVisible();
      await expect(page.locator(`#preview-sidebar [data-nav-route="${representative.route}"]`)).toHaveAttribute(
        "aria-current",
        "page",
      );

      await expectHealthy(page, observation, manifest, {
        route: representative.route,
        group: representative.group,
        tab: representative.tab,
      });
    });
  }

  for (const family of manifest.generatedFamilies) {
    test(`[generated:${family.family}] ${family.route} renders its generated family`, async ({ page }) => {
      // Fail before navigation, never skip: a generated route deleted from
      // docs.json must fail here and name the family and expected path.
      expectManifestRoutesForFamily(family);
      const route = manifest.routes[family.route];
      annotateRoute(family.route, route.group, route.tab, test.info());
      const observation = observe(page);
      await openPreview(page, family.route);

      await expect(page.locator("#preview-main")).toContainText(family.expectText);

      if (family.marker) {
        const generated = page.locator(`[data-generated="${family.marker}"]`);
        await expect(generated, `Missing generated section "${family.marker}"`).toHaveCount(1);
        await expect(generated).not.toBeEmpty();
      }

      // Generated reference pages must render their tables and code blocks,
      // not just a heading (a partial generator run should fail here).
      await expect(page.locator("#preview-main table, #preview-main pre").first()).toBeVisible();

      await expectHealthy(page, observation, manifest, {
        route: family.route,
        group: route.group,
        tab: route.tab,
      });
    });
  }
});

test.describe("built preview link integrity", () => {
  const distDir = path.resolve(process.cwd(), "preview-dist");

  function builtPages(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "_preview" || entry.name === "assets" || entry.name === "__fixtures") return [];
        return builtPages(full);
      }
      return entry.isFile() && entry.name.endsWith(".html") ? [full] : [];
    });
  }

  test("every internal link and anchor resolves in the built preview", () => {
    const failures: string[] = [];

    for (const file of builtPages(distDir)) {
      const html = fs.readFileSync(file, "utf8");
      const route = path
        .relative(distDir, file)
        .split(path.sep)
        .join("/")
        .replace(/\.html$/, "");
      const sourceRoute = route === "404" ? null : route;
      const pageIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));

      for (const match of html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)) {
        const href = match[1];
        if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) continue;

        if (href.startsWith("#")) {
          const anchor = decodeURIComponent(href.slice(1));
          if (anchor && !pageIds.has(anchor)) {
            failures.push(`${sourceRoute ?? "404"}: in-page anchor "${href}" has no target element.`);
          }
          continue;
        }

        // Relative links resolve against the current page, as they do in a
        // browser and on the docs host.
        const resolved = new URL(
          href,
          sourceRoute ? `http://preview.local/${sourceRoute}` : "http://preview.local/404",
        );
        const pathname = resolved.pathname.replace(/\/$/, "") || "/";
        if (pathname === "/" || pathname.startsWith("/assets/") || pathname.startsWith("/_preview/")) continue;

        if (Object.keys(manifest.redirects).includes(pathname)) continue;
        const target = pathname.replace(/^\//, "");
        const targetRoute = manifest.routes[target];
        if (!targetRoute) {
          failures.push(`${sourceRoute ?? "404"}: link "${href}" does not resolve to a page.`);
          continue;
        }
        if (resolved.hash) {
          const anchor = decodeURIComponent(resolved.hash.replace(/^#/, ""));
          if (!targetRoute.anchors.includes(anchor)) {
            failures.push(`${sourceRoute ?? "404"}: link "${href}" targets a missing anchor on ${target}.`);
          }
        }
      }
    }

    expect(failures, `Broken internal navigation:\n${failures.join("\n")}`).toEqual([]);
  });
});
