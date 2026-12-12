/**
 * manifest.mjs
 *
 * Pure validation of the preview manifest built from docs.json.
 *
 * A generated-family or representative route must be listed in the
 * docs.json navigation exactly once. Listing alone in `manifest.routes`
 * is not enough: the preview build also renders unlisted on-disk pages,
 * so a route deleted from docs.json would otherwise stay green as an
 * unlisted page instead of failing the preview job.
 *
 * Shared by the preview build (build.mjs), the Playwright navigation
 * spec, and the node:test unit tests (manifest.test.mjs), so the same
 * missing/duplicate rules are enforced in every entry point.
 */

/** Every route listed in the manifest navigation tabs, in order. */
export function navigationRoutes(manifest) {
  const routes = [];
  for (const tab of manifest?.tabs || []) {
    for (const group of tab.groups || []) {
      for (const page of group.pages || []) {
        if (page && typeof page.route === "string" && page.route) routes.push(page.route);
      }
    }
  }
  return routes;
}

function countBy(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
  return counts;
}

/**
 * Return one human-readable issue per missing or duplicated route.
 * Every generated-family issue names the family and the expected path;
 * every representative issue names the route, group, and tab.
 */
export function collectManifestRouteIssues(manifest) {
  const issues = [];
  const routes = manifest?.routes || {};
  const families = manifest?.generatedFamilies || [];
  const representatives = manifest?.representatives || [];
  const navRoutes = navigationRoutes(manifest);
  const navCounts = countBy(navRoutes);

  // One issue per duplicated navigation route.
  for (const [route, count] of navCounts) {
    if (count > 1) {
      issues.push(
        `Navigation route "${route}" appears ${count} times in docs.json navigation (expected path "/${route}" exactly once).`,
      );
    }
  }

  if (families.length === 0) {
    issues.push("Preview manifest has no generated families (expected at least one generated reference family).");
  }
  if (representatives.length === 0) {
    issues.push("Preview manifest has no representative routes (expected at least one representative per navigation group).");
  }

  const familyNameCounts = countBy(families.map((family) => family?.family).filter(Boolean));
  for (const [family, count] of familyNameCounts) {
    if (count > 1) {
      issues.push(`Generated family "${family}" is defined ${count} times in the preview manifest (expected exactly once).`);
    }
  }

  const familyRouteCounts = countBy(families.map((family) => family?.route).filter(Boolean));
  for (const [route, count] of familyRouteCounts) {
    if (count > 1) {
      const names = families.filter((family) => family.route === route).map((family) => family.family);
      issues.push(
        `Generated family route "${route}" is assigned to ${count} generated families (${names.join(", ")}); expected exactly one family for "/${route}".`,
      );
    }
  }

  for (const family of families) {
    const name = family?.family || "(unnamed)";
    const route = family?.route;
    if (!route) {
      issues.push(`Generated family "${name}" has no route in the preview manifest (expected path is missing).`);
      continue;
    }
    const navCount = navCounts.get(route) || 0;
    const entry = routes[route];
    if (navCount === 0) {
      const suffix = entry
        ? " The page exists only as an unlisted preview page, which does not satisfy the docs.json navigation requirement."
        : "";
      issues.push(
        `Generated family "${name}" route "${route}" is missing from docs.json navigation (expected path "/${route}").${suffix}`,
      );
    } else if (navCount > 1) {
      issues.push(
        `Generated family "${name}" route "${route}" appears ${navCount} times in docs.json navigation (expected path "/${route}" exactly once).`,
      );
    }
    if (!entry) {
      issues.push(
        `Generated family "${name}" route "${route}" is missing from the preview manifest routes (expected path "/${route}").`,
      );
    } else if (entry.unlisted && navCount > 0) {
      issues.push(
        `Generated family "${name}" route "${route}" is marked unlisted in the preview manifest (expected path "/${route}" to be listed in docs.json navigation).`,
      );
    }
  }

  const representativeCounts = countBy(representatives.map((rep) => rep?.route).filter(Boolean));
  for (const rep of representatives) {
    const route = rep?.route;
    const label = `Representative route "${route}" for group "${rep?.group}" in tab "${rep?.tab}"`;
    if (!route) {
      issues.push(`${label} has no route in the preview manifest.`);
      continue;
    }
    const navCount = navCounts.get(route) || 0;
    const entry = routes[route];
    if (!entry) {
      issues.push(`${label} is missing from the preview manifest routes (expected path "/${route}").`);
    }
    if (navCount === 0) {
      issues.push(`${label} is missing from docs.json navigation (expected path "/${route}").`);
    } else if (navCount > 1) {
      issues.push(`${label} appears ${navCount} times in docs.json navigation (expected path "/${route}" exactly once).`);
    }
    if (entry && navCount > 0) {
      if (entry.unlisted) {
        issues.push(`${label} is marked unlisted in the preview manifest (expected path "/${route}" to be listed in docs.json navigation).`);
      }
      if (entry.group !== undefined && entry.group !== rep.group) {
        issues.push(`${label} maps to manifest group "${entry.group}" instead of "${rep.group}".`);
      }
      if (entry.tab !== undefined && entry.tab !== rep.tab) {
        issues.push(`${label} maps to manifest tab "${entry.tab}" instead of "${rep.tab}".`);
      }
    }
  }
  for (const [route, count] of representativeCounts) {
    if (count > 1) {
      issues.push(`Representative route "${route}" appears ${count} times in the preview manifest representatives (expected exactly once).`);
    }
  }

  return issues;
}

/**
 * Throw when any generated-family or representative route is missing or
 * duplicated. The error names every offending family and expected path.
 */
export function assertManifestRoutes(manifest) {
  const issues = collectManifestRouteIssues(manifest);
  if (issues.length > 0) {
    throw new Error(`Preview manifest route validation failed:\n- ${issues.join("\n- ")}`);
  }
  return manifest;
}
