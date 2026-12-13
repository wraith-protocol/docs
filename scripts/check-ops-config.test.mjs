import test from "node:test";
import assert from "node:assert/strict";
import { validateOpsConfig, extractJsonFences } from "./check-ops-config.mjs";

const valid = `{
  "network": "futurenet",
  "contracts": {
    "stealthAnnouncer": "CAAA...",
    "wraithNames": "CDDD..."
  }
}`;

test("accepts the shipped deployment manifest shape", () => {
  assert.deepEqual(validateOpsConfig(valid, "guide.mdx:10"), []);
});

test("fails on malformed JSON", () => {
  const failures = validateOpsConfig(`{ "network": "futurenet"`, "guide.mdx:10");
  assert.equal(failures.length, 1);
  assert.match(failures[0], /guide\.mdx:10: configuration snippet is not valid JSON/);
});

test("fails on an unsupported configuration key", () => {
  const body = JSON.stringify({ network: "futurenet", contracts: {}, retries: 3 });
  const failures = validateOpsConfig(body, "guide.mdx:10");
  assert.equal(failures.length, 1);
  assert.match(failures[0], /unsupported configuration key "retries"/);
});

test("fails on an unsupported contract entry", () => {
  const body = JSON.stringify({ network: "futurenet", contracts: { mysteryBox: "CAAA..." } });
  const failures = validateOpsConfig(body, "guide.mdx:10");
  assert.equal(failures.length, 1);
  assert.match(failures[0], /unsupported contract entry "mysteryBox"/);
});

test("fails when a live credential is pasted in", () => {
  const body = JSON.stringify({ network: "futurenet", contracts: {}, note: "wraith_live_abcdef123456" });
  const failures = validateOpsConfig(body, "guide.mdx:10");
  assert.ok(failures.some((failure) => /live credential/.test(failure)));
});

test("extractJsonFences reports the fence line and body", () => {
  const source = "intro\n\n```json\n{\"a\":1}\n```\n\ntext\n";
  const fences = extractJsonFences(source);
  assert.equal(fences.length, 1);
  assert.equal(fences[0].line, 3);
  assert.equal(fences[0].body, "{\"a\":1}");
});
