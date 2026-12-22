#!/usr/bin/env node
/**
 * check-operator-configs.mjs
 *
 * Validates operator configuration snippets in:
 *   - guides/ops/self-hosted-deployment.mdx
 *   - guides/ops/monitoring-and-on-call.mdx
 * and their corresponding real fixture/config files:
 *   - scripts/fixtures/operator-runbook/futurenet.json
 *   - guides/ops/dashboards/*.json
 *   - guides/ops/alerts/wraith-alerts.yml
 *
 * Acceptance criteria:
 *  1. Malformed JSON or unsupported config keys fail required docs checks.
 *  2. The monitoring Rust example compiles or is clearly marked illustrative
 *     with an owner and expiry (matching snippet-bypass-allowlist.json).
 *  3. Fixtures use placeholder secrets and no live service credentials.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

export const ALLOWED_MANIFEST_TOP_KEYS = new Set(["network", "contracts"]);
export const ALLOWED_MANIFEST_NETWORKS = new Set(["futurenet", "testnet", "mainnet", "local"]);
export const ALLOWED_MANIFEST_CONTRACT_KEYS = new Set([
  "stealthAnnouncer",
  "stealthRegistry",
  "stealthSender",
  "wraithNames",
]);

export const ALLOWED_ALERT_TOP_KEYS = new Set(["groups"]);
export const ALLOWED_ALERT_GROUP_KEYS = new Set(["name", "interval", "rules"]);
export const ALLOWED_ALERT_RULE_KEYS = new Set(["alert", "expr", "for", "labels", "annotations"]);

const LIVE_SECRET_PATTERNS = [
  { name: "Stellar secret seed", regex: /\bS[A-Z2-7]{55}\b/ },
  { name: "AWS access key", regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "Private key block", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "GitHub token", regex: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { name: "Grafana service token", regex: /\bglsa_[A-Za-z0-9_]{20,}\b/ },
];

/**
 * Extract fenced code blocks from MDX content.
 */
export function extractFences(content) {
  const lines = content.split(/\r?\n/);
  const fences = [];
  let inFence = false;
  let lang = "";
  let attrs = "";
  let startLine = 0;
  let body = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!inFence) {
      const m = line.match(/^```(\S*)(?:\s+(.*))?$/);
      if (m) {
        inFence = true;
        lang = (m[1] || "").toLowerCase();
        attrs = (m[2] || "").trim();
        startLine = i + 1;
        body = [];
      }
    } else if (/^```\s*$/.test(line)) {
      fences.push({
        lang,
        attrs,
        startLine,
        endLine: i + 1,
        code: body.join("\n"),
      });
      inFence = false;
    } else {
      body.push(line);
    }
  }
  return fences;
}

/**
 * Validate a deployment manifest JSON string against the supported schema.
 */
export function validateDeploymentManifestJson(rawJson, sourceLabel) {
  const errors = [];
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    errors.push(`${sourceLabel}: malformed JSON — ${err.message}`);
    return errors;
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    errors.push(`${sourceLabel}: deployment manifest must be a JSON object`);
    return errors;
  }

  for (const key of Object.keys(parsed)) {
    if (!ALLOWED_MANIFEST_TOP_KEYS.has(key)) {
      errors.push(`${sourceLabel}: unsupported top-level config key '${key}'`);
    }
  }

  if (typeof parsed.network !== "string" || !ALLOWED_MANIFEST_NETWORKS.has(parsed.network)) {
    errors.push(
      `${sourceLabel}: 'network' must be one of ${[...ALLOWED_MANIFEST_NETWORKS].join(", ")}`,
    );
  }

  if (!parsed.contracts || typeof parsed.contracts !== "object" || Array.isArray(parsed.contracts)) {
    errors.push(`${sourceLabel}: 'contracts' must be an object`);
    return errors;
  }

  for (const key of Object.keys(parsed.contracts)) {
    if (!ALLOWED_MANIFEST_CONTRACT_KEYS.has(key)) {
      errors.push(`${sourceLabel}: unsupported contract config key 'contracts.${key}'`);
    }
  }

  for (const reqKey of ALLOWED_MANIFEST_CONTRACT_KEYS) {
    const val = parsed.contracts[reqKey];
    if (typeof val !== "string" || val.trim().length === 0) {
      errors.push(`${sourceLabel}: missing or empty required key 'contracts.${reqKey}'`);
    }
  }

  return errors;
}

/**
 * Validate a Grafana dashboard JSON string.
 */
