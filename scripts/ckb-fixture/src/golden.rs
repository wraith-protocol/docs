//! Golden fixture tests for CKB contract artifacts.
//!
//! Verifies that serialized args, witness layouts, blake160 hashing, and
//! entry point signatures match canonical CKB specs using real pinned
//! `ckb-std` and `blake2b-ref` dependencies.

use super::blake160::blake160;
use super::{names_type, stealth_lock};
use super::{BLAKE160_LEN, NAME_DATA_LEN, STEALTH_ARGS_LEN, WITNESS_SIGNATURE_LEN};

#[test]
fn stealth_args_length_is_53_bytes() {
    assert_eq!(STEALTH_ARGS_LEN, 53);
}

#[test]
fn stealth_args_layout_is_ephemeral_pubkey_plus_blake160() {
    assert_eq!(STEALTH_ARGS_LEN, 33 + BLAKE160_LEN);
}

#[test]
fn name_data_length_is_66_bytes() {
    assert_eq!(NAME_DATA_LEN, 66);
}

#[test]
fn name_data_layout_is_two_pubkeys() {
    assert_eq!(NAME_DATA_LEN, 33 + 33);
}

#[test]
fn witness_layout_is_65_bytes() {
    assert_eq!(WITNESS_SIGNATURE_LEN, 65);
}

#[test]
fn blake160_uses_ckb_default_hash_personalization() {
    // Canonical CKB blake160("") = first 20 bytes of blake2b-256("", personal="ckb-default-hash")
    let empty_hash = blake160(b"");
    assert_eq!(empty_hash.len(), BLAKE160_LEN);
    assert_eq!(
        hex::encode(empty_hash),
        "44f4c69744d5f8c55d642062949dcae49bc4e7ef"
    );

    let input = b"test input for blake160";
    let result = blake160(input);
    assert_eq!(result.len(), BLAKE160_LEN);
    assert_eq!(blake160(input), result);
    assert_ne!(blake160(b"different input"), result);
}

#[test]
fn stealth_lock_entry_signature() {
    fn check_signature(_f: fn() -> i8) {}
    check_signature(stealth_lock::program_entry);
}

#[test]
fn names_type_entry_signature() {
    fn check_signature(_f: fn() -> i8) {}
    check_signature(names_type::program_entry);
}
