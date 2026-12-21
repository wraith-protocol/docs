import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { checkIntegrationGuides } from "./check-integration-guides.ts";

const repoRoot = process.cwd();
const realNodeModules = path.join(repoRoot, "node_modules");

/**
 * Creates a temporary node_modules directory where one scoped package
 * (e.g. `@wraith-protocol/sdk`) is dereferenced and copied so tests can
 * mutate its `.d.ts` files without touching the real workspace.
 */
async function createMutatedNodeModules(scope, pkgName) {
  const tmp = await mkdtemp(path.join(tmpdir(), "wraith-guides-test-"));
  const entries = await readdir(realNodeModules, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.name === scope) continue;
    await symlink(
      path.join(realNodeModules, entry.name),
      path.join(tmp, entry.name),
      "dir",
    );
  }

  const realScopeDir = path.join(realNodeModules, scope);
  const tmpScopeDir = path.join(tmp, scope);
  await mkdir(tmpScopeDir, { recursive: true });

  const scopeEntries = await readdir(realScopeDir, { withFileTypes: true });
  for (const entry of scopeEntries) {
    const src = path.join(realScopeDir, entry.name);
    const dest = path.join(tmpScopeDir, entry.name);
    if (entry.name === pkgName) {
      await cp(src, dest, { recursive: true, dereference: true });
    } else {
      await symlink(src, dest, "dir");
    }
  }

  return {
    tmpDir: tmp,
    packageDir: path.join(tmpScopeDir, pkgName),
  };
}

test("checkIntegrationGuides passes against packed SDK and React", async () => {
  const result = await checkIntegrationGuides({ repoRoot });
  assert.ok(result.guidesChecked >= 4);
  assert.ok(result.fencesCompiled >= 20);
});

test("removed SDK export breaks stellar-federation type-check", async () => {
  const { tmpDir, packageDir } = await createMutatedNodeModules("@wraith-protocol", "sdk");
  try {
    const stellarDts = path.join(packageDir, "dist", "chains", "stellar", "index.d.ts");
    const original = await readFile(stellarDts, "utf8");
    const mutated = original.replace(/\bdecodeStealthMetaAddress\b/g, "removedStealthDecoder");
    assert.notEqual(mutated, original, "Expected decodeStealthMetaAddress in SDK types");
    await writeFile(stellarDts, mutated, "utf8");

    await assert.rejects(
      () => checkIntegrationGuides({ repoRoot, nodeModulesDir: tmpDir }),
      (err) => {
        const message = err instanceof Error ? err.message : String(err);
        assert.match(message, /guides\/stellar-federation\.mdx:\d+:\d+/);
        assert.match(message, /decodeStealthMetaAddress/);
        return true;
      },
    );
  } finally {
    await rm(tmpDir, { force: true, recursive: true });
  }
});

test("changed Federation.Server.resolve option breaks stellar-federation type-check", async () => {
  const { tmpDir, packageDir } = await createMutatedNodeModules("@stellar", "stellar-sdk");
  try {
    const apiDts = path.join(packageDir, "lib", "federation", "api.d.ts");
    const original = await readFile(apiDts, "utf8");
    const mutated = original.replace("timeout?: number;", "timeoutSeconds?: number;");
    assert.notEqual(mutated, original, "Expected timeout option in stellar-sdk federation types");
    await writeFile(apiDts, mutated, "utf8");

    await assert.rejects(
      () => checkIntegrationGuides({ repoRoot, nodeModulesDir: tmpDir }),
      (err) => {
        const message = err instanceof Error ? err.message : String(err);
        assert.match(message, /guides\/stellar-federation\.mdx:\d+:\d+/);
        assert.match(message, /timeout/);
        return true;
      },
    );
  } finally {
    await rm(tmpDir, { force: true, recursive: true });
  }
});

