import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

export interface RustFence {
  line: number;
  attrs: string;
  code: string;
  noCheck: boolean;
}

export interface ContractsSourceManifest {
  repository: string;
  commit: string;
  basePath: string;
  files: Record<string, { sha256: string }>;
}

export interface AnchorIdl {
  address: string;
  metadata: {
    name: string;
    version: string;
  };
  instructions: Array<{
    name: string;
    discriminator: number[];
    accounts: Array<{ name: string }>;
    args: Array<{ name: string; type: unknown }>;
  }>;
  accounts?: Array<{
    name: string;
    discriminator: number[];
  }>;
  events?: Array<{
    name: string;
    discriminator: number[];
  }>;
  errors?: Array<{
    code: number;
    name: string;
    msg: string;
  }>;
  types?: Array<{
    name: string;
    type: {
      kind: string;
      fields: Array<{ name: string; type: unknown }>;
    };
  }>;
}

export interface SolanaCheckFailure {
  kind:
    | "snippet-drift"
    | "upstream-drift"
    | "program-id-drift"
    | "discriminator-drift"
    | "idl-drift"
    | "checksum-drift";
  message: string;
}

export function extractRustFences(mdx: string): RustFence[] {
  const lines = mdx.split(/\r?\n/);
  const fences: RustFence[] = [];
  let inFence = false;
  let fenceLine = 0;
  let fenceAttrs = "";
  let buffer: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!inFence) {
      const match = /^```rust(?:\s+(.*))?$/.exec(line.trimEnd());
      if (match) {
        inFence = true;
        fenceLine = i + 1;
        fenceAttrs = (match[1] ?? "").trim();
        buffer = [];
      }
    } else if (/^```\s*$/.test(line)) {
      fences.push({
        line: fenceLine,
        attrs: fenceAttrs,
        code: buffer.join("\n"),
        noCheck: /\bno-check\b/.test(fenceAttrs),
      });
      inFence = false;
    } else {
      buffer.push(line);
    }
  }

  return fences;
}

export function anchorDiscriminator(namespace: "global" | "account" | "event", name: string): number[] {
  return Array.from(
    createHash("sha256").update(`${namespace}:${name}`).digest().subarray(0, 8),
  );
}

export function sha256Hex(content: Buffer | string): string {
  return createHash("sha256").update(content).digest("hex");
}

function normalize(text: string): string {
  return text.replace(/\r\n/g, "\n").trim();
}

/**
 * Normalize Rust code for structural comparison against upstream source:
 * strips `//` comments (preserving `/// CHECK:` safety comments) and collapses whitespace
 * and trailing commas before `)` so formatting differences don't mask real API drift.
 */
export function normalizeRustForUpstreamCompare(code: string): string {
  const lines = code.replace(/\r\n/g, "\n").split("\n");
  const cleaned = lines.map((line) => {
    if (line.includes("/// CHECK:")) {
      return line.trim();
    }
    return line.replace(/\/\/.*$/, "").trim();
  });
  return cleaned
    .filter((l) => l.length > 0)
    .join(" ")
    .replace(/\s+/g, " ")
    .replace(/,\s*\)/g, ")")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .trim();
}

export function extractDeclareId(source: string): string | null {
  const match = /declare_id!\(\s*"([^"]+)"\s*\)/.exec(source);
  return match ? match[1] : null;
}

