import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  anchorDiscriminatorHex,
  extractSolanaRustSnippets,
  generateSolanaExtractedRust,
  runSolanaSnippetCheck,
} from "./check-solana-snippets.mjs";

test("extracts all 14 Rust snippets from contracts/solana.mdx", () => {
  const mdx = readFileSync(path.join(process.cwd(), "contracts/solana.mdx"), "utf8");
  const blocks = extractSolanaRustSnippets(mdx);
  assert.equal(blocks.length, 14);
});

test("detects API drift when an expected instruction is removed", () => {
  const mdx = readFileSync(path.join(process.cwd(), "contracts/solana.mdx"), "utf8");
  const blocks = extractSolanaRustSnippets(mdx).filter((b) => !b.includes("pub fn send_spl"));
  assert.throws(() => generateSolanaExtractedRust(blocks), /Missing expected Solana instruction snippet: send_spl/);
});

test("computes canonical 8-byte Anchor discriminators", () => {
  const disc = anchorDiscriminatorHex("announce");
  assert.equal(disc.length, 16);
});

test("compiles and passes all Rust fixture tests for contracts/solana.mdx", () => {
  const res = runSolanaSnippetCheck(process.cwd());
  assert.equal(res.blocksChecked, 14);
  assert.match(res.stdout, /test result: ok\. 3 passed; 0 failed/);
});
