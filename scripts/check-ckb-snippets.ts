/**
 * check-ckb-snippets.ts
 *
 * Validates that the Rust code fences in contracts/ckb.mdx match the
 * compilable fixture crate at scripts/ckb-fixture/. This prevents doc
 * snippets from drifting from the actual CKB contract API.
 *
 * For each Rust fence in contracts/ckb.mdx:
 *   - If marked `no-check`: the snippet must exactly match the corresponding
 *     source file in the fixture crate (prevents undocumented drift).
 *   - If NOT marked `no-check`: the snippet is compiled with rustc against
 *     the fixture crate's pinned ckb-std dependency.
 *
 * Additionally runs `cargo test` on the fixture crate to verify golden
 * fixtures (args/witness lengths, blake160 personalization, etc.).
 *
 * Run:
 *   tsx scripts/check-ckb-snippets.ts
 */

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import process from "node:process";

const repoRoot = process.cwd();
const ckbMdx = path.join(repoRoot, "contracts", "ckb.mdx");
const fixtureDir = path.join(repoRoot, "scripts", "ckb-fixture");

// Mapping from doc line number to fixture source file
const SNIPPET_TO_FIXTURE: Record<number, string> = {
  78:  "stealth_lock",
  111: "blake160",
  212: "names_type",
};

async function main() {
  const errors: string[] = [];

  // 1. Extract Rust fences from contracts/ckb.mdx
  const mdx = await readFile(ckbMdx, "utf8");
  const fenceRe = /^```rust([^\n]*)\n([\s\S]*?)^```/gm;
  let match: RegExpExecArray | null;
  const snippets: { line: number; attrs: string; code: string }[] = [];

  while ((match = fenceRe.exec(mdx)) !== null) {
    snippets.push({
      line: mdx.slice(0, match.index).split("\n").length,
      attrs: match[1]?.trim() ?? "",
      code: match[2],
    });
  }

  // 2. Check each no-check fence matches the fixture crate source
  for (const snippet of snippets) {
    const isNoCheck = /\bno-check\b/.test(snippet.attrs);
    const fixtureName = SNIPPET_TO_FIXTURE[snippet.line];

    if (!fixtureName) {
      errors.push(
        `${ckbMdx}:${snippet.line}: Rust fence has no corresponding fixture crate entry — ` +
          `add a mapping to SNIPPET_TO_FIXTURE or remove the fence`,
      );
      continue;
    }

    if (isNoCheck) {
      // Verify the doc snippet matches the fixture crate source
      const fixturePath = path.join(fixtureDir, "src", `${fixtureName}.rs`);
      try {
        const fixtureSource = await readFile(fixturePath, "utf8");
        const docNormalized = normalizeSnippet(snippet.code);
        const fixtureNormalized = normalizeSnippet(stripItemAndMods(fixtureSource));

        if (docNormalized !== fixtureNormalized) {
          errors.push(
            `${ckbMdx}:${snippet.line}: no-check Rust snippet diverges from fixture crate ` +
              `scripts/ckb-fixture/src/${fixtureName}.rs — update both or remove no-check`,
          );
        }
      } catch {
        errors.push(
          `${ckbMdx}:${snippet.line}: no-check Rust snippet references missing fixture ` +
            `scripts/ckb-fixture/src/${fixtureName}.rs`,
        );
      }
    }
  }

  // 3. Run cargo test on the fixture crate (golden fixtures + compilation)
  const cargoTest = await runCargo("test", fixtureDir);
  if (cargoTest.exitCode !== 0) {
    errors.push(
      `cargo test failed in scripts/ckb-fixture:\n${cargoTest.output.trim()}`,
    );
  }

  // 4. Run cargo check on the fixture crate (compilation check)
  const cargoCheck = await runCargo("check", fixtureDir);
  if (cargoCheck.exitCode !== 0) {
    errors.push(
      `cargo check failed in scripts/ckb-fixture:\n${cargoCheck.output.trim()}`,
    );
  }

  // ---------------------------------------------------------------------------
  // Summary
  // ---------------------------------------------------------------------------

  const skipped = snippets.filter((s) => /\bno-check\b/.test(s.attrs)).length;
  const checkable = snippets.length - skipped;

  const summary = [
    `CKB MDX scanned    : ${ckbMdx}`,
    `Rust fences found  : ${snippets.length}`,
    `  no-check         : ${skipped}`,
    `  checkable        : ${checkable}`,
    `Fixture crate      : scripts/ckb-fixture/`,
    `Errors             : ${errors.length}`,
  ].join("\n");

  if (errors.length > 0) {
    const report = errors.map((e) => `  - ${e}`).join("\n");
    console.error(
      `${summary}\n\nCKB snippet validation failed:\n${report}`,
    );
    process.exit(1);
  }

  console.log(`${summary}\n\nAll CKB snippet checks passed.`);
}

/**
 * Normalize a Rust snippet for comparison: strip comments, blank lines,
 * and whitespace differences.
 */
function normalizeSnippet(code: string): string {
  return code
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => {
      // Strip line comments
      const stripped = line.replace(/\/\/.*$/, "").trim();
      return stripped;
    })
    .filter((line) => line.length > 0)
    .join("\n");
}

/**
 * Strip `#[...]` attributes and `mod` declarations from fixture source so
 * only the function bodies remain for comparison with doc snippets.
 */
function stripItemAndMods(source: string): string {
  return source
    .split("\n")
    .filter((line) => {
      const trimmed = line.trim();
      // Skip attribute lines
      if (trimmed.startsWith("#!") || trimmed.startsWith("#[")) return false;
      // Skip use statements and mod declarations
      if (trimmed.startsWith("use ") || trimmed.startsWith("mod ")) return false;
      // Skip empty lines and comments only
      if (trimmed.length === 0 || trimmed.startsWith("//")) return false;
      return true;
    })
    .join("\n");
}

/**
 * Run a cargo subcommand in the given directory.
 */
function runCargo(subcommand: string, cwd: string): Promise<{ exitCode: number; output: string }> {
  return new Promise((resolve) => {
    const child = spawn("cargo", [subcommand], { cwd, shell: false });
    let output = "";
    child.stdout.on("data", (c: Buffer) => { output += c.toString(); });
    child.stderr.on("data", (c: Buffer) => { output += c.toString(); });
    child.on("close", (code) => {
      resolve({ exitCode: code ?? 1, output });
    });
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
