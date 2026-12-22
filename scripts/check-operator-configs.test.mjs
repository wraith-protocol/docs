import test from "node:test";
import assert from "node:assert/strict";
import {
  runOperatorConfigChecks,
  validateDeploymentManifestJson,
  validateDashboardJson,
  validateAlertRulesYaml,
  scanForLiveCredentials,
  validateMonitoringRustSnippet,
} from "./check-operator-configs.mjs";

test("repository operator configs pass validation", () => {
  const errors = runOperatorConfigChecks(process.cwd());
  assert.deepEqual(errors, [], errors.join("\n"));
});

test("malformed deployment manifest JSON fails validation", () => {
  const malformed = `{
    "network": "futurenet",
    "contracts": {
      "stealthAnnouncer": "CAAA..."
  }`;
  const errors = validateDeploymentManifestJson(malformed, "test.mdx:1");
  assert.ok(errors.length > 0);
  assert.match(errors[0], /malformed JSON/);
});

test("unsupported config keys in deployment manifest fail validation", () => {
  const withUnsupported = JSON.stringify({
    network: "futurenet",
    unsupportedTopKey: true,
    contracts: {
      stealthAnnouncer: "CAAA...",
      stealthRegistry: "CBBB...",
      stealthSender: "CCCC...",
      wraithNames: "CDDD...",
      extraContract: "CEEE...",
    },
  });
  const errors = validateDeploymentManifestJson(withUnsupported, "test.mdx:1");
  assert.ok(errors.some((e) => e.includes("unsupported top-level config key 'unsupportedTopKey'")));
  assert.ok(errors.some((e) => e.includes("unsupported contract config key 'contracts.extraContract'")));
});

test("malformed dashboard JSON fails validation", () => {
  const errors = validateDashboardJson("{ bad json", "dash.json");
  assert.ok(errors.length > 0);
  assert.match(errors[0], /malformed dashboard JSON/);
});

test("unsupported alert YAML key fails validation", () => {
  const badYaml = `
unsupported_root: true
groups:
  - name: test
    rules:
      - alert: TestAlert
        expr: up == 0
`;
  const errors = validateAlertRulesYaml(badYaml, "alerts.yml");
  assert.ok(errors.some((e) => e.includes("unsupported top-level alert config key 'unsupported_root'")));
});

test("live credentials in fixtures fail validation", () => {
  const fakeSeed = "S" + "A".repeat(55);
  const errors = scanForLiveCredentials(`{"secret": "${fakeSeed}"}`, "fixture.json");
  assert.ok(errors.some((e) => e.includes("Stellar secret seed")));
});

test("rust no-check monitoring snippet without illustrative marker fails", () => {
  const mdx = [
    "```rust no-check",
    "fn demo() {}",
    "```",
    "Some unrelated text.",
  ].join("\n");
  const allowlist = [
    {
      file: "guides/ops/monitoring-and-on-call.mdx",
      line: 1,
      owner: "@truthixify",
      expires: "2027-11-20",
    },
  ];
  const errors = validateMonitoringRustSnippet(
    mdx,
    allowlist,
    "guides/ops/monitoring-and-on-call.mdx",
  );
  assert.ok(errors.some((e) => e.includes("clearly marked illustrative")));
});
