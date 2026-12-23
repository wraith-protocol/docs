//! CKB contract fixtures for wraith stealth lock and names type scripts.
//!
//! These are complete, compilable implementations of the Rust snippets shown in
//! `contracts/ckb.mdx`. They compile against the mock ckb-std API surface so that
//! doc snippets cannot drift from the actual contract API.
//!
//! On a real CKB build target (riscv64imac-unknown-none-elf), enable the
//! `ckb-std` feature and replace `ckb_std_mock` with the real `ckb-std` crate.
//!
//! # Features
//!
//! - `ckb-std`: Use the real `ckb-std` crate instead of the mock.

#[cfg(feature = "ckb-std")]
extern crate ckb_std;

#[cfg(not(feature = "ckb-std"))]
mod ckb_std_mock;

#[cfg(feature = "ckb-std")]
use ckb_std as ckb_std_mock;

use ckb_std_mock::syscalls::{load_cell_data, load_cell_type, load_script, load_tx_hash, load_witness_args};
use ckb_std_mock::{Bytes, Source, SysError};

// ... rest of the file stays the same ...

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/// Stealth lock args must be exactly 53 bytes:
///   [0:33]  ephemeral_pubkey   (33-byte compressed secp256k1 public key)
///   [33:53] blake160(stealth_pub)  (20-byte blake2b hash)
pub const STEALTH_ARGS_LEN: usize = 53;

/// Name Cell data must be exactly 66 bytes:
///   [0:33] spending_pubkey   (33-byte compressed secp256k1 public key)
///   [33:66] viewing_pubkey   (33-byte compressed secp256k1 public key)
pub const NAME_DATA_LEN: usize = 66;

/// blake160 output length
pub const BLAKE160_LEN: usize = 20;

/// Error codes
pub const ERROR_ARGS_LENGTH: i8 = 1;
pub const ERROR_DATA_LENGTH: i8 = 2;

// ---------------------------------------------------------------------------
// wraith-stealth-lock (contracts/ckb.mdx:78)
// ---------------------------------------------------------------------------

/// Lock script entry point for stealth payments.
///
/// Verifies that the witness signature (secp256k1) over the transaction hash
/// recovers a public key whose blake160 hash matches the stealth pubkey hash
/// embedded in the script args.
pub fn stealth_lock_entry() -> i8 {
    let script: ckb_std_mock::Script = match load_script() {
        Ok(s) => s,
        _ => return ERROR_ARGS_LENGTH,
    };

    let args: &[u8] = script.args().raw_data();

    // 1. Args must be exactly 53 bytes
    if args.len() != STEALTH_ARGS_LEN {
        return ERROR_ARGS_LENGTH;
    }

    // 2. Extract the stealth pubkey hash (blake160 of stealth public key)
    let pubkey_hash: &[u8] = &args[33..STEALTH_ARGS_LEN];

    // 3. Load signature from witness (65 bytes: r || s || v)
    let witness_args = match load_witness_args(0, Source::GroupInput) {
        Ok(w) => w,
        _ => return ERROR_ARGS_LENGTH,
    };
    let signature_bytes: Bytes = witness_args.lock();
    let signature: &[u8] = signature_bytes.as_slice();

    // 4. Load transaction hash as the message to verify
    let tx_hash: [u8; 32] = match load_tx_hash() {
        Ok(h) => h,
        _ => return ERROR_ARGS_LENGTH,
    };

    // 5-7. Recover public key, compute blake160, compare with args
    ckb_std_mock::high_level::verify_secp256k1_blake160_sighash_all(&tx_hash, &signature, pubkey_hash)
        .map_or(ERROR_ARGS_LENGTH, |()| 0)
}

// ---------------------------------------------------------------------------
// wraith-names-type (contracts/ckb.mdx:212)
// ---------------------------------------------------------------------------

/// Type script entry point for .wraith name registration.
///
/// Validates creation, update, and destruction of name Cells by inspecting
/// transaction inputs and outputs for Cells carrying this type script.
pub fn names_type_entry() -> i8 {
    let script: ckb_std_mock::Script = match load_script() {
        Ok(s) => s,
        _ => return ERROR_DATA_LENGTH,
    };

    let mut has_input = false;
    let mut has_output = false;

    // Check inputs for Cells with this type script
    for i in 0.. {
        match load_cell_type(i, Source::GroupInput) {
            Ok(Some(t)) if t.as_slice() == script.as_slice() => {
                has_input = true;
                break;
            }
            Err(SysError::IndexOutOfBound) => break,
            _ => continue,
        }
    }

    // Check outputs for Cells with this type script
    for i in 0.. {
        match load_cell_type(i, Source::GroupOutput) {
            Ok(Some(t)) if t.as_slice() == script.as_slice() => {
                has_output = true;
                // Validate data is exactly 66 bytes
                let data: ckb_std_mock::Bytes = match load_cell_data(i, Source::GroupOutput) {
                    Ok(d) => d,
                    _ => return ERROR_DATA_LENGTH,
                };
                if data.len() != NAME_DATA_LEN {
                    return ERROR_DATA_LENGTH;
                }
                break;
            }
            Err(SysError::IndexOutOfBound) => break,
            _ => continue,
        }
    }

    // Create: output exists, no input -> OK (CKB prevents duplicate type scripts)
    // Update: both exist -> OK (lock script on input already verified)
    // Destroy: input exists, no output -> OK (lock script on input already verified)
    if has_output || has_input {
        0
    } else {
        ERROR_DATA_LENGTH
    }
}

// ---------------------------------------------------------------------------
// blake160 (contracts/ckb.mdx:111)
// ---------------------------------------------------------------------------

/// CKB's standard address hashing: blake2b-256 with "ckb-default-hash"
/// personalization, truncated to 20 bytes.
pub fn blake160(data: &[u8]) -> [u8; BLAKE160_LEN] {
    let hash = ckb_std_mock::high_level::blake2b_256_with_personalization(data, b"ckb-default-hash");
    let mut out = [0u8; BLAKE160_LEN];
    out.copy_from_slice(&hash[0..BLAKE160_LEN]);
    out
}

#[cfg(test)]
mod golden;
