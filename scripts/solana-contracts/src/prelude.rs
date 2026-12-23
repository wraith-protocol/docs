use sha2::{Digest, Sha256};
use std::marker::PhantomData;

pub use wraith_anchor_macros::{account, error_code, event, Accounts};

/// 32-byte Solana public key.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Pubkey(pub [u8; 32]);

impl Pubkey {
    pub fn from_base58(input: &str) -> std::result::Result<Self, String> {
        let bytes = bs58::decode(input)
            .into_vec()
            .map_err(|err| format!("invalid base58 pubkey '{input}': {err}"))?;
        let array: [u8; 32] = bytes.try_into().map_err(|v: Vec<u8>| {
            format!(
                "invalid pubkey length for '{input}': expected 32 bytes, got {}",
                v.len()
            )
        })?;
        Ok(Self(array))
    }
}

/// Anchor-compatible `Result<T>` alias.
pub type Result<T> = std::result::Result<T, String>;

/// Anchor-compatible instruction context.
pub struct Context<'a, 'b, 'c, 'info, T> {
    pub accounts: &'a mut T,
    _markers: PhantomData<(&'b (), &'c (), &'info ())>,
}

/// Anchor-compatible signer account wrapper.
pub struct Signer<'info> {
    pub key: Pubkey,
    _marker: PhantomData<&'info ()>,
}

/// Anchor-compatible unchecked account wrapper.
pub struct UncheckedAccount<'info> {
    pub key: Pubkey,
    _marker: PhantomData<&'info ()>,
}

/// Anchor-compatible typed account wrapper.
pub struct Account<'info, T> {
    pub data: T,
    _marker: PhantomData<&'info ()>,
}

/// Anchor-compatible program account wrapper.
pub struct Program<'info, T> {
    pub key: Pubkey,
    _marker: PhantomData<(&'info (), T)>,
}

/// Anchor System program marker.
pub struct System;

/// Anchor SPL Token program marker.
pub struct Token;

/// Anchor SPL TokenAccount marker.
#[derive(Clone, Copy, Debug, Default)]
pub struct TokenAccount {
    pub amount: u64,
}

/// Compute the 8-byte Anchor discriminator: `sha256("<namespace>:<name>")[0..8]`.
pub fn anchor_discriminator(namespace: &str, name: &str) -> [u8; 8] {
    let preimage = format!("{namespace}:{name}");
    let digest = Sha256::digest(preimage.as_bytes());
    let mut out = [0u8; 8];
    out.copy_from_slice(&digest[..8]);
    out
}
