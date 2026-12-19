/**
 * check-vue-nuxt-guides.ts
 *
 * Type-checks every TypeScript and Vue fence in the Vue and Nuxt
 * integration guides against the installed `vue`, `nuxt`, `vue-tsc`, and
 * published `@wraith-protocol/sdk` packages. The generic snippet checker
 * wraps fences in `// @ts-nocheck`, and `check-integration-guides.ts`
 * only covers the SDK-facing fences of the Svelte/Solid guides, so the
 * framework fences here previously shipped unchecked drift: a renamed
 * SDK export, a wrong composition API call, or a bad prop would only
 * surface when a reader reported it.
 *
 * Each guide fence is written into a minimal fixture app under the file
 * name the guide tells the reader to use (`wraith.ts`,
 * `usePaymentReceiver.ts`, `composables/useWraithPayment.ts`, ...), so
 * cross-fence imports resolve the way they do in a reader's project.
 * The Vue fixture is checked with `vue-tsc` directly. The Nuxt fixture
 * is a real Nuxt app: `nuxt prepare` generates the auto-import types
 * (`ref`, `useRuntimeConfig`, `useWraith`, ...) and the second config
 * fence becomes the fixture's own `nuxt.config.ts`, so the check runs
 * against Nuxt's generated tsconfig exactly like `nuxi typecheck`.
 * The first config fence is checked as a standalone config file because
 * it registers the module under test.
 *
 * Pinning matters. The guides document Vue 3.4.21 and Nuxt 3.11.2 as
 * the lowest supported versions, and this checker fails if the
 * installed packages move off those exact versions. To support a newer
 * floor, bump the devDependencies, the guide text, and
 * `PINNED_VERSIONS` together.
 *
 * `@wraith-protocol/nuxt` is not published yet, so the Nuxt fixture
 * ships a typed stand-in for its auto-imported composables and the
 * `wraith` config option under `scripts/integrations/vue-nuxt/nuxt/`.
 * The signatures come from the guide's own "Type safety" section and
 * are typed against the real SDK, so guide code calling them is still
 * checked end to end. Replace the stand-in with the packed module when
 * it ships.
 *
 * No fence in these guides may use a `no-check` bypass. If a future
 * fence genuinely cannot be checked, it fails here until it is mapped
 * below or the bypass policy changes deliberately.
 *
 * Usage
 *   pnpm run check:vue-nuxt-guides [repoRoot]
 *
 * The optional root argument lets the test suite run this checker
 * against a mutated copy of the guides. It defaults to the cwd.
 */

import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";

export const repoRoot = process.argv[2] ? path.resolve(process.argv[2]) : process.cwd();

export const VUE_GUIDE = "guides/integrations/vue.mdx";
export const NUXT_GUIDE = "guides/integrations/nuxt.mdx";
const harnessRoot = "scripts/integrations/vue-nuxt";

/** Lowest supported framework versions documented in the guides. */
export const PINNED_VERSIONS = {
  vue: "3.4.21",
  nuxt: "3.11.2",
} as const;

export type Fence = {
  lang: string;
  attrs: string;
  code: string;
  /** 1-based MDX line of the opening fence. */
  line: number;
};

export type MappedFence = {
  /** Fixture-relative output path, for example `composables/useWraithPayment.ts`. */
  output: string;
  fence: Fence;
};

type FenceSpec = {
  lang: string;
  output: string;
  /** Substring that must appear in the fence, so a reordered guide fails loudly. */
  marker: string;
};

/**
 * Fence order in each guide. `bash` and `json` fences are ignored; every
 * `ts`/`typescript`/`vue` fence must be listed here exactly once.
 */
export const VUE_FENCE_MAP: FenceSpec[] = [
  { lang: "ts", output: "wraith.ts", marker: "export class PaymentReceiver" },
  { lang: "ts", output: "usePaymentReceiver.ts", marker: "export function usePaymentReceiver" },
  { lang: "vue", output: "PaymentList.vue", marker: "usePaymentReceiver(" },
  { lang: "ts", output: "ssr-client.ts", marker: "export function createBrowserClient" },
  { lang: "ts", output: "metaAddress.ts", marker: "export async function showMetaAddress" },
];

