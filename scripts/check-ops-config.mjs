#!/usr/bin/env node
/**
 * check-ops-config.mjs
 *
 * Operator guides ship configuration snippets that people paste into a live
 * deployment. A `no-check` fence hides them from every other checker, so this
 * script parses the operator configuration example directly from the MDX and
 * refuses malformed JSON, unknown keys and live-looking credentials.
 *
 * Run:
 *   node scripts/check-ops-config.mjs
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const repoRoot = process.cwd();

/** Guides whose fenced JSON operators are expected to copy verbatim. */
const CONFIG_GUIDES = ["guides/ops/self-hosted-deployment.mdx"];

/** Keys the deployment manifest may carry. Anything else fails the check. */
const ALLOWED_ROOT_KEYS = new Set(["network", "contracts"]);
const ALLOWED_CONTRACT_KEYS = new Set([
  "stealthAnnouncer",
  "stealthRegistry",
  "stealthSender",
  "wraithNames",
]);

/** Placeholder forms only: a real credential must never reach a guide. */
const SECRET_PATTERNS = [
  /wraith_live_[A-Za-z0-9]{6,}/,
  /\bsk-[A-Za-z0-9]{16,}/,
  /\bS[A-Z2-7]{55}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

/**
 * Validate one fenced JSON block.
 * @param {string} body fence contents
 * @param {string} location `file:line` of the fence
 * @returns {string[]} failure messages
 */
export function validateOpsConfig(body, location) {
  const failures = [];

  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch (error) {
    failures.push(`${location}: configuration snippet is not valid JSON (${error.message})`);
    return failures;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    failures.push(`${location}: configuration snippet must be a JSON object`);
    return failures;
  }

  for (const key of Object.keys(parsed)) {
    if (!ALLOWED_ROOT_KEYS.has(key)) {
      failures.push(`${location}: unsupported configuration key "${key}"`);
    }
  }

  if (!("network" in parsed)) failures.push(`${location}: missing "network"`);
  if (!("contracts" in parsed)) failures.push(`${location}: missing "contracts"`);

  if ("contracts" in parsed) {
    const contracts = parsed.contracts;
    if (!contracts || typeof contracts !== "object" || Array.isArray(contracts)) {
      failures.push(`${location}: "contracts" must be an object`);
    } else {
      for (const key of Object.keys(contracts)) {
        if (!ALLOWED_CONTRACT_KEYS.has(key)) {
          failures.push(`${location}: unsupported contract entry "${key}"`);
        }
      }
    }
  }

  for (const pattern of SECRET_PATTERNS) {
    if (pattern.test(body)) {
      failures.push(`${location}: configuration snippet looks like it contains a live credential`);
      break;
    }
  }

  return failures;
}

/** Extract every ```json fence from an MDX document with its 1-based line. */
export function extractJsonFences(source) {
  const fences = [];
  const lines = source.split(/\r?\n/);
  let open = null;

  lines.forEach((line, index) => {
    if (line.startsWith("```")) {
      if (open === null) {
        const info = line.slice(3).trim().split(/\s+/)[0];
        open = { info, line: index + 1, body: [] };
      } else {
        if (open.info === "json") {
          fences.push({ line: open.line, body: open.body.join("\n") });
        }
        open = null;
      }
      return;
    }
    if (open) open.body.push(line);
  });

  return fences;
}

async function main() {
  const failures = [];
  let checked = 0;

  for (const guide of CONFIG_GUIDES) {
    const source = await readFile(path.join(repoRoot, guide), "utf8");
    const fences = extractJsonFences(source);
    if (fences.length === 0) {
      failures.push(`${guide}: expected at least one json configuration fence`);
      continue;
    }
    for (const fence of fences) {
      checked += 1;
      failures.push(...validateOpsConfig(fence.body, `${guide}:${fence.line}`));
    }
  }

  if (failures.length > 0) {
    console.error("Operator configuration check FAILED:");
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }

  console.log(`Operator configuration check passed (${checked} fenced configuration(s)).`);
}

if (import.meta.url === `file://${process.argv[1]}`.replace(/\\/g, "/")) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
