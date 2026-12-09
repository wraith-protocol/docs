//! Offline fixture crate compiling and verifying the Anchor Rust snippets
//! extracted from `contracts/solana.mdx` (instruction signatures, account
//! layouts, events, error codes, and PDA seed derivations).

use std::marker::PhantomData;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Pubkey(pub [u8; 32]);

pub type Result<T> = std::result::Result<T, String>;

#[derive(Debug)]
pub struct Context<T>(pub PhantomData<T>);

#[derive(Debug)]
pub struct Signer<'info>(pub PhantomData<&'info ()>);

#[derive(Debug)]
pub struct UncheckedAccount<'info>(pub PhantomData<&'info ()>);

#[derive(Debug)]
pub struct Account<'info, T>(pub PhantomData<(&'info (), T)>);

#[derive(Debug)]
pub struct Program<'info, T>(pub PhantomData<(&'info (), T)>);

#[derive(Debug)]
pub struct System;

#[derive(Debug)]
pub struct Token;

#[derive(Debug)]
pub struct TokenAccount;

// Placeholder context structs for instruction signatures that omit their Accounts blocks
pub struct Register;
pub struct Update;
pub struct Release;
pub struct Resolve;

pub mod extracted;

#[cfg(test)]
mod tests {
    use super::*;
    use extracted::*;

    #[test]
    fn announcement_event_and_name_record_fields_match_spec() {
        let ev = AnnouncementEvent {
            scheme_id: 1,
            stealth_address: Pubkey([0x11; 32]),
            caller: Pubkey([0x22; 32]),
            ephemeral_pub_key: [0x33; 32],
            metadata: vec![0x44],
        };
        assert_eq!(ev.ephemeral_pub_key.len(), 32);

        let rec = NameRecord {
            name: "alice".to_string(),
            meta_address: [0x55; 64],
            owner: Pubkey([0x66; 32]),
            created_at: 1_700_000_000,
        };
        assert_eq!(rec.meta_address.len(), 64);
    }

    #[test]
    fn instruction_signatures_compile_and_execute() {
        assert!(announce(Context(PhantomData), 1, Pubkey([1; 32]), [2; 32], vec![0xab]).is_ok());
        assert!(send_sol(Context(PhantomData), 100_000, 1, Pubkey([1; 32]), [2; 32], vec![]).is_ok());
        assert!(send_spl(Context(PhantomData), 500, 1, Pubkey([1; 32]), [2; 32], vec![]).is_ok());
        assert!(register(Context(PhantomData), "alice".to_string(), [0xaa; 64]).is_ok());
        assert!(update(Context(PhantomData), [0xbb; 64]).is_ok());
        assert!(release(Context(PhantomData)).is_ok());
        assert_eq!(resolve(Context(PhantomData)).unwrap(), [0u8; 64]);
    }

    #[test]
    fn pda_seeds_and_error_variants_match_spec() {
        let seeds = pda_name_seeds("alice");
        assert_eq!(seeds[0], b"name");
        assert_eq!(seeds[1], b"alice");

        let variants = [
            WraithError::InvalidNameLength,
            WraithError::InvalidNameCharacter,
            WraithError::NotOwner,
        ];
        assert_eq!(variants.len(), 3);
    }
}
