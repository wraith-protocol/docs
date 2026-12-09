import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  CANONICAL_CKB_CONSTANTS,
  extractCkbRustSnippets,
  runCkbSnippetCheck,
  validateCkbConstants,
} from "./check-ckb-snippets.mjs";

test("extracts all 3 Rust snippets from contracts/ckb.mdx", () => {
  const mdx = readFileSync(path.join(process.cwd(), "contracts/ckb.mdx"), "utf8");
  const blocks = extractCkbRustSnippets(mdx);
  assert.equal(blocks.length, 3);
});

test("detects drift when canonical wraith-names-type code hash changes", () => {
  const mdx = readFileSync(path.join(process.cwd(), "contracts/ckb.mdx"), "utf8");
  const drifted = mdx.replaceAll(CANONICAL_CKB_CONSTANTS.namesTypeCodeHash, "0x0000");
  const errors = validateCkbConstants(drifted);
  assert.ok(errors.some((e) => e.includes("code hash")));
});

test("compiles and passes golden vector tests for contracts/ckb.mdx snippets", () => {
  const res = runCkbSnippetCheck(process.cwd());
  assert.equal(res.blocksChecked, 3);
  assert.match(res.stdout, /test result: ok\. 4 passed; 0 failed/);
});
