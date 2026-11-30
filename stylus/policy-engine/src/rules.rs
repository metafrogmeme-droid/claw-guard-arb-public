// SPDX-License-Identifier: MIT
//! The Claw Guard rules as plain Rust: no Stylus types, so every rule is unit-tested natively.
//! Same order and results as `contracts/src/PolicyEngineSol.sol` (the reference); the rule order is
//! documented in `IPolicyEngine.sol`, first failure wins:
//!   orders:    PAUSED, RULES_EXPIRED, MARKET_NOT_LISTED, LEVERAGE_ABOVE_LIMIT, ABOVE_ORDER_CAP,
//!              TOO_MANY_ORDERS_TODAY, ABOVE_DAILY_CAP, NEEDS_OWNER_OK, OK
//!   transfers: PAUSED, RULES_EXPIRED, TOKEN_NOT_LISTED, RECEIVER_NOT_LISTED, ABOVE_TRANSFER_CAP,
//!              TOO_MANY_ORDERS_TODAY, ABOVE_DAILY_CAP, OK
//! Invalid input (zero size, price, leverage or amount; zero receiver) is refused before any rule.
//! The design follows the NEAR Claw Guard engine (rules.rs); this is a rewrite, not a copy.

use alloy_primitives::U256;

/// Order sizes have 8 decimals (1 BTC = 1e8), as in ClawGuardTypes.sol.
pub const SIZE_UNIT: u128 = 100_000_000;

/// Mirrors `enum Outcome` (the numbers are the receipt format).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Outcome {
    Allowed = 0,
    Blocked = 1,
    NeedsOwnerOk = 2,
}

