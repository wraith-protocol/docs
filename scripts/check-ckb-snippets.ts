/**
 * check-ckb-snippets.ts
 *
 * Validates that the Rust code fences in contracts/ckb.mdx exactly match the
 * real modules in scripts/ckb-fixture/src/ compiled against pinned `ckb-std`
 * and `blake2b-ref` dependencies.
 *
 * Additionally runs `cargo check --locked` and `cargo test --locked` on the
 * fixture crate to verify compilation and golden test vectors.
 *
 * Run:
 *   tsx scripts/check-ckb-snippets.ts
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import process from "node:process";

const repoRoot = process.cwd();
const ckbMdx = path.join(repoRoot, "contracts", "ckb.mdx");
const fixtureDir = path.join(repoRoot, "scripts", "ckb-fixture");

// Ordered mapping of Rust fences in contracts/ckb.mdx to fixture source files.
export const FIXTURE_MODULES = ["stealth_lock", "blake160", "names_type"] as const;

export function normalizeLineEndings(code: string): string {
  return code.replace(/\r\n/g, "\n");
}

async function main() {
  const errors: string[] = [];

  // 1. Extract Rust fences from contracts/ckb.mdx
  const mdx = await readFile(ckbMdx, "utf8");
  const normalizedMdx = normalizeLineEndings(mdx);
  const fenceRe = /^```rust([^\n]*)\n([\s\S]*?)^```/gm;
  let match: RegExpExecArray | null;
  const snippets: { line: number; attrs: string; code: string }[] = [];

  while ((match = fenceRe.exec(normalizedMdx)) !== null) {
    snippets.push({
      line: normalizedMdx.slice(0, match.index).split("\n").length,
      attrs: match[1]?.trim() ?? "",
      code: match[2],
    });
  }

  // 2. Check each fence matches its fixture module verbatim
  if (snippets.length !== FIXTURE_MODULES.length) {
    errors.push(
      `contracts/ckb.mdx has ${snippets.length} Rust fences, expected ${FIXTURE_MODULES.length} (${FIXTURE_MODULES.join(", ")})`,
    );
  }

  for (let i = 0; i < snippets.length; i++) {
    const snippet = snippets[i];
    const fixtureName = FIXTURE_MODULES[i];
    if (!fixtureName) continue;

    if (/\bno-check\b/.test(snippet.attrs)) {
      errors.push(
        `${ckbMdx}:${snippet.line}: Rust fence should not be marked no-check; it compiles via scripts/ckb-fixture/src/${fixtureName}.rs`,
      );
    }

    const fixturePath = path.join(fixtureDir, "src", `${fixtureName}.rs`);
    try {
      const fixtureSource = normalizeLineEndings(await readFile(fixturePath, "utf8"));
      if (snippet.code !== fixtureSource) {
        errors.push(
          `${ckbMdx}:${snippet.line}: Rust snippet diverges from scripts/ckb-fixture/src/${fixtureName}.rs — keep both identical`,
        );
      }
    } catch {
      errors.push(
        `${ckbMdx}:${snippet.line}: Missing fixture module scripts/ckb-fixture/src/${fixtureName}.rs`,
      );
    }
  }

  // 3. Run cargo check --locked on the fixture crate
  const cargoCheck = await runCargo(["check", "--locked"], fixtureDir);
  if (cargoCheck.exitCode !== 0) {
    errors.push(
      `cargo check --locked failed in scripts/ckb-fixture:\n${cargoCheck.output.trim()}`,
    );
  }

  // 4. Run cargo test --locked on the fixture crate
  const cargoTest = await runCargo(["test", "--locked"], fixtureDir);
  if (cargoTest.exitCode !== 0) {
    errors.push(
      `cargo test --locked failed in scripts/ckb-fixture:\n${cargoTest.output.trim()}`,
    );
  }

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
    console.error(`${summary}\n\nCKB snippet validation failed:\n${report}`);
    process.exit(1);
  }

  console.log(`${summary}\n\nAll CKB snippet checks passed.`);
}

function runCargo(args: string[], cwd: string): Promise<{ exitCode: number; output: string }> {
  return new Promise((resolve) => {
    const child = spawn("cargo", args, { cwd, shell: false });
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
