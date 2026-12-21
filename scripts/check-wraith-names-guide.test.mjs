import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  GUIDE_PATH,
  REFERENCE_PATH,
  checkGuide,
  clientCalls,
  deployedNames,
  invokeCommands,
} from "./wraith-names-guide.mjs";

const spec = JSON.parse(await readFile("scripts/fixtures/wraith-names/contract-spec.json", "utf8"));
const guide = await readFile(GUIDE_PATH, "utf8");
const deployed = deployedNames(await readFile(REFERENCE_PATH, "utf8"));

/** Replace exactly one occurrence, so a mutation cannot silently miss. */
function mutate(text, from, to) {
  const at = text.indexOf(from);
  assert.notEqual(at, -1, `mutation target not found: ${from}`);
  return text.slice(0, at) + to + text.slice(at + from.length);
}

test("the fixture records the generated binding it came from", () => {
  assert.equal(spec.source.repository, "wraith-protocol/contracts");
  assert.match(spec.source.commit, /^[0-9a-f]{40}$/);
  assert.match(spec.source.bindingSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(spec.functions.register_subdomain, [
    "owner: address",
    "parent: string",
    "label: string",
    "stealth_meta_address: bytes",
  ]);
});

test("the guide matches the wraith-names binding and testnet deployment", () => {
  assert.deepEqual(checkGuide(guide, spec, deployed), []);
  const invoked = new Set(invokeCommands(guide).map((c) => c.fn));
  for (const fn of ["register", "register_subdomain", "resolve", "name_of", "update", "release", "extend_name_ttl"]) {
    assert.ok(invoked.has(fn), `the guide has no \`stellar contract invoke\` example for ${fn}`);
  }
  assert.ok(clientCalls(guide).length > 0, "the guide has no checked TypeScript contract call");
});

test("a renamed CLI argument is reported", () => {
  const changed = mutate(guide, "--label payments", "--subdomain payments");
  assert.match(checkGuide(changed, spec, deployed).join("\n"), /register_subdomain takes \(owner, parent, label/);
});

test("a function the contract does not have is reported", () => {
  const changed = mutate(guide, "-- register_subdomain", "-- add_subdomain");
  assert.match(checkGuide(changed, spec, deployed).join("\n"), /`add_subdomain` is not a function/);
});

test("a TypeScript call with a wrong argument is reported", () => {
  const changed = mutate(guide, "names.resolve({ name:", "names.resolve({ domain:");
  assert.match(checkGuide(changed, spec, deployed).join("\n"), /resolve takes \(name\)/);
});

test("a wrong error code is reported", () => {
  const changed = mutate(guide, "Error(Contract, #20)", "Error(Contract, #21)");
  assert.match(checkGuide(changed, spec, deployed).join("\n"), /`ParentNotFound` is Error\(Contract, #20\)/);
});

test("a subdomain call aimed at the testnet deployment is reported", () => {
  const sub = invokeCommands(guide).find((c) => c.fn === "register_subdomain");
  assert.ok(sub.contractId, "register_subdomain example has no --id");
  const changed = guide.replaceAll(sub.contractId, deployed.contractId);
  assert.match(checkGuide(changed, spec, deployed).join("\n"), /not exposed by the testnet deployment/);
});

test("the deprecated soroban binary and removed resolver API are reported", () => {
  const changed = mutate(guide, "stellar contract invoke", "soroban contract invoke") +
    "\n`customResolver.addSubdomain()`\n";
  const errors = checkGuide(changed, spec, deployed).join("\n");
  assert.match(errors, /use the `stellar` CLI/);
  assert.match(errors, /`customResolver` is not a shipped API/);
});

test("a testnet example that drifts from the deployed interface is reported", () => {
  const testnet = { ...deployed, params: { ...deployed.params, release: ["caller", "name"] } };
  assert.match(checkGuide(guide, spec, testnet).join("\n"), /release takes \(caller, name\) in the testnet deployment/);
});

test("CRLF line endings parse the same as LF", () => {
  const crlf = guide.replace(/\r?\n/g, "\r\n");
  assert.deepEqual(checkGuide(crlf, spec, deployed), []);
  assert.equal(invokeCommands(crlf).length, invokeCommands(guide).length);
  assert.equal(clientCalls(crlf).length, clientCalls(guide).length);
});

test("a client call split across lines is still checked", () => {
  const changed = mutate(guide, "names.name_of({", "names\n  .name_off(\n  {");
  assert.match(checkGuide(changed, spec, deployed).join("\n"), /`name_off` is not a function/);
});

test("a testnet client calling a function testnet lacks is reported", () => {
  const changed = mutate(guide, "names.resolve({ name:", "names.extend_name_ttl({ extend_to_ledger: 1, name:");
  assert.match(
    checkGuide(changed, spec, deployed).join("\n"),
    /`extend_name_ttl` is not exposed by the testnet deployment/,
  );
});

test("--contract-id is read like --id", () => {
  const sub = invokeCommands(guide).find((c) => c.fn === "register_subdomain");
  const changed = guide.replaceAll(`--id ${sub.contractId}`, `--contract-id ${deployed.contractId}`);
  assert.equal(invokeCommands(changed).find((c) => c.fn === "register_subdomain").contractId, deployed.contractId);
  assert.match(checkGuide(changed, spec, deployed).join("\n"), /`register_subdomain` is not exposed by the testnet/);
});

test("an argument without a value is reported", () => {
  const changed = mutate(guide, "--label payments", "--label");
  assert.match(checkGuide(changed, spec, deployed).join("\n"), /passes `label` without a value/);
});

test("a duplicated argument is reported", () => {
  const changed = mutate(guide, "--label payments", "--label payments --label team");
  assert.match(checkGuide(changed, spec, deployed).join("\n"), /passes `label` more than once/);
});

test("an extra positional value after an argument is reported", () => {
  const changed = mutate(guide, "--parent alice", "--parent alice bob");
  assert.match(checkGuide(changed, spec, deployed).join("\n"), /register_subdomain has unexpected value\(s\) `bob`/);
});

test("quoted --flag=value contract IDs are recognised", () => {
  const sub = invokeCommands(guide).find((c) => c.fn === "register_subdomain");
  const changed = guide.replaceAll(`--id ${sub.contractId}`, `--contract-id="${deployed.contractId}"`);
  assert.equal(invokeCommands(changed).find((c) => c.fn === "register_subdomain").contractId, deployed.contractId);
  assert.match(checkGuide(changed, spec, deployed).join("\n"), /`register_subdomain` is not exposed by the testnet/);
  const quotedArg = mutate(guide, "--label payments", "--label='payments'");
  assert.deepEqual(checkGuide(quotedArg, spec, deployed), []);
});

test("fixture --check compares CRLF checkouts as LF and still checks provenance", async () => {
  const { fixtureStatus } = await import("./generate-wraith-names-fixture.mjs");
  const lf = await readFile("scripts/fixtures/wraith-names/contract-spec.json", "utf8");
  const crlf = lf.replace(/\r?\n/g, "\r\n");
  assert.equal(fixtureStatus(crlf, lf.replace(/\r\n/g, "\n")), "ok");
  const moved = lf.replace(spec.source.commit, "0".repeat(40));
  assert.equal(fixtureStatus(crlf, moved), "provenance");
  const changed = JSON.stringify({ ...spec, errors: { NamesError: { ...spec.errors.NamesError, NotOwner: 70 } } });
  assert.equal(fixtureStatus(crlf, changed), "spec");
});
