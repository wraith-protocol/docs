#!/usr/bin/env node
/**
 * generate-wraith-names-fixture.mjs
 *
 * Writes scripts/fixtures/wraith-names/contract-spec.json from the generated
 * TypeScript binding of the wraith-names contract in a local checkout of
 * wraith-protocol/contracts. The binding embeds the contract spec as base64
 * XDR (`new ContractSpec([...])`); this script decodes it with
 * @stellar/stellar-sdk and keeps only what the Wraith Names guide is checked
 * against: every function with its argument names and types, and the
 * NamesError codes. It cross-checks the functions against the ABI snapshot
 * that the contracts repository generates alongside the binding.
 *
 * The drift test (scripts/check-wraith-names-guide.test.mjs) reads only the
 * committed fixture, so CI needs no network and no contracts checkout.
 *
 * Inputs are read from a commit with `git show`, never from the working tree,
 * so the recorded commit and hashes always describe what was decoded.
 *
 * Usage:
 *   node scripts/generate-wraith-names-fixture.mjs --contracts ../contracts [--ref <rev>]
 *   node scripts/generate-wraith-names-fixture.mjs --contracts ../contracts --check [--ref <rev>]
 *
 * --ref defaults to HEAD when writing and to the fixture's recorded commit with
 * --check, which then verifies the whole fixture, provenance included. Pass
 * `--check --ref origin/develop` to see whether upstream has moved.
 * WRAITH_CONTRACTS_DIR may be used instead of --contracts.
 */

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { contract } from "@stellar/stellar-sdk";

export const FIXTURE_PATH = "scripts/fixtures/wraith-names/contract-spec.json";
const BINDING_PATH = "stellar/bindings/typescript/wraith-names/src/index.ts";
const ABI_PATH = "stellar/abi/wraith_names.json";

/** Hash of the file with line endings normalised to LF. */
function sha256(text) {
  return createHash("sha256").update(text.replace(/\r\n/g, "\n")).digest("hex");
}

/** The base64 spec entries passed to `new ContractSpec([...])` in a binding. */
export function specEntriesFromBinding(source) {
  const start = source.indexOf("new ContractSpec([");
  if (start === -1) throw new Error("binding has no `new ContractSpec([` call");
  const end = source.indexOf("])", start);
  const entries = [...source.slice(start, end).matchAll(/"([A-Za-z0-9+/=]+)"/g)].map((m) => m[1]);
  if (entries.length === 0) throw new Error("binding ContractSpec has no entries");
  return entries;
}

function typeName(def) {
  const kind = def.switch().name.replace(/^scSpecType/, "");
  switch (kind) {
    case "BytesN":
      return `bytes_n<${def.bytesN().n()}>`;
    case "Vec":
      return `vec<${typeName(def.vec().elementType())}>`;
    case "Option":
      return `option<${typeName(def.option().valueType())}>`;
    case "Map":
      return `map<${typeName(def.map().keyType())}, ${typeName(def.map().valueType())}>`;
    case "Udt":
      return def.udt().name().toString();
    default:
      return kind.toLowerCase();
  }
}

/** Functions and the NamesError enum, decoded from base64 spec entries. */
export function summariseSpec(entries) {
  const spec = new contract.Spec(entries);
  const functions = {};
  for (const fn of spec.funcs()) {
    functions[fn.name().toString()] = fn
      .inputs()
      .map((input) => `${input.name().toString()}: ${typeName(input.type())}`);
  }
  const errorEnum = spec.entries
    .filter((entry) => entry.switch().name === "scSpecEntryUdtErrorEnumV0")
    .map((entry) => entry.udtErrorEnumV0())
    .find((e) => e.name().toString() === "NamesError");
  if (!errorEnum) throw new Error("binding spec has no NamesError enum");
  const errors = Object.fromEntries(
    errorEnum
      .cases()
      .map((c) => [c.name().toString(), c.value()])
      .sort((a, b) => a[1] - b[1]),
  );
  const sorted = Object.fromEntries(Object.entries(functions).sort(([a], [b]) => a.localeCompare(b)));
  return { functions: sorted, errors: { NamesError: errors } };
}

