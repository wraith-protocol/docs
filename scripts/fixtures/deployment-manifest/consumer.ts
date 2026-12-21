import { getDeployment as getCkbDeployment } from "@wraith-protocol/sdk/chains/ckb";
import { getDeployment as getEvmDeployment } from "@wraith-protocol/sdk/chains/evm";
import { getDeployment as getSolanaDeployment } from "@wraith-protocol/sdk/chains/solana";
import { getDeployment as getStellarDeployment } from "@wraith-protocol/sdk/chains/stellar";

export type ChainFamily = "evm" | "stellar" | "solana" | "ckb";
export type NetworkStatus = "live" | "pending" | "not-deployed";
export type ContractStatus = "deployed" | "undeployed" | "pending";
export type ArtifactOwnership = "first-party" | "external";

export interface ManifestProvenance {
  repository: string;
  commit: string;
  sourcePath: string;
  manifestSha256: string;
}

export interface ContractRecord {
  ownership: ArtifactOwnership;
  status: ContractStatus;
  sdkKey: string | null;
  address: string | null;
  version: string | null;
  artifactHash: string | null;
  deploymentBlock: number | null;
  upgradeable: boolean;
  admin: string | null;
  upgradeTimelockSeconds: number | null;
}

export interface NetworkManifest {
  chain: ChainFamily;
  environment: "mainnet" | "testnet" | "devnet" | "futurenet";
  status: NetworkStatus;
  sdkNetwork: string | null;
  networkId: string | number | null;
  contracts: Record<string, ContractRecord>;
}

export interface DeploymentManifest {
  schemaVersion: "1.0.0";
  generatedAt: string;
  provenance: ManifestProvenance;
  networks: Record<string, NetworkManifest>;
}

export interface PinnedProvenance {
  repository: string;
  commit: string;
  manifestSha256: string;
}

const COMMIT_RE = /^[0-9a-f]{40}$/;
const SHA256_RE = /^(0x)?[0-9a-fA-F]{64}$/;

export function assertProvenance(
  manifest: DeploymentManifest,
  expected: PinnedProvenance,
): void {
  if (manifest.schemaVersion !== "1.0.0") {
    throw new Error(`Unsupported manifest schemaVersion: ${manifest.schemaVersion}`);
  }
  if (!COMMIT_RE.test(manifest.provenance.commit)) {
    throw new Error(`Invalid provenance commit SHA: ${manifest.provenance.commit}`);
  }
  if (!SHA256_RE.test(manifest.provenance.manifestSha256)) {
    throw new Error(`Invalid provenance manifestSha256: ${manifest.provenance.manifestSha256}`);
  }
  if (manifest.provenance.repository !== expected.repository) {
    throw new Error(
      `Provenance repository mismatch: expected ${expected.repository}, got ${manifest.provenance.repository}`,
    );
  }
  if (manifest.provenance.commit !== expected.commit) {
    throw new Error(
      `Provenance commit mismatch: expected ${expected.commit}, got ${manifest.provenance.commit}`,
    );
  }
  if (manifest.provenance.manifestSha256.toLowerCase() !== expected.manifestSha256.toLowerCase()) {
    throw new Error(
      `Provenance hash mismatch: expected ${expected.manifestSha256}, got ${manifest.provenance.manifestSha256}`,
    );
  }
}

export function selectLiveNetwork(
  manifest: DeploymentManifest,
  networkKey: string,
): NetworkManifest {
  const network = manifest.networks[networkKey];
  if (!network) {
    throw new Error(`Unknown network "${networkKey}" in deployment manifest`);
  }
  if (network.status !== "live") {
    throw new Error(
      `Network "${networkKey}" is not live (status: "${network.status}"); refusing to continue`,
    );
  }
  return network;
}

export function resolveContract(
  network: NetworkManifest,
  contractName: string,
  options: { requiredOwnership: ArtifactOwnership } = { requiredOwnership: "first-party" },
): ContractRecord & { address: string } {
  const record = network.contracts[contractName];
  if (!record) {
    throw new Error(`Contract "${contractName}" is missing from network manifest`);
  }
  if (record.ownership !== options.requiredOwnership) {
    throw new Error(
      `Contract "${contractName}" has ownership "${record.ownership}", expected "${options.requiredOwnership}"`,
    );
  }
  if (record.status !== "deployed" || !record.address || record.address.trim() === "") {
    throw new Error(
      `Contract "${contractName}" is not deployed (status: "${record.status}"); failing closed`,
    );
  }
  return { ...record, address: record.address };
}

export function verifyArtifactHash(
  record: ContractRecord,
  observedOnChainHash: string,
): void {
  if (!record.artifactHash) {
    throw new Error("Manifest record has no pinned artifactHash to verify");
  }
  if (!SHA256_RE.test(observedOnChainHash)) {
    throw new Error(`Invalid observed artifact hash: ${observedOnChainHash}`);
  }
  const normalize = (value: string) => value.toLowerCase().replace(/^0x/, "");
  if (normalize(record.artifactHash) !== normalize(observedOnChainHash)) {
    throw new Error(
      `Artifact hash mismatch: manifest pins ${record.artifactHash}, observed ${observedOnChainHash}`,
    );
  }
}

export function verifyAgainstPinnedSdk(
  network: NetworkManifest,
  contractName: string,
): string {
  const record = resolveContract(network, contractName, { requiredOwnership: "first-party" });
  if (!network.sdkNetwork || !record.sdkKey) {
    throw new Error(`Contract "${contractName}" does not map to a pinned SDK deployment key`);
  }

  let sdkContracts: Record<string, string>;
  switch (network.chain) {
    case "stellar":
      sdkContracts = getStellarDeployment(network.sdkNetwork).contracts;
      break;
    case "evm":
      sdkContracts = getEvmDeployment(network.sdkNetwork).contracts as Record<string, string>;
      break;
    case "solana":
      sdkContracts = getSolanaDeployment(network.sdkNetwork).contracts;
      break;
    case "ckb":
      sdkContracts = getCkbDeployment(network.sdkNetwork).contracts;
      break;
  }

  const sdkAddress = sdkContracts[record.sdkKey];
  if (!sdkAddress) {
    throw new Error(`Pinned SDK has no address for ${network.chain}/${record.sdkKey}`);
  }
  if (sdkAddress.toLowerCase() !== record.address.toLowerCase()) {
    throw new Error(
      `SDK/manifest mismatch for "${contractName}": SDK=${sdkAddress}, manifest=${record.address}`,
    );
  }
  return record.address;
}