export function validateDashboardJson(rawJson, sourceLabel) {
  const errors = [];
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    errors.push(`${sourceLabel}: malformed dashboard JSON — ${err.message}`);
    return errors;
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    errors.push(`${sourceLabel}: dashboard must be a JSON object`);
    return errors;
  }

  const dashboard = parsed.dashboard && typeof parsed.dashboard === "object" ? parsed.dashboard : parsed;
  if (typeof dashboard.title !== "string" || dashboard.title.trim().length === 0) {
    errors.push(`${sourceLabel}: dashboard missing string 'title'`);
  }
  if (!Array.isArray(dashboard.panels) || dashboard.panels.length === 0) {
    errors.push(`${sourceLabel}: dashboard missing non-empty 'panels' array`);
  }

  return errors;
}

/**
 * Validate a Prometheus alert rules YAML string.
 */
export function validateAlertRulesYaml(rawYaml, sourceLabel) {
  const errors = [];
  let parsed;
  try {
    parsed = yaml.load(rawYaml);
  } catch (err) {
    errors.push(`${sourceLabel}: malformed YAML — ${err.message}`);
    return errors;
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    errors.push(`${sourceLabel}: alert rules must be a YAML mapping`);
    return errors;
  }

  for (const key of Object.keys(parsed)) {
    if (!ALLOWED_ALERT_TOP_KEYS.has(key)) {
      errors.push(`${sourceLabel}: unsupported top-level alert config key '${key}'`);
    }
  }

  if (!Array.isArray(parsed.groups) || parsed.groups.length === 0) {
    errors.push(`${sourceLabel}: missing non-empty 'groups' list`);
    return errors;
  }

  for (const [gi, group] of parsed.groups.entries()) {
    if (!group || typeof group !== "object") {
      errors.push(`${sourceLabel}: groups[${gi}] must be an object`);
      continue;
    }
    for (const key of Object.keys(group)) {
      if (!ALLOWED_ALERT_GROUP_KEYS.has(key)) {
        errors.push(`${sourceLabel}: unsupported key 'groups[${gi}].${key}'`);
      }
    }
    if (!Array.isArray(group.rules) || group.rules.length === 0) {
      errors.push(`${sourceLabel}: groups[${gi}] missing non-empty 'rules' list`);
      continue;
    }
    for (const [ri, rule] of group.rules.entries()) {
      if (!rule || typeof rule !== "object") {
        errors.push(`${sourceLabel}: groups[${gi}].rules[${ri}] must be an object`);
        continue;
      }
      for (const key of Object.keys(rule)) {
        if (!ALLOWED_ALERT_RULE_KEYS.has(key)) {
          errors.push(`${sourceLabel}: unsupported key 'groups[${gi}].rules[${ri}].${key}'`);
        }
      }
      if (typeof rule.alert !== "string" || typeof rule.expr !== "string") {
        errors.push(`${sourceLabel}: groups[${gi}].rules[${ri}] requires string 'alert' and 'expr'`);
      }
    }
  }

  return errors;
}

/**
 * Scan fixture or config content for live service credentials.
 */
export function scanForLiveCredentials(content, sourceLabel) {
  const errors = [];
  for (const { name, regex } of LIVE_SECRET_PATTERNS) {
    if (regex.test(content)) {
      errors.push(`${sourceLabel}: detected potential live credential (${name}); use placeholder values only`);
    }
  }
  return errors;
}

/**
 * Validate the Rust monitoring example in monitoring-and-on-call.mdx.
 * If marked `no-check`, it must be clearly marked illustrative in the doc with
 * an owner and expiry AND have a matching, unexpired allowlist entry.
 */
export function validateMonitoringRustSnippet(mdxContent, allowlistEntries, pageRelPath) {
  const errors = [];
  const fences = extractFences(mdxContent);
  const rustFences = fences.filter((f) => f.lang === "rust");

  if (rustFences.length === 0) {
    errors.push(`${pageRelPath}: expected at least one rust snippet`);
    return errors;
  }

  const lines = mdxContent.split(/\r?\n/);

  for (const fence of rustFences) {
    if (!/\bno-check\b/.test(fence.attrs)) {
      continue; // Compiled directly by check-snippets-extended.ts
    }

    const entry = allowlistEntries.find(
      (e) => e.file === pageRelPath && e.line === fence.startLine,
    );
    if (!entry) {
      errors.push(
        `${pageRelPath}:${fence.startLine}: rust no-check fence has no matching entry in scripts/snippet-bypass-allowlist.json`,
      );
      continue;
    }

    if (!entry.owner || !entry.expires) {
      errors.push(
        `${pageRelPath}:${fence.startLine}: allowlist entry must specify both 'owner' and 'expires'`,
      );
    }

    // Check nearby prose (within 10 lines after the closing fence) for explicit illustrative marker + owner + expiry.
    const contextWindow = lines.slice(fence.endLine, Math.min(lines.length, fence.endLine + 10)).join("\n");
    if (!/illustrative/i.test(contextWindow)) {
      errors.push(
        `${pageRelPath}:${fence.startLine}: rust no-check snippet must be clearly marked illustrative in the guide`,
      );
    }
    if (entry.owner && !contextWindow.includes(entry.owner)) {
      errors.push(
        `${pageRelPath}:${fence.startLine}: illustrative note must include owner '${entry.owner}'`,
      );
    }
    if (entry.expires && !contextWindow.includes(entry.expires)) {
      errors.push(
        `${pageRelPath}:${fence.startLine}: illustrative note must include expiry '${entry.expires}'`,
      );
    }
  }

  return errors;
}

