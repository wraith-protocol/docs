/**
 * manifest.mjs
 *
 * Pure pre-navigation validation for the offline docs preview manifest.
 * Ensures no representative or generated reference route can be missing,
 * unlisted from docs.json navigation, or duplicated.
 */

export function validatePreviewManifest(manifest) {
  const failures = [];
  const routes = manifest?.routes && typeof manifest.routes === "object" ? manifest.routes : {};
  const representatives = Array.isArray(manifest?.representatives) ? manifest.representatives : [];
  const generatedFamilies = Array.isArray(manifest?.generatedFamilies) ? manifest.generatedFamilies : [];
  const tabs = Array.isArray(manifest?.tabs) ? manifest.tabs : [];

  if (representatives.length === 0) {
    failures.push("Manifest has no representative navigation routes.");
  }

  const seenNavRoutes = new Map();
  for (const tab of tabs) {
    for (const group of tab.groups || []) {
      for (const page of group.pages || []) {
        const route = page.route;
        if (seenNavRoutes.has(route)) {
          const first = seenNavRoutes.get(route);
          failures.push(
            `Duplicate navigation route "${route}" in docs.json (first seen in "${first.tab} / ${first.group}", duplicated in "${tab.tab} / ${group.group}").`,
          );
        } else {
          seenNavRoutes.set(route, { tab: tab.tab, group: group.group });
        }
      }
    }
  }

  for (const rep of representatives) {
    const entry = routes[rep.route];
    if (!entry || entry.unlisted) {
      failures.push(
        `Representative route for group "${rep.group}" (tab "${rep.tab}") is missing expected path "${rep.route}" in docs.json navigation.`,
      );
    }
  }

  if (generatedFamilies.length === 0) {
    failures.push("Manifest has no generated reference families configured.");
  }

  const seenGeneratedRoutes = new Map();
  const seenFamilyNames = new Set();
  for (const family of generatedFamilies) {
    if (seenFamilyNames.has(family.family)) {
      failures.push(
        `Duplicate generated family "${family.family}" for route "${family.route}".`,
      );
    } else {
      seenFamilyNames.add(family.family);
    }

    if (seenGeneratedRoutes.has(family.route)) {
      const firstFamily = seenGeneratedRoutes.get(family.route);
      failures.push(
        `Duplicate generated route "${family.route}" declared by family "${family.family}" (already claimed by family "${firstFamily}").`,
      );
    } else {
      seenGeneratedRoutes.set(family.route, family.family);
    }

    const entry = routes[family.route];
    if (!entry || entry.unlisted) {
      failures.push(
        `Generated family "${family.family}" is missing expected path "${family.route}" in docs.json navigation.`,
      );
    }
  }

  return failures;
}

export function assertPreviewManifest(manifest) {
  const failures = validatePreviewManifest(manifest);
  if (failures.length > 0) {
    throw new Error(`Preview manifest validation failed:\n- ${failures.join("\n- ")}`);
  }
}