export const NUXT_FENCE_MAP: FenceSpec[] = [
  { lang: "ts", output: "guide-config-1.ts", marker: 'modules: ["@wraith-protocol/nuxt"]' },
  { lang: "ts", output: "composables/useWraithExample.ts", marker: "export async function createAlice" },
  { lang: "ts", output: "composables/useWraithAgentExample.ts", marker: "agent.value.chat" },
  { lang: "ts", output: "composables/useWraithBalanceExample.ts", marker: "balance.value.native" },
  { lang: "ts", output: "utils/stealth.ts", marker: "evm.generateStealthAddress" },
  { lang: "vue", output: "components/WraithClientOnly.vue", marker: "<ClientOnly>" },
  { lang: "ts", output: "nuxt.config.ts", marker: "ssr: false" },
  { lang: "ts", output: "composables/useWraithPayment.ts", marker: "export function useWraithPayment" },
  { lang: "vue", output: "components/WraithPayment.vue", marker: "useWraithPayment()" },
];

const checkableLanguages = new Set(["ts", "typescript", "vue"]);

/** Collects fenced code blocks. Mirrors scripts/check-integration-guides.ts. */
export function parseFences(markdown: string): Fence[] {
  const fences: Fence[] = [];
  const lines = markdown.split("\n");
  let open: { lang: string; attrs: string; line: number; body: string[] } | null = null;

  lines.forEach((line, index) => {
    if (open === null) {
      const match = /^```([A-Za-z0-9_-]*)([^\n]*)$/.exec(line);
      if (match) {
        open = { lang: match[1].toLowerCase(), attrs: match[2] ?? "", line: index + 1, body: [] };
      }
      return;
    }
    if (/^```\s*$/.test(line)) {
      fences.push({ lang: open.lang, attrs: open.attrs, code: open.body.join("\n"), line: open.line });
      open = null;
      return;
    }
    open.body.push(line);
  });

  return fences;
}

/**
 * Maps a guide's checkable fences onto fixture files, in guide order.
 *
 * Fails when a fence carries a `no-check` bypass, when the fence count
 * no longer matches the map, or when a fence no longer contains the
 * marker that identifies it. Throws `Error` with a guide-relative
 * location so callers can report it next to the MDX source.
 */
export function mapGuideFences(guide: string, markdown: string, specs: FenceSpec[]): MappedFence[] {
  const fences = parseFences(markdown).filter((fence) => checkableLanguages.has(fence.lang));

  for (const fence of fences) {
    if (/\bno-check\b/.test(fence.attrs)) {
      throw new Error(
        `${guide}:${fence.line}: fence uses a \`no-check\` bypass. Vue and Nuxt guide fences must be type-checked; remove the bypass or check the fence in the fixture.`,
      );
    }
  }

  if (fences.length !== specs.length) {
    throw new Error(
      `${guide}: expected ${specs.length} checked fences (ts/vue) but found ${fences.length}. ` +
        `Update VUE_FENCE_MAP or NUXT_FENCE_MAP in scripts/check-vue-nuxt-guides.ts when adding or removing a fence.`,
    );
  }

  return fences.map((fence, index) => {
    const spec = specs[index];
    if (fence.lang !== spec.lang) {
      throw new Error(
        `${guide}:${fence.line}: expected a \`${spec.lang}\` fence for ${spec.output} but found \`${fence.lang}\`. ` +
          `Update the fence map in scripts/check-vue-nuxt-guides.ts.`,
      );
    }
    if (!fence.code.includes(spec.marker)) {
      throw new Error(
        `${guide}:${fence.line}: fence mapped to ${spec.output} no longer contains its marker (${JSON.stringify(spec.marker)}). ` +
          `Update the fence map in scripts/check-vue-nuxt-guides.ts.`,
      );
    }
    return { output: spec.output, fence };
  });
}

async function main() {
  await assertPinnedVersions();

  const vueMarkdown = await readFile(path.join(repoRoot, VUE_GUIDE), "utf8");
  const nuxtMarkdown = await readFile(path.join(repoRoot, NUXT_GUIDE), "utf8");
  const vueFences = mapGuideFences(VUE_GUIDE, vueMarkdown, VUE_FENCE_MAP);
  const nuxtFences = mapGuideFences(NUXT_GUIDE, nuxtMarkdown, NUXT_FENCE_MAP);

  const tmp = await mkdtemp(path.join(tmpdir(), "wraith-vue-nuxt-guides-"));
  try {
    await checkVueFixture(vueFences, path.join(tmp, "vue-app"));
    await checkNuxtFixture(nuxtFences, path.join(tmp, "nuxt-app"));
  } finally {
    await rm(tmp, { force: true, recursive: true });
  }

  console.log(
    [
      `Vue guide fences  : ${vueFences.length} (${VUE_GUIDE})`,
      `Nuxt guide fences : ${nuxtFences.length} (${NUXT_GUIDE})`,
      `Vue               : ${PINNED_VERSIONS.vue}`,
      `Nuxt              : ${PINNED_VERSIONS.nuxt}`,
      `SDK               : @wraith-protocol/sdk`,
      "",
      "Vue and Nuxt integration guide check passed.",
    ].join("\n"),
  );
}