function assertMatchesAbi(summary, abi) {
  const abiFunctions = Object.fromEntries(
    abi
      .filter((entry) => entry.function_v0)
      .map(({ function_v0: fn }) => [fn.name, fn.inputs.map((input) => input.name)]),
  );
  const names = Object.keys(summary.functions);
  const problems = [];
  for (const name of new Set([...names, ...Object.keys(abiFunctions)])) {
    const fromBinding = summary.functions[name]?.map((arg) => arg.split(":")[0]);
    const fromAbi = abiFunctions[name];
    if (JSON.stringify(fromBinding) !== JSON.stringify(fromAbi)) {
      problems.push(`${name}: binding ${JSON.stringify(fromBinding)} vs ABI ${JSON.stringify(fromAbi)}`);
    }
  }
  if (problems.length > 0) {
    throw new Error(`binding and ABI snapshot disagree:\n  ${problems.join("\n  ")}`);
  }
}

/**
 * Compare a committed fixture with freshly generated output: "ok", "spec"
 * (functions or errors differ) or "provenance" (commit or hashes differ).
 * A checkout with core.autocrlf=true has CRLF on disk, so compare as LF.
 */
export function fixtureStatus(current, output) {
  const lf = (text) => text.replace(/\r\n/g, "\n");
  const spec = (text) => {
    const parsed = JSON.parse(text || "{}");
    return JSON.stringify({ functions: parsed.functions, errors: parsed.errors });
  };
  if (spec(current) !== spec(output)) return "spec";
  return lf(current) === lf(output) ? "ok" : "provenance";
}

function git(dir, args) {
  const result = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed in ${dir}: ${result.stderr.trim()}`);
  return result.stdout;
}

async function main() {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const dirFlag = args.indexOf("--contracts");
  const contractsDir = dirFlag === -1 ? process.env.WRAITH_CONTRACTS_DIR : args[dirFlag + 1];
  if (!contractsDir) {
    console.error("Pass --contracts <path to a wraith-protocol/contracts checkout> or set WRAITH_CONTRACTS_DIR.");
    process.exit(2);
  }

  const refFlag = args.indexOf("--ref");
  const current = await readFile(FIXTURE_PATH, "utf8").catch(() => "");
  const ref = refFlag !== -1 ? args[refFlag + 1] : check ? JSON.parse(current || "{}").source?.commit : "HEAD";
  if (!ref) {
    console.error(`No --ref given and ${FIXTURE_PATH} records no commit.`);
    process.exit(2);
  }
  const commit = git(contractsDir, ["rev-parse", "--verify", `${ref}^{commit}`]).trim();
  const binding = git(contractsDir, ["show", `${commit}:${BINDING_PATH}`]);
  const abi = git(contractsDir, ["show", `${commit}:${ABI_PATH}`]);
  const summary = summariseSpec(specEntriesFromBinding(binding));
  assertMatchesAbi(summary, JSON.parse(abi));

  const fixture = {
    source: {
      repository: "wraith-protocol/contracts",
      commit,
      binding: BINDING_PATH,
      bindingSha256: sha256(binding),
      abi: ABI_PATH,
      abiSha256: sha256(abi),
      regenerate: "node scripts/generate-wraith-names-fixture.mjs --contracts <contracts checkout>",
    },
    ...summary,
  };
  const output = `${JSON.stringify(fixture, null, 2)}\n`;

  if (check) {
    const status = fixtureStatus(current, output);
    if (status === "spec") {
      console.error(`${FIXTURE_PATH}: the contract spec differs from the binding at ${commit}. Regenerate it.`);
      process.exit(1);
    }
    if (status === "provenance") {
      console.error(
        `${FIXTURE_PATH}: the spec matches ${commit}, but the recorded commit or hashes do not. Regenerate it.`,
      );
      process.exit(1);
    }
    console.log(`${FIXTURE_PATH} matches the binding at ${commit}, provenance included.`);
    return;
  }

  await mkdir(path.dirname(FIXTURE_PATH), { recursive: true });
  await writeFile(FIXTURE_PATH, output);
  console.log(
    `Wrote ${FIXTURE_PATH}: ${Object.keys(fixture.functions).length} functions, ` +
      `${Object.keys(fixture.errors.NamesError).length} NamesError codes from ${fixture.source.commit}.`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message ?? error);
    process.exit(1);
  });
}
