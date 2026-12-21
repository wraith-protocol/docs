use crate::prelude::*;

/// Pinned Solana program ID for `wraith-names` (matches `idl/wraith_names.json`).
pub const PROGRAM_ID: &str = "WrthNam111111111111111111111111111111111111";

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
pub struct Register<'info> {
    #[account(mut)]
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
    #[account(mut)]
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
