use crate::prelude::*;

/// Pinned Solana program ID for `wraith-announcer` (matches upstream `declare_id!` and `idl/wraith_announcer.json`).
pub const PROGRAM_ID: &str = "9Ko7TuXHpLUH1ZsZWQEpeA9Tv7hX325ooWk5SD7Y9nuq";

pub fn announce(
    ctx: Context<Announce>,
    scheme_id: u32,
    stealth_address: Pubkey,
    ephemeral_pub_key: [u8; 32],
    metadata: Vec<u8>,
) -> Result<()> {
    let _ = AnnouncementEvent {
        scheme_id,
        stealth_address,
        caller: ctx.accounts.caller.key,
        ephemeral_pub_key,
        metadata,
    };
    Ok(())
}

#[derive(Accounts)]
pub struct Announce<'info> {
    #[account(mut)]
    pub caller: Signer<'info>,
}

#[event]
pub struct AnnouncementEvent {
    pub scheme_id: u32,
    pub stealth_address: Pubkey,
    pub caller: Pubkey,
    pub ephemeral_pub_key: [u8; 32],
    pub metadata: Vec<u8>,
}
