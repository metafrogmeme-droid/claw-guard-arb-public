// SPDX-License-Identifier: MIT
// Written with AI help. Prototype. Not audited.
pragma solidity 0.8.39;

import {IPolicyEngine} from "./IPolicyEngine.sol";
import {
    Context,
    Limits,
    MarketRule,
    Order,
    Outcome,
    ReasonCode,
    SIZE_DECIMALS,
    TokenRule,
    Transfer
} from "./ClawGuardTypes.sol";

/// @title PolicyEngineSol
/// @notice Reference policy engine: pure checks, first failure wins, in the order documented in
///         IPolicyEngine. Ported from the NEAR Claw Guard rule engine (rules.rs) and rewritten.
/// @dev No state, no external calls. All arithmetic is in uint256 on uint128 inputs, so it cannot
///      overflow; the notional is rounded up so a cap is never passed by rounding.
contract PolicyEngineSol is IPolicyEngine {
    uint256 private constant SIZE_UNIT = 10 ** SIZE_DECIMALS;

    /// @inheritdoc IPolicyEngine
    function checkOrder(Order calldata order, MarketRule calldata market, Limits calldata limits, Context calldata ctx)
        external
        pure
        returns (Outcome, ReasonCode, uint256 notional)
    {
        if (order.size == 0 || order.limitPrice == 0 || order.leverage == 0) revert InvalidProposal();
        notional = _notional(order.size, order.limitPrice);

        ReasonCode common = _commonChecks(limits, ctx);
        if (common != ReasonCode.OK) return (Outcome.Blocked, common, notional);
        if (!market.listed) return (Outcome.Blocked, ReasonCode.MARKET_NOT_LISTED, notional);
        if (order.leverage > limits.maxLeverage) return (Outcome.Blocked, ReasonCode.LEVERAGE_ABOVE_LIMIT, notional);
        if (order.size > market.maxSize || notional > limits.maxOrderNotional) {
            return (Outcome.Blocked, ReasonCode.ABOVE_ORDER_CAP, notional);
        }
        ReasonCode daily = _dailyChecks(notional, limits, ctx);
        if (daily != ReasonCode.OK) return (Outcome.Blocked, daily, notional);
        if (order.ownerOkRequested || notional > limits.confirmAbove) {
            return (Outcome.NeedsOwnerOk, ReasonCode.NEEDS_OWNER_OK, notional);
        }
        return (Outcome.Allowed, ReasonCode.OK, notional);
    }

    /// @inheritdoc IPolicyEngine
    function checkTransfer(
        Transfer calldata transfer,
        TokenRule calldata token,
        bool receiverListed,
        Limits calldata limits,
        Context calldata ctx
    ) external pure returns (Outcome, ReasonCode) {
        if (transfer.amount == 0 || transfer.to == address(0)) revert InvalidProposal();

        ReasonCode common = _commonChecks(limits, ctx);
        if (common != ReasonCode.OK) return (Outcome.Blocked, common);
        if (!token.listed) return (Outcome.Blocked, ReasonCode.TOKEN_NOT_LISTED);
        if (!receiverListed) return (Outcome.Blocked, ReasonCode.RECEIVER_NOT_LISTED);
        if (transfer.amount > token.maxPerTransfer) return (Outcome.Blocked, ReasonCode.ABOVE_TRANSFER_CAP);
        ReasonCode daily = _dailyChecks(transfer.amount, limits, ctx);
        if (daily != ReasonCode.OK) return (Outcome.Blocked, daily);
        return (Outcome.Allowed, ReasonCode.OK);
    }

    /// @dev Steps 1-2 for every proposal: pause, then expiry (the expiry second itself still applies).
    function _commonChecks(Limits calldata limits, Context calldata ctx) private pure returns (ReasonCode) {
        if (ctx.paused) return ReasonCode.PAUSED;
        if (ctx.timestamp > limits.expiresAt) return ReasonCode.RULES_EXPIRED;
        return ReasonCode.OK;
    }

    /// @dev Daily count first (allowed proposals today, orders and transfers), then the shared cap.
    function _dailyChecks(uint256 spend, Limits calldata limits, Context calldata ctx)
        private
        pure
        returns (ReasonCode)
    {
        if (ctx.today.count >= limits.maxOrdersPerDay) return ReasonCode.TOO_MANY_ORDERS_TODAY;
        if (uint256(ctx.today.spent) + spend > limits.dailyCap) return ReasonCode.ABOVE_DAILY_CAP;
        return ReasonCode.OK;
    }

    /// @dev size (1e-8) × price (1e-6 quote) / 1e8, rounded up: quote units with 6 decimals.
    function _notional(uint256 size, uint256 price) private pure returns (uint256) {
        uint256 product = size * price;
        return product / SIZE_UNIT + (product % SIZE_UNIT == 0 ? 0 : 1);
    }
}
