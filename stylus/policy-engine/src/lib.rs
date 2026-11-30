// SPDX-License-Identifier: MIT
//! Claw Guard policy engine as an Arbitrum Stylus contract (M6). Same ABI as `IPolicyEngine.sol`
//! (`checkOrder`, `checkTransfer`, `InvalidProposal()`), same struct layout and reason codes as
//! `PolicyEngineSol`, and the same results: proven on shared vectors (M6 6.2). Pure: no storage,
//! no external calls. The rules themselves are in `rules.rs`. Prototype. Not audited.
#![cfg_attr(not(any(test, feature = "export-abi")), no_main)]
#![cfg_attr(not(any(test, feature = "export-abi")), no_std)]

extern crate alloc;

pub mod rules;

use alloc::{vec, vec::Vec};
use alloy_primitives::{Address, FixedBytes, U256};
use alloy_sol_types::sol;
use stylus_sdk::prelude::*;

sol! {
    /// Same layout as `struct Order` in ClawGuardTypes.sol.
    #[derive(AbiType)]
    struct Order { bytes32 market; bool isBuy; uint128 size; uint128 limitPrice; uint8 leverage; bool ownerOkRequested; }
    #[derive(AbiType)]
    struct Transfer { address token; address to; uint128 amount; }
    #[derive(AbiType)]
    struct MarketRule { bool listed; uint128 maxSize; }
    #[derive(AbiType)]
    struct TokenRule { bool listed; uint128 maxPerTransfer; }
    #[derive(AbiType)]
    struct Limits { uint128 maxOrderNotional; uint128 dailyCap; uint32 maxOrdersPerDay; uint8 maxLeverage; uint64 expiresAt; uint128 confirmAbove; }
    #[derive(AbiType)]
    struct DayState { uint128 spent; uint32 count; }
    #[derive(AbiType)]
    struct Context { bool paused; uint64 timestamp; DayState today; }

    error InvalidProposal();
}

#[derive(SolidityError)]
pub enum EngineError {
    InvalidProposal(InvalidProposal),
}

impl From<rules::InvalidProposal> for EngineError {
    fn from(_: rules::InvalidProposal) -> Self {
        EngineError::InvalidProposal(InvalidProposal {})
    }
}

fn to_limits(l: &Limits) -> rules::Limits {
    rules::Limits {
        max_order_notional: l.maxOrderNotional,
        daily_cap: l.dailyCap,
        max_orders_per_day: l.maxOrdersPerDay,
        max_leverage: l.maxLeverage,
        expires_at: l.expiresAt,
        confirm_above: l.confirmAbove,
    }
}

fn to_context(c: &Context) -> rules::Context {
    rules::Context {
        paused: c.paused,
        timestamp: c.timestamp,
        today: rules::DayState {
            spent: c.today.spent,
            count: c.today.count,
        },
    }
}

fn addr(a: &Address) -> [u8; 20] {
    a.0 .0
}

fn bytes32(b: &FixedBytes<32>) -> [u8; 32] {
    b.0
}

sol_storage! {
    #[entrypoint]
    pub struct PolicyEngineStylus {}
}

#[public]
impl PolicyEngineStylus {
    /// Returns (outcome, reason, notional); reverts with InvalidProposal() on invalid input.
    pub fn check_order(
        order: Order,
        market: MarketRule,
        limits: Limits,
        ctx: Context,
    ) -> Result<(u8, u8, U256), EngineError> {
        let o = rules::Order {
            market: bytes32(&order.market),
            is_buy: order.isBuy,
            size: order.size,
            limit_price: order.limitPrice,
            leverage: order.leverage,
            owner_ok_requested: order.ownerOkRequested,
        };
        let m = rules::MarketRule {
            listed: market.listed,
            max_size: market.maxSize,
        };
        let (outcome, reason, notional) = rules::check_order(&o, &m, &to_limits(&limits), &to_context(&ctx))?;
        Ok((outcome as u8, reason as u8, notional))
    }

    /// Returns (outcome, reason); reverts with InvalidProposal() on invalid input.
    pub fn check_transfer(
        transfer: Transfer,
        token: TokenRule,
        receiver_listed: bool,
        limits: Limits,
        ctx: Context,
    ) -> Result<(u8, u8), EngineError> {
        let t = rules::Transfer {
            token: addr(&transfer.token),
            to: addr(&transfer.to),
            amount: transfer.amount,
        };
        let k = rules::TokenRule {
            listed: token.listed,
            max_per_transfer: token.maxPerTransfer,
        };
        let (outcome, reason) = rules::check_transfer(&t, &k, receiver_listed, &to_limits(&limits), &to_context(&ctx))?;
        Ok((outcome as u8, reason as u8))
    }
}

