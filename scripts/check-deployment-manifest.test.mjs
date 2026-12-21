import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  assertProvenance,
  resolveContract,
  selectLiveNetwork,
  verifyAgainstPinnedSdk,
  verifyArtifactHash,
} from "./fixtures/deployment-manifest/consumer.ts";

const repoRoot = process.cwd();
const fixtureDir = path.join(repoRoot, "scripts", "fixtures", "deployment-manifest");
const manifestPath = path.join(fixtureDir, "manifest.json");
const schemaPath = path.join(fixtureDir, "schema.json");
const matrixPath = path.join(repoRoot, "reference", "compatibility-matrix.mdx");

async function loadManifest() {
  return JSON.parse(await readFile(manifestPath, "utf8"));
}

test("manifest fixture satisfies schema structure and pinned provenance", async () => {
  const [manifest, schema] = await Promise.all([
    loadManifest(),
    readFile(schemaPath, "utf8").then((raw) => JSON.parse(raw)),
  ]);

  assert.equal(manifest.schemaVersion, schema.properties.schemaVersion.const);
  assert.doesNotThrow(() =>
    assertProvenance(manifest, {
      repository: "https://github.com/wraith-protocol/contracts",
      commit: manifest.provenance.commit,
      manifestSha256: manifest.provenance.manifestSha256,
    }),
  );

  // Fails closed on provenance mismatch
  assert.throws(
    () =>
      assertProvenance(manifest, {
        repository: "https://github.com/wraith-protocol/contracts",
        commit: "0000000000000000000000000000000000000000",
        manifestSha256: manifest.provenance.manifestSha256,
      }),
    /Provenance commit mismatch/,
  );

  assert.throws(
    () =>
      assertProvenance(manifest, {
        repository: "https://github.com/wraith-protocol/contracts",
        commit: manifest.provenance.commit,
        manifestSha256: "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
      }),
    /Provenance hash mismatch/,
  );
});

test("network selection fails closed on unknown, not-deployed, and pending networks", async () => {
  const manifest = await loadManifest();

  assert.equal(selectLiveNetwork(manifest, "stellar-testnet").status, "live");
  assert.equal(selectLiveNetwork(manifest, "evm-horizen-testnet").status, "live");
  assert.equal(selectLiveNetwork(manifest, "ckb-testnet").status, "live");

  assert.throws(() => selectLiveNetwork(manifest, "unknown-chain"), /Unknown network/);
  assert.throws(() => selectLiveNetwork(manifest, "stellar-futurenet"), /not live/);
  assert.throws(() => selectLiveNetwork(manifest, "stellar-mainnet"), /not live/);
  assert.throws(() => selectLiveNetwork(manifest, "solana-devnet"), /not live/);
});

test("contract resolution distinguishes first-party vs external and fails closed on undeployed", async () => {
  const manifest = await loadManifest();
  const stellar = selectLiveNetwork(manifest, "stellar-testnet");

  const announcer = resolveContract(stellar, "stealth-announcer", {
    requiredOwnership: "first-party",
  });
  assert.equal(announcer.address, "CCJLJ2QRBJAAKIG6ELNQVXLLWMKKWVN5O2FKWUETHZGMPAD4MHK7WVWL");

  // External artifact rejected when first-party is required
  assert.throws(
    () => resolveContract(stellar, "native-xlm-sac", { requiredOwnership: "first-party" }),
    /ownership "external", expected "first-party"/,
  );

  // External artifact accepted only when explicitly requested
  const nativeXlm = resolveContract(stellar, "native-xlm-sac", {
    requiredOwnership: "external",
  });
  assert.equal(nativeXlm.ownership, "external");

  // Undeployed contracts fail closed
  assert.throws(
    () => resolveContract(stellar, "stealth-registry", { requiredOwnership: "first-party" }),
    /not deployed/,
  );
  assert.throws(
    () => resolveContract(stellar, "stealth-sender", { requiredOwnership: "first-party" }),
    /not deployed/,
  );
});

test("first-party deployed records match pinned @wraith-protocol/sdk getDeployment()", async () => {
  const manifest = await loadManifest();

  const stellar = selectLiveNetwork(manifest, "stellar-testnet");
  assert.equal(
    verifyAgainstPinnedSdk(stellar, "stealth-announcer"),
    "CCJLJ2QRBJAAKIG6ELNQVXLLWMKKWVN5O2FKWUETHZGMPAD4MHK7WVWL",
  );
  assert.equal(
    verifyAgainstPinnedSdk(stellar, "wraith-names"),
    "CDEMB3MAE62ZOCCKZPTYSXR5CS5WVENPOU5MDVK4PNKTZXFVDC74AFBV",
  );

  const evm = selectLiveNetwork(manifest, "evm-horizen-testnet");
  assert.equal(
    verifyAgainstPinnedSdk(evm, "ERC5564Announcer"),
    "0x8AE65c05E7eb48B9bA652781Bc0a3DBA09A484F3",
  );
  assert.equal(
    verifyAgainstPinnedSdk(evm, "ERC6538Registry"),
    "0x953E6cEdcdfAe321796e7637d33653F6Ce05c527",
  );
  assert.equal(
    verifyAgainstPinnedSdk(evm, "WraithSender"),
    "0x226C5eb4e139D9fa01cc09eA318638b090b12095",
  );
  assert.equal(
    verifyAgainstPinnedSdk(evm, "WraithNames"),
    "0x3d46f709a99A3910f52bD292211Eb5D557F882D6",
  );

  const ckb = selectLiveNetwork(manifest, "ckb-testnet");
  assert.equal(
    verifyAgainstPinnedSdk(ckb, "wraith-names-type"),
    "0xc133817d433f72ea16a2404adaf961524e9572c8378829a21968710d6182e20d",
  );

  // Tampered manifest address fails closed against pinned SDK
  const tampered = structuredClone(stellar);
  tampered.contracts["stealth-announcer"].address =
    "CDEMB3MAE62ZOCCKZPTYSXR5CS5WVENPOU5MDVK4PNKTZXFVDC74AFBV";
  assert.throws(
    () => verifyAgainstPinnedSdk(tampered, "stealth-announcer"),
    /SDK\/manifest mismatch/,
  );
});

test("artifact hash verification fails closed on mismatch", async () => {
  const manifest = await loadManifest();
  const stellar = selectLiveNetwork(manifest, "stellar-testnet");
  const announcer = resolveContract(stellar, "stealth-announcer");

  assert.doesNotThrow(() =>
    verifyArtifactHash(
      announcer,
      "7ef72be0b50f6b25ddd935aa0c0abcf18af28754a2e16fb5b40dcf9a4b497fc8",
    ),
  );

  assert.throws(
    () =>
      verifyArtifactHash(
        announcer,
        "0000000000000000000000000000000000000000000000000000000000000000",
      ),
    /Artifact hash mismatch/,
  );
});

test("compatibility matrix links to the deployment manifest consumer guide", async () => {
  const matrix = await readFile(matrixPath, "utf8");
  assert.match(matrix, /\/guides\/deployment-manifest-consumer/);
});
