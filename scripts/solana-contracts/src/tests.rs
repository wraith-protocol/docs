use crate::prelude::{anchor_discriminator, Pubkey};
use crate::{wraith_announcer, wraith_names, wraith_sender};
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct Idl {
    address: String,
    metadata: IdlMetadata,
    instructions: Vec<IdlInstruction>,
    #[serde(default)]
    accounts: Vec<IdlAccount>,
    #[serde(default)]
    events: Vec<IdlEvent>,
    #[serde(default)]
    errors: Vec<IdlError>,
    #[serde(default)]
    types: Vec<IdlTypeDef>,
}

#[derive(Debug, Deserialize)]
struct IdlMetadata {
    name: String,
}

#[derive(Debug, Deserialize)]
struct IdlInstruction {
    name: String,
    discriminator: [u8; 8],
    accounts: Vec<IdlAccountItem>,
    args: Vec<IdlField>,
}

#[derive(Debug, Deserialize)]
struct IdlAccountItem {
    name: String,
}

#[derive(Debug, Deserialize)]
struct IdlAccount {
    name: String,
    discriminator: [u8; 8],
}

#[derive(Debug, Deserialize)]
struct IdlEvent {
    name: String,
    discriminator: [u8; 8],
}

#[derive(Debug, Deserialize)]
struct IdlError {
    code: u32,
    name: String,
    msg: String,
}

#[derive(Debug, Deserialize)]
struct IdlTypeDef {
    name: String,
    #[serde(rename = "type")]
    ty: IdlTypeDefTy,
}

#[derive(Debug, Deserialize)]
struct IdlTypeDefTy {
    fields: Vec<IdlField>,
}

#[derive(Debug, Deserialize)]
struct IdlField {
    name: String,
}

fn load_idl(json: &str) -> Idl {
    serde_json::from_str(json).expect("valid Anchor IDL JSON")
}

fn extract_declare_id(source: &str) -> &str {
    let prefix = "declare_id!(\"";
    let start = source
        .find(prefix)
        .expect("upstream program source must contain declare_id!(\"...\")")
        + prefix.len();
    let end = source[start..]
        .find("\");")
        .expect("unterminated declare_id! macro");
    &source[start..start + end]
}

fn verify_idl_invariants(
    idl: &Idl,
    expected_name: &str,
    expected_program_id: &str,
    upstream_source: &str,
) {
    let upstream_id = extract_declare_id(upstream_source);
    assert_eq!(
        expected_program_id, upstream_id,
        "fixture PROGRAM_ID for {expected_name} must match upstream declare_id!"
    );
    let anchor_toml = include_str!("../upstream/Anchor.toml");
    assert!(
        anchor_toml.contains(&format!("{expected_name} = \"{upstream_id}\"")),
        "upstream Anchor.toml must declare {expected_name} = \"{upstream_id}\""
    );
    assert_eq!(idl.metadata.name, expected_name);
    assert_eq!(idl.address, expected_program_id);
    Pubkey::from_base58(&idl.address).expect("program ID must be a valid 32-byte base58 Pubkey");

    for ix in &idl.instructions {
        let expected = anchor_discriminator("global", &ix.name);
        assert_eq!(
            ix.discriminator, expected,
            "instruction discriminator mismatch for {}::{}",
            expected_name, ix.name
        );
    }

    for account in &idl.accounts {
        let expected = anchor_discriminator("account", &account.name);
        assert_eq!(
            account.discriminator, expected,
            "account discriminator mismatch for {}::{}",
            expected_name, account.name
        );
    }

    for event in &idl.events {
        let expected = anchor_discriminator("event", &event.name);
        assert_eq!(
            event.discriminator, expected,
            "event discriminator mismatch for {}::{}",
            expected_name, event.name
        );
    }
}

