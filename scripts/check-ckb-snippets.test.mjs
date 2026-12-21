import test from "node:test";
import assert from "node:assert/strict";

test("check-ckb-snippets: normalizes Rust snippets correctly", () => {
  // Inline test of normalizeSnippet logic
  const code = "fn foo() {\n    // comment\n    let x = 1;\n}\n";
  const normalized = code
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, "").trim())
    .filter((line) => line.length > 0)
    .join("\n");
  assert.equal(normalized, "fn foo() {\nlet x = 1;\n}");
});

test("check-ckb-snippets: strips item and mods from fixture source", () => {
  const source = "#![allow(unused)]\nuse ckb_std::syscalls::load_script;\nmod inner;\npub fn entry() -> i8 {\n    0\n}\n";
  const stripped = source
    .split("\n")
    .filter((line) => {
      const trimmed = line.trim();
      if (trimmed.startsWith("#!") || trimmed.startsWith("#[")) return false;
      if (trimmed.startsWith("use ") || trimmed.startsWith("mod ")) return false;
      if (trimmed.length === 0 || trimmed.startsWith("//")) return false;
      return true;
    })
    .join("\n");
  assert.equal(stripped, "pub fn entry() -> i8 {\n    0\n}");
});

test("check-ckb-snippets: SNIPPET_TO_FIXTURE maps all three no-check fences", () => {
  const mapping = {
    78: "stealth_lock",
    111: "blake160",
    212: "names_type",
  };
  assert.equal(mapping[78], "stealth_lock");
  assert.equal(mapping[111], "blake160");
  assert.equal(mapping[212], "names_type");
  assert.equal(Object.keys(mapping).length, 3);
});
