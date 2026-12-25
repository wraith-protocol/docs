//! CKB contract fixtures for wraith stealth lock and names type scripts.
//!
//! Compiles directly against pinned `ckb-std` and `blake2b-ref` dependencies
//! (no mock API layer). Each module matches its corresponding Rust code fence
//! in `contracts/ckb.mdx` verbatim.

pub mod blake160;
pub mod names_type;
pub mod stealth_lock;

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

/// Witness signature length: r (32) || s (32) || v (1)
pub const WITNESS_SIGNATURE_LEN: usize = 65;

#[cfg(test)]
mod golden;
