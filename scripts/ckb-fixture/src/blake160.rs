use blake2b_ref::Blake2bBuilder;

pub fn blake160(data: &[u8]) -> [u8; 20] {
    let mut hash = [0u8; 32];
    let mut blake2b = Blake2bBuilder::new(32)
        .personal(b"ckb-default-hash")
        .build();
    blake2b.update(data);
    blake2b.finalize(&mut hash);

    let mut out = [0u8; 20];
    out.copy_from_slice(&hash[0..20]);
    out
}
