// SPDX-License-Identifier: MIT
// Written with AI help. Prototype. Not audited.
pragma solidity 0.8.39;

import {Context, Limits, MarketRule, Order, Outcome, ReasonCode, TokenRule, Transfer} from "./ClawGuardTypes.sol";

/// @title Policy engine interface
/// @notice Pure rule checks. `ClawGuard` resolves the owner's rules for the proposal (the market's
///         or token's rule, whether the receiver is listed) and today's counters, and passes them in;
///         the engine keeps no state. `PolicyEngineSol` is the reference; the Stylus engine (M6)
///         must return identical results for the same inputs.
/// @dev Rule order, first failure wins:
///      orders:    PAUSED, RULES_EXPIRED, MARKET_NOT_LISTED, LEVERAGE_ABOVE_LIMIT, ABOVE_ORDER_CAP,
///                 TOO_MANY_ORDERS_TODAY, ABOVE_DAILY_CAP, NEEDS_OWNER_OK, OK
///      transfers: PAUSED, RULES_EXPIRED, TOKEN_NOT_LISTED, RECEIVER_NOT_LISTED, ABOVE_TRANSFER_CAP,
///                 TOO_MANY_ORDERS_TODAY, ABOVE_DAILY_CAP, OK
///      Input that is not a valid proposal (zero size, price, leverage or amount; zero receiver)
///      reverts with InvalidProposal: it is refused before any rule, with no receipt.
interface IPolicyEngine {
    error InvalidProposal();

    /// @return outcome  Allowed, Blocked or NeedsOwnerOk
    /// @return reason   OK for Allowed, NEEDS_OWNER_OK for NeedsOwnerOk, the failed rule otherwise
    /// @return notional size × limit price, rounded up, quote units (6 dp)
    function checkOrder(Order calldata order, MarketRule calldata market, Limits calldata limits, Context calldata ctx)
        external
        pure
        returns (Outcome outcome, ReasonCode reason, uint256 notional);

    /// @return outcome Allowed or Blocked (transfers never need the owner's OK)
    /// @return reason  OK or the failed rule
    function checkTransfer(
        Transfer calldata transfer,
        TokenRule calldata token,
        bool receiverListed,
        Limits calldata limits,
        Context calldata ctx
    ) external pure returns (Outcome outcome, ReasonCode reason);
}
