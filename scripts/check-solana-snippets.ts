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
  kind: "snippet-drift" | "program-id-drift" | "discriminator-drift" | "idl-drift";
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

function normalize(text: string): string {
  return text.replace(/\r\n/g, "\n").trim();
}

export function verifySolanaDocsAgainstFixtures(params: {
  mdx: string;
  programSources: Record<string, string>;
  idls: Record<string, AnchorIdl>;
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

  const normalizedSources = Object.values(params.programSources).map(normalize);

  // 1. Every checked Rust fence in contracts/solana.mdx must appear verbatim in a compiled fixture source.
  for (const fence of checkedFences) {
    const snippet = normalize(fence.code);
    const matched = normalizedSources.some((src) => src.includes(snippet));
    if (!matched) {
      failures.push({
        kind: "snippet-drift",
        message: `contracts/solana.mdx:${fence.line}: Rust snippet does not match any compiled item in scripts/solana-contracts/src/`,
      });
    }
  }

  // 2. Verify each IDL against its compiled Rust source and contracts/solana.mdx.
  const combinedCheckedCode = checkedFences.map((f) => normalize(f.code)).join("\n\n");

  for (const [programName, idl] of Object.entries(params.idls)) {
    const source = params.programSources[programName];
    if (!source) {
      failures.push({
        kind: "idl-drift",
        message: `Missing Rust fixture source for IDL program '${programName}'`,
      });
      continue;
    }

    // Program ID check
    const idMatch = /pub\s+const\s+PROGRAM_ID:\s*&str\s*=\s*"([^"]+)"/.exec(source);
    if (!idMatch || idMatch[1] !== idl.address) {
      failures.push({
        kind: "program-id-drift",
        message: `${programName}: PROGRAM_ID in Rust source (${idMatch?.[1] ?? "missing"}) does not match IDL address (${idl.address})`,
      });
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

    // Account discriminators & struct field presence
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
  const programs = ["wraith_announcer", "wraith_sender", "wraith_names"];

  const mdx = await readFile(mdxPath, "utf8");
  const programSources: Record<string, string> = {};
  const idls: Record<string, AnchorIdl> = {};

  for (const name of programs) {
    programSources[name] = await readFile(path.join(fixtureRoot, "src", `${name}.rs`), "utf8");
    idls[name] = JSON.parse(
      await readFile(path.join(fixtureRoot, "idl", `${name}.json`), "utf8"),
    ) as AnchorIdl;
  }

  return verifySolanaDocsAgainstFixtures({ mdx, programSources, idls });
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
