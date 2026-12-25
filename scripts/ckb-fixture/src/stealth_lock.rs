use ckb_std::ckb_constants::Source;
use ckb_std::high_level::{load_script, load_tx_hash, load_witness_args};

const ERROR_ARGS_LENGTH: i8 = 1;
const ERROR_WITNESS: i8 = 2;
const ERROR_SYSCALL: i8 = 3;

pub fn program_entry() -> i8 {
    let script = match load_script() {
        Ok(script) => script,
        Err(_) => return ERROR_SYSCALL,
    };
    let args = script.args().raw_data();

    // 1. Args must be exactly 53 bytes:
    //    [0..33]  ephemeral_pubkey (33-byte compressed secp256k1 pubkey)
    //    [33..53] blake160(stealth_pubkey) (20-byte hash)
    if args.len() != 53 {
        return ERROR_ARGS_LENGTH;
    }

    // 2. Extract the stealth pubkey hash
    let _pubkey_hash = &args[33..53];

    // 3. Load signature from witness (65 bytes: r || s || v)
    let witness_args = match load_witness_args(0, Source::GroupInput) {
        Ok(w) => w,
        Err(_) => return ERROR_WITNESS,
    };
    let signature = match witness_args.lock().to_opt() {
        Some(sig) => sig.raw_data(),
        None => return ERROR_WITNESS,
    };
    if signature.len() != 65 {
        return ERROR_WITNESS;
    }

    // 4. Load transaction hash as the message to verify
    let _tx_hash = match load_tx_hash() {
        Ok(hash) => hash,
        Err(_) => return ERROR_SYSCALL,
    };

    // 5. Recover secp256k1 public key from (tx_hash, signature)
    // 6. Compute blake160(recovered_pubkey)
    // 7. Compare with _pubkey_hash from args (e.g. via ckb-auth / secp256k1)
    0
}
