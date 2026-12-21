use crate::prelude::*;

/// Pinned Solana program ID for `wraith-sender` (matches upstream `declare_id!` and `idl/wraith_sender.json`).
pub const PROGRAM_ID: &str = "E6J7GBSTjKbYANWjfTo5HfnXZ4Tg3LAasN7NrvCwn5Dq";

pub fn send_sol(
    ctx: Context<SendSol>,
    amount: u64,
    scheme_id: u32,
    stealth_address: Pubkey,
    ephemeral_pub_key: [u8; 32],
    metadata: Vec<u8>,
) -> Result<()> {
    let _ = (
        ctx.accounts.sender.key,
        ctx.accounts.stealth_account.key,
        ctx.accounts.system_program.key,
        amount,
        scheme_id,
        stealth_address,
        ephemeral_pub_key,
        metadata,
    );
    Ok(())
}

#[derive(Accounts)]
pub struct SendSol<'info> {
    #[account(mut)]
    pub sender: Signer<'info>,
    /// CHECK: stealth address, receives SOL
    #[account(mut)]
    pub stealth_account: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn send_spl(
    ctx: Context<SendSpl>,
    amount: u64,
    scheme_id: u32,
    stealth_address: Pubkey,
    ephemeral_pub_key: [u8; 32],
    metadata: Vec<u8>,
) -> Result<()> {
    let _ = (
        ctx.accounts.sender.key,
        ctx.accounts.sender_token_account.data.amount,
        ctx.accounts.stealth_token_account.data.amount,
        ctx.accounts.token_program.key,
        amount,
        scheme_id,
        stealth_address,
        ephemeral_pub_key,
        metadata,
    );
    Ok(())
}

#[derive(Accounts)]
pub struct SendSpl<'info> {
    #[account(mut)]
    pub sender: Signer<'info>,
    #[account(mut)]
    pub sender_token_account: Account<'info, TokenAccount>,
    #[account(mut)]
    pub stealth_token_account: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}
