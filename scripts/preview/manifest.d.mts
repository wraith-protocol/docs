/**
 * Type declarations for manifest.mjs. The manifest shape mirrors
 * PreviewManifest in tests/preview.ts, declared loosely so the pure
 * validator can also be exercised with synthetic manifests in tests.
 */
export type ManifestLikeRoute = {
  title?: string;
  tab?: string;
  group?: string;
  unlisted?: boolean;
  anchors?: string[];
  generated?: string[];
  href?: string;
};

export type ManifestLike = {
  routes?: Record<string, ManifestLikeRoute>;
  tabs?: {
    tab: string;
    groups?: { group: string; pages?: { route: string; title?: string }[] }[];
  }[];
  representatives?: { tab: string; group: string; route: string }[];
  generatedFamilies?: { family: string; route: string; marker?: string; expectText?: string; description?: string }[];
};

export declare function navigationRoutes(manifest: ManifestLike): string[];
export declare function collectManifestRouteIssues(manifest: ManifestLike): string[];
export declare function assertManifestRoutes<T extends ManifestLike>(manifest: T): T;
