//! Mock ckb-std API surface for the CKB fixture crate.
//!
//! Provides the same types and function signatures as ckb-std v0.9.0 so that
//! doc snippets can be compile-checked against the expected CKB contract API.
//! In a real CKB build, these would be provided by the ckb-std crate.

// ---------------------------------------------------------------------------
// error
// ---------------------------------------------------------------------------

/// CKB VM syscall errors.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SysError {
    IndexOutOfBound,
    ItemMissing,
    LengthNotEnough,
    Encoding,
    Unknown,
}

// ---------------------------------------------------------------------------
// source
// ---------------------------------------------------------------------------

/// Source of cell data: inputs or outputs, group or lock.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    GroupInput,
    GroupOutput,
    GroupInputData,
    GroupOutputData,
    Lock,
}

// ---------------------------------------------------------------------------
// bytes
// ---------------------------------------------------------------------------

/// A byte buffer, similar to ckb-std's Bytes type.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Bytes {
    inner: Vec<u8>,
}

impl Bytes {
    pub fn new() -> Self {
        Self { inner: Vec::new() }
    }

    pub fn from_slice(data: &[u8]) -> Self {
        Self {
            inner: data.to_vec(),
        }
    }

    pub fn len(&self) -> usize {
        self.inner.len()
    }

    pub fn is_empty(&self) -> bool {
        self.inner.is_empty()
    }

    pub fn as_slice(&self) -> &[u8] {
        &self.inner
    }

    pub fn raw_data(&self) -> &[u8] {
        &self.inner
    }

    pub fn to_vec(&self) -> Vec<u8> {
        self.inner.clone()
    }
}

impl Default for Bytes {
    fn default() -> Self {
        Self::new()
    }
}

// ---------------------------------------------------------------------------
// script
// ---------------------------------------------------------------------------

/// A CKB script (lock or type).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Script {
    code_hash: Bytes,
    hash_type: u8,
    args: Bytes,
}

impl Script {
    pub fn args(&self) -> &Bytes {
        &self.args
    }

    pub fn as_slice(&self) -> &[u8] {
        self.args.as_slice()
    }
}

// ---------------------------------------------------------------------------
// witness_args
// ---------------------------------------------------------------------------

/// Witness arguments for a transaction input.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WitnessArgs {
    lock: Option<Bytes>,
    input_type: Option<Bytes>,
    output_type: Option<Bytes>,
}

impl WitnessArgs {
    pub fn lock(&self) -> Bytes {
        self.lock.clone().unwrap_or_default()
    }
}

// ---------------------------------------------------------------------------
// syscalls
// ---------------------------------------------------------------------------

pub mod syscalls {
    use super::{Bytes, Script, Source, SysError, WitnessArgs};

    /// Load the current script (lock or type) being executed.
    pub fn load_script() -> Result<Script, SysError> {
        Err(SysError::IndexOutOfBound)
    }

    /// Load witness arguments for a given input index and source.
    pub fn load_witness_args(
        _index: usize,
        _source: Source,
    ) -> Result<WitnessArgs, SysError> {
        Err(SysError::IndexOutOfBound)
    }

    /// Load the transaction hash.
    pub fn load_tx_hash() -> Result<[u8; 32], SysError> {
        Err(SysError::IndexOutOfBound)
    }

    /// Load the type script of a cell at the given input/output index.
    pub fn load_cell_type(
        _index: usize,
        _source: Source,
    ) -> Result<Option<Bytes>, SysError> {
        Err(SysError::IndexOutOfBound)
    }

    /// Load the cell data at the given input/output index.
    pub fn load_cell_data(_index: usize, _source: Source) -> Result<Bytes, SysError> {
        Err(SysError::IndexOutOfBound)
    }
}

// ---------------------------------------------------------------------------
// high_level
// ---------------------------------------------------------------------------

pub mod high_level {
    use super::SysError;

    /// Verify a secp256k1 signature over a message hash, recovering the
    /// public key and comparing its blake160 hash against `pubkey_hash`.
    ///
    /// Returns Ok(()) on success, Err on failure.
    pub fn verify_secp256k1_blake160_sighash_all(
        _tx_hash: &[u8],
        _signature: &[u8],
        _pubkey_hash: &[u8],
    ) -> Result<(), SysError> {
        Err(SysError::Unknown)
    }

    /// Compute blake2b-256 with the given personalization.
    pub fn blake2b_256_with_personalization(data: &[u8], personalization: &[u8]) -> [u8; 32] {
        // Mock implementation: deterministic but not cryptographically correct.
        // Used only for compile-checking doc snippets.
        let mut out = [0u8; 32];
        for (i, b) in data.iter().enumerate() {
            out[i % 32] ^= b;
        }
        for (i, b) in personalization.iter().enumerate() {
            out[(i + 16) % 32] ^= b;
        }
        out
    }
}

// Re-export submodules for convenience.
pub use syscalls::*;
pub use high_level::*;
