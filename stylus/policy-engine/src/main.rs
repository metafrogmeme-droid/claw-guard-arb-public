// SPDX-License-Identifier: MIT
//! `cargo stylus export-abi` entry point.
#![cfg_attr(not(any(test, feature = "export-abi")), no_main)]

#[cfg(not(any(test, feature = "export-abi")))]
#[no_mangle]
pub extern "C" fn main() {}

#[cfg(feature = "export-abi")]
fn main() {
    claw_guard_policy_engine::print_from_args();
}
