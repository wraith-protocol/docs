import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  anchorDiscriminator,
  runSolanaSnippetCheck,
  verifySolanaDocsAgainstFixtures,
} from "./check-solana-snippets.ts";

describe("check-solana-snippets", () => {
  it("passes against the checked-in contracts/solana.mdx and Solana fixture crate", async () => {
    const failures = await runSolanaSnippetCheck(process.cwd());
    assert.deepEqual(failures, []);
  });

  it("fails when a documented Rust snippet drifts from the compiled fixture", () => {
    const failures = verifySolanaDocsAgainstFixtures({
      mdx: [
        "```rust",
        "pub fn announce(ctx: Context<Announce>, wrong_arg: u64) -> Result<()>",
        "```",
      ].join("\n"),
      programSources: {
        wraith_announcer: [
          'pub const PROGRAM_ID: &str = "WrthAnn111111111111111111111111111111111111";',
          "pub fn announce(ctx: Context<Announce>, scheme_id: u32) -> Result<()> { Ok(()) }",
        ].join("\n"),
      },
      idls: {
        wraith_announcer: {
          address: "WrthAnn111111111111111111111111111111111111",
          metadata: { name: "wraith_announcer", version: "0.1.0" },
          instructions: [
            {
              name: "announce",
              discriminator: anchorDiscriminator("global", "announce"),
              accounts: [],
              args: [{ name: "scheme_id", type: "u32" }],
            },
          ],
        },
      },
    });

    assert.equal(failures.some((f) => f.kind === "snippet-drift"), true);
  });

  it("fails when an IDL discriminator or program ID drifts", () => {
    const failures = verifySolanaDocsAgainstFixtures({
      mdx: [
        "```rust",
        "pub fn announce(ctx: Context<Announce>) -> Result<()>",
        "```",
      ].join("\n"),
      programSources: {
        wraith_announcer: [
          'pub const PROGRAM_ID: &str = "WrthAnn111111111111111111111111111111111111";',
          "pub fn announce(ctx: Context<Announce>) -> Result<()> { Ok(()) }",
        ].join("\n"),
      },
      idls: {
        wraith_announcer: {
          address: "11111111111111111111111111111111",
          metadata: { name: "wraith_announcer", version: "0.1.0" },
          instructions: [
            {
              name: "announce",
              discriminator: [0, 0, 0, 0, 0, 0, 0, 0],
              accounts: [],
              args: [],
            },
          ],
        },
      },
    });

    assert.equal(failures.some((f) => f.kind === "program-id-drift"), true);
    assert.equal(failures.some((f) => f.kind === "discriminator-drift"), true);
  });
});
