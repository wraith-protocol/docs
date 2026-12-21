import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  resolveContract,
  selectNetwork,
  verifyAgainstPinnedSdk,
  verifyArtifactHash,
  verifyManifestBytes,
} from "./fixtures/deployment-manifest/consumer.ts";

const repoRoot = process.cwd();
const fixtureDir = path.join(repoRoot, "scripts", "fixtures", "deployment-manifest");
const manifestPath = path.join(fixtureDir, "manifest.json");
const schemaPath = path.join(fixtureDir, "v1.json");
const sourcePinPath = path.join(fixtureDir, "source-pin.json");
const matrixPath = path.join(repoRoot, "reference", "compatibility-matrix.mdx");

async function loadFixture() {
  const [manifestBytes, schemaBytes, pinRaw] = await Promise.all([
    readFile(manifestPath),
    readFile(schemaPath),
    readFile(sourcePinPath, "utf8"),
  ]);
  return {
    manifestBytes,
    schemaBytes,
    manifest: JSON.parse(manifestBytes.toString("utf8")),
    schema: JSON.parse(schemaBytes.toString("utf8")),
    pin: JSON.parse(pinRaw),
  };
}

test("pinned manifest and v1 schema match their recorded source SHA-256 hashes", async () => {
  const { manifestBytes, schemaBytes, manifest, schema, pin } = await loadFixture();

  assert.equal(pin.repository, "https://github.com/wraith-protocol/contracts");
  assert.match(pin.commit, /^[0-9a-f]{40}$/);
  assert.equal(pin.manifestPath, "deployments/manifest.json");
  assert.equal(pin.schemaPath, "deployments/schema/v1.json");

  assert.doesNotThrow(() => verifyManifestBytes(manifestBytes, pin.manifestSha256));
  const actualSchemaSha = createHash("sha256").update(schemaBytes).digest("hex");
  assert.equal(actualSchemaSha, pin.schemaSha256);

  assert.equal(manifest.schemaVersion, schema.properties.schemaVersion.const);
  assert.equal(manifest.schemaVersion, 1);
  assert.ok(Array.isArray(manifest.deployments) && manifest.deployments.length >= 3);

  // Fails closed on tampered manifest bytes
  assert.throws(
    () => verifyManifestBytes(Buffer.from("{}"), pin.manifestSha256),
    /Manifest source SHA-256 mismatch/,
  );
});

