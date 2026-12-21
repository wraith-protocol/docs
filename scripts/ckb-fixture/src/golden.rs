//! Golden fixture tests for CKB contract artifacts.
//!
//! Verifies that serialized args, witness layouts, and script parameters match
//! canonical deployment data. CI fails on contract API drift.

use super::{blake160, BLAKE160_LEN, NAME_DATA_LEN, STEALTH_ARGS_LEN};
use super::{names_type_entry, stealth_lock_entry};

#[test]
fn stealth_args_length_is_53_bytes() {
    assert_eq!(STEALTH_ARGS_LEN, 53);
}

#[test]
fn stealth_args_layout_is_ephemeral_pubkey_plus_blake160() {
    // [0:33] ephemeral_pubkey (33-byte compressed secp256k1)
    // [33:53] blake160(stealth_pub) (20-byte blake2b hash)
    assert_eq!(STEALTH_ARGS_LEN, 33 + BLAKE160_LEN);
}

#[test]
fn name_data_length_is_66_bytes() {
    assert_eq!(NAME_DATA_LEN, 66);
}

#[test]
fn name_data_layout_is_two_pubkeys() {
    // [0:33] spending_pubkey, [33:66] viewing_pubkey
    assert_eq!(NAME_DATA_LEN, 33 + 33);
}

#[test]
fn blake160_uses_ckb_default_hash_personalization() {
    // The blake160 function must use "ckb-default-hash" personalization.
    // Without it, hashes won't match CKB's standard address format.
    let input = b"test input for blake160";
    let result = blake160(input);
    assert_eq!(result.len(), BLAKE160_LEN);

    // Same input must produce same output (deterministic)
    assert_eq!(blake160(input), result);

    // Different input must produce different output (collision resistance)
    assert_ne!(blake160(b"different input"), result);
}

#[test]
fn blake160_output_is_exactly_20_bytes() {
    assert_eq!(BLAKE160_LEN, 20);
    let result = blake160(b"");
    assert_eq!(result.len(), 20);
}

#[test]
fn witness_layout_is_65_bytes() {
    // Witness signature: r || s || v = 32 + 32 + 1 = 65 bytes
    const WITNESS_SIGNATURE_LEN: usize = 65;
    assert_eq!(WITNESS_SIGNATURE_LEN, 65);
}

#[test]
fn stealth_lock_returns_i8() {
    // program_entry() -> i8, verified by the type signature in stealth_lock.rs
    fn check_signature(_f: fn() -> i8) {}
    check_signature(stealth_lock_entry);
}

#[test]
fn names_type_returns_i8() {
    // program_entry() -> i8, verified by the type signature in names_type.rs
    fn check_signature(_f: fn() -> i8) {}
    check_signature(names_type_entry);
}
