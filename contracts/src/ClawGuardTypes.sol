// SPDX-License-Identifier: MIT
// Written with AI help. Prototype. Not audited.
pragma solidity 0.8.39;

/// @title Claw Guard shared types
/// @notice Stable enums shared by ClawGuard, the policy engines and the off-chain decoder.
/// @dev Append-only: the numeric value of every member is part of the receipt format
///      (`Decision` events) and of the SDK decoder. Never reorder, rename or remove a member.

/// @notice What a proposal is.
enum Kind {
    Order,
    Transfer
}

/// @notice The result of a check. The off-chain decoder maps these to the only three
///         user-facing strings ("Allowed: …", "Blocked by your rule: …", "Needs your OK: …").
enum Outcome {
    Allowed,
    Blocked,
    NeedsOwnerOk
}

/// @notice Why a proposal got its outcome. `OK` goes with `Outcome.Allowed` only.
enum ReasonCode {
    OK,
    MARKET_NOT_LISTED,
    ABOVE_ORDER_CAP,
    ABOVE_DAILY_CAP,
    TOO_MANY_ORDERS_TODAY,
    LEVERAGE_ABOVE_LIMIT,
    RECEIVER_NOT_LISTED,
    TOKEN_NOT_LISTED,
    ABOVE_TRANSFER_CAP,
    RULES_EXPIRED,
    PAUSED,
    NEEDS_OWNER_OK
}

// Order sizes have 8 decimals (1 BTC = 1e8), like the NEAR engine's Decimal8.
uint256 constant SIZE_DECIMALS = 8;
// Prices, notional, caps and the daily counter are in quote units with 6 decimals.
uint256 constant QUOTE_DECIMALS = 6;

/// @notice What the agent proposes for the (mock) perp venue. Only limit orders exist: the
///         notional is computed at the limit price (see docs/THREAT_MODEL.md T4).
struct Order {
    /// Market name, e.g. bytes32("BTC").
    bytes32 market;
    bool isBuy;
    /// Size in 1e-8 base units. Must be > 0.
    uint128 size;
    /// Limit price in 1e-6 quote units per 1 base unit. Must be > 0.
    uint128 limitPrice;
    /// Whole-number leverage (1 = no leverage). Must be > 0.
    uint8 leverage;
    /// The agent asks for the owner's OK itself. It can only add friction, never remove it.
    bool ownerOkRequested;
}

/// @notice A transfer of a listed token from the guard's vault to a listed receiver.
struct Transfer {
    address token;
    address to;
    /// Raw token units. Must be > 0.
    uint128 amount;
}

/// @notice The owner's per-market rule.
struct MarketRule {
    bool listed;
    /// Largest order size, 1e-8 base units.
    uint128 maxSize;
}

/// @notice The owner's per-token rule.
struct TokenRule {
    bool listed;
    /// Largest single transfer, raw token units.
    uint128 maxPerTransfer;
}

/// @notice The owner's global limits.
struct Limits {
    /// Per-order notional cap, quote units (6 dp).
    uint128 maxOrderNotional;
    /// Daily cap shared by orders (notional) and transfers (amount), quote units (6 dp).
    uint128 dailyCap;
    /// Allowed proposals per UTC day, orders and transfers together.
    uint32 maxOrdersPerDay;
    uint8 maxLeverage;
    /// Rules stop allowing anything after this timestamp (seconds). At the timestamp they still apply.
    uint64 expiresAt;
    /// Orders with notional above this need the owner's OK.
    uint128 confirmAbove;
}

/// @notice The day's counters, already rolled over to the current UTC day by the guard.
struct DayState {
    uint128 spent;
    uint32 count;
}

/// @notice Everything outside the proposal that a decision depends on.
struct Context {
    bool paused;
    uint64 timestamp;
    DayState today;
}