export function verifySolanaDocsAgainstFixtures(params: {
  mdx: string;
  programSources: Record<string, string>;
  upstreamSources: Record<string, string>;
  upstreamAnchorToml: string;
  idls: Record<string, AnchorIdl>;
  manifest?: ContractsSourceManifest;
  upstreamRawBytes?: Record<string, Buffer>;
  registryPinnedCommit?: string;
}): SolanaCheckFailure[] {
  const failures: SolanaCheckFailure[] = [];
  const fences = extractRustFences(params.mdx);
  const checkedFences = fences.filter((f) => !f.noCheck);

  if (checkedFences.length === 0) {
    failures.push({
      kind: "snippet-drift",
      message: "contracts/solana.mdx has 0 checked Rust fences; expected compiled Anchor examples",
    });
    return failures;
  }

  // 0. Verify manifest commit pin and vendored upstream checksums if provided.
  if (params.manifest) {
    if (params.registryPinnedCommit && params.manifest.commit !== params.registryPinnedCommit) {
      failures.push({
        kind: "checksum-drift",
        message: `contracts-source.json commit (${params.manifest.commit}) != contract-registry.json pinnedContractsRepoCommit (${params.registryPinnedCommit})`,
      });
    }
    if (params.upstreamRawBytes) {
      for (const [relPath, meta] of Object.entries(params.manifest.files)) {
        const raw = params.upstreamRawBytes[relPath];
        if (!raw) {
          failures.push({
            kind: "checksum-drift",
            message: `Missing vendored upstream file: ${relPath}`,
          });
          continue;
        }
        const actual = sha256Hex(raw);
        if (actual !== meta.sha256) {
          failures.push({
            kind: "checksum-drift",
            message: `Upstream file ${relPath} sha256 (${actual}) != pinned manifest sha256 (${meta.sha256})`,
          });
        }
      }
    }
  }

  const normalizedFixtureSources = Object.values(params.programSources).map(normalize);
  const normalizedUpstreamSources = Object.values(params.upstreamSources).map(
    normalizeRustForUpstreamCompare,
  );

  // 1. Every checked Rust fence in contracts/solana.mdx must match BOTH the compiled fixture
  //    AND the pinned upstream contracts source.
  for (const fence of checkedFences) {
    const snippet = normalize(fence.code);
    const matchedFixture = normalizedFixtureSources.some((src) => src.includes(snippet));
    if (!matchedFixture) {
      failures.push({
        kind: "snippet-drift",
        message: `contracts/solana.mdx:${fence.line}: Rust snippet does not match any compiled item in scripts/solana-contracts/src/`,
      });
    }

    const structuralSnippet = normalizeRustForUpstreamCompare(fence.code);
    const matchedUpstream = normalizedUpstreamSources.some((src) =>
      src.includes(structuralSnippet),
    );
    if (!matchedUpstream) {
      failures.push({
        kind: "upstream-drift",
        message: `contracts/solana.mdx:${fence.line}: Rust snippet does not match pinned upstream wraith-protocol/contracts source`,
      });
    }
  }

  // 2. Verify each IDL against its compiled Rust fixture, pinned upstream source, Anchor.toml, and docs.
  const combinedCheckedCode = checkedFences.map((f) => normalize(f.code)).join("\n\n");

  for (const [programName, idl] of Object.entries(params.idls)) {
    const fixtureSource = params.programSources[programName];
    const upstreamSource = params.upstreamSources[programName];

    if (!fixtureSource) {
      failures.push({
        kind: "idl-drift",
        message: `Missing Rust fixture source for IDL program '${programName}'`,
      });
      continue;
    }
    if (!upstreamSource) {
      failures.push({
        kind: "upstream-drift",
        message: `Missing pinned upstream Rust source for program '${programName}'`,
      });
      continue;
    }

    // Program ID check: upstream declare_id! == Anchor.toml == fixture PROGRAM_ID == IDL address
    const upstreamId = extractDeclareId(upstreamSource);
    const fixtureIdMatch = /pub\s+const\s+PROGRAM_ID:\s*&str\s*=\s*"([^"]+)"/.exec(fixtureSource);
    const fixtureId = fixtureIdMatch ? fixtureIdMatch[1] : null;

    if (!upstreamId) {
      failures.push({
        kind: "program-id-drift",
        message: `${programName}: upstream source missing declare_id!("...")`,
      });
    } else {
      if (fixtureId !== upstreamId) {
        failures.push({
          kind: "program-id-drift",
          message: `${programName}: fixture PROGRAM_ID (${fixtureId ?? "missing"}) != upstream declare_id! (${upstreamId})`,
        });
      }
      if (idl.address !== upstreamId) {
        failures.push({
          kind: "program-id-drift",
          message: `${programName}: IDL address (${idl.address}) != upstream declare_id! (${upstreamId})`,
        });
      }
      const anchorEntry = `${programName} = "${upstreamId}"`;
      if (!params.upstreamAnchorToml.includes(anchorEntry)) {
        failures.push({
          kind: "program-id-drift",
          message: `${programName}: upstream Anchor.toml does not declare '${anchorEntry}'`,
        });
      }
    }

    // Instruction discriminators & doc presence
    for (const ix of idl.instructions) {
      const expected = anchorDiscriminator("global", ix.name);
      if (JSON.stringify(ix.discriminator) !== JSON.stringify(expected)) {
        failures.push({
          kind: "discriminator-drift",
          message: `${programName}::${ix.name}: IDL discriminator ${JSON.stringify(ix.discriminator)} != expected ${JSON.stringify(expected)}`,
        });
      }
      if (!new RegExp(`\\bpub\\s+fn\\s+${ix.name}\\b`).test(combinedCheckedCode)) {
        failures.push({
          kind: "idl-drift",
          message: `${programName}::${ix.name}: instruction from IDL is missing from checked snippets in contracts/solana.mdx`,
        });
      }
    }

    // Account discriminators
    for (const acc of idl.accounts ?? []) {
      const expected = anchorDiscriminator("account", acc.name);
      if (JSON.stringify(acc.discriminator) !== JSON.stringify(expected)) {
        failures.push({
          kind: "discriminator-drift",
          message: `${programName}::${acc.name}: account discriminator ${JSON.stringify(acc.discriminator)} != expected ${JSON.stringify(expected)}`,
        });
      }
    }

    // Event discriminators
    for (const ev of idl.events ?? []) {
      const expected = anchorDiscriminator("event", ev.name);
      if (JSON.stringify(ev.discriminator) !== JSON.stringify(expected)) {
        failures.push({
          kind: "discriminator-drift",
          message: `${programName}::${ev.name}: event discriminator ${JSON.stringify(ev.discriminator)} != expected ${JSON.stringify(expected)}`,
        });
      }
    }

    // Struct fields in IDL types must exist in checked docs
    for (const ty of idl.types ?? []) {
      for (const field of ty.type.fields) {
        if (!new RegExp(`\\bpub\\s+${field.name}\\s*:`).test(combinedCheckedCode)) {
          failures.push({
            kind: "idl-drift",
            message: `${programName}::${ty.name}.${field.name}: field from IDL is missing from checked snippets in contracts/solana.mdx`,
          });
        }
      }
    }

    // Error variants in IDL must exist in checked docs
    for (const err of idl.errors ?? []) {
      if (!new RegExp(`\\b${err.name}\\b`).test(combinedCheckedCode)) {
        failures.push({
          kind: "idl-drift",
          message: `${programName}::${err.name}: error variant from IDL is missing from checked snippets in contracts/solana.mdx`,
        });
      }
    }
  }

  return failures;
}