test("guides/stellar-federation.mdx only bypasses clearly-labeled pseudocode", async () => {
  const mdx = await readFile(path.join(repoRoot, "guides", "stellar-federation.mdx"), "utf8");
  const allowlistRaw = await readFile(
    path.join(repoRoot, "scripts", "snippet-bypass-allowlist.json"),
    "utf8",
  );
  const allowlist = JSON.parse(allowlistRaw);

  const lines = mdx.split(/\r?\n/);
  const noCheckLines = [];
  lines.forEach((line, index) => {
    if (line.startsWith("```") && /\bno-check\b/.test(line)) {
      noCheckLines.push(index + 1);
    }
  });

  assert.equal(noCheckLines.length, 1, "Expected only the Redis pseudocode fence to use no-check");

  for (const line of noCheckLines) {
    const entry = allowlist.find(
      (item) => item.file === "guides/stellar-federation.mdx" && item.line === line,
    );
    assert.ok(entry, `Missing allowlist entry for guides/stellar-federation.mdx:${line}`);
    assert.equal(entry.category, "pseudocode");

    const contextWindow = lines.slice(Math.max(0, line - 4), line + 2).join("\n");
    assert.match(
      contextWindow,
      /\bPseudocode\b/,
      `Expected explicit Pseudocode label near guides/stellar-federation.mdx:${line}`,
    );
  }
});

test("renamed SDK scanner method breaks the Solid guide type-check", async () => {
  const { tmpDir, packageDir } = await createMutatedNodeModules("@wraith-protocol", "sdk");
  try {
    const sdkDts = path.join(packageDir, "dist", "index.d.ts");
    const original = await readFile(sdkDts, "utf8");
    const mutated = original.replace(/\bscanPayments\(/g, "scanIncomingPayments(");
    assert.notEqual(mutated, original, "Expected scanPayments in SDK types");
    await writeFile(sdkDts, mutated, "utf8");

    await assert.rejects(
      () => checkIntegrationGuides({ repoRoot, nodeModulesDir: tmpDir }),
      (err) => {
        const message = err instanceof Error ? err.message : String(err);
        assert.match(message, /guides\/integrations\/solid\.mdx:\d+:\d+.*scanPayments/);
        return true;
      },
    );
  } finally {
    await rm(tmpDir, { force: true, recursive: true });
  }
});

for (const symbol of ["createPaymentReceiver", "PaymentList"]) {
  test(`renamed Solid guide export ${symbol} breaks its importers`, async () => {
    const tmpRoot = await mkdtemp(path.join(tmpdir(), "wraith-guides-test-"));
    try {
      await cp(path.join(repoRoot, "guides"), path.join(tmpRoot, "guides"), { recursive: true });
      await cp(
        path.join(repoRoot, "scripts", "fixtures"),
        path.join(tmpRoot, "scripts", "fixtures"),
        { recursive: true },
      );
      const solidMdx = path.join(tmpRoot, "guides", "integrations", "solid.mdx");
      const original = await readFile(solidMdx, "utf8");
      const mutated = original.replace(
        `export function ${symbol}(`,
        `export function renamed${symbol}(`,
      );
      assert.notEqual(mutated, original, `Expected an exported ${symbol} in the Solid guide`);
      await writeFile(solidMdx, mutated, "utf8");

      await assert.rejects(
        () => checkIntegrationGuides({ repoRoot: tmpRoot, nodeModulesDir: realNodeModules }),
        (err) => {
          const message = err instanceof Error ? err.message : String(err);
          const location = String.raw`solid(\.mdx|/app\.tsx\.tmpl):\d+:\d+`;
          assert.match(message, new RegExp(`${location}.*\\b${symbol}\\b`));
          return true;
        },
      );
    } finally {
      await rm(tmpRoot, { force: true, recursive: true });
    }
  });
}

test("guides/integrations/solid.mdx has no bypassed TypeScript fences", async () => {
  const mdx = await readFile(path.join(repoRoot, "guides", "integrations", "solid.mdx"), "utf8");
  const allowlist = JSON.parse(
    await readFile(path.join(repoRoot, "scripts", "snippet-bypass-allowlist.json"), "utf8"),
  );

  const bypassed = mdx
    .split(/\r?\n/)
    .flatMap((line, index) =>
      line.startsWith("```") && /\bno-check\b/.test(line) ? [index + 1] : [],
    );
  assert.deepEqual(bypassed, []);
  assert.deepEqual(
    allowlist.filter((entry) => entry.file === "guides/integrations/solid.mdx"),
    [],
  );
});