async function assertPinnedVersions() {
  for (const [pkg, expected] of Object.entries(PINNED_VERSIONS)) {
    const manifestPath = path.join(repoRoot, "node_modules", pkg, "package.json");
    let actual: string | undefined;
    try {
      const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
      actual = typeof manifest.version === "string" ? manifest.version : undefined;
    } catch {
      actual = undefined;
    }
    if (actual !== expected) {
      fail([
        `Expected ${pkg}@${expected} (the lowest supported version documented in the guides) in node_modules, ` +
          `found ${actual ?? "no installed package"}. Run \`pnpm install --frozen-lockfile\`, or update the pins, ` +
          `the guide text, and PINNED_VERSIONS in scripts/check-vue-nuxt-guides.ts together.`,
      ]);
    }
  }
}

async function checkVueFixture(fences: MappedFence[], dir: string) {
  await cp(path.join(repoRoot, harnessRoot, "vue"), dir, { recursive: true });
  await writeFixtureFiles(dir, fences);
  await linkNodeModules(dir);

  const vueTsc = path.join(repoRoot, "node_modules", "vue-tsc", "bin", "vue-tsc.js");
  const result = await run(process.execPath, [vueTsc, "--noEmit", "--project", "tsconfig.json"], dir);
  if (result.exitCode !== 0) {
    fail([`Vue fixture type check failed:\n\n${mapLocations(result.output.trim(), VUE_GUIDE, fences)}`]);
  }
}

async function checkNuxtFixture(fences: MappedFence[], dir: string) {
  await cp(path.join(repoRoot, harnessRoot, "nuxt"), dir, { recursive: true });
  await writeFixtureFiles(dir, fences);
  await linkNodeModules(dir);

  const nuxtBin = path.join(repoRoot, "node_modules", "nuxt", "bin", "nuxt.mjs");
  const prepare = await run(process.execPath, [nuxtBin, "prepare"], dir, {
    NUXT_TELEMETRY_DISABLED: "1",
  });
  if (prepare.exitCode !== 0) {
    fail([`Nuxt fixture \`nuxt prepare\` failed:\n\n${prepare.output.trim()}`]);
  }

  const vueTsc = path.join(repoRoot, "node_modules", "vue-tsc", "bin", "vue-tsc.js");
  const result = await run(process.execPath, [vueTsc, "--noEmit", "--project", "tsconfig.json"], dir);
  if (result.exitCode !== 0) {
    fail([`Nuxt fixture type check failed:\n\n${mapLocations(result.output.trim(), NUXT_GUIDE, fences)}`]);
  }
}

async function writeFixtureFiles(dir: string, fences: MappedFence[]) {
  await writeFile(path.join(dir, "package.json"), JSON.stringify({ private: true, type: "module" }), "utf8");
  for (const { output, fence } of fences) {
    const target = path.join(dir, output);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, `${fence.code.replace(/\s+$/, "")}\n`, "utf8");
  }
}

async function linkNodeModules(dir: string) {
  await symlink(path.join(repoRoot, "node_modules"), path.join(dir, "node_modules"), "dir");
}

/**
 * Rewrites `composables/useWraithExample.ts(5,17)` to the MDX location
 * that produced the line. Fixture line 1 is the MDX line after the
 * opening fence, so a generated line maps to `fenceLine + line`.
 */
export function mapLocations(text: string, guide: string, fences: MappedFence[]): string {
  const byBasename = new Map(fences.map(({ output, fence }) => [path.basename(output), fence]));

  return text.replace(
    /([\w./-]+\.(?:ts|vue))\((\d+),(\d+)\)/g,
    (whole, file: string, line: string, column: string) => {
      const fence = byBasename.get(path.basename(file));
      if (!fence) return whole;
      return `${guide}:${fence.line + Number(line)}:${column}`;
    },
  );
}

function run(command: string, args: string[], cwd: string, extraEnv: Record<string, string> = {}) {
  return new Promise<{ exitCode: number; output: string }>((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...extraEnv },
      shell: false,
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.on("close", (exitCode) => {
      resolve({ exitCode: exitCode ?? 1, output });
    });
  });
}

function fail(errors: string[]): never {
  console.error(`Vue/Nuxt integration guide check failed:\n\n${errors.join("\n\n")}`);
  process.exit(1);
}

// Only run main when executed directly, so tests can import the helpers.
const invokedDirectly =
  import.meta.url === `file://${process.argv[1]}`.replace(/\\/g, "/") ||
  process.argv[1]?.endsWith("check-vue-nuxt-guides.ts");

if (invokedDirectly) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