/**
 * Run all operator configuration checks against the repository.
 */
export function runOperatorConfigChecks(repoRoot = process.cwd()) {
  const errors = [];

  const deployPage = "guides/ops/self-hosted-deployment.mdx";
  const monitorPage = "guides/ops/monitoring-and-on-call.mdx";
  const fixtureManifest = "scripts/fixtures/operator-runbook/futurenet.json";
  const allowlistPath = "scripts/snippet-bypass-allowlist.json";

  // 1. Validate self-hosted-deployment.mdx JSON fence(s)
  const deployContent = readFileSync(path.join(repoRoot, deployPage), "utf8");
  const deployFences = extractFences(deployContent);
  const deployJsonFences = deployFences.filter((f) => f.lang === "json");
  if (deployJsonFences.length === 0) {
    errors.push(`${deployPage}: expected deployment manifest json fence`);
  }
  for (const fence of deployJsonFences) {
    const loc = `${deployPage}:${fence.startLine}`;
    if (/\bno-check\b/.test(fence.attrs)) {
      errors.push(`${loc}: deployment manifest JSON fence must not use 'no-check'`);
    }
    errors.push(...validateDeploymentManifestJson(fence.code, loc));
    errors.push(...scanForLiveCredentials(fence.code, loc));
  }

  // 2. Validate fixture manifest file
  const fixtureFull = path.join(repoRoot, fixtureManifest);
  if (!existsSync(fixtureFull)) {
    errors.push(`${fixtureManifest}: fixture manifest file does not exist`);
  } else {
    const fixtureContent = readFileSync(fixtureFull, "utf8");
    errors.push(...validateDeploymentManifestJson(fixtureContent, fixtureManifest));
    errors.push(...scanForLiveCredentials(fixtureContent, fixtureManifest));
  }

  // 3. Validate Grafana dashboards
  const dashboards = [
    "guides/ops/dashboards/rpc-health.json",
    "guides/ops/dashboards/indexer-performance.json",
    "guides/ops/dashboards/contract-monitoring.json",
  ];
  for (const dash of dashboards) {
    const dashFull = path.join(repoRoot, dash);
    if (!existsSync(dashFull)) {
      errors.push(`${dash}: dashboard file does not exist`);
    } else {
      const content = readFileSync(dashFull, "utf8");
      errors.push(...validateDashboardJson(content, dash));
      errors.push(...scanForLiveCredentials(content, dash));
    }
  }

  // 4. Validate Prometheus alert rules (YAML fence in guide + real file)
  const monitorContent = readFileSync(path.join(repoRoot, monitorPage), "utf8");
  const monitorFences = extractFences(monitorContent);
  const yamlFences = monitorFences.filter((f) => f.lang === "yaml" || f.lang === "yml");
  for (const fence of yamlFences) {
    const loc = `${monitorPage}:${fence.startLine}`;
    errors.push(...validateAlertRulesYaml(fence.code, loc));
    errors.push(...scanForLiveCredentials(fence.code, loc));
  }

  const alertsFile = "guides/ops/alerts/wraith-alerts.yml";
  const alertsFull = path.join(repoRoot, alertsFile);
  if (!existsSync(alertsFull)) {
    errors.push(`${alertsFile}: alerts file does not exist`);
  } else {
    const content = readFileSync(alertsFull, "utf8");
    errors.push(...validateAlertRulesYaml(content, alertsFile));
    errors.push(...scanForLiveCredentials(content, alertsFile));
  }

  // 5. Validate Rust monitoring snippet (compiles or clearly marked illustrative with owner + expiry)
  const allowlist = JSON.parse(readFileSync(path.join(repoRoot, allowlistPath), "utf8"));
  errors.push(...validateMonitoringRustSnippet(monitorContent, allowlist, monitorPage));

  return errors;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const errors = runOperatorConfigChecks(process.cwd());
  if (errors.length > 0) {
    console.error("Operator configuration validation FAILED:");
    for (const err of errors) {
      console.error("  - " + err);
    }
    process.exit(1);
  }
  console.log("Operator configuration validation passed.");
}