export async function runSolanaSnippetCheck(repoRoot: string = process.cwd()): Promise<SolanaCheckFailure[]> {
  const mdxPath = path.join(repoRoot, "contracts", "solana.mdx");
  const fixtureRoot = path.join(repoRoot, "scripts", "solana-contracts");
  const registryPath = path.join(repoRoot, "scripts", "contract-registry.json");

  const programs: Array<{ id: string; upstreamDir: string }> = [
    { id: "wraith_announcer", upstreamDir: "wraith-announcer" },
    { id: "wraith_sender", upstreamDir: "wraith-sender" },
    { id: "wraith_names", upstreamDir: "wraith-names" },
  ];

  const [mdx, manifestRaw, registryRaw, anchorTomlRaw] = await Promise.all([
    readFile(mdxPath, "utf8"),
    readFile(path.join(fixtureRoot, "contracts-source.json"), "utf8"),
    readFile(registryPath, "utf8"),
    readFile(path.join(fixtureRoot, "upstream", "Anchor.toml")),
  ]);

  const manifest = JSON.parse(manifestRaw) as ContractsSourceManifest;
  const registry = JSON.parse(registryRaw) as { pinnedContractsRepoCommit?: string };

  const programSources: Record<string, string> = {};
  const upstreamSources: Record<string, string> = {};
  const idls: Record<string, AnchorIdl> = {};
  const upstreamRawBytes: Record<string, Buffer> = {
    "Anchor.toml": anchorTomlRaw,
  };

  for (const prog of programs) {
    const relUpstream = `programs/${prog.upstreamDir}/src/lib.rs`;
    const [fixtureSrc, upstreamBuf, idlRaw] = await Promise.all([
      readFile(path.join(fixtureRoot, "src", `${prog.id}.rs`), "utf8"),
      readFile(path.join(fixtureRoot, "upstream", relUpstream)),
      readFile(path.join(fixtureRoot, "idl", `${prog.id}.json`), "utf8"),
    ]);
    programSources[prog.id] = fixtureSrc;
    upstreamRawBytes[relUpstream] = upstreamBuf;
    upstreamSources[prog.id] = upstreamBuf.toString("utf8");
    idls[prog.id] = JSON.parse(idlRaw) as AnchorIdl;
  }

  return verifySolanaDocsAgainstFixtures({
    mdx,
    programSources,
    upstreamSources,
    upstreamAnchorToml: anchorTomlRaw.toString("utf8"),
    idls,
    manifest,
    upstreamRawBytes,
    registryPinnedCommit: registry.pinnedContractsRepoCommit,
  });
}

if (
  import.meta.url === `file://${process.argv[1]}`.replace(/\\/g, "/") ||
  process.argv[1]?.endsWith("check-solana-snippets.ts")
) {
  runSolanaSnippetCheck()
    .then((failures) => {
      if (failures.length > 0) {
        console.error("Solana snippet & IDL drift check FAILED:\n");
        for (const f of failures) {
          console.error(`  [${f.kind}] ${f.message}`);
        }
        process.exit(1);
      }
      console.log("Solana snippet & IDL drift check passed.");
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
