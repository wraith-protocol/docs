use crate::prelude::*;

/// Pinned Solana program ID for `wraith-names` (matches upstream `declare_id!` and `idl/wraith_names.json`).
pub const PROGRAM_ID: &str = "4JrrQh5aK7iLvx6MgtEQk7K7X3SsWfTLxVJu1jXEwNjD";

pub const MAX_NAME_LEN: usize = 32;

#[rustfmt::skip]
pub fn register(
    ctx: Context<Register>,
    name: String,
    meta_address: [u8; 64],
) -> Result<()> {
    let _ = (ctx.accounts.owner.key, name, meta_address);
    Ok(())
}

#[rustfmt::skip]
pub fn update(
    ctx: Context<Update>,
    new_meta_address: [u8; 64],
) -> Result<()> {
    ctx.accounts.name_record.data.meta_address = new_meta_address;
    Ok(())
}

pub fn release(ctx: Context<Release>) -> Result<()> {
    let _ = (ctx.accounts.name_record.data.owner, ctx.accounts.owner.key);
    Ok(())
}

pub fn resolve(ctx: Context<Resolve>) -> Result<[u8; 64]> {
    Ok(ctx.accounts.name_record.data.meta_address)
}

#[derive(Accounts)]
#[instruction(name: String)]
pub struct Register<'info> {
    #[account(
        init,
        payer = owner,
        space = 8 + 4 + MAX_NAME_LEN + 64 + 32 + 8,
        seeds = [b"name", name.as_bytes()],
        bump,
    )]
    pub name_record: Account<'info, NameRecord>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Update<'info> {
    #[account(mut)]
    pub name_record: Account<'info, NameRecord>,
    pub owner: Signer<'info>,
}

#[derive(Accounts)]
pub struct Release<'info> {
    #[account(mut, close = owner)]
    pub name_record: Account<'info, NameRecord>,
    #[account(mut)]
    pub owner: Signer<'info>,
}

#[derive(Accounts)]
pub struct Resolve<'info> {
    pub name_record: Account<'info, NameRecord>,
}

#[rustfmt::skip]
#[account]
pub struct NameRecord {
    pub name: String,               // max 32 bytes
    pub meta_address: [u8; 64],     // spending pub + viewing pub
    pub owner: Pubkey,
    pub created_at: i64,
}

#[error_code]
pub enum WraithError {
    #[msg("Name must be 3-32 characters")]
    InvalidNameLength,
    #[msg("Name must be lowercase alphanumeric or hyphens")]
    InvalidNameCharacter,
    #[msg("Only the owner can modify this name")]
    NotOwner,
}