#[test]
fn wraith_announcer_matches_idl() {
    let idl = load_idl(include_str!("../idl/wraith_announcer.json"));
    verify_idl_invariants(
        &idl,
        "wraith_announcer",
        wraith_announcer::PROGRAM_ID,
        include_str!("../upstream/programs/wraith-announcer/src/lib.rs"),
    );

    assert_eq!(idl.instructions.len(), 1);
    let announce = &idl.instructions[0];
    assert_eq!(announce.name, "announce");
    assert_eq!(
        announce
            .accounts
            .iter()
            .map(|a| a.name.as_str())
            .collect::<Vec<_>>(),
        vec!["caller"]
    );
    assert_eq!(
        announce
            .args
            .iter()
            .map(|a| a.name.as_str())
            .collect::<Vec<_>>(),
        vec![
            "scheme_id",
            "stealth_address",
            "ephemeral_pub_key",
            "metadata"
        ]
    );

    let event_type = idl
        .types
        .iter()
        .find(|t| t.name == "AnnouncementEvent")
        .expect("AnnouncementEvent type");
    assert_eq!(
        event_type
            .ty
            .fields
            .iter()
            .map(|f| f.name.as_str())
            .collect::<Vec<_>>(),
        vec![
            "scheme_id",
            "stealth_address",
            "caller",
            "ephemeral_pub_key",
            "metadata",
        ]
    );
}

#[test]
fn wraith_sender_matches_idl() {
    let idl = load_idl(include_str!("../idl/wraith_sender.json"));
    verify_idl_invariants(
        &idl,
        "wraith_sender",
        wraith_sender::PROGRAM_ID,
        include_str!("../upstream/programs/wraith-sender/src/lib.rs"),
    );

    assert_eq!(idl.instructions.len(), 2);

    let send_sol = &idl.instructions[0];
    assert_eq!(send_sol.name, "send_sol");
    assert_eq!(
        send_sol
            .accounts
            .iter()
            .map(|a| a.name.as_str())
            .collect::<Vec<_>>(),
        vec!["sender", "stealth_account", "system_program"]
    );
    assert_eq!(
        send_sol
            .args
            .iter()
            .map(|a| a.name.as_str())
            .collect::<Vec<_>>(),
        vec![
            "amount",
            "scheme_id",
            "stealth_address",
            "ephemeral_pub_key",
            "metadata",
        ]
    );

    let send_spl = &idl.instructions[1];
    assert_eq!(send_spl.name, "send_spl");
    assert_eq!(
        send_spl
            .accounts
            .iter()
            .map(|a| a.name.as_str())
            .collect::<Vec<_>>(),
        vec![
            "sender",
            "sender_token_account",
            "stealth_token_account",
            "token_program",
        ]
    );
    assert_eq!(
        send_spl
            .args
            .iter()
            .map(|a| a.name.as_str())
            .collect::<Vec<_>>(),
        vec![
            "amount",
            "scheme_id",
            "stealth_address",
            "ephemeral_pub_key",
            "metadata",
        ]
    );
}

#[test]
fn wraith_names_matches_idl() {
    let idl = load_idl(include_str!("../idl/wraith_names.json"));
    verify_idl_invariants(
        &idl,
        "wraith_names",
        wraith_names::PROGRAM_ID,
        include_str!("../upstream/programs/wraith-names/src/lib.rs"),
    );

    let ix_names: Vec<&str> = idl.instructions.iter().map(|ix| ix.name.as_str()).collect();
    assert_eq!(ix_names, vec!["register", "update", "release", "resolve"]);

    let record_type = idl
        .types
        .iter()
        .find(|t| t.name == "NameRecord")
        .expect("NameRecord type");
    assert_eq!(
        record_type
            .ty
            .fields
            .iter()
            .map(|f| f.name.as_str())
            .collect::<Vec<_>>(),
        vec!["name", "meta_address", "owner", "created_at"]
    );

    let error_summary: Vec<(u32, &str, &str)> = idl
        .errors
        .iter()
        .map(|e| (e.code, e.name.as_str(), e.msg.as_str()))
        .collect();
    assert_eq!(
        error_summary,
        vec![
            (6000, "InvalidNameLength", "Name must be 3-32 characters"),
            (
                6001,
                "InvalidNameCharacter",
                "Name must be lowercase alphanumeric or hyphens",
            ),
            (6002, "NotOwner", "Only the owner can modify this name"),
        ]
    );
}
