// Fixture stand-in for the `wraith` option that the
// `@wraith-protocol/nuxt` module adds to `nuxt.config.ts`. The published
// module augments the Nuxt schema the same way; until it ships, the
// fixture declares the documented options so the guide's config fences
// are checked against the real Nuxt config types instead of bypassed.
import type { WraithConfig } from "@wraith-protocol/sdk";

interface WraithModuleOptions {
  apiKey?: string;
  ssr?: boolean;
  baseUrl?: string;
  ai?: WraithConfig["ai"];
}

declare module "@nuxt/schema" {
  interface NuxtConfig {
    wraith?: WraithModuleOptions;
  }
}

declare module "nuxt/schema" {
  interface NuxtConfig {
    wraith?: WraithModuleOptions;
  }
}

export {};