test("manifest deployments satisfy v1 schema invariants across chains", async () => {
  const { manifest } = await loadFixture();

  const expectedAlgorithm = {
    evm: "keccak256",
    stellar: "sha256",
    solana: "sha256",
    ckb: "blake2b-256",
  };

  for (const deployment of manifest.deployments) {
    assert.ok(deployment.chain in expectedAlgorithm);
    assert.match(deployment.network, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(deployment.networkId.length > 0);
    assert.ok(deployment.contracts.length > 0);

    const deployedNames = new Set(deployment.contracts.map((c) => c.name));
    for (const u of deployment.undeployed ?? []) {
      assert.equal(deployedNames.has(u.name), false, `${u.name} in both contracts and undeployed`);
      assert.ok(u.reason.length > 0);
    }

    for (const contract of deployment.contracts) {
      assert.equal(contract.artifactHash.algorithm, expectedAlgorithm[deployment.chain]);
      assert.match(contract.artifactHash.value, /^0x[0-9a-f]{64}$/);
      assert.equal(typeof contract.deployment.height, "number");
      if (contract.external !== true) {
        assert.ok(contract.provenance, `${contract.name} missing required provenance`);
      }
    }
  }
});

test("network selection and undeployed handling fail closed", async () => {
  const { manifest } = await loadFixture();

  const horizen = selectNetwork(manifest, "evm", "horizen-testnet", "2651420");
  assert.equal(horizen.network, "horizen-testnet");

  // Unknown network or wrong networkId fails closed
  assert.throws(() => selectNetwork(manifest, "evm", "mainnet"), /not present/);
  assert.throws(() => selectNetwork(manifest, "evm", "horizen-testnet", "1"), /Network ID mismatch/);

  // Undeployed EVM contracts fail closed with manifest reason
  assert.throws(
    () => resolveContract(horizen, "WraithSender"),
    /undeployed on "horizen-testnet"/,
  );
  assert.throws(
    () => resolveContract(horizen, "WraithNames"),
    /undeployed on "horizen-testnet"/,
  );
  assert.throws(
    () => resolveContract(horizen, "WraithWithdrawer"),
    /undeployed on "horizen-testnet"/,
  );
});

test("contract resolution distinguishes external vs first-party and enforces provenance", async () => {
  const { manifest } = await loadFixture();
  const ckb = selectNetwork(manifest, "ckb", "ckb-testnet");

  // External dependency ckb-auth is rejected unless allowExternal: true
  assert.throws(
    () => resolveContract(ckb, "ckb-auth"),
    /marked external: true/,
  );
  const ckbAuth = resolveContract(ckb, "ckb-auth", { allowExternal: true });
  assert.equal(ckbAuth.external, true);

  // First-party contract with unverifiable provenance fails closed when requireSourceVerified: true
  const namesType = resolveContract(ckb, "wraith-names-type");
  assert.equal(namesType.provenance?.status, "unverifiable");
  assert.throws(
    () => resolveContract(ckb, "wraith-names-type", { requireSourceVerified: true }),
    /provenance is "unverifiable"/,
  );
});

test("first-party deployed records match pinned @wraith-protocol/sdk getDeployment()", async () => {
  const { manifest } = await loadFixture();

  const horizen = selectNetwork(manifest, "evm", "horizen-testnet");
  assert.equal(
    verifyAgainstPinnedSdk(horizen, "ERC5564Announcer", "horizen", "announcer").id,
    "0x8AE65c05E7eb48B9bA652781Bc0a3DBA09A484F3",
  );
  assert.equal(
    verifyAgainstPinnedSdk(horizen, "ERC6538Registry", "horizen", "registry").id,
    "0x953E6cEdcdfAe321796e7637d33653F6Ce05c527",
  );

  const ckb = selectNetwork(manifest, "ckb", "ckb-testnet");
  assert.equal(
    verifyAgainstPinnedSdk(ckb, "wraith-names-type", "ckb", "namesTypeCodeHash").id,
    "0xc133817d433f72ea16a2404adaf961524e9572c8378829a21968710d6182e20d",
  );

  // Tampered manifest ID fails closed against pinned SDK
  const tampered = structuredClone(horizen);
  tampered.contracts[0].id = "0x0000000000000000000000000000000000000001";
  assert.throws(
    () => verifyAgainstPinnedSdk(tampered, "ERC5564Announcer", "horizen", "announcer"),
    /SDK\/manifest mismatch/,
  );
});

test("artifact hash verification fails closed on algorithm or value mismatch", async () => {
  const { manifest } = await loadFixture();
  const solana = selectNetwork(manifest, "solana", "solana-devnet");
  const announcer = resolveContract(solana, "wraith_announcer");

  assert.doesNotThrow(() => verifyArtifactHash(announcer, announcer.artifactHash));

  assert.throws(
    () =>
      verifyArtifactHash(announcer, {
        algorithm: "keccak256",
        value: announcer.artifactHash.value,
      }),
    /Artifact hash algorithm mismatch/,
  );

  assert.throws(
    () =>
      verifyArtifactHash(announcer, {
        algorithm: "sha256",
        value: "0x0000000000000000000000000000000000000000000000000000000000000000",
      }),
    /Artifact hash mismatch/,
  );
});

test("compatibility matrix links to the deployment manifest consumer guide", async () => {
  const matrix = await readFile(matrixPath, "utf8");
  assert.match(matrix, /\/guides\/deployment-manifest-consumer/);
});
