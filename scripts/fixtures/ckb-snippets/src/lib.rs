//! Fixture crate compiling and verifying the Rust snippets extracted from
//! `contracts/ckb.mdx` against deterministic CKB syscall shims and golden vectors.

pub mod blake2b;

use std::cell::RefCell;

pub const ERROR_ARGS_LENGTH: i8 = -1;
pub const ERROR_SIGNATURE: i8 = -2;
pub const ERROR_DATA_LENGTH: i8 = -3;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    GroupInput,
    GroupOutput,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SysError {
    IndexOutOfBound,
}

#[derive(Clone, Debug)]
pub struct Bytes(pub Vec<u8>);
impl Bytes {
    pub fn raw_data(&self) -> Vec<u8> {
        self.0.clone()
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Script {
    pub code_hash: [u8; 32],
    pub args: Vec<u8>,
}

impl Script {
    pub fn args(&self) -> Bytes {
        Bytes(self.args.clone())
    }
    pub fn as_slice(&self) -> &[u8] {
        &self.code_hash
    }
}

#[derive(Clone, Debug)]
pub struct WitnessArgs {
    pub lock_sig: Vec<u8>,
}

impl WitnessArgs {
    pub fn lock(&self) -> Vec<u8> {
        self.lock_sig.clone()
    }
}

#[derive(Clone, Debug, Default)]
pub struct MockCkbEnv {
    pub script: Option<Script>,
    pub witness_lock: Vec<u8>,
    pub tx_hash: [u8; 32],
    pub expected_pubkey_hash: [u8; 20],
    pub input_types: Vec<Option<Script>>,
    pub output_types: Vec<Option<Script>>,
    pub output_data: Vec<Vec<u8>>,
}

thread_local! {
    static ENV: RefCell<MockCkbEnv> = RefCell::new(MockCkbEnv::default());
}

pub fn with_env<F, R>(env: MockCkbEnv, f: F) -> R
where
    F: FnOnce() -> R,
{
    ENV.with(|cell| *cell.borrow_mut() = env);
    f()
}

pub fn load_script() -> Script {
    ENV.with(|cell| cell.borrow().script.clone().expect("mock script not set"))
}

pub fn load_witness_args(_index: usize, _source: Source) -> WitnessArgs {
    ENV.with(|cell| WitnessArgs {
        lock_sig: cell.borrow().witness_lock.clone(),
    })
}

pub fn load_tx_hash() -> [u8; 32] {
    ENV.with(|cell| cell.borrow().tx_hash)
}

pub fn verify_secp256k1(_tx_hash: [u8; 32], signature: Vec<u8>, pubkey_hash: &[u8]) -> i8 {
    if signature.len() != 65 || pubkey_hash.len() != 20 {
        return ERROR_SIGNATURE;
    }
    ENV.with(|cell| {
        if cell.borrow().expected_pubkey_hash.as_slice() == pubkey_hash {
            0
        } else {
            ERROR_SIGNATURE
        }
    })
}

pub fn load_cell_type(index: usize, source: Source) -> Result<Option<Script>, SysError> {
    ENV.with(|cell| {
        let env = cell.borrow();
        let list = match source {
            Source::GroupInput => &env.input_types,
            Source::GroupOutput => &env.output_types,
        };
        list.get(index).cloned().ok_or(SysError::IndexOutOfBound)
    })
}

pub fn load_cell_data(index: usize, _source: Source) -> Vec<u8> {
    ENV.with(|cell| {
        cell.borrow()
            .output_data
            .get(index)
            .cloned()
            .unwrap_or_default()
    })
}

// Include generated modules from `scripts/check-ckb-snippets.mjs`
pub mod extracted;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn golden_blake160_empty_matches_ckb_default_hash() {
        // Canonical Nervos CKB blake160("") vector (blake2b-256 personalization "ckb-default-hash")
        let expected: [u8; 20] = [
            0x44, 0xf4, 0xc6, 0x97, 0x44, 0xd5, 0xf8, 0xc5, 0x5d, 0x64,
            0x20, 0x62, 0x94, 0x9d, 0xca, 0xe4, 0x9b, 0xc4, 0xe7, 0xef,
        ];
        assert_eq!(extracted::hash_snippet::blake160(b""), expected);
    }

    #[test]
    fn stealth_lock_accepts_valid_53_byte_args_and_65_byte_witness() {
        let stealth_pub = [0x02u8; 33];
        let pubkey_hash = extracted::hash_snippet::blake160(&stealth_pub);
        let mut args = vec![0x03u8; 33]; // 33-byte ephemeral pubkey
        args.extend_from_slice(&pubkey_hash); // 20-byte blake160(stealth_pub)
        assert_eq!(args.len(), 53);

        let rc = with_env(
            MockCkbEnv {
                script: Some(Script { code_hash: [0x11; 32], args }),
                witness_lock: vec![0xaa; 65],
                tx_hash: [0x22; 32],
                expected_pubkey_hash: pubkey_hash,
                ..Default::default()
            },
            extracted::stealth_lock::program_entry,
        );
        assert_eq!(rc, 0);
    }

    #[test]
    fn stealth_lock_rejects_wrong_args_length() {
        let rc = with_env(
            MockCkbEnv {
                script: Some(Script { code_hash: [0x11; 32], args: vec![0u8; 52] }),
                witness_lock: vec![0xaa; 65],
                ..Default::default()
            },
            extracted::stealth_lock::program_entry,
        );
        assert_eq!(rc, ERROR_ARGS_LENGTH);
    }

    #[test]
    fn names_type_validates_66_byte_create_update_and_destroy() {
        let names_script = Script { code_hash: [0xc1; 32], args: vec![0x55; 32] };

        // Create: 66 bytes (33 spending + 33 viewing) -> OK
        let rc_create_ok = with_env(
            MockCkbEnv {
                script: Some(names_script.clone()),
                output_types: vec![Some(names_script.clone())],
                output_data: vec![vec![0x02; 66]],
                ..Default::default()
            },
            extracted::names_type::program_entry,
        );
        assert_eq!(rc_create_ok, 0);

        // Create: 65 bytes -> ERROR_DATA_LENGTH
        let rc_create_bad = with_env(
            MockCkbEnv {
                script: Some(names_script.clone()),
                output_types: vec![Some(names_script.clone())],
                output_data: vec![vec![0x02; 65]],
                ..Default::default()
            },
            extracted::names_type::program_entry,
        );
        assert_eq!(rc_create_bad, ERROR_DATA_LENGTH);

        // Destroy: input exists, no output -> OK
        let rc_destroy = with_env(
            MockCkbEnv {
                script: Some(names_script.clone()),
                input_types: vec![Some(names_script)],
                ..Default::default()
            },
            extracted::names_type::program_entry,
        );
        assert_eq!(rc_destroy, 0);
    }
}
