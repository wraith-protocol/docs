import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  anchorDiscriminator,
  runSolanaSnippetCheck,
  sha256Hex,
  verifySolanaDocsAgainstFixtures,
} from "./check-solana-snippets.ts";

const REAL_ANNOUNCER_ID = "9Ko7TuXHpLUH1ZsZWQEpeA9Tv7hX325ooWk5SD7Y9nuq";

function makeBaseFixture() {
  const upstreamAnnouncer = [
    `declare_id!("${REAL_ANNOUNCER_ID}");`,
    "pub fn announce(ctx: Context<Announce>, scheme_id: u32) -> Result<()> { Ok(()) }",
    "#[derive(Accounts)]",
    "pub struct Announce<'info> { #[account(mut)] pub caller: Signer<'info>, }",
  ].join("\n");

  const anchorToml = `[programs.localnet]\nwraith_announcer = "${REAL_ANNOUNCER_ID}"\n`;

  return {
    mdx: [
      "```rust",
      "pub fn announce(ctx: Context<Announce>, scheme_id: u32) -> Result<()>",
      "```",
    ].join("\n"),
    programSources: {
      wraith_announcer: [
        `pub const PROGRAM_ID: &str = "${REAL_ANNOUNCER_ID}";`,
        "pub fn announce(ctx: Context<Announce>, scheme_id: u32) -> Result<()> { Ok(()) }",
      ].join("\n"),
    },
    upstreamSources: {
      wraith_announcer: upstreamAnnouncer,
    },
    upstreamAnchorToml: anchorToml,
    idls: {
      wraith_announcer: {
        address: REAL_ANNOUNCER_ID,
        metadata: { name: "wraith_announcer", version: "0.1.0" },
        instructions: [
          {
            name: "announce",
            discriminator: anchorDiscriminator("global", "announce"),
            accounts: [{ name: "caller" }],
            args: [{ name: "scheme_id", type: "u32" }],
          },
        ],
      },
    },
  };
}

describe("check-solana-snippets", () => {
  it("passes against the checked-in contracts/solana.mdx, pinned upstream contracts, and IDLs", async () => {
    const failures = await runSolanaSnippetCheck(process.cwd());
    assert.deepEqual(failures, []);
  });

  it("fails when a documented Rust snippet drifts from the compiled fixture and upstream source", () => {
    const fixture = makeBaseFixture();
    fixture.mdx = [
      "```rust",
      "pub fn announce(ctx: Context<Announce>, wrong_arg: u64) -> Result<()>",
      "```",
    ].join("\n");

    const failures = verifySolanaDocsAgainstFixtures(fixture);
    assert.equal(failures.some((f) => f.kind === "snippet-drift"), true);
    assert.equal(failures.some((f) => f.kind === "upstream-drift"), true);
  });

  it("fails when fixture PROGRAM_ID or IDL address drifts from upstream declare_id!", () => {
    const fixture = makeBaseFixture();
    fixture.programSources.wraith_announcer = fixture.programSources.wraith_announcer.replace(
      REAL_ANNOUNCER_ID,
      "WrthAnn111111111111111111111111111111111111",
    );
    fixture.idls.wraith_announcer.address = "WrthAnn111111111111111111111111111111111111";

    const failures = verifySolanaDocsAgainstFixtures(fixture);
    const idFailures = failures.filter((f) => f.kind === "program-id-drift");
    assert.equal(idFailures.length >= 2, true);
  });

  it("fails when an IDL discriminator drifts", () => {
    const fixture = makeBaseFixture();
    fixture.idls.wraith_announcer.instructions[0].discriminator = [0, 0, 0, 0, 0, 0, 0, 0];

    const failures = verifySolanaDocsAgainstFixtures(fixture);
    assert.equal(failures.some((f) => f.kind === "discriminator-drift"), true);
  });

  it("fails when a vendored upstream source file checksum drifts from the pinned manifest", () => {
    const fixture = makeBaseFixture();
    const rawBytes = Buffer.from(fixture.upstreamSources.wraith_announcer, "utf8");
    const failures = verifySolanaDocsAgainstFixtures({
      ...fixture,
      manifest: {
        repository: "wraith-protocol/contracts",
        commit: "affc51c679856cfe67076b20826da00288e266e8",
        basePath: "solana",
        files: {
          "programs/wraith-announcer/src/lib.rs": {
            sha256: sha256Hex("different-upstream-content"),
          },
        },
      },
      upstreamRawBytes: {
        "programs/wraith-announcer/src/lib.rs": rawBytes,
      },
      registryPinnedCommit: "affc51c679856cfe67076b20826da00288e266e8",
    });

    assert.equal(failures.some((f) => f.kind === "checksum-drift"), true);
  });
});
