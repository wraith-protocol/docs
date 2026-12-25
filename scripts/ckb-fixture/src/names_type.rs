use ckb_std::ckb_constants::Source;
use ckb_std::ckb_types::prelude::*;
use ckb_std::error::SysError;
use ckb_std::high_level::{load_cell_data, load_cell_type, load_script};

const ERROR_DATA_LENGTH: i8 = 1;
const ERROR_SYSCALL: i8 = 2;

pub fn program_entry() -> i8 {
    let script = match load_script() {
        Ok(script) => script,
        Err(_) => return ERROR_SYSCALL,
    };

    let mut has_input = false;
    let mut has_output = false;

    // Check inputs for Cells with this type script
    for i in 0.. {
        match load_cell_type(i, Source::GroupInput) {
            Ok(Some(t)) if t.as_slice() == script.as_slice() => {
                has_input = true;
                break;
            }
            Err(SysError::IndexOutOfBound) => break,
            _ => continue,
        }
    }

    // Check outputs for Cells with this type script
    for i in 0.. {
        match load_cell_type(i, Source::GroupOutput) {
            Ok(Some(t)) if t.as_slice() == script.as_slice() => {
                has_output = true;
                // Validate data is exactly 66 bytes
                let data = match load_cell_data(i, Source::GroupOutput) {
                    Ok(data) => data,
                    Err(_) => return ERROR_SYSCALL,
                };
                if data.len() != 66 {
                    return ERROR_DATA_LENGTH;
                }
                break;
            }
            Err(SysError::IndexOutOfBound) => break,
            _ => continue,
        }
    }

    // Create: output exists, no input -> OK (CKB prevents duplicate type scripts)
    // Update: both exist -> OK (lock script on input already verified)
    // Destroy: input exists, no output -> OK (lock script on input already verified)
    if has_output || has_input {
        0
    } else {
        ERROR_SYSCALL
    }
}