/// Mirrors `enum ReasonCode` (append-only; the numbers are the receipt format).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Reason {
    Ok = 0,
    MarketNotListed = 1,
    AboveOrderCap = 2,
    AboveDailyCap = 3,
    TooManyOrdersToday = 4,
    LeverageAboveLimit = 5,
    ReceiverNotListed = 6,
    TokenNotListed = 7,
    AboveTransferCap = 8,
    RulesExpired = 9,
    Paused = 10,
    NeedsOwnerOk = 11,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Order {
    pub market: [u8; 32],
    pub is_buy: bool,
    pub size: u128,
    pub limit_price: u128,
    pub leverage: u8,
    pub owner_ok_requested: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Transfer {
    pub token: [u8; 20],
    pub to: [u8; 20],
    pub amount: u128,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct MarketRule {
    pub listed: bool,
    pub max_size: u128,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct TokenRule {
    pub listed: bool,
    pub max_per_transfer: u128,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Limits {
    pub max_order_notional: u128,
    pub daily_cap: u128,
    pub max_orders_per_day: u32,
    pub max_leverage: u8,
    pub expires_at: u64,
    pub confirm_above: u128,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct DayState {
    pub spent: u128,
    pub count: u32,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Context {
    pub paused: bool,
    pub timestamp: u64,
    pub today: DayState,
}

/// Not a valid proposal: refused before any rule, with no receipt (`InvalidProposal()`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct InvalidProposal;

/// size (1e-8) × price (1e-6 quote) / 1e8, rounded up: quote units with 6 decimals. In 256 bits,
/// so two u128 inputs can never overflow; rounding up means a cap is never passed by rounding.
pub fn notional(size: u128, price: u128) -> U256 {
    let product = U256::from(size) * U256::from(price);
    let unit = U256::from(SIZE_UNIT);
    let q = product / unit;
    if product % unit == U256::ZERO {
        q
    } else {
        q + U256::from(1u8)
    }
}

/// Steps 1-2 for every proposal: pause, then expiry (the expiry second itself still applies).
fn common_checks(limits: &Limits, ctx: &Context) -> Reason {
    if ctx.paused {
        return Reason::Paused;
    }
    if ctx.timestamp > limits.expires_at {
        return Reason::RulesExpired;
    }
    Reason::Ok
}

/// Daily count first (allowed proposals today, orders and transfers), then the shared cap.
fn daily_checks(spend: U256, limits: &Limits, ctx: &Context) -> Reason {
    if ctx.today.count >= limits.max_orders_per_day {
        return Reason::TooManyOrdersToday;
    }
    if U256::from(ctx.today.spent) + spend > U256::from(limits.daily_cap) {
        return Reason::AboveDailyCap;
    }
    Reason::Ok
}

pub fn check_order(
    order: &Order,
    market: &MarketRule,
    limits: &Limits,
    ctx: &Context,
) -> Result<(Outcome, Reason, U256), InvalidProposal> {
    if order.size == 0 || order.limit_price == 0 || order.leverage == 0 {
        return Err(InvalidProposal);
    }
    let n = notional(order.size, order.limit_price);
    let blocked = |r| Ok((Outcome::Blocked, r, n));

    let common = common_checks(limits, ctx);
    if common != Reason::Ok {
        return blocked(common);
    }
    if !market.listed {
        return blocked(Reason::MarketNotListed);
    }
    if order.leverage > limits.max_leverage {
        return blocked(Reason::LeverageAboveLimit);
    }
    if order.size > market.max_size || n > U256::from(limits.max_order_notional) {
        return blocked(Reason::AboveOrderCap);
    }
    let daily = daily_checks(n, limits, ctx);
    if daily != Reason::Ok {
        return blocked(daily);
    }
    if order.owner_ok_requested || n > U256::from(limits.confirm_above) {
        return Ok((Outcome::NeedsOwnerOk, Reason::NeedsOwnerOk, n));
    }
    Ok((Outcome::Allowed, Reason::Ok, n))
}

pub fn check_transfer(
    transfer: &Transfer,
    token: &TokenRule,
    receiver_listed: bool,
    limits: &Limits,
    ctx: &Context,
) -> Result<(Outcome, Reason), InvalidProposal> {
    if transfer.amount == 0 || transfer.to == [0u8; 20] {
        return Err(InvalidProposal);
    }
    let common = common_checks(limits, ctx);
    if common != Reason::Ok {
        return Ok((Outcome::Blocked, common));
    }
    if !token.listed {
        return Ok((Outcome::Blocked, Reason::TokenNotListed));
    }
    if !receiver_listed {
        return Ok((Outcome::Blocked, Reason::ReceiverNotListed));
    }
    if transfer.amount > token.max_per_transfer {
        return Ok((Outcome::Blocked, Reason::AboveTransferCap));
    }
    let daily = daily_checks(U256::from(transfer.amount), limits, ctx);
    if daily != Reason::Ok {
        return Ok((Outcome::Blocked, daily));
    }
    Ok((Outcome::Allowed, Reason::Ok))
}

#[cfg(test)]
mod tests {
    //! One pass and one fail per rule, rounding at the caps, rule order and invalid proposals,
    //! on the demo rules (demo/rules.json): BTC max 0.01, per-order cap 500, daily cap 1200,
    //! 10 per day, 3x, OK above 300, test token max 5 per transfer.
    use super::*;

    const Q: u128 = 1_000_000; // 1 quote unit (6 dp)
    const BTC: [u8; 32] = {
        let mut b = [0u8; 32];
        b[0] = b'B';
        b[1] = b'T';
        b[2] = b'C';
        b
    };
    const RECEIVER: [u8; 20] = [0x11; 20];
    const NOW: u64 = 1_800_000_000;

    fn limits() -> Limits {
        Limits {
            max_order_notional: 500 * Q,
            daily_cap: 1200 * Q,
            max_orders_per_day: 10,
            max_leverage: 3,
            expires_at: NOW + 7 * 86_400,
            confirm_above: 300 * Q,
        }
    }
    fn market() -> MarketRule {
        MarketRule {
            listed: true,
            max_size: 1_000_000,
        } // 0.01 BTC
    }
    fn ctx() -> Context {
        Context {
            paused: false,
            timestamp: NOW,
            today: DayState { spent: 0, count: 0 },
        }
    }
    /// 0.001 BTC at 50000, 2x: order value 50.
    fn order() -> Order {
        Order {
            market: BTC,
            is_buy: true,
            size: 100_000,
            limit_price: 50_000 * Q,
            leverage: 2,
            owner_ok_requested: false,
        }
    }
    fn token() -> TokenRule {
        TokenRule {
            listed: true,
            max_per_transfer: 5 * Q,
        }
    }
    fn transfer() -> Transfer {
        Transfer {
            token: [0x22; 20],
            to: RECEIVER,
            amount: 2 * Q,
        }
    }
    fn order_result(o: &Order, m: &MarketRule, l: &Limits, c: &Context) -> (Outcome, Reason) {
        let (outcome, reason, _) = check_order(o, m, l, c).unwrap();
        (outcome, reason)
    }
    const ALLOWED: (Outcome, Reason) = (Outcome::Allowed, Reason::Ok);
    fn blocked(r: Reason) -> (Outcome, Reason) {
        (Outcome::Blocked, r)
    }

    #[test]
    fn order_within_limits_is_allowed_with_its_notional() {
        assert_eq!(
            check_order(&order(), &market(), &limits(), &ctx()),
            Ok((Outcome::Allowed, Reason::Ok, U256::from(50 * Q)))
        );
    }

    #[test]
    fn paused_blocks_orders_and_transfers() {
        let c = Context { paused: true, ..ctx() };
        assert_eq!(
            order_result(&order(), &market(), &limits(), &c),
            blocked(Reason::Paused)
        );
        assert_eq!(
            check_transfer(&transfer(), &token(), true, &limits(), &c),
            Ok(blocked(Reason::Paused))
        );
    }

    #[test]
    fn expiry_second_still_applies_one_second_later_is_expired() {
        let at = Context {
            timestamp: limits().expires_at,
            ..ctx()
        };
        let after = Context {
            timestamp: limits().expires_at + 1,
            ..ctx()
        };
        assert_eq!(order_result(&order(), &market(), &limits(), &at), ALLOWED);
        assert_eq!(
            order_result(&order(), &market(), &limits(), &after),
            blocked(Reason::RulesExpired)
        );
        assert_eq!(
            check_transfer(&transfer(), &token(), true, &limits(), &after),
            Ok(blocked(Reason::RulesExpired))
        );
    }

    #[test]
    fn unlisted_market_is_blocked() {
        let m = MarketRule {
            listed: false,
            ..market()
        };
        assert_eq!(
            order_result(&order(), &m, &limits(), &ctx()),
            blocked(Reason::MarketNotListed)
        );
    }

    #[test]
    fn leverage_at_the_limit_passes_above_is_blocked() {
        assert_eq!(
            order_result(&Order { leverage: 3, ..order() }, &market(), &limits(), &ctx()),
            ALLOWED
        );
        assert_eq!(
            order_result(
                &Order {
                    leverage: 50,
                    ..order()
                },
                &market(),
                &limits(),
                &ctx()
            ),
            blocked(Reason::LeverageAboveLimit)
        );
    }

    #[test]
    fn size_at_the_market_max_passes_above_is_blocked() {
        let at = Order {
            size: 1_000_000,
            limit_price: 10_000 * Q,
            ..order()
        }; // 0.01 BTC, value 100
        let over = Order { size: 1_000_001, ..at };
        assert_eq!(order_result(&at, &market(), &limits(), &ctx()), ALLOWED);
        assert_eq!(
            order_result(&over, &market(), &limits(), &ctx()),
            blocked(Reason::AboveOrderCap)
        );
    }

    #[test]
    fn notional_at_the_order_cap_passes_above_is_blocked() {
        let l = Limits {
            confirm_above: 1000 * Q,
            ..limits()
        };
        let at = Order {
            size: 1_000_000,
            limit_price: 50_000 * Q,
            ..order()
        }; // value exactly 500
        let over = Order {
            limit_price: 50_000 * Q + 1,
            ..at
        };
        assert_eq!(order_result(&at, &market(), &l, &ctx()), ALLOWED);
        assert_eq!(
            order_result(&over, &market(), &l, &ctx()),
            blocked(Reason::AboveOrderCap)
        );
    }

    #[test]
    fn notional_rounds_up_so_a_tiny_fraction_over_the_cap_is_blocked() {
        assert_eq!(notional(1, 1), U256::from(1u8)); // 1e-8 BTC at 1e-6: rounds up to 1 unit
        assert_eq!(notional(SIZE_UNIT, 7), U256::from(7u8)); // exact, no rounding
        let l = Limits {
            max_order_notional: 100,
            confirm_above: u128::MAX,
            ..limits()
        };
        let o = Order {
            size: SIZE_UNIT * 99 + 1,
            limit_price: 1,
            ..order()
        }; // 99.00000001 -> 100
        let o2 = Order {
            size: SIZE_UNIT * 100 + 1,
            limit_price: 1,
            ..order()
        }; // 100.00000001 -> 101
        let m = MarketRule {
            listed: true,
            max_size: u128::MAX,
        };
        assert_eq!(order_result(&o, &m, &l, &ctx()), ALLOWED);
        assert_eq!(order_result(&o2, &m, &l, &ctx()), blocked(Reason::AboveOrderCap));
    }

    #[test]
    fn notional_never_overflows_on_the_largest_inputs() {
        let n = notional(u128::MAX, u128::MAX);
        assert!(n > U256::from(u128::MAX));
        let m = MarketRule {
            listed: true,
            max_size: u128::MAX,
        };
        let o = Order {
            size: u128::MAX,
            limit_price: u128::MAX,
            leverage: 1,
            ..order()
        };
        assert_eq!(order_result(&o, &m, &limits(), &ctx()), blocked(Reason::AboveOrderCap));
    }

    #[test]
    fn decisions_per_day_count_orders_and_transfers() {
        let nine = Context {
            today: DayState { spent: 0, count: 9 },
            ..ctx()
        };
        let ten = Context {
            today: DayState { spent: 0, count: 10 },
            ..ctx()
        };
        assert_eq!(order_result(&order(), &market(), &limits(), &nine), ALLOWED);
        assert_eq!(
            order_result(&order(), &market(), &limits(), &ten),
            blocked(Reason::TooManyOrdersToday)
        );
        assert_eq!(
            check_transfer(&transfer(), &token(), true, &limits(), &ten),
            Ok(blocked(Reason::TooManyOrdersToday))
        );
    }

    #[test]
    fn daily_cap_reached_exactly_passes_one_unit_over_is_blocked() {
        let c = Context {
            today: DayState {
                spent: 1150 * Q,
                count: 3,
            },
            ..ctx()
        };
        assert_eq!(order_result(&order(), &market(), &limits(), &c), ALLOWED); // 1150 + 50 = 1200
        let c2 = Context {
            today: DayState {
                spent: 1150 * Q + 1,
                count: 3,
            },
            ..ctx()
        };
        assert_eq!(
            order_result(&order(), &market(), &limits(), &c2),
            blocked(Reason::AboveDailyCap)
        );
    }

    #[test]
    fn daily_cap_is_shared_by_transfers() {
        let c = Context {
            today: DayState {
                spent: 1199 * Q,
                count: 3,
            },
            ..ctx()
        };
        assert_eq!(
            check_transfer(&transfer(), &token(), true, &limits(), &c),
            Ok(blocked(Reason::AboveDailyCap))
        );
        let c2 = Context {
            today: DayState {
                spent: 1198 * Q,
                count: 3,
            },
            ..ctx()
        };
        assert_eq!(check_transfer(&transfer(), &token(), true, &limits(), &c2), Ok(ALLOWED));
    }

    #[test]
    fn above_the_confirm_threshold_needs_the_owners_ok() {
        let at = Order {
            size: 600_000,
            ..order()
        }; // value 300: not above
        let over = Order {
            size: 800_000,
            ..order()
        }; // value 400
        assert_eq!(order_result(&at, &market(), &limits(), &ctx()), ALLOWED);
        assert_eq!(
            check_order(&over, &market(), &limits(), &ctx()),
            Ok((Outcome::NeedsOwnerOk, Reason::NeedsOwnerOk, U256::from(400 * Q)))
        );
    }

    #[test]
    fn the_agent_can_ask_for_the_owners_ok_but_never_skip_a_rule() {
        let asked = Order {
            owner_ok_requested: true,
            ..order()
        };
        assert_eq!(
            order_result(&asked, &market(), &limits(), &ctx()),
            (Outcome::NeedsOwnerOk, Reason::NeedsOwnerOk)
        );
        let asked_over_cap = Order {
            owner_ok_requested: true,
            leverage: 50,
            ..order()
        };
        assert_eq!(
            order_result(&asked_over_cap, &market(), &limits(), &ctx()),
            blocked(Reason::LeverageAboveLimit)
        );
    }

    #[test]
    fn rule_order_first_failure_wins() {
        let everything_wrong = Order {
            leverage: 50,
            size: u128::MAX,
            ..order()
        };
        let m = MarketRule {
            listed: false,
            ..market()
        };
        let c = Context {
            paused: true,
            timestamp: u64::MAX,
            today: DayState {
                spent: u128::MAX,
                count: u32::MAX,
            },
        };
        assert_eq!(
            order_result(&everything_wrong, &m, &limits(), &c),
            blocked(Reason::Paused)
        );
        let c = Context { paused: false, ..c };
        assert_eq!(
            order_result(&everything_wrong, &m, &limits(), &c),
            blocked(Reason::RulesExpired)
        );
        let c = Context { timestamp: NOW, ..c };
        assert_eq!(
            order_result(&everything_wrong, &m, &limits(), &c),
            blocked(Reason::MarketNotListed)
        );
        assert_eq!(
            order_result(&everything_wrong, &market(), &limits(), &c),
            blocked(Reason::LeverageAboveLimit)
        );
        let o = Order {
            leverage: 1,
            ..everything_wrong
        };
        assert_eq!(
            order_result(&o, &market(), &limits(), &c),
            blocked(Reason::AboveOrderCap)
        );
        assert_eq!(
            order_result(&order(), &market(), &limits(), &c),
            blocked(Reason::TooManyOrdersToday)
        );
    }

    #[test]
    fn transfer_within_limits_is_allowed() {
        assert_eq!(
            check_transfer(&transfer(), &token(), true, &limits(), &ctx()),
            Ok(ALLOWED)
        );
    }

    #[test]
    fn unlisted_token_is_blocked_before_the_receiver() {
        let t = TokenRule {
            listed: false,
            ..token()
        };
        assert_eq!(
            check_transfer(&transfer(), &t, false, &limits(), &ctx()),
            Ok(blocked(Reason::TokenNotListed))
        );
    }

    #[test]
    fn unlisted_receiver_is_blocked() {
        assert_eq!(
            check_transfer(&transfer(), &token(), false, &limits(), &ctx()),
            Ok(blocked(Reason::ReceiverNotListed))
        );
    }

    #[test]
    fn transfer_at_the_cap_passes_above_is_blocked() {
        assert_eq!(
            check_transfer(
                &Transfer {
                    amount: 5 * Q,
                    ..transfer()
                },
                &token(),
                true,
                &limits(),
                &ctx()
            ),
            Ok(ALLOWED)
        );
        assert_eq!(
            check_transfer(
                &Transfer {
                    amount: 5 * Q + 1,
                    ..transfer()
                },
                &token(),
                true,
                &limits(),
                &ctx()
            ),
            Ok(blocked(Reason::AboveTransferCap))
        );
    }

    #[test]
    fn transfers_never_need_the_owners_ok() {
        let l = Limits {
            confirm_above: 0,
            ..limits()
        };
        assert_eq!(check_transfer(&transfer(), &token(), true, &l, &ctx()), Ok(ALLOWED));
    }

    #[test]
    fn invalid_orders_are_refused_before_any_rule() {
        let paused = Context { paused: true, ..ctx() };
        for o in [
            Order { size: 0, ..order() },
            Order {
                limit_price: 0,
                ..order()
            },
            Order { leverage: 0, ..order() },
        ] {
            assert_eq!(check_order(&o, &market(), &limits(), &paused), Err(InvalidProposal));
        }
    }

    #[test]
    fn invalid_transfers_are_refused_before_any_rule() {
        let paused = Context { paused: true, ..ctx() };
        assert_eq!(
            check_transfer(
                &Transfer {
                    amount: 0,
                    ..transfer()
                },
                &token(),
                true,
                &limits(),
                &paused
            ),
            Err(InvalidProposal)
        );
        assert_eq!(
            check_transfer(
                &Transfer {
                    to: [0; 20],
                    ..transfer()
                },
                &token(),
                true,
                &limits(),
                &paused
            ),
            Err(InvalidProposal)
        );
    }

    #[test]
    fn enum_numbers_match_the_receipt_format() {
        assert_eq!(
            [
                Outcome::Allowed as u8,
                Outcome::Blocked as u8,
                Outcome::NeedsOwnerOk as u8
            ],
            [0, 1, 2]
        );
        assert_eq!(Reason::Ok as u8, 0);
        assert_eq!(Reason::AboveTransferCap as u8, 8);
        assert_eq!(Reason::NeedsOwnerOk as u8, 11);
    }
}
