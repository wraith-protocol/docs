import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  mapGuideFences,
  mapLocations,
  parseFences,
  PINNED_VERSIONS,
  VUE_FENCE_MAP,
} from "./check-vue-nuxt-guides.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the checker pins the lowest supported framework versions from the guides", () => {
  assert.deepEqual(PINNED_VERSIONS, { vue: "3.4.21", nuxt: "3.11.2" });
});

test("parseFences records language, attributes, and the opening fence line", () => {
  const markdown = ["# Guide", "", "```ts no-check", "const x = 1;", "```", ""].join("\n");
  const fences = parseFences(markdown);
  assert.equal(fences.length, 1);
  assert.equal(fences[0].lang, "ts");
  assert.equal(fences[0].line, 3);
  assert.match(fences[0].attrs, /no-check/);
});

test("mapGuideFences rejects a no-check bypass", () => {
  const markdown = "```ts no-check\nexport const x = 1;\n```\n";
  assert.throws(
    () => mapGuideFences("guides/integrations/vue.mdx", markdown, [
      { lang: "ts", output: "x.ts", marker: "export const x" },
    ]),
    /no-check.*bypass/,
  );
});

test("mapGuideFences rejects a fence count that no longer matches the map", () => {
  const markdown = "```ts\nexport const x = 1;\n```\n";
  assert.throws(
    () => mapGuideFences("guides/integrations/vue.mdx", markdown, VUE_FENCE_MAP),
    /expected 5 checked fences.*found 1/,
  );
});

test("mapGuideFences rejects a fence that lost its identifying marker", () => {
  const specs = [{ lang: "ts", output: "wraith.ts", marker: "export class PaymentReceiver" }];
  const markdown = "```ts\nexport class SomethingElse {}\n```\n";
  assert.throws(
    () => mapGuideFences("guides/integrations/vue.mdx", markdown, specs),
    /no longer contains its marker/,
  );
});

test("mapLocations rewrites fixture locations to MDX locations", () => {
  const fences = [
    {
      output: "composables/useWraithExample.ts",
      fence: { lang: "ts", attrs: "", code: "", line: 40 },
    },
  ];
  const mapped = mapLocations(
    "composables/useWraithExample.ts(3,5): error TS2551: broken",
    "guides/integrations/nuxt.mdx",
    fences,
  );
  assert.equal(mapped, "guides/integrations/nuxt.mdx:43:5: error TS2551: broken");
});

// A broken SDK or framework import in a guide fence must fail the
// checker, not just the reader. Copy the two guides and the fixture
// harness into a scratch root, break one Vue import, and run the real
// checker against it. The Vue fixture is checked first, so this exits
// before the slower Nuxt prepare.
test("a broken import in a Vue guide fence fails the checker with an MDX location", async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), "wraith-vue-nuxt-test-"));
  try {
    for (const guide of ["vue", "nuxt"]) {
      const target = path.join(scratch, "guides/integrations");
      await cp(path.join(repoRoot, `guides/integrations/${guide}.mdx`), path.join(target, `${guide}.mdx`));
    }
    await cp(path.join(repoRoot, "scripts/integrations/vue-nuxt"), path.join(scratch, "scripts/integrations/vue-nuxt"), {
      recursive: true,
    });
    await symlink(path.join(repoRoot, "node_modules"), path.join(scratch, "node_modules"), "dir");

    const vueGuidePath = path.join(scratch, "guides/integrations/vue.mdx");
    const vueGuide = await readFile(vueGuidePath, "utf8");
    assert.match(vueGuide, /from "vue"/);
    await writeFile(vueGuidePath, vueGuide.replace('from "vue"', 'from "vue-not-a-real-package"'), "utf8");

    const tsx = path.join(repoRoot, "node_modules", ".bin", "tsx");
    const result = spawnSync(tsx, [path.join(repoRoot, "scripts/check-vue-nuxt-guides.ts"), scratch], {
      cwd: repoRoot,
      encoding: "utf8",
      timeout: 120_000,
    });

    assert.notEqual(result.status, 0, `expected failure, got stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
    assert.match(result.stderr, /guides\/integrations\/vue\.mdx:\d+:\d+/);
    assert.match(result.stderr, /Cannot find module 'vue-not-a-real-package'|vue-not-a-real-package/);
  } finally {
    await rm(scratch, { force: true, recursive: true });
  }
});