#[cfg(test)]
mod abi_tests {
    //! The Stylus engine must answer the same calls as PolicyEngineSol: same parameter tuples, so
    //! the same 4-byte selectors as `forge inspect PolicyEngineSol methodIdentifiers`, and the
    //! same InvalidProposal() error selector.
    use super::*;
    use alloc::format;
    use alloy_primitives::keccak256;
    use alloy_sol_types::SolError;
    use stylus_sdk::abi::AbiType;

    fn sel(sig: &str) -> [u8; 4] {
        let h = keccak256(sig.as_bytes());
        [h[0], h[1], h[2], h[3]]
    }

    #[test]
    fn struct_tuples_match_the_solidity_layout() {
        assert_eq!(
            Order::SELECTOR_ABI.as_str(),
            "(bytes32,bool,uint128,uint128,uint8,bool)"
        );
        assert_eq!(MarketRule::SELECTOR_ABI.as_str(), "(bool,uint128)");
        assert_eq!(
            Limits::SELECTOR_ABI.as_str(),
            "(uint128,uint128,uint32,uint8,uint64,uint128)"
        );
        assert_eq!(Context::SELECTOR_ABI.as_str(), "(bool,uint64,(uint128,uint32))");
        assert_eq!(Transfer::SELECTOR_ABI.as_str(), "(address,address,uint128)");
        assert_eq!(TokenRule::SELECTOR_ABI.as_str(), "(bool,uint128)");
    }

    #[test]
    fn selectors_match_policy_engine_sol() {
        let check_order = format!(
            "checkOrder({},{},{},{})",
            Order::SELECTOR_ABI.as_str(),
            MarketRule::SELECTOR_ABI.as_str(),
            Limits::SELECTOR_ABI.as_str(),
            Context::SELECTOR_ABI.as_str()
        );
        let check_transfer = format!(
            "checkTransfer({},{},bool,{},{})",
            Transfer::SELECTOR_ABI.as_str(),
            TokenRule::SELECTOR_ABI.as_str(),
            Limits::SELECTOR_ABI.as_str(),
            Context::SELECTOR_ABI.as_str()
        );
        assert_eq!(sel(&check_order), [0xc8, 0x60, 0xf1, 0x83]);
        assert_eq!(sel(&check_transfer), [0x92, 0x84, 0x95, 0xa0]);
        assert_eq!(InvalidProposal::SELECTOR, [0xee, 0x03, 0x28, 0x08]);
    }
}

#[cfg(test)]
mod vector_tests {
    //! M6 6.2: the shared engine vectors (contracts/test/fixtures/engine_vectors.json, generated
    //! from the TypeScript model) through the Stylus engine's public methods. PolicyEngineSol runs
    //! the same file in Foundry (EngineVectors.t.sol); both must give identical answers.
    use super::*;
    use alloy_primitives::hex;
    use alloy_sol_types::{sol_data, SolType, SolValue};

    type OrderAnswer = (sol_data::Uint<8>, sol_data::Uint<8>, sol_data::Uint<256>);
    type TransferAnswer = (sol_data::Uint<8>, sol_data::Uint<8>);

    #[test]
    fn every_shared_vector_matches() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../contracts/test/fixtures/engine_vectors.json"
        );
        let file: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let count = file["count"].as_u64().unwrap() as usize;
        assert!(count >= 200, "at least 200 vectors");
        let col = |name: &str| {
            file[name]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_str().unwrap().to_owned())
                .collect::<Vec<_>>()
        };
        let (kinds, notes, inputs, expects) = (col("kind"), col("note"), col("input"), col("expect"));
        assert_eq!(kinds.len(), count);

        let mut invalid = 0;
        for i in 0..count {
            let input = hex::decode(&inputs[i]).unwrap();
            let got: Result<Vec<u8>, EngineError> = if kinds[i] == "order" {
                let (o, m, l, c) =
                    <(Order, MarketRule, Limits, Context) as SolValue>::abi_decode_params(&input).unwrap();
                PolicyEngineStylus::check_order(o, m, l, c).map(|r| <OrderAnswer as SolType>::abi_encode_params(&r))
            } else {
                let (t, k, listed, l, c) =
                    <(Transfer, TokenRule, bool, Limits, Context) as SolValue>::abi_decode_params(&input).unwrap();
                PolicyEngineStylus::check_transfer(t, k, listed, l, c)
                    .map(|r| <TransferAnswer as SolType>::abi_encode_params(&r))
            };
            let label = format!("vector {i}: {}", notes[i]);
            if expects[i] == "invalid" {
                assert!(matches!(got, Err(EngineError::InvalidProposal(_))), "{label}");
                invalid += 1;
            } else {
                assert_eq!(got.ok(), Some(hex::decode(&expects[i]).unwrap()), "{label}");
            }
        }
        assert!(invalid > 0, "the vectors include invalid proposals");
    }
}
