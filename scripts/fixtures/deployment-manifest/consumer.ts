import { createHash } from "node:crypto";
import { getDeployment as getCkbDeployment } from "@wraith-protocol/sdk/chains/ckb";
import { getDeployment as getEvmDeployment } from "@wraith-protocol/sdk/chains/evm";
import { getDeployment as getSolanaDeployment } from "@wraith-protocol/sdk/chains/solana";
import { getDeployment as getStellarDeployment } from "@wraith-protocol/sdk/chains/stellar";

export type ChainFamily = "evm" | "stellar" | "solana" | "ckb";
export type ArtifactHashAlgorithm = "keccak256" | "sha256" | "blake2b-256";
export type ProvenanceStatus = "source-verified" | "unverifiable";

export interface ArtifactHash {
  algorithm: ArtifactHashAlgorithm;
  value: string;
}

export interface ContractProvenance {
  status: ProvenanceStatus;
  reason?: string;
}

export interface ContractDeploymentMeta {
  height: number;
  txHash?: string | null;
  deployer?: string | null;
  timestamp?: string | null;
}

export interface CkbContractMeta {
  hashType: "data" | "data1" | "data2" | "type";
  cellDep: {
    txHash: string;
    index: number;
    depType: "code" | "dep_group";
  };
}

export interface SolanaContractMeta {
  programData: string;
  upgradeAuthority: string | null;
}

export interface ContractRecord {
  name: string;
  id: string;
  version: string | null;
  sourceCommit: string | null;
  provenance?: ContractProvenance;
  external?: boolean;
  artifactHash: ArtifactHash;
  abi?: {
    path: string;
    sha256: string;
  };
  deployment: ContractDeploymentMeta;
  ckb?: CkbContractMeta;
  solana?: SolanaContractMeta;
}

export interface UndeployedRecord {
  name: string;
  reason: string;
}

export interface NetworkDeployment {
  chain: ChainFamily;
  network: string;
  networkId: string;
  rpcUrl?: string;
  recordedBy: "deploy-script" | "chain-query";
  contracts: ContractRecord[];
  undeployed?: UndeployedRecord[];
}

export interface DeploymentManifestV1 {
  $schema?: string;
  schemaVersion: 1;
  deployments: NetworkDeployment[];
}

const COMMIT_RE = /^[0-9a-f]{40}$/;
const HEX32_RE = /^0x[0-9a-f]{64}$/;

export function verifyManifestBytes(rawBytes: Buffer | Uint8Array, expectedSha256: string): void {
  const actual = createHash("sha256").update(rawBytes).digest("hex");
  if (actual !== expectedSha256.toLowerCase()) {
    throw new Error(
      `Manifest source SHA-256 mismatch: expected ${expectedSha256}, got ${actual}`,
    );
  }
}

export function selectNetwork(
  manifest: DeploymentManifestV1,
  chain: ChainFamily,
  network: string,
  expectedNetworkId?: string,
): NetworkDeployment {
  if (manifest.schemaVersion !== 1) {
    throw new Error(`Unsupported manifest schemaVersion: ${String(manifest.schemaVersion)}`);
  }
  const matches = manifest.deployments.filter(
    (entry) => entry.chain === chain && entry.network === network,
  );
  if (matches.length === 0) {
    throw new Error(`Network "${chain}/${network}" is not present in deployment manifest`);
  }
  if (matches.length > 1) {
    throw new Error(`Duplicate network records for "${chain}/${network}" in deployment manifest`);
  }
  const selected = matches[0];
  if (expectedNetworkId !== undefined && selected.networkId !== expectedNetworkId) {
    throw new Error(
      `Network ID mismatch for "${chain}/${network}": expected ${expectedNetworkId}, got ${selected.networkId}`,
    );
  }
  return selected;
}

export function resolveContract(
  deployment: NetworkDeployment,
  contractName: string,
  options: { allowExternal?: boolean; requireSourceVerified?: boolean } = {},
): ContractRecord {
  const undeployed = deployment.undeployed?.find((item) => item.name === contractName);
  const record = deployment.contracts.find((item) => item.name === contractName);

  if (undeployed && record) {
    throw new Error(
      `Invalid manifest: "${contractName}" appears in both contracts[] and undeployed[]`,
    );
  }
  if (undeployed) {
    throw new Error(
      `Contract "${contractName}" is undeployed on "${deployment.network}": ${undeployed.reason}`,
    );
  }
  if (!record) {
    throw new Error(
      `Contract "${contractName}" is missing from "${deployment.chain}/${deployment.network}"`,
    );
  }

  const isExternal = record.external === true;
  if (isExternal && !options.allowExternal) {
    throw new Error(
      `Contract "${contractName}" is marked external: true; refusing to treat it as a first-party Wraith artifact`,
    );
  }

  if (!isExternal) {
    if (!record.provenance) {
      throw new Error(
        `First-party contract "${contractName}" is missing required provenance metadata`,
      );
    }
    if (record.provenance.status === "source-verified") {
      if (!record.sourceCommit || !COMMIT_RE.test(record.sourceCommit)) {
        throw new Error(
          `Contract "${contractName}" claims source-verified without a valid 40-hex sourceCommit`,
        );
      }
    } else if (options.requireSourceVerified) {
      throw new Error(
        `Contract "${contractName}" provenance is "${record.provenance.status}": ${record.provenance.reason ?? "no reason given"}`,
      );
    }
  }

  return record;
}

export function verifyArtifactHash(
  record: ContractRecord,
  observed: ArtifactHash,
): void {
  if (!HEX32_RE.test(observed.value)) {
    throw new Error(`Invalid observed artifact hash value: ${observed.value}`);
  }
  if (record.artifactHash.algorithm !== observed.algorithm) {
    throw new Error(
      `Artifact hash algorithm mismatch for "${record.name}": manifest uses ${record.artifactHash.algorithm}, observed ${observed.algorithm}`,
    );
  }
  if (record.artifactHash.value.toLowerCase() !== observed.value.toLowerCase()) {
    throw new Error(
      `Artifact hash mismatch for "${record.name}": manifest pins ${record.artifactHash.value}, observed ${observed.value}`,
    );
  }
}

export function verifyAgainstPinnedSdk(
  deployment: NetworkDeployment,
  contractName: string,
  sdkNetwork: string,
  sdkKey: string,
): ContractRecord {
  const record = resolveContract(deployment, contractName, { allowExternal: false });

  let sdkContracts: Record<string, string>;
  switch (deployment.chain) {
    case "evm":
      sdkContracts = getEvmDeployment(sdkNetwork).contracts as Record<string, string>;
      break;
    case "stellar":
      sdkContracts = getStellarDeployment(sdkNetwork).contracts;
      break;
    case "solana":
      sdkContracts = getSolanaDeployment(sdkNetwork).contracts;
      break;
    case "ckb":
      sdkContracts = getCkbDeployment(sdkNetwork).contracts;
      break;
  }

  const sdkId = sdkContracts[sdkKey];
  if (!sdkId) {
    throw new Error(`Pinned SDK has no entry for ${deployment.chain}/${sdkNetwork}.${sdkKey}`);
  }
  if (sdkId.toLowerCase() !== record.id.toLowerCase()) {
    throw new Error(
      `SDK/manifest mismatch for "${contractName}": SDK=${sdkId}, manifest=${record.id}`,
    );
  }
  return record;
}
